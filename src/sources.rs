use crate::lrc::{
    attach_words, carry_translations, drop_title_line, has_word_timing, last_sung_ms, looks_like_lrc, looks_like_qrc,
    looks_like_yrc, merge_translation, overlay_translation, parse_krc, parse_lrc, parse_qrc, parse_ttml,
    parse_yrc, text_agreement, text_similarity, translation_language, ttml_translation_language, word_coverage, word_line_count,
    LyricLine,
};
use crate::qrc::{decrypt_krc, decrypt_qrc, qrc_lyric_content};
use anyhow::{anyhow, Context, Result};
use reqwest::header::{HeaderMap, HeaderValue, REFERER, USER_AGENT};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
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

/// How a song is written in the store of the country it comes from.
#[derive(Debug, Clone, PartialEq)]
struct Origin {
    title: String,
    artist: String,
    album: String,
}

/// How many songs of each library to open. Every library gets a look, so one with many near-identical
/// entries cannot crowd out another that has word timing.
const PER_SOURCE: usize = 3;
const SINGLE_SOURCE: usize = 6;

#[derive(Clone)]
pub struct Client {
    http: reqwest::Client,
    origins: Arc<Mutex<HashMap<String, Vec<Origin>>>>,
}

impl Client {
    pub fn new() -> Result<Self> {
        let mut headers = HeaderMap::new();
        headers.insert(USER_AGENT, HeaderValue::from_static(UA));
        let http = reqwest::Client::builder()
            .default_headers(headers)
            .timeout(Duration::from_secs(12))
            .build()?;
        Ok(Self {
            http,
            origins: Arc::default(),
        })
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
        if hit.source == "itunes" {
            // The store has no lyrics, so look the song up in the libraries that do.
            return self.resolve_title_artist(&hit.title, &hit.artist, hit.duration_secs).await;
        }
        self.library_lyrics(hit).await
    }

    async fn library_lyrics(&self, hit: &TrackHit) -> Result<LyricsPayload> {
        match hit.source.as_str() {
            "netease" => self.netease_lyrics(hit).await,
            "qq" => self.qq_lyrics(hit).await,
            "kugou" => self.kugou_lyrics(hit).await,
            "lrclib" => self.lrclib_lyrics(hit).await,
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
        self.resolve_title_artist_from(title, artist, "", duration, None, None)
            .await
    }

    pub async fn resolve_title_artist_from(
        &self,
        title: &str,
        artist: &str,
        album: &str,
        duration: Option<f64>,
        source: Option<&str>,
        lang: Option<&str>,
    ) -> Result<LyricsPayload> {
        match self
            .resolve_title_artist_once(title, artist, album, duration, source, lang)
            .await
        {
            Ok(payload) => Ok(payload),
            Err(err) if source.is_some() => self
                .resolve_title_artist_once(title, artist, album, duration, None, lang)
                .await
                .or(Err(err)),
            Err(err) => Err(err),
        }
    }

    async fn resolve_title_artist_once(
        &self,
        title: &str,
        artist: &str,
        album: &str,
        duration: Option<f64>,
        source: Option<&str>,
        lang: Option<&str>,
    ) -> Result<LyricsPayload> {
        if let Some(other) = source {
            if !matches!(other, "netease" | "qq" | "kugou" | "lrclib") {
                return Err(anyhow!("unknown source {other}"));
            }
        }
        let query = crate::lyric_match::SongQuery {
            title,
            artist,
            album,
            duration_secs: duration,
        };
        let mut hits = self
            .search_lyric_sources(source, &crate::lyric_match::search_queries(title, artist, album))
            .await;
        if source.is_none() || source == Some("lrclib") {
            if let Some(exact) = self.lrclib_exact(title, artist, album, duration).await {
                hits.retain(|hit| !(hit.source == "lrclib" && hit.id == exact.id));
                hits.insert(0, exact);
            }
        }
        let origins = self.origins(title, artist, album, duration).await;
        let mut aliases = discovered_title_aliases(query, &hits);
        for origin in &origins {
            if !aliases.iter().any(|seen| seen == &origin.title) {
                aliases.push(origin.title.clone());
            }
        }
        let mut extra: Vec<String> = Vec::new();
        for (alias, name) in origins
            .iter()
            .map(|origin| (origin.title.as_str(), origin.artist.as_str()))
            .chain(aliases.iter().map(|alias| (alias.as_str(), artist)))
        {
            let text = format!("{alias} {name}");
            if !extra.contains(&text) {
                extra.push(text);
            }
        }
        if !extra.is_empty() {
            hits.extend(self.search_lyric_sources(source, &extra).await);
        }
        hits.retain(|hit| hit.source != "itunes" && !hit.title.is_empty());
        dedupe_hits_by_id(&mut hits);

        // The song as it is playing, then as its home store writes it. A hit may match either.
        let mut queries = vec![query];
        queries.extend(origins.iter().map(|origin| crate::lyric_match::SongQuery {
            title: &origin.title,
            artist: &origin.artist,
            album: &origin.album,
            duration_secs: duration,
        }));
        let siblings: Vec<(String, String, Option<f64>)> = hits
            .iter()
            .map(|hit| (hit.artist.clone(), hit.album.clone(), hit.duration_secs))
            .collect();
        let mut ranked: Vec<(i32, i32, TrackHit)> = hits
            .iter()
            .filter_map(|hit| {
                let candidate = candidate_from_hit(hit);
                queries
                    .iter()
                    .filter(|query| hit_matches_query(**query, hit, &siblings, &aliases))
                    .map(|query| {
                        (
                            crate::lyric_match::identity_band_with_aliases(*query, candidate, &aliases),
                            crate::lyric_match::score_candidate_with_aliases(*query, candidate, &aliases),
                        )
                    })
                    .max()
                    .map(|(band, score)| (band, score, hit.clone()))
            })
            .collect();
        ranked.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));

        let limit = if source.is_some() { SINGLE_SOURCE } else { PER_SOURCE };
        let mut handles = Vec::new();
        for (band, identity, hit) in top_per_source(ranked, limit) {
            let client = self.clone();
            handles.push(tokio::spawn(async move {
                let mut payload = client.library_lyrics(&hit).await.ok()?;
                drop_title_line(&mut payload.lines, &hit.title);
                (!payload.lines.is_empty()).then(|| Contender {
                    band,
                    identity,
                    same_timeline: crate::lyric_match::same_timeline(
                        duration,
                        payload.duration_secs.or(hit.duration_secs),
                    ),
                    fit: crate::lyric_match::lyric_duration_points(duration, last_sung_secs(&payload)),
                    payload,
                })
            }));
        }
        let mut contenders = Vec::new();
        for handle in handles {
            if let Ok(Some(contender)) = handle.await {
                contenders.push(contender);
            }
        }
        pick_contender(contenders, lang).ok_or_else(|| anyhow!("no lyrics found"))
    }

    async fn search_lyric_sources(&self, source: Option<&str>, queries: &[String]) -> Vec<TrackHit> {
        let mut handles = Vec::new();
        for query in queries {
            let client = self.clone();
            let query = query.clone();
            let source = source.map(str::to_string);
            handles.push(tokio::spawn(async move {
                client.search_one_query(source.as_deref(), &query).await
            }));
        }
        let mut hits = Vec::new();
        for handle in handles {
            if let Ok(found) = handle.await {
                hits.extend(found);
            }
        }
        hits
    }

    async fn search_one_query(&self, source: Option<&str>, query: &str) -> Vec<TrackHit> {
        match source {
            Some("netease") => self.search_netease(query).await.unwrap_or_default(),
            Some("qq") => self.search_qq(query).await.unwrap_or_default(),
            Some("kugou") => self.search_kugou(query).await.unwrap_or_default(),
            Some("lrclib") => self.search_lrclib(query).await.unwrap_or_default(),
            Some(_) => Vec::new(),
            None => {
                let (netease, qq, kugou, lrclib) = tokio::join!(
                    self.search_netease(query),
                    self.search_qq(query),
                    self.search_kugou(query),
                    self.search_lrclib(query),
                );
                let mut hits = Vec::new();
                hits.extend(netease.unwrap_or_default());
                hits.extend(qq.unwrap_or_default());
                hits.extend(kugou.unwrap_or_default());
                hits.extend(lrclib.unwrap_or_default());
                hits
            }
        }
    }

    pub async fn source_timings(
        &self,
        title: &str,
        artist: &str,
        album: &str,
        duration: Option<f64>,
    ) -> Vec<SourceTiming> {
        // Remembered, so the four lookups below do not each ask the stores again.
        self.origins(title, artist, album, duration).await;
        let (netease, qq, kugou, lrclib) = tokio::join!(
            self.resolve_title_artist_once(title, artist, album, duration, Some("netease"), None),
            self.resolve_title_artist_once(title, artist, album, duration, Some("qq"), None),
            self.resolve_title_artist_once(title, artist, album, duration, Some("kugou"), None),
            self.resolve_title_artist_once(title, artist, album, duration, Some("lrclib"), None),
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

    async fn origins(&self, title: &str, artist: &str, album: &str, duration: Option<f64>) -> Vec<Origin> {
        if !crate::lyric_match::latin_title(title) || artist.trim().is_empty() {
            return Vec::new();
        }
        let key = format!("{title}\n{artist}\n{album}\n{}", duration.unwrap_or(0.0).round());
        if let Some(known) = self.origins.lock().ok().and_then(|seen| seen.get(&key).cloned()) {
            return known;
        }
        let query = format!("{title} {artist}");
        let (home, jp, kr, cn) = tokio::join!(
            self.search_itunes(&query),
            self.search_itunes_in(&query, Some("jp")),
            self.search_itunes_in(&query, Some("kr")),
            self.search_itunes_in(&query, Some("cn")),
        );
        let answered = home.is_ok() && jp.is_ok() && kr.is_ok() && cn.is_ok();
        let song = crate::lyric_match::SongQuery {
            title,
            artist,
            album,
            duration_secs: duration,
        };
        let abroad: Vec<TrackHit> = [jp, kr, cn].into_iter().flat_map(|hits| hits.unwrap_or_default()).collect();
        let found = pick_origins(song, &home.unwrap_or_default(), &abroad);
        // A store that did not answer may next time, so only a full answer is remembered.
        if answered {
            if let Ok(mut seen) = self.origins.lock() {
                if seen.len() > 500 {
                    seen.clear();
                }
                seen.insert(key, found.clone());
            }
        }
        found
    }

    async fn search_itunes(&self, query: &str) -> Result<Vec<TrackHit>> {
        self.search_itunes_in(query, None).await
    }

    async fn search_itunes_in(&self, query: &str, country: Option<&str>) -> Result<Vec<TrackHit>> {
        let mut url = format!(
            "https://itunes.apple.com/search?term={}&entity=song&limit=8",
            urlencoding::encode(query)
        );
        if let Some(country) = country {
            url.push_str("&country=");
            url.push_str(country);
        }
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
            "https://music.163.com/api/search/get?s={}&type=1&limit=30",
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
        let translator = v["transUser"]["nickname"]
            .as_str()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or("NetEase contributor translation");
        let mut payload = payload_from_tracks(hit, lrc, tlyric, Some(translator))?;
        if let Ok(yrc) = self.netease_yrc(&hit.id).await {
            apply_timed_lines(&mut payload, &yrc, true);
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
            "https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&new_json=1&t=0&aggr=1&cr=1&p=1&n=20&w={}",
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
            .filter(|text| !translation_is_machine(text))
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
        payload.word_synced = has_word_timing(&payload.lines);
        payload.synced = payload.lines.iter().any(|line| line.time_ms.is_some());
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    async fn lrclib_exact(
        &self,
        title: &str,
        artist: &str,
        album: &str,
        duration: Option<f64>,
    ) -> Option<TrackHit> {
        if title.trim().is_empty() || artist.trim().is_empty() {
            return None;
        }
        let mut params = vec![
            format!("track_name={}", urlencoding::encode(title)),
            format!("artist_name={}", urlencoding::encode(artist)),
        ];
        if !album.trim().is_empty() {
            params.push(format!("album_name={}", urlencoding::encode(album)));
        }
        if let Some(duration) = duration.filter(|secs| *secs > 0.0) {
            params.push(format!("duration={}", duration.round() as i64));
        }
        let url = format!("https://lrclib.net/api/get?{}", params.join("&"));
        let v: Value = self.http.get(url).send().await.ok()?.json().await.ok()?;
        let id = v["id"].as_i64()?;
        Some(TrackHit {
            id: id.to_string(),
            source: "lrclib".into(),
            title: v["trackName"].as_str().unwrap_or(title).into(),
            artist: v["artistName"].as_str().unwrap_or(artist).into(),
            album: v["albumName"].as_str().unwrap_or(album).into(),
            duration_secs: v["duration"].as_f64().or(duration),
            cover_url: None,
            preview_url: None,
            has_translation: false,
            album_id: None,
            artist_id: None,
        })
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
            // mobilecdn.kugou.com has the same API, but its certificate is for another host.
            "https://mobiles.kugou.com/api/v3/search/song?format=json&keyword={}&page=1&pagesize=16",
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
        let found = v["candidates"].as_array().cloned().unwrap_or_default();
        // The hash finds the recording, but some entries under it are mislabeled uploads.
        let named: Vec<&Value> = found
            .iter()
            .filter(|cand| {
                let song = cand["song"].as_str().unwrap_or("");
                crate::lyric_match::same_title(song, &hit.title)
            })
            .collect();
        let choices: Vec<&Value> = if named.is_empty() { found.iter().collect() } else { named };
        let cand = *choices.first().context("kugou candidate")?;
        for choice in choices.iter().take(2) {
            let (id, key) = kugou_candidate_key(choice);
            if let Ok(payload) = self.kugou_krc_lyrics(hit, &id, &key).await {
                if payload.word_synced {
                    return Ok(payload);
                }
            }
        }
        let (id_owned, key) = kugou_candidate_key(cand);
        let dl = format!(
            "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=lrc&charset=utf8",
            urlencoding::encode(&id_owned),
            urlencoding::encode(&key)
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
        payload.word_synced = has_word_timing(&payload.lines);
        payload.synced = payload.lines.iter().any(|line| line.time_ms.is_some());
        self.enrich_word_timing(hit, &mut payload).await;
        Ok(payload)
    }

    async fn enrich_word_timing(&self, hit: &TrackHit, payload: &mut LyricsPayload) {
        if payload.word_synced {
            return;
        }
        if let Ok(Some((timed, translation_lang, by_id))) = self.amll_lyrics(hit).await {
            if !apply_timed_lines(payload, &timed, by_id) {
                return;
            }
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
        payload.word_synced = has_word_timing(&payload.lines);
        payload.synced = payload.lines.iter().any(|line| line.time_ms.is_some());
    }

    async fn amll_lyrics(&self, hit: &TrackHit) -> Result<Option<(Vec<LyricLine>, Option<String>, bool)>> {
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
        let by_id = url.is_some();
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
        Ok(Some((lines, ttml_translation_language(lyrics), by_id)))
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
        let names = |value: &Value| -> Vec<String> {
            value
                .as_array()
                .map(|all| all.iter().filter_map(|name| name.as_str()).map(str::to_string).collect())
                .unwrap_or_default()
        };
        Ok(v["data"]["items"].as_array().and_then(|items| {
            items.iter().find_map(|item| {
                let artists = names(&item["artistNames"]).join(" / ");
                names(&item["musicNames"])
                    .iter()
                    .any(|name| crate::lyric_match::same_title_and_artist(title, artist, name, &artists))
                    .then(|| item["id"].as_i64())
                    .flatten()
            })
        }))
    }
}

fn kugou_candidate_key(cand: &Value) -> (String, String) {
    let id = match &cand["id"] {
        Value::String(id) => id.clone(),
        other => other.to_string(),
    };
    (id, cand["accesskey"].as_str().unwrap_or("").to_string())
}

/// The home-store spelling of a romanized song. A foreign store entry counts when it is the same
/// catalog track as a match in the home store, or when its artist and duration match directly.
fn pick_origins(song: crate::lyric_match::SongQuery<'_>, home: &[TrackHit], abroad: &[TrackHit]) -> Vec<Origin> {
    use crate::lyric_match::{identity_band_with_aliases, origin_title_usable, same_timeline, uses_cjk};
    let same_track: Vec<&str> = home
        .iter()
        .filter(|hit| {
            identity_band_with_aliases(song, candidate_from_hit(hit), &[]) == 2
                && same_timeline(song.duration_secs, hit.duration_secs)
        })
        .map(|hit| hit.id.as_str())
        .collect();
    let mut ranked: Vec<(bool, f64, Origin)> = Vec::new();
    for hit in abroad {
        let same_id = same_track.contains(&hit.id.as_str()) && (uses_cjk(&hit.title) || uses_cjk(&hit.artist));
        if !same_id && !origin_title_usable(song, candidate_from_hit(hit)) {
            continue;
        }
        let origin = Origin {
            title: hit.title.trim().to_string(),
            artist: hit.artist.trim().to_string(),
            album: hit.album.trim().trim_end_matches(" - Single").to_string(),
        };
        if origin.title.is_empty() || ranked.iter().any(|(_, _, seen)| seen.title == origin.title && seen.artist == origin.artist) {
            continue;
        }
        let away = song
            .duration_secs
            .zip(hit.duration_secs)
            .map_or(99.0, |(left, right)| (left - right).abs());
        ranked.push((!same_id, away, origin));
    }
    ranked.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    ranked.into_iter().map(|(_, _, origin)| origin).take(2).collect()
}

/// Keeps the best matches of each library, in order.
fn top_per_source(ranked: Vec<(i32, i32, TrackHit)>, limit: usize) -> Vec<(i32, i32, TrackHit)> {
    let mut taken: HashMap<String, usize> = HashMap::new();
    ranked
        .into_iter()
        .filter(|(_, _, hit)| {
            let count = taken.entry(hit.source.clone()).or_default();
            *count += 1;
            *count <= limit
        })
        .collect()
}

fn translation_is_machine(text: &str) -> bool {
    let lower = text.to_lowercase();
    [
        "文曲大模型",
        "大模型提供",
        "机器翻译",
        "機器翻譯",
        "machine translation",
        "ai translation",
        "generated by ai",
    ]
    .iter()
    .any(|needle| text.contains(needle) || lower.contains(needle))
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
    let translation = if translation_is_machine(translation) {
        ""
    } else {
        translation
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

/// Adds word times to a song. `same_track` is true when both came from one catalog entry; otherwise
/// the text has to agree first. Returns whether they were used.
fn apply_timed_lines(payload: &mut LyricsPayload, timed: &[LyricLine], same_track: bool) -> bool {
    if !has_word_timing(timed) || !same_track && text_agreement(&payload.lines, timed) < 0.5 {
        return false;
    }
    let mut attached = payload.lines.clone();
    attach_words(&mut attached, timed);
    if word_coverage(&attached) >= 0.9 {
        payload.lines = attached;
    } else {
        // The two split their lines differently. Follow the timed one, so words are not left out,
        // unless that would lose translated lines.
        let count = |lines: &[LyricLine]| lines.iter().filter(|line| line.translation.is_some()).count();
        let rebased = carry_translations(timed, &payload.lines);
        payload.lines = if count(&rebased) * 10 >= count(&payload.lines) * 8 {
            rebased
        } else {
            attached
        };
    }
    payload.word_synced = has_word_timing(&payload.lines);
    payload.word_synced
}

/// A candidate with its lyrics, and what is known about how well it fits the playing song.
struct Contender {
    /// 2: title, artist, and duration agree. 1: a looser match.
    band: i32,
    identity: i32,
    same_timeline: bool,
    fit: i32,
    payload: LyricsPayload,
}

fn last_sung_secs(payload: &LyricsPayload) -> Option<f64> {
    last_sung_ms(&payload.lines).map(|ms| ms as f64 / 1000.0)
}

/// Song first, then whether its times suit this recording, then word timing, then translation.
fn rank_key(
    contender: &Contender,
    other_words: bool,
    ends_agree: bool,
    lang: Option<&str>,
) -> (i32, bool, bool, i32, bool, bool, bool, bool, i32, i32) {
    let payload = &contender.payload;
    let fit = if contender.fit <= -700 {
        0
    } else if contender.fit < 0 && !ends_agree {
        1
    } else {
        2
    };
    let in_lang = translation_matches_lang(payload, lang);
    (
        contender.band,
        !other_words,
        payload.synced,
        fit,
        contender.same_timeline,
        payload.word_synced,
        in_lang,
        in_lang && is_native_human(payload),
        contender.identity,
        contender.fit,
    )
}

fn pick_contender(contenders: Vec<Contender>, lang: Option<&str>) -> Option<LyricsPayload> {
    // A long outro makes complete lyrics look short. When a candidate that does fit ends at the same
    // place, the other one is complete too.
    const SAME_ENDING_SECS: f64 = 10.0;
    let endings: Vec<f64> = contenders
        .iter()
        .filter(|contender| contender.fit > 0)
        .filter_map(|contender| last_sung_secs(&contender.payload))
        .collect();
    let other_words = sings_other_words(&contenders);
    let mut best: Option<(bool, Contender)> = None;
    for (contender, other) in contenders.into_iter().zip(other_words) {
        let key = |one: &Contender, other: bool| {
            let ends_agree = last_sung_secs(&one.payload)
                .is_some_and(|end| endings.iter().any(|other| (end - other).abs() <= SAME_ENDING_SECS));
            rank_key(one, other, ends_agree, lang)
        };
        if best.as_ref().is_none_or(|(was, current)| key(&contender, other) > key(current, *was)) {
            best = Some((other, contender));
        }
    }
    best.map(|(_, contender)| contender.payload)
}

/// Marks lyrics that match no other library while two or more other libraries agree with each
/// other. That is a mislabeled upload, such as another language's cast filed under this title.
fn sings_other_words(contenders: &[Contender]) -> Vec<bool> {
    const SAME_WORDS: f64 = 0.4;
    const OTHER_WORDS: f64 = 0.15;
    let count = contenders.len();
    let mut alike = vec![vec![0.0; count]; count];
    for a in 0..count {
        for b in a + 1..count {
            let score = text_similarity(&contenders[a].payload.lines, &contenders[b].payload.lines);
            alike[a][b] = score;
            alike[b][a] = score;
        }
    }
    let source = |i: usize| contenders[i].payload.source.as_str();
    let trusted = |i: usize| contenders[i].band == 2;
    (0..count)
        .map(|i| {
            let backed = (0..count).any(|j| source(j) != source(i) && alike[i][j] >= SAME_WORDS);
            !backed
                && (0..count).any(|a| {
                    trusted(a)
                        && alike[i][a] < OTHER_WORDS
                        && source(a) != source(i)
                        && (0..count).any(|b| {
                            trusted(b)
                                && alike[i][b] < OTHER_WORDS
                                && source(b) != source(i)
                                && source(b) != source(a)
                                && alike[a][b] >= SAME_WORDS
                        })
                })
        })
        .collect()
}

fn translation_matches_lang(payload: &LyricsPayload, lang: Option<&str>) -> bool {
    if payload.translation_kind != "human" {
        return false;
    }
    let Some(want) = lang.map(str::trim).filter(|value| !value.is_empty()) else {
        return true;
    };
    payload
        .translation_language
        .as_deref()
        .is_some_and(|got| langs_match(got, want))
}

fn langs_match(got: &str, want: &str) -> bool {
    normalize_lang(got) == normalize_lang(want)
}

fn candidate_from_hit(hit: &TrackHit) -> crate::lyric_match::SongCandidate<'_> {
    crate::lyric_match::SongCandidate {
        title: &hit.title,
        artist: &hit.artist,
        album: &hit.album,
        duration_secs: hit.duration_secs,
    }
}

fn hit_matches_query(
    query: crate::lyric_match::SongQuery<'_>,
    hit: &TrackHit,
    siblings: &[(String, String, Option<f64>)],
    aliases: &[String],
) -> bool {
    let candidate = candidate_from_hit(hit);
    if crate::lyric_match::candidate_acceptable_with_aliases(query, candidate, aliases) {
        return true;
    }
    if !crate::lyric_match::recording_fallback_acceptable(query, candidate) {
        return false;
    }
    let sibling_secs: Vec<Option<f64>> = siblings
        .iter()
        .filter(|(artist, album, duration)| {
            artist == &hit.artist && album == &hit.album && *duration != hit.duration_secs
        })
        .map(|(_, _, duration)| *duration)
        .collect();
    crate::lyric_match::duration_unique_enough(query.duration_secs, hit.duration_secs, &sibling_secs)
}

fn discovered_title_aliases(query: crate::lyric_match::SongQuery<'_>, hits: &[TrackHit]) -> Vec<String> {
    let query_aliases = crate::lyric_match::title_aliases(query.title);
    let mut out = Vec::new();
    for hit in hits {
        let related = crate::lyric_match::title_aliases(&hit.title)
            .iter()
            .any(|alias| query_aliases.iter().any(|known| known == alias));
        if !related && !crate::lyric_match::candidate_acceptable(query, candidate_from_hit(hit)) {
            continue;
        }
        for alias in crate::lyric_match::title_aliases(&hit.title) {
            // "Song Slowed" adds nothing to "Song"; only another name for it is worth a search.
            if query_aliases.iter().any(|known| alias.contains(known.as_str())) {
                continue;
            }
            if !out.iter().any(|seen| seen == &alias) {
                out.push(alias);
            }
        }
    }
    out.truncate(4);
    out
}

fn dedupe_hits_by_id(hits: &mut Vec<TrackHit>) {
    let mut seen = Vec::new();
    hits.retain(|hit| {
        let key = format!("{}:{}", hit.source, hit.id);
        if seen.iter().any(|item| item == &key) {
            false
        } else {
            seen.push(key);
            true
        }
    });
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
    crate::lyric_match::score_candidate(
        crate::lyric_match::SongQuery {
            title,
            artist,
            album: "",
            duration_secs: duration,
        },
        candidate_from_hit(hit),
    )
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lrc::LyricLine;

    fn payload(word_synced: bool, translation_language: Option<&str>) -> LyricsPayload {
        LyricsPayload {
            id: "id".into(),
            source: "qq".into(),
            title: "Song".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            duration_secs: Some(180.0),
            cover_url: None,
            preview_url: None,
            translator: translation_language.map(|_| "Contributor".into()),
            translation_language: translation_language.map(str::to_string),
            translation_kind: if translation_language.is_some() {
                "human".into()
            } else {
                "none".into()
            },
            synced: true,
            word_synced,
            lines: vec![LyricLine {
                time_ms: Some(0),
                original: "line".into(),
                translation: translation_language.map(|_| "translated".into()),
                words: vec![],
            }],
            sample: false,
            album_id: None,
            artist_id: None,
        }
    }

    fn contender(word_synced: bool, translation_language: Option<&str>) -> Contender {
        Contender {
            band: 2,
            identity: 200,
            same_timeline: true,
            fit: 200,
            payload: payload(word_synced, translation_language),
        }
    }

    fn picks_words(contenders: Vec<Contender>) -> bool {
        pick_contender(contenders, Some("en")).unwrap().word_synced
    }

    fn hit(source: &str, id: &str, title: &str, artist: &str, secs: f64) -> TrackHit {
        TrackHit {
            id: id.into(),
            source: source.into(),
            title: title.into(),
            artist: artist.into(),
            album: String::new(),
            duration_secs: Some(secs),
            cover_url: None,
            preview_url: None,
            has_translation: false,
            album_id: None,
            artist_id: None,
        }
    }

    #[test]
    fn word_timing_outranks_translation_and_a_closer_album() {
        let lined = Contender { identity: 400, ..contender(false, Some("en")) };
        assert!(picks_words(vec![lined, contender(true, None)]));
    }

    #[test]
    fn matching_language_breaks_ties_after_word_timing() {
        let picked = pick_contender(vec![contender(true, Some("zh")), contender(true, Some("en"))], Some("en"));
        assert_eq!(picked.unwrap().translation_language.as_deref(), Some("en"));
    }

    #[test]
    fn word_timing_does_not_excuse_another_song_or_recording() {
        let looser = Contender { band: 1, ..contender(true, None) };
        assert!(!picks_words(vec![looser, contender(false, None)]));
        let longer = Contender { same_timeline: false, ..contender(true, None) };
        assert!(!picks_words(vec![longer, contender(false, None)]));
        let overshoots = Contender { fit: -700, ..contender(true, None) };
        assert!(!picks_words(vec![overshoots, contender(false, None)]));
    }

    #[test]
    fn a_shared_ending_clears_a_long_outro() {
        let short = Contender { fit: -500, ..contender(true, None) };
        assert!(picks_words(vec![contender(false, None), short]));
    }

    #[test]
    fn every_library_gets_a_look() {
        let mut ranked: Vec<_> = (0..9)
            .map(|i| (2, 300, hit("netease", &i.to_string(), "Song", "Artist", 180.0)))
            .collect();
        ranked.push((2, 200, hit("kugou", "k", "Song", "Artist", 180.0)));
        let kept = top_per_source(ranked, 3);
        assert_eq!(kept.len(), 4);
        assert_eq!(kept[3].2.source, "kugou");
    }

    #[test]
    fn the_same_store_track_gives_the_original_title_and_artist() {
        let song = crate::lyric_match::SongQuery {
            title: "BAKENOHANA",
            artist: "NAKISO",
            album: "BAKENOHANA",
            duration_secs: Some(113.85),
        };
        let home = [hit("itunes", "1", "Bakenohana", "NAKISO", 116.3)];
        let abroad = [
            hit("itunes", "2", "化けの花 (Cover)", "タカオカミズキ", 116.3),
            hit("itunes", "1", "化けの花", "なきそ", 116.3),
        ];
        let origins = pick_origins(song, &home, &abroad);
        assert_eq!(origins.len(), 1);
        assert_eq!((origins[0].title.as_str(), origins[0].artist.as_str()), ("化けの花", "なきそ"));
    }

    #[test]
    fn borrowed_word_times_need_the_same_text() {
        let line = |text: &str| LyricLine {
            time_ms: Some(1000),
            original: text.into(),
            translation: None,
            words: vec![crate::lrc::LyricWord { time_ms: 1000, duration_ms: 300, text: text.into() }],
        };
        let mut song = payload(false, None);
        assert!(!apply_timed_lines(&mut song, &[line("something else")], false));
        assert_eq!(song.lines[0].original, "line");
        assert!(apply_timed_lines(&mut song, &[line("Line")], false));
        assert!(song.word_synced);
    }

    #[test]
    fn a_mislabeled_upload_loses_when_two_libraries_agree() {
        let sung = |source: &str, words: bool, text: &str| {
            let mut one = contender(words, None);
            one.payload.source = source.into();
            one.payload.lines[0].original = text.into();
            one
        };
        let french = "un mot qu'on dirait inventé pour elle";
        let english = "is the only word I know that suits her";
        let picked = pick_contender(
            vec![sung("qq", true, english), sung("netease", false, french), sung("lrclib", false, french)],
            None,
        );
        assert_eq!(picked.unwrap().lines[0].original, french);
        // One library against one is no evidence either way.
        let picked = pick_contender(vec![sung("qq", true, english), sung("netease", false, french)], None);
        assert_eq!(picked.unwrap().lines[0].original, english);
    }
}
