use crate::lrc::{
    attach_words, looks_like_lrc, looks_like_qrc, looks_like_yrc, merge_translation, overlay_translation,
    parse_krc, parse_lrc, parse_qrc, parse_ttml, parse_yrc, ttml_translation_language, translation_language,
    word_line_count, LyricLine,
};
use crate::qrc::{decrypt_krc, decrypt_qrc, qrc_lyric_content};
use anyhow::{anyhow, Context, Result};
use reqwest::header::{HeaderMap, HeaderValue, REFERER, USER_AGENT};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const UA: &str = "Handline/0.1 (personal lyrics reader; human translations only)";

#[derive(Debug, Clone, Serialize)]
pub struct TrackHit {
    pub id: String,
    pub source: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_secs: Option<f64>,
    pub cover_url: Option<String>,
    pub preview_url: Option<String>,
    pub has_translation: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artist_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LyricsPayload {
    pub id: String,
    pub source: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_secs: Option<f64>,
    pub cover_url: Option<String>,
    pub preview_url: Option<String>,
    pub translator: Option<String>,
    pub translation_language: Option<String>,
    pub translation_kind: String,
    pub synced: bool,
    pub word_synced: bool,
    pub lines: Vec<LyricLine>,
    pub sample: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artist_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SourceTiming {
    pub source: String,
    pub available: bool,
    pub synced: bool,
    pub word_synced: bool,
}

#[derive(Clone)]
pub struct Client {
    http: reqwest::Client,
}

impl Client {
    pub fn new() -> Result<Self> {
        let mut headers = HeaderMap::new();
        headers.insert(USER_AGENT, HeaderValue::from_static(UA));
        let http = reqwest::Client::builder()
            .default_headers(headers)
            .timeout(Duration::from_secs(12))
            .build()?;
        Ok(Self { http })
    }

    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    pub async fn search(&self, query: &str) -> Result<Vec<TrackHit>> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(vec![]);
        }
        let (itunes, netease, qq, lrclib, kugou) = tokio::join!(
            self.search_itunes(q),
            self.search_netease(q),
            self.search_qq(q),
            self.search_lrclib(q),
            self.search_kugou(q),
        );
        let mut hits = Vec::new();
        // Prefer sources that can carry a human translation track.
        hits.extend(netease.unwrap_or_default());
        hits.extend(qq.unwrap_or_default());
        hits.extend(kugou.unwrap_or_default());
        hits.extend(lrclib.unwrap_or_default());
        let itunes_hits = itunes.unwrap_or_default();
        attach_itunes_media(&mut hits, &itunes_hits);
        hits.extend(itunes_hits);
        let mut hits = dedupe(hits);
        rank_hits(&mut hits, q);
        hits.truncate(24);
        Ok(hits)
    }

    pub async fn lyrics_for_hit(&self, hit: &TrackHit) -> Result<LyricsPayload> {
        match hit.source.as_str() {
            "netease" => self.netease_lyrics(hit).await,
            "qq" => self.qq_lyrics(hit).await,
            "kugou" => self.kugou_lyrics(hit).await,
            "lrclib" => self.lrclib_lyrics(hit).await,
            "itunes" => {
                Box::pin(self.resolve_title_artist(&hit.title, &hit.artist, hit.duration_secs)).await
            }
            other => Err(anyhow!("unknown source {other}")),
        }
    }

    pub async fn fill_catalog_ids(&self, payload: &mut LyricsPayload) {
        if payload.sample {
            return;
        }
        let missing_album = payload
            .album_id
            .as_deref()
            .map(|id| id.is_empty() || id == "0")
            .unwrap_or(true);
        let missing_artist = payload
            .artist_id
            .as_deref()
            .map(|id| id.is_empty() || id == "0")
            .unwrap_or(true);
        if !missing_album && !missing_artist {
            return;
        }

        match payload.source.as_str() {
            "netease" => {
                if let Ok((album_id, artist_id, album, cover)) =
                    self.netease_song_ids(&payload.id).await
                {
                    if missing_album {
                        payload.album_id = album_id;
                    }
                    if missing_artist {
                        payload.artist_id = artist_id;
                    }
                    if payload.album.is_empty() {
                        if let Some(album) = album {
                            payload.album = album;
                        }
                    }
                    if payload.cover_url.is_none() {
                        payload.cover_url = cover;
                    }
                }
            }
            "qq" => {
                if let Ok((album_id, artist_id, album, cover)) = self.qq_song_ids(&payload.id).await
                {
                    if missing_album {
                        payload.album_id = album_id;
                    }
                    if missing_artist {
                        payload.artist_id = artist_id;
                    }
                    if payload.album.is_empty() {
                        if let Some(album) = album {
                            payload.album = album;
                        }
                    }
                    if payload.cover_url.is_none() {
                        payload.cover_url = cover;
                    }
                }
            }
            _ => {}
        }

        let still_missing_album = payload
            .album_id
            .as_deref()
            .map(|id| id.is_empty() || id == "0")
            .unwrap_or(true);
        let still_missing_artist = payload
            .artist_id
            .as_deref()
            .map(|id| id.is_empty() || id == "0")
            .unwrap_or(true);
        if !still_missing_album && !still_missing_artist {
            return;
        }

        let query = format!("{} {}", payload.title, payload.artist);
        if let Ok(hits) = self.search(&query).await {
            if let Some(hit) = hits.iter().find(|hit| {
                hit.source == payload.source
                    && (hit.id == payload.id
                        || (hit.title.eq_ignore_ascii_case(&payload.title)
                            && hit.artist.eq_ignore_ascii_case(&payload.artist)))
            }) {
                if still_missing_album {
                    payload.album_id = hit.album_id.clone().filter(|id| !id.is_empty() && id != "0");
                }
                if still_missing_artist {
                    payload.artist_id = hit.artist_id.clone().filter(|id| !id.is_empty() && id != "0");
                }
                if payload.album.is_empty() && !hit.album.is_empty() {
                    payload.album = hit.album.clone();
                }
                if payload.cover_url.is_none() {
                    payload.cover_url = hit.cover_url.clone();
                }
            }
        }
    }

    async fn netease_song_ids(
        &self,
        id: &str,
    ) -> Result<(Option<String>, Option<String>, Option<String>, Option<String>)> {
        let url = format!(
            "https://music.163.com/api/song/detail/?id={id}&ids=%5B{id}%5D"
        );
        let v: Value = self
            .http
            .get(url)
            .header(REFERER, "https://music.163.com/")
            .send()
            .await?
            .json()
            .await?;
        let song = v["songs"]
            .as_array()
            .and_then(|songs| songs.first())
            .context("netease song detail")?;
        let album_id = song["album"]["id"]
            .as_i64()
            .filter(|id| *id != 0)
            .map(|id| id.to_string());
        let artist_id = song["artists"]
            .as_array()
            .and_then(|artists| artists.first())
            .and_then(|artist| artist["id"].as_i64())
            .filter(|id| *id != 0)
            .map(|id| id.to_string());
        let album = song["album"]["name"].as_str().map(|s| s.to_string());
        let cover = song["album"]["picUrl"].as_str().map(|s| s.to_string());
        Ok((album_id, artist_id, album, cover))
    }

    async fn qq_song_ids(
        &self,
        id: &str,
    ) -> Result<(Option<String>, Option<String>, Option<String>, Option<String>)> {
        let url = format!(
            "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid={}&format=json",
            urlencoding::encode(id)
        );
        let v: Value = self
            .http
            .get(url)
            .header(REFERER, "https://y.qq.com/")
            .send()
            .await?
            .json()
            .await?;
        let song = v["data"]
            .as_array()
            .and_then(|songs| songs.first())
            .context("qq song detail")?;
        let album_mid = song["album"]["mid"].as_str().unwrap_or("");
        let album_id = if album_mid.is_empty() {
            None
        } else {
            Some(album_mid.to_string())
        };
        let artist_id = song["singer"]
            .as_array()
            .and_then(|singers| singers.first())
            .and_then(|singer| singer["mid"].as_str())
            .filter(|mid| !mid.is_empty())
            .map(|mid| mid.to_string());
        let album = song["album"]["name"].as_str().map(|s| s.to_string());
        let cover = album_id.as_ref().map(|mid| {
            format!("https://y.qq.com/music/photo_new/T002R300x300M000{mid}.jpg")
        });
        Ok((album_id, artist_id, album, cover))
    }

    pub async fn resolve_title_artist(
        &self,
        title: &str,
        artist: &str,
        duration: Option<f64>,
    ) -> Result<LyricsPayload> {
        self.resolve_title_artist_from(title, artist, duration, None)
            .await
    }

    pub async fn resolve_title_artist_from(
        &self,
        title: &str,
        artist: &str,
        duration: Option<f64>,
        source: Option<&str>,
    ) -> Result<LyricsPayload> {
        let query = format!("{title} {artist}");
        let hits = match source {
            Some("netease") => self.search_netease(&query).await?,
            Some("qq") => self.search_qq(&query).await?,
            Some("kugou") => self.search_kugou(&query).await?,
            Some("lrclib") => self.search_lrclib(&query).await?,
            Some(other) => return Err(anyhow!("unknown source {other}")),
            None => self.search(&query).await?,
        };
        let mut ranked: Vec<(i32, TrackHit)> = hits
            .into_iter()
            .map(|h| (score_hit(&h, title, artist, duration), h))
            .collect();
        ranked.sort_by(|a, b| b.0.cmp(&a.0));

        let hits: Vec<TrackHit> = ranked
            .into_iter()
            .map(|(_, hit)| hit)
            .filter(|hit| hit.source != "itunes")
            .take(12)
            .collect();
        let mut best: Option<LyricsPayload> = None;
        for chunk in hits.chunks(4) {
            let mut fetched = Vec::new();
            match chunk {
                [a] => fetched.push(self.lyrics_for_hit(a).await),
                [a, b] => {
                    let (left, right) = tokio::join!(self.lyrics_for_hit(a), self.lyrics_for_hit(b));
                    fetched.push(left);
                    fetched.push(right);
                }
                [a, b, c] => {
                    let (left, mid, right) = tokio::join!(
                        self.lyrics_for_hit(a),
                        self.lyrics_for_hit(b),
                        self.lyrics_for_hit(c)
                    );
                    fetched.push(left);
                    fetched.push(mid);
                    fetched.push(right);
                }
                [a, b, c, d, ..] => {
                    let (one, two, three, four) = tokio::join!(
                        self.lyrics_for_hit(a),
                        self.lyrics_for_hit(b),
                        self.lyrics_for_hit(c),
                        self.lyrics_for_hit(d)
                    );
                    fetched.push(one);
                    fetched.push(two);
                    fetched.push(three);
                    fetched.push(four);
                }
                [] => {}
            }
            for payload in fetched.into_iter().flatten() {
                if payload.lines.is_empty() {
                    continue;
                }
                best = Some(match best {
                    Some(current) if payload_rank(&current) >= payload_rank(&payload) => current,
                    _ => payload,
                });
            }
        }
        best.ok_or_else(|| anyhow!("no lyrics found"))
    }

    pub async fn source_timings(
        &self,
        title: &str,
        artist: &str,
        duration: Option<f64>,
    ) -> Vec<SourceTiming> {
        let (netease, qq, kugou, lrclib) = tokio::join!(
            self.resolve_title_artist_from(title, artist, duration, Some("netease")),
            self.resolve_title_artist_from(title, artist, duration, Some("qq")),
            self.resolve_title_artist_from(title, artist, duration, Some("kugou")),
            self.resolve_title_artist_from(title, artist, duration, Some("lrclib")),
        );
        [
            ("netease", netease),
            ("qq", qq),
            ("kugou", kugou),
            ("lrclib", lrclib),
        ]
        .into_iter()
        .map(|(source, result)| match result {
            Ok(payload) if !payload.lines.is_empty() => SourceTiming {
                source: source.into(),
                available: true,
                synced: payload.synced,
                word_synced: payload.word_synced,
            },
            _ => SourceTiming {
                source: source.into(),
                available: false,
                synced: false,
                word_synced: false,
            },
        })
        .collect()
    }

    pub async fn media_for(&self, title: &str, artist: &str) -> Result<(Option<String>, Option<String>)> {
        let hits = self.search_itunes(&format!("{title} {artist}")).await?;
        let best = hits.into_iter().max_by_key(|h| score_hit(h, title, artist, None));
        Ok(match best {
            Some(hit) => (hit.cover_url, hit.preview_url),
            None => (None, None),
        })
    }

    async fn search_itunes(&self, query: &str) -> Result<Vec<TrackHit>> {
        let url = format!(
            "https://itunes.apple.com/search?term={}&entity=song&limit=8",
            urlencoding::encode(query)
        );
        let v: Value = self.http.get(url).send().await?.json().await?;
        let mut hits = Vec::new();
        for item in v["results"].as_array().cloned().unwrap_or_default() {
            hits.push(TrackHit {
                id: item["trackId"].as_i64().unwrap_or(0).to_string(),
                source: "itunes".into(),
                title: item["trackName"].as_str().unwrap_or("").into(),
                artist: item["artistName"].as_str().unwrap_or("").into(),
                album: item["collectionName"].as_str().unwrap_or("").into(),
                duration_secs: item["trackTimeMillis"].as_f64().map(|ms| ms / 1000.0),
                cover_url: item["artworkUrl100"]
                    .as_str()
                    .map(|s| s.replace("100x100bb", "600x600bb")),
                preview_url: item["previewUrl"].as_str().map(|s| s.to_string()),
                has_translation: false,
                album_id: item["collectionId"].as_i64().map(|id| id.to_string()),
                artist_id: item["artistId"].as_i64().map(|id| id.to_string()),
            });
        }
        Ok(hits)
    }

    async fn search_netease(&self, query: &str) -> Result<Vec<TrackHit>> {
        let url = format!(
            "https://music.163.com/api/search/get?s={}&type=1&limit=12",
            urlencoding::encode(query)
        );
        let v: Value = self
            .http
            .get(url)
            .header(REFERER, "https://music.163.com/")
            .send()
            .await?
            .json()
            .await?;
        let mut hits = Vec::new();
        for song in v["result"]["songs"].as_array().cloned().unwrap_or_default() {
            let artist = song["artists"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x["name"].as_str())
                        .collect::<Vec<_>>()
                        .join(" / ")
                })
                .unwrap_or_default();
            hits.push(TrackHit {
                id: song["id"].as_i64().unwrap_or(0).to_string(),
                source: "netease".into(),
                title: song["name"].as_str().unwrap_or("").into(),
                artist,
                album: song["album"]["name"].as_str().unwrap_or("").into(),
                duration_secs: song["duration"].as_f64().map(|ms| ms / 1000.0),
                cover_url: song["album"]["picUrl"].as_str().map(|s| s.to_string()),
                preview_url: None,
                has_translation: true,
                album_id: song["album"]["id"].as_i64().map(|id| id.to_string()),
                artist_id: song["artists"]
                    .as_array()
                    .and_then(|a| a.first())
                    .and_then(|a| a["id"].as_i64())
                    .map(|id| id.to_string()),
            });
        }
        Ok(hits)
    }

    async fn netease_lyrics(&self, hit: &TrackHit) -> Result<LyricsPayload> {
        let url = format!(
            "https://music.163.com/api/song/lyric?id={}&lv=-1&kv=-1&tv=-1&rv=-1",
            hit.id
        );
        let v: Value = self
            .http
            .get(url)
            .header(REFERER, "https://music.163.com/")
            .send()
            .await?
            .json()
            .await?;
        let lrc = v["lrc"]["lyric"].as_str().unwrap_or("");
        let tlyric = v["tlyric"]["lyric"].as_str().unwrap_or("");
        let mut payload =
            payload_from_tracks(hit, lrc, tlyric, Some("NetEase contributor translation"))?;
        if let Ok(yrc) = self.netease_yrc(&hit.id).await {
            apply_timed_lines(&mut payload, &yrc);
        }
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    pub async fn fill_track_identity(&self, payload: &mut LyricsPayload) {
        if payload.sample {
            return;
        }
        if !payload.title.trim().is_empty() && !payload.artist.trim().is_empty() {
            return;
        }
        match payload.source.as_str() {
            "netease" => {
                if let Ok(v) = self
                    .http
                    .get(format!(
                        "https://music.163.com/api/song/detail/?id={}&ids=%5B{}%5D",
                        payload.id, payload.id
                    ))
                    .header(REFERER, "https://music.163.com/")
                    .send()
                    .await
                {
                    if let Ok(v) = v.json::<Value>().await {
                        if let Some(song) = v["songs"].as_array().and_then(|songs| songs.first()) {
                            if payload.title.trim().is_empty() {
                                if let Some(title) = song["name"].as_str() {
                                    payload.title = title.to_string();
                                }
                            }
                            if payload.artist.trim().is_empty() {
                                if let Some(artist) = song["artists"]
                                    .as_array()
                                    .and_then(|artists| artists.first())
                                    .and_then(|artist| artist["name"].as_str())
                                {
                                    payload.artist = artist.to_string();
                                }
                            }
                        }
                    }
                }
            }
            "qq" => {
                if let Ok(v) = self
                    .http
                    .get(format!(
                        "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid={}&format=json",
                        urlencoding::encode(&payload.id)
                    ))
                    .header(REFERER, "https://y.qq.com/")
                    .send()
                    .await
                {
                    if let Ok(v) = v.json::<Value>().await {
                        if let Some(song) = v["data"].as_array().and_then(|songs| songs.first()) {
                            if payload.title.trim().is_empty() {
                                if let Some(title) = song["name"].as_str().or(song["title"].as_str()) {
                                    payload.title = title.to_string();
                                }
                            }
                            if payload.artist.trim().is_empty() {
                                if let Some(artist) = song["singer"]
                                    .as_array()
                                    .and_then(|singers| singers.first())
                                    .and_then(|singer| singer["name"].as_str())
                                {
                                    payload.artist = artist.to_string();
                                }
                            }
                        }
                    }
                }
            }
            "lrclib" => {
                if let Ok(v) = self
                    .http
                    .get(format!("https://lrclib.net/api/get/{}", payload.id))
                    .send()
                    .await
                {
                    if let Ok(v) = v.json::<Value>().await {
                        if payload.title.trim().is_empty() {
                            if let Some(title) = v["trackName"].as_str() {
                                payload.title = title.to_string();
                            }
                        }
                        if payload.artist.trim().is_empty() {
                            if let Some(artist) = v["artistName"].as_str() {
                                payload.artist = artist.to_string();
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }

    async fn netease_yrc(&self, id: &str) -> Result<Vec<LyricLine>> {
        let url = format!(
            "https://music.163.com/api/song/lyric/v1?id={id}&lv=-1&kv=-1&tv=-1&rv=-1&yv=-1"
        );
        let v: Value = self
            .http
            .get(url)
            .header(REFERER, "https://music.163.com/")
            .send()
            .await?
            .json()
            .await?;
        let yrc = v["yrc"]["lyric"].as_str().unwrap_or("");
        if looks_like_yrc(yrc) {
            Ok(parse_yrc(yrc))
        } else {
            Ok(vec![])
        }
    }

    async fn search_qq(&self, query: &str) -> Result<Vec<TrackHit>> {
        let url = format!(
            "https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&new_json=1&t=0&aggr=1&cr=1&p=1&n=8&w={}",
            urlencoding::encode(query)
        );
        let raw = self
            .http
            .get(url)
            .header(REFERER, "https://y.qq.com/")
            .send()
            .await?
            .text()
            .await?;
        let v = parse_jsonish(&raw)?;
        let mut hits = Vec::new();
        for song in v["data"]["song"]["list"]
            .as_array()
            .cloned()
            .unwrap_or_default()
        {
            let artist = song["singer"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x["name"].as_str())
                        .collect::<Vec<_>>()
                        .join(" / ")
                })
                .unwrap_or_default();
            let album_mid = song["album"]["mid"].as_str().unwrap_or("");
            let cover = if album_mid.is_empty() {
                None
            } else {
                Some(format!(
                    "https://y.qq.com/music/photo_new/T002R300x300M000{album_mid}.jpg"
                ))
            };
            hits.push(TrackHit {
                id: song["mid"].as_str().unwrap_or("").into(),
                source: "qq".into(),
                title: song["name"].as_str().or(song["title"].as_str()).unwrap_or("").into(),
                artist,
                album: song["album"]["name"].as_str().unwrap_or("").into(),
                duration_secs: song["interval"].as_f64(),
                cover_url: cover,
                preview_url: None,
                has_translation: true,
                album_id: if album_mid.is_empty() {
                    None
                } else {
                    Some(album_mid.to_string())
                },
                artist_id: song["singer"]
                    .as_array()
                    .and_then(|a| a.first())
                    .and_then(|a| a["mid"].as_str())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string()),
            });
        }
        Ok(hits)
    }

    async fn qq_lyrics(&self, hit: &TrackHit) -> Result<LyricsPayload> {
        if let Ok(payload) = self.qq_qrc_lyrics(hit).await {
            if !payload.lines.is_empty() {
                return Ok(payload);
            }
        }
        let url = format!(
            "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?format=json&nobase64=1&g_tk=5381&songmid={}",
            urlencoding::encode(&hit.id)
        );
        let raw = self
            .http
            .get(url)
            .header(REFERER, "https://y.qq.com/")
            .send()
            .await?
            .text()
            .await?;
        let v = parse_jsonish(&raw)?;
        let lrc = v["lyric"].as_str().unwrap_or("");
        let trans = v["trans"].as_str().unwrap_or("");
        let mut payload =
            payload_from_tracks(hit, lrc, trans, Some("QQ Music contributor translation"))?;
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    async fn qq_qrc_lyrics(&self, hit: &TrackHit) -> Result<LyricsPayload> {
        let body = serde_json::json!({
            "comm": { "ct": 24, "cv": 0 },
            "req_1": {
                "module": "music.musichallSong.PlayLyricInfo",
                "method": "GetPlayLyricInfo",
                "param": { "songMID": hit.id, "qrc": 1, "trans": 1, "roma": 0 }
            }
        });
        let v: Value = self
            .http
            .post("https://u.y.qq.com/cgi-bin/musicu.fcg")
            .header(REFERER, "https://y.qq.com/")
            .json(&body)
            .send()
            .await?
            .json()
            .await?;
        let data = &v["req_1"]["data"];
        let lyric_hex = data["lyric"].as_str().unwrap_or("");
        if lyric_hex.is_empty() {
            return Err(anyhow!("empty qrc"));
        }
        let xml = decrypt_qrc(lyric_hex)?;
        let qrc = qrc_lyric_content(&xml);
        let lines = if looks_like_qrc(&qrc) {
            parse_qrc(&qrc)
        } else if looks_like_lrc(&qrc) {
            merge_translation(&parse_lrc(&qrc), &[])
        } else {
            return Err(anyhow!("unreadable qrc"));
        };
        if lines.is_empty() {
            return Err(anyhow!("empty qrc lines"));
        }
        let trans = data["trans"]
            .as_str()
            .and_then(|raw| {
                if raw.is_empty() {
                    None
                } else if looks_like_lrc(raw) {
                    Some(raw.to_string())
                } else {
                    b64_decode(raw)
                        .ok()
                        .and_then(|bytes| String::from_utf8(bytes).ok())
                }
            })
            .unwrap_or_default();
        let translated = if trans.trim().is_empty() {
            lines
        } else {
            let original: Vec<(Option<u32>, String)> = lines
                .iter()
                .map(|line| (line.time_ms, line.original.clone()))
                .collect();
            let merged = merge_translation(&original, &parse_lrc(&trans));
            merged
                .into_iter()
                .zip(lines)
                .map(|(mut line, timed)| {
                    line.words = timed.words;
                    line
                })
                .collect()
        };
        let mut payload = payload_from_tracks(hit, &qrc_as_lrc(&translated), &trans, Some("QQ Music contributor translation"))?;
        payload.lines = translated;
        payload.word_synced = word_line_count(&payload.lines) > 0;
        payload.synced = payload.lines.iter().any(|line| line.time_ms.is_some());
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    async fn search_lrclib(&self, query: &str) -> Result<Vec<TrackHit>> {
        let url = format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(query)
        );
        let v: Value = self.http.get(url).send().await?.json().await?;
        let mut hits = Vec::new();
        for item in v.as_array().cloned().unwrap_or_default() {
            hits.push(TrackHit {
                id: item["id"].as_i64().unwrap_or(0).to_string(),
                source: "lrclib".into(),
                title: item["trackName"].as_str().unwrap_or("").into(),
                artist: item["artistName"].as_str().unwrap_or("").into(),
                album: item["albumName"].as_str().unwrap_or("").into(),
                duration_secs: item["duration"].as_f64(),
                cover_url: None,
                preview_url: None,
                has_translation: false,
                album_id: None,
                artist_id: None,
            });
        }
        Ok(hits)
    }

    async fn lrclib_lyrics(&self, hit: &TrackHit) -> Result<LyricsPayload> {
        let url = format!("https://lrclib.net/api/get/{}", hit.id);
        let v: Value = self.http.get(url).send().await?.json().await?;
        let synced = v["syncedLyrics"].as_str().unwrap_or("");
        let plain = v["plainLyrics"].as_str().unwrap_or("");
        let body = if !synced.is_empty() { synced } else { plain };
        let mut payload = payload_from_tracks(hit, body, "", None)?;
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    async fn search_kugou(&self, query: &str) -> Result<Vec<TrackHit>> {
        let url = format!(
            "https://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword={}&page=1&pagesize=8",
            urlencoding::encode(query)
        );
        let v: Value = self.http.get(url).send().await?.json().await.unwrap_or(Value::Null);
        let mut hits = Vec::new();
        for song in v["data"]["info"].as_array().cloned().unwrap_or_default() {
            hits.push(TrackHit {
                id: song["hash"].as_str().unwrap_or("").into(),
                source: "kugou".into(),
                title: song["songname"].as_str().unwrap_or("").into(),
                artist: song["singername"].as_str().unwrap_or("").into(),
                album: song["album_name"].as_str().unwrap_or("").into(),
                duration_secs: song["duration"].as_f64(),
                cover_url: None,
                preview_url: None,
                has_translation: false,
                album_id: song["album_id"]
                    .as_str()
                    .map(|s| s.to_string())
                    .or_else(|| song["album_id"].as_i64().map(|id| id.to_string()))
                    .filter(|s| !s.is_empty() && s != "0"),
                artist_id: song["singerid"]
                    .as_i64()
                    .or_else(|| song["singer_id"].as_i64())
                    .map(|id| id.to_string()),
            });
        }
        Ok(hits)
    }

    async fn kugou_lyrics(&self, hit: &TrackHit) -> Result<LyricsPayload> {
        let keyword = format!("{} {}", hit.artist, hit.title);
        let duration_ms = hit.duration_secs.map(|s| (s * 1000.0) as i64).unwrap_or(0);
        let search = format!(
            "https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword={}&duration={}&hash={}",
            urlencoding::encode(&keyword),
            duration_ms,
            urlencoding::encode(&hit.id)
        );
        let v: Value = self.http.get(search).send().await?.json().await?;
        let cand = v["candidates"]
            .as_array()
            .and_then(|a| a.first())
            .context("kugou candidate")?;
        let id = cand["id"].as_str().or_else(|| cand["id"].as_i64().map(|_| "")).unwrap_or("");
        let id_owned = if id.is_empty() {
            cand["id"].to_string().trim_matches('"').to_string()
        } else {
            id.to_string()
        };
        let key = cand["accesskey"].as_str().unwrap_or("");
        if let Ok(payload) = self.kugou_krc_lyrics(hit, &id_owned, key).await {
            if !payload.lines.is_empty() {
                return Ok(payload);
            }
        }
        let dl = format!(
            "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=lrc&charset=utf8",
            urlencoding::encode(&id_owned),
            urlencoding::encode(key)
        );
        let body: Value = self.http.get(dl).send().await?.json().await?;
        let content_b64 = body["content"].as_str().unwrap_or("");
        let decoded = b64_decode(content_b64).unwrap_or_default();
        let lrc = String::from_utf8_lossy(&decoded);
        let mut payload = payload_from_tracks(hit, &lrc, "", None)?;
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    async fn kugou_krc_lyrics(&self, hit: &TrackHit, id: &str, key: &str) -> Result<LyricsPayload> {
        let dl = format!(
            "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=krc&charset=utf8",
            urlencoding::encode(id),
            urlencoding::encode(key)
        );
        let body: Value = self.http.get(dl).send().await?.json().await?;
        let content_b64 = body["content"].as_str().unwrap_or("");
        let decoded = b64_decode(content_b64)?;
        let krc = decrypt_krc(&decoded)?;
        let lines = parse_krc(&krc);
        if lines.is_empty() {
            return Err(anyhow!("empty krc"));
        }
        let mut payload = payload_from_tracks(hit, &qrc_as_lrc(&lines), "", None)?;
        payload.lines = lines;
        payload.word_synced = word_line_count(&payload.lines) > 0;
        payload.synced = payload.lines.iter().any(|line| line.time_ms.is_some());
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    async fn enrich_word_timing(&self, hit: &TrackHit, payload: &mut LyricsPayload) {
        if payload.word_synced {
            return;
        }
        if let Ok(Some((timed, translation_lang))) = self.amll_lyrics(hit).await {
            apply_timed_lines(payload, &timed);
            if payload.translation_kind != "human" {
                if let Some(lang) = translation_lang {
                    let with_tr = overlay_translation(&payload.lines, &timed);
                    if with_tr.iter().any(|line| line.translation.is_some()) {
                        payload.lines = with_tr;
                        payload.translation_kind = "human".into();
                        payload.translator = Some("AMLL contributor translation".into());
                        payload.translation_language = Some(normalize_lang(&lang));
                    }
                }
            }
        }
        payload.word_synced = word_line_count(&payload.lines) > 0;
        payload.synced = payload.lines.iter().any(|line| line.time_ms.is_some());
    }

    async fn amll_lyrics(&self, hit: &TrackHit) -> Result<Option<(Vec<LyricLine>, Option<String>)>> {
        let mut url = None;
        match hit.source.as_str() {
            "netease" if !hit.id.is_empty() => {
                url = Some(format!(
                    "https://api.amll.dev/api/v1/lyrics/get?ncmMusicId={}",
                    urlencoding::encode(&hit.id)
                ));
            }
            "qq" if !hit.id.is_empty() => {
                url = Some(format!(
                    "https://api.amll.dev/api/v1/lyrics/get?qqMusicId={}",
                    urlencoding::encode(&hit.id)
                ));
            }
            _ => {}
        }
        if url.is_none() && !hit.title.is_empty() {
            if let Some(id) = self.amll_search_id(&hit.title, &hit.artist).await? {
                url = Some(format!("https://api.amll.dev/api/v1/lyrics/get?id={id}"));
            }
        }
        let Some(url) = url else {
            return Ok(None);
        };
        let v: Value = self.http.get(url).send().await?.json().await?;
        if v["status"].as_i64() != Some(200) {
            return Ok(None);
        }
        let lyrics = v["data"]["lyrics"].as_str().unwrap_or("");
        if lyrics.is_empty() {
            return Ok(None);
        }
        let lines = parse_ttml(lyrics);
        if word_line_count(&lines) == 0 {
            return Ok(None);
        }
        Ok(Some((lines, ttml_translation_language(lyrics))))
    }

    async fn amll_search_id(&self, title: &str, artist: &str) -> Result<Option<i64>> {
        let mut url = format!(
            "https://api.amll.dev/api/v1/lyrics/search?musicName={}",
            urlencoding::encode(title)
        );
        if !artist.trim().is_empty() {
            url.push_str("&artistName=");
            url.push_str(&urlencoding::encode(artist));
        }
        let v: Value = self.http.get(url).send().await?.json().await?;
        let items = v["data"]["items"].as_array().cloned().unwrap_or_default();
        if let Some(id) = items.first().and_then(|item| item["id"].as_i64()) {
            return Ok(Some(id));
        }
        if artist.trim().is_empty() {
            return Ok(None);
        }
        let fallback = format!(
            "https://api.amll.dev/api/v1/lyrics/search?musicName={}",
            urlencoding::encode(title)
        );
        let v: Value = self.http.get(fallback).send().await?.json().await?;
        Ok(v["data"]["items"]
            .as_array()
            .and_then(|items| items.first())
            .and_then(|item| item["id"].as_i64()))
    }
}

fn payload_from_tracks(
    hit: &TrackHit,
    original: &str,
    translation: &str,
    translator: Option<&str>,
) -> Result<LyricsPayload> {
    if original.trim().is_empty() {
        return Err(anyhow!("empty lyrics"));
    }
    let orig_lines = if looks_like_lrc(original) {
        parse_lrc(original)
    } else {
        original
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !crate::lrc::is_credit_line(l))
            .map(|l| (None, l.to_string()))
            .collect()
    };
    let trans_lines = if translation.trim().is_empty() {
        vec![]
    } else if looks_like_lrc(translation) {
        parse_lrc(translation)
    } else {
        translation
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !crate::lrc::is_credit_line(l))
            .map(|l| (None, l.to_string()))
            .collect()
    };
    let lines = merge_translation(&orig_lines, &trans_lines);
    let joined_tr: String = lines
        .iter()
        .filter_map(|l| l.translation.clone())
        .collect::<Vec<_>>()
        .join("\n");
    let has_human = !joined_tr.trim().is_empty();
    Ok(LyricsPayload {
        id: hit.id.clone(),
        source: hit.source.clone(),
        title: hit.title.clone(),
        artist: hit.artist.clone(),
        album: hit.album.clone(),
        duration_secs: hit.duration_secs,
        cover_url: hit.cover_url.clone(),
        preview_url: hit.preview_url.clone(),
        translator: if has_human {
            translator.map(|s| s.to_string())
        } else {
            None
        },
        translation_language: if has_human {
            Some(translation_language(&joined_tr).to_string())
        } else {
            None
        },
        translation_kind: if has_human { "human".into() } else { "none".into() },
        synced: lines.iter().any(|l| l.time_ms.is_some()),
        word_synced: false,
        lines,
        sample: false,
        album_id: hit.album_id.clone(),
        artist_id: hit.artist_id.clone(),
    })
}

fn apply_timed_lines(payload: &mut LyricsPayload, timed: &[LyricLine]) {
    if word_line_count(timed) == 0 {
        return;
    }
    let attached = attach_words(&mut payload.lines, timed);
    if attached * 2 < payload.lines.len().max(1) && timed.len() >= 4 {
        payload.lines = overlay_translation(timed, &payload.lines);
        if payload.translation_kind != "human"
            && payload.lines.iter().any(|line| line.translation.is_some())
        {
            payload.translation_kind = "human".into();
        }
    }
    payload.word_synced = word_line_count(&payload.lines) > 0;
}

fn payload_rank(payload: &LyricsPayload) -> (bool, bool, bool) {
    (
        payload.translation_kind == "human",
        is_native_human(payload),
        payload.word_synced,
    )
}

fn qrc_as_lrc(lines: &[LyricLine]) -> String {
    lines
        .iter()
        .map(|line| {
            let time = line.time_ms.unwrap_or(0);
            format!(
                "[{:02}:{:02}.{:03}]{}",
                time / 60_000,
                (time / 1000) % 60,
                time % 1000,
                line.original
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn is_native_human(payload: &LyricsPayload) -> bool {
    payload.translation_kind == "human"
        && payload.translator.as_deref() != Some("AMLL contributor translation")
}

fn normalize_lang(lang: &str) -> String {
    let lower = lang.to_ascii_lowercase();
    if lower.starts_with("zh") {
        "zh".into()
    } else if lower.starts_with("ja") {
        "ja".into()
    } else if lower.starts_with("ko") {
        "ko".into()
    } else if lower.starts_with("en") {
        "en".into()
    } else {
        lang.to_string()
    }
}

pub(crate) fn parse_jsonish(raw: &str) -> Result<Value> {
    let i = raw.find('{').ok_or_else(|| anyhow!("no json object"))?;
    let j = raw.rfind('}').ok_or_else(|| anyhow!("no json end"))?;
    Ok(serde_json::from_str(&raw[i..=j])?)
}

fn b64_decode(input: &str) -> Result<Vec<u8>> {
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    let mut out = Vec::new();
    for chunk in clean.chunks(4) {
        let mut buf = [0u8; 4];
        let mut n = 0;
        for (i, b) in chunk.iter().enumerate() {
            if *b == b'=' {
                break;
            }
            buf[i] = val(*b).ok_or_else(|| anyhow!("bad base64"))?;
            n += 1;
        }
        if n >= 2 {
            out.push((buf[0] << 2) | (buf[1] >> 4));
        }
        if n >= 3 {
            out.push((buf[1] << 4) | (buf[2] >> 2));
        }
        if n >= 4 {
            out.push((buf[2] << 6) | buf[3]);
        }
    }
    Ok(out)
}

fn score_hit(hit: &TrackHit, title: &str, artist: &str, duration: Option<f64>) -> i32 {
    let mut score = 0;
    if hit.title.eq_ignore_ascii_case(title) {
        score += 50;
    } else if hit.title.to_lowercase().contains(&title.to_lowercase()) {
        score += 20;
    }
    if hit.artist.to_lowercase().contains(&artist.to_lowercase()) {
        score += 30;
    }
    if let (Some(a), Some(b)) = (hit.duration_secs, duration) {
        if (a - b).abs() <= 2.0 {
            score += 20;
        }
    }
    if hit.has_translation {
        score += 15;
    }
    match hit.source.as_str() {
        "netease" | "qq" => score += 8,
        "lrclib" => score += 4,
        _ => {}
    }
    score
}

fn attach_itunes_media(hits: &mut [TrackHit], itunes: &[TrackHit]) {
    for hit in hits.iter_mut() {
        if hit.cover_url.is_some() && hit.preview_url.is_some() {
            continue;
        }
        let Some(media) = itunes.iter().max_by_key(|item| {
            let mut score = 0;
            if item.title.eq_ignore_ascii_case(&hit.title) {
                score += 50;
            } else if item
                .title
                .to_lowercase()
                .contains(&hit.title.to_lowercase())
            {
                score += 20;
            }
            if item
                .artist
                .to_lowercase()
                .contains(&hit.artist.to_lowercase())
                || hit
                    .artist
                    .to_lowercase()
                    .contains(&item.artist.to_lowercase())
            {
                score += 30;
            }
            score
        }) else {
            continue;
        };
        if score_hit(media, &hit.title, &hit.artist, hit.duration_secs) < 40 {
            continue;
        }
        if hit.cover_url.is_none() {
            hit.cover_url = media.cover_url.clone();
        }
        if hit.preview_url.is_none() {
            hit.preview_url = media.preview_url.clone();
        }
    }
}

fn dedupe(hits: Vec<TrackHit>) -> Vec<TrackHit> {
    let mut out = Vec::new();
    for hit in hits {
        if hit.title.is_empty() {
            continue;
        }
        let key = format!(
            "{}|{}|{}",
            hit.source,
            hit.title.to_lowercase(),
            hit.artist.to_lowercase()
        );
        if out.iter().any(|h: &TrackHit| {
            format!(
                "{}|{}|{}",
                h.source,
                h.title.to_lowercase(),
                h.artist.to_lowercase()
            ) == key
        }) {
            continue;
        }
        out.push(hit);
    }
    out
}

fn rank_hits(hits: &mut [TrackHit], query: &str) {
    let q = query.to_lowercase();
    let tokens: Vec<String> = q
        .split_whitespace()
        .filter(|token| token.chars().count() > 1)
        .map(|token| token.to_string())
        .collect();
    hits.sort_by(|a, b| hit_rank(b, &q, &tokens).cmp(&hit_rank(a, &q, &tokens)));
}

fn hit_rank(hit: &TrackHit, query: &str, tokens: &[String]) -> i32 {
    let title = hit.title.to_lowercase();
    let artist = hit.artist.to_lowercase();
    let mut score = 0;
    let mut artist_hits = 0;
    let mut title_hits = 0;
    let words: Vec<&str> = query.split_whitespace().collect();
    for len in (1..=words.len()).rev() {
        let mut found = false;
        for window in words.windows(len) {
            let phrase = window.join(" ");
            if token_in(&title, &phrase) {
                score += 18 * len as i32;
                found = true;
                break;
            }
        }
        if found {
            break;
        }
    }
    for len in (1..=words.len()).rev() {
        let mut found = false;
        for window in words.windows(len) {
            let phrase = window.join(" ");
            if token_in(&artist, &phrase) {
                score += 16 * len as i32;
                found = true;
                break;
            }
        }
        if found {
            break;
        }
    }
    for token in tokens {
        if title == *token {
            score += 28;
        } else if token_in(&title, token) {
            title_hits += 1;
            score += 14;
        }
        if token_in(&artist, token) {
            artist_hits += 1;
            score += 32;
        }
    }
    if tokens.len() > 1 && artist_hits == 0 {
        score -= 48;
    }
    if title.contains('/') || title.contains('／') || title.contains(" - ") {
        score -= 22;
    }
    if artist.contains('/') || artist.contains('／') || artist.contains(" - ") {
        score -= 28;
    }
    if title.chars().count() > 2 && artist.contains(&title) {
        score -= 36;
    }
    if artist.chars().count() > 2 && title.contains(&artist) {
        score -= 24;
    }
    if title.contains('「') || title.contains('」') || title.to_lowercase().contains("mv") {
        score -= 20;
    }
    if let Some(duration) = hit.duration_secs {
        if duration < 90.0 {
            score -= 30;
        }
    }
    if title == query {
        score += 8;
    }
    for bad in [
        "karaoke",
        "cover",
        "instrumental",
        "lofi",
        "made popular",
        "medley",
        "remix",
        "nightcore",
        "8d",
        "live",
        "ピアノ",
        "钢琴",
        "翻自",
    ] {
        if title.contains(bad) && !query.contains(bad) {
            score -= 36;
        }
    }
    if hit.has_translation {
        score += 4;
    }
    let _ = title_hits;
    score
}

fn token_in(hay: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    if needle.chars().any(|ch| !ch.is_ascii()) {
        return hay.contains(needle);
    }
    hay.split(|ch: char| !ch.is_ascii_alphanumeric())
        .any(|word| word == needle)
        || needle.contains(' ') && hay.contains(needle)
}
