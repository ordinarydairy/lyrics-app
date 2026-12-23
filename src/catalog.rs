use crate::sample;
use crate::sources::{parse_jsonish, Client, TrackHit};
use anyhow::{anyhow, Result};
use reqwest::header::REFERER;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize)]
pub struct AlbumHit {
    pub id: String,
    pub source: String,
    pub title: String,
    pub artist: String,
    pub artist_id: Option<String>,
    pub cover_url: Option<String>,
    pub track_count: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AlbumPage {
    pub id: String,
    pub source: String,
    pub title: String,
    pub artist: String,
    pub artist_id: Option<String>,
    pub cover_url: Option<String>,
    pub tracks: Vec<TrackHit>,
    pub complete: bool,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ArtistPage {
    pub id: String,
    pub source: String,
    pub name: String,
    pub cover_url: Option<String>,
    pub albums: Vec<AlbumHit>,
    pub songs: Vec<TrackHit>,
    pub complete: bool,
    pub note: Option<String>,
}

pub async fn album_page(
    client: &Client,
    source: &str,
    id: &str,
    title: &str,
    artist: &str,
    artist_id: &str,
) -> Result<AlbumPage> {
    if source == "sample" || id.starts_with("sample-") {
        return sample_album(id, title, artist);
    }

    if !id.is_empty() {
        if let Ok(page) = fetch_album(client, source, id).await {
            if !page.tracks.is_empty() {
                return Ok(page);
            }
        }
    } else if let Some((resolved_source, resolved_id)) =
        resolve_album_id(client, source, title, artist).await
    {
        if let Ok(page) = fetch_album(client, &resolved_source, &resolved_id).await {
            if !page.tracks.is_empty() {
                return Ok(page);
            }
        }
    }

    if let Ok(page) = itunes_album_by_name(client, title, artist).await {
        if !page.tracks.is_empty() {
            return Ok(page);
        }
    }

    fallback_album(client, source, id, title, artist, artist_id).await
}

pub async fn artist_page(client: &Client, source: &str, id: &str, name: &str) -> Result<ArtistPage> {
    if source == "sample" || id.starts_with("sample-") {
        return sample_artist(id, name);
    }

    if !id.is_empty() {
        if let Ok(page) = fetch_artist(client, source, id).await {
            if !page.albums.is_empty() || !page.songs.is_empty() {
                return Ok(page);
            }
        }
    } else if let Some((resolved_source, resolved_id)) = resolve_artist_id(client, source, name).await
    {
        if let Ok(page) = fetch_artist(client, &resolved_source, &resolved_id).await {
            if !page.albums.is_empty() || !page.songs.is_empty() {
                return Ok(page);
            }
        }
    }

    if let Ok(page) = itunes_artist_by_name(client, name).await {
        if !page.albums.is_empty() || !page.songs.is_empty() {
            return Ok(page);
        }
    }

    fallback_artist(client, source, id, name).await
}

fn names_match(left: &str, right: &str) -> bool {
    let left = left.trim().to_lowercase();
    let right = right.trim().to_lowercase();
    !left.is_empty()
        && !right.is_empty()
        && (left == right || left.contains(&right) || right.contains(&left))
}

async fn resolve_album_id(
    client: &Client,
    source: &str,
    title: &str,
    artist: &str,
) -> Option<(String, String)> {
    if title.trim().is_empty() {
        return None;
    }
    let query = format!("{title} {artist}");
    let hits = client.search(query.trim()).await.ok()?;
    hits.into_iter().find_map(|hit| {
        let album_id = hit.album_id.filter(|id| !id.is_empty() && id != "0")?;
        if !source.is_empty() && hit.source != source {
            return None;
        }
        if !names_match(&hit.album, title) {
            return None;
        }
        if !artist.is_empty() && !names_match(&hit.artist, artist) {
            return None;
        }
        Some((hit.source, album_id))
    })
}

async fn resolve_artist_id(client: &Client, source: &str, name: &str) -> Option<(String, String)> {
    if name.trim().is_empty() {
        return None;
    }
    let hits = client.search(name).await.ok()?;
    hits.into_iter().find_map(|hit| {
        let artist_id = hit.artist_id.filter(|id| !id.is_empty() && id != "0")?;
        if !source.is_empty() && hit.source != source {
            return None;
        }
        if !names_match(&hit.artist, name) {
            return None;
        }
        Some((hit.source, artist_id))
    })
}

async fn fetch_album(client: &Client, source: &str, id: &str) -> Result<AlbumPage> {
    match source {
        "netease" => netease_album(client, id).await,
        "qq" => qq_album(client, id).await,
        "kugou" => kugou_album(client, id).await,
        "itunes" => itunes_album(client, id).await,
        _ => Err(anyhow!("no album listing")),
    }
}

async fn fetch_artist(client: &Client, source: &str, id: &str) -> Result<ArtistPage> {
    match source {
        "netease" => netease_artist(client, id).await,
        "qq" => qq_artist(client, id).await,
        "kugou" => kugou_artist(client, id).await,
        "itunes" => itunes_artist(client, id).await,
        _ => Err(anyhow!("no artist listing")),
    }
}

fn sample_album(id: &str, title: &str, artist: &str) -> Result<AlbumPage> {
    let songs = sample::samples();
    let album = songs.iter().find(|song| {
        sample::album_id_for(song.album) == id
            || (!title.is_empty() && song.album.eq_ignore_ascii_case(title))
            || (!artist.is_empty()
                && song.artist.eq_ignore_ascii_case(artist)
                && (title.is_empty() || song.album.eq_ignore_ascii_case(title)))
    });
    let Some(first) = album.cloned().or_else(|| {
        songs
            .iter()
            .find(|song| song.album.eq_ignore_ascii_case(title))
            .cloned()
    }) else {
        return Err(anyhow!("sample album not found"));
    };
    let tracks = songs
        .iter()
        .filter(|song| song.album == first.album)
        .map(sample_track)
        .collect::<Vec<_>>();
    Ok(AlbumPage {
        id: sample::album_id_for(first.album).into(),
        source: "sample".into(),
        title: first.album.into(),
        artist: first.artist.into(),
        artist_id: Some(sample::artist_id_for(first.artist).into()),
        cover_url: Some(first.cover_url.into()),
        tracks,
        complete: true,
        note: Some("Sample album written for this app.".into()),
    })
}

fn sample_artist(id: &str, name: &str) -> Result<ArtistPage> {
    let songs = sample::samples();
    let found = songs.iter().find(|song| {
        sample::artist_id_for(song.artist) == id
            || (!name.is_empty() && song.artist.eq_ignore_ascii_case(name))
    });
    let Some(first) = found.cloned() else {
        return Err(anyhow!("sample artist not found"));
    };
    let tracks: Vec<TrackHit> = songs
        .iter()
        .filter(|song| song.artist == first.artist)
        .map(sample_track)
        .collect();
    let albums = tracks
        .iter()
        .map(|track| AlbumHit {
            id: track.album_id.clone().unwrap_or_default(),
            source: "sample".into(),
            title: track.album.clone(),
            artist: track.artist.clone(),
            artist_id: track.artist_id.clone(),
            cover_url: track.cover_url.clone(),
            track_count: Some(1),
        })
        .collect();
    Ok(ArtistPage {
        id: sample::artist_id_for(first.artist).into(),
        source: "sample".into(),
        name: first.artist.into(),
        cover_url: Some(first.cover_url.into()),
        albums,
        songs: tracks,
        complete: true,
        note: Some("Sample artist written for this app.".into()),
    })
}

fn albums_from_songs(songs: &[TrackHit], source: &str, artist: &str, artist_id: Option<String>) -> Vec<AlbumHit> {
    let mut albums = Vec::new();
    for song in songs {
        if song.album.is_empty() {
            continue;
        }
        let id = song
            .album_id
            .clone()
            .unwrap_or_else(|| format!("{}:{}", song.source, song.album));
        if albums.iter().any(|album: &AlbumHit| album.id == id) {
            continue;
        }
        albums.push(AlbumHit {
            id,
            source: source.into(),
            title: song.album.clone(),
            artist: artist.into(),
            artist_id: artist_id.clone().or_else(|| song.artist_id.clone()),
            cover_url: song.cover_url.clone(),
            track_count: None,
        });
    }
    albums
}

fn sample_track(song: &sample::SampleSong) -> TrackHit {
    TrackHit {
        id: song.id.into(),
        source: "sample".into(),
        title: song.title.into(),
        artist: song.artist.into(),
        album: song.album.into(),
        duration_secs: Some(song.duration_secs as f64),
        cover_url: Some(song.cover_url.into()),
        preview_url: Some(song.preview_url.into()),
        has_translation: true,
        album_id: Some(sample::album_id_for(song.album).into()),
        artist_id: Some(sample::artist_id_for(song.artist).into()),
    }
}

async fn netease_album(client: &Client, id: &str) -> Result<AlbumPage> {
    let url = format!("https://music.163.com/api/v1/album/{id}");
    let v: Value = client
        .http()
        .get(url)
        .header(REFERER, "https://music.163.com/")
        .send()
        .await?
        .json()
        .await?;
    if v["code"].as_i64() != Some(200) {
        anyhow::bail!("netease album unavailable");
    }
    let album = &v["album"];
    let artist = album["artist"]["name"]
        .as_str()
        .or_else(|| album["artists"][0]["name"].as_str())
        .unwrap_or("")
        .to_string();
    let artist_id = album["artist"]["id"]
        .as_i64()
        .or_else(|| album["artists"][0]["id"].as_i64())
        .map(|n| n.to_string());
    let cover = album["picUrl"].as_str().map(|s| s.to_string());
    let mut tracks = Vec::new();
    for song in v["songs"].as_array().cloned().unwrap_or_default() {
        tracks.push(netease_song_hit(&song, cover.clone()));
    }
    Ok(AlbumPage {
        id: id.into(),
        source: "netease".into(),
        title: album["name"].as_str().unwrap_or("").into(),
        artist,
        artist_id,
        cover_url: cover,
        tracks,
        complete: true,
        note: None,
    })
}

async fn netease_artist(client: &Client, id: &str) -> Result<ArtistPage> {
    let url = format!("https://music.163.com/api/artist/{id}");
    let v: Value = client
        .http()
        .get(url)
        .header(REFERER, "https://music.163.com/")
        .send()
        .await?
        .json()
        .await?;
    if v["code"].as_i64() != Some(200) {
        anyhow::bail!("netease artist unavailable");
    }
    let artist = &v["artist"];
    let name = artist["name"].as_str().unwrap_or("").to_string();
    let cover = artist["picUrl"]
        .as_str()
        .or_else(|| artist["img1v1Url"].as_str())
        .map(|s| s.to_string());
    let mut songs = Vec::new();
    for song in v["hotSongs"].as_array().cloned().unwrap_or_default() {
        songs.push(netease_song_hit(&song, None));
    }
    let albums_url = format!("https://music.163.com/api/artist/albums/{id}?offset=0&limit=40");
    let albums_v: Value = client
        .http()
        .get(albums_url)
        .header(REFERER, "https://music.163.com/")
        .send()
        .await?
        .json()
        .await
        .unwrap_or(Value::Null);
    let mut albums = Vec::new();
    if albums_v["code"].as_i64() == Some(200) {
        for album in albums_v["hotAlbums"].as_array().cloned().unwrap_or_default() {
            albums.push(AlbumHit {
                id: album["id"].as_i64().unwrap_or(0).to_string(),
                source: "netease".into(),
                title: album["name"].as_str().unwrap_or("").into(),
                artist: name.clone(),
                artist_id: Some(id.into()),
                cover_url: album["picUrl"].as_str().map(|s| s.to_string()),
                track_count: album["size"].as_u64().map(|n| n as u32),
            });
        }
    }
    let mut complete = !albums.is_empty();
    let mut note = if complete {
        None
    } else if songs.is_empty() {
        Some("NetEase did not return a listing for this artist.".into())
    } else {
        Some("NetEase listed songs for this artist. A full album list was not available from that source.".into())
    };
    if albums.is_empty() && !name.is_empty() {
        if let Ok(itunes) = itunes_artist_by_name(client, &name).await {
            if !itunes.albums.is_empty() {
                albums = itunes.albums;
                complete = false;
                note = Some("NetEase listed songs for this artist. Albums are listed from Apple Music.".into());
            }
        }
    }
    if albums.is_empty() {
        albums = albums_from_songs(&songs, "netease", &name, Some(id.into()));
        if !albums.is_empty() {
            complete = false;
            note = Some("NetEase listed songs for this artist. Albums shown here are the ones named on those songs.".into());
        }
    }
    Ok(ArtistPage {
        id: id.into(),
        source: "netease".into(),
        name,
        cover_url: cover,
        albums,
        songs,
        complete,
        note,
    })
}

fn netease_song_hit(song: &Value, fallback_cover: Option<String>) -> TrackHit {
    let artist = song["ar"]
        .as_array()
        .or_else(|| song["artists"].as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x["name"].as_str())
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .unwrap_or_default();
    let album = song["al"]["name"]
        .as_str()
        .or_else(|| song["album"]["name"].as_str())
        .unwrap_or("")
        .to_string();
    let cover = song["al"]["picUrl"]
        .as_str()
        .or_else(|| song["album"]["picUrl"].as_str())
        .map(|s| s.to_string())
        .or(fallback_cover);
    TrackHit {
        id: song["id"].as_i64().unwrap_or(0).to_string(),
        source: "netease".into(),
        title: song["name"].as_str().unwrap_or("").into(),
        artist,
        album,
        duration_secs: song["dt"]
            .as_f64()
            .or_else(|| song["duration"].as_f64())
            .map(|ms| ms / 1000.0),
        cover_url: cover,
        preview_url: None,
        has_translation: true,
        album_id: song["al"]["id"]
            .as_i64()
            .or_else(|| song["album"]["id"].as_i64())
            .map(|n| n.to_string()),
        artist_id: song["ar"]
            .as_array()
            .or_else(|| song["artists"].as_array())
            .and_then(|a| a.first())
            .and_then(|a| a["id"].as_i64())
            .map(|n| n.to_string()),
    }
}

async fn qq_album(client: &Client, id: &str) -> Result<AlbumPage> {
    let url = format!(
        "https://c.y.qq.com/v8/fcg-bin/fcg_v8_album_info_cp.fcg?albummid={}&format=json",
        urlencoding::encode(id)
    );
    let raw = client
        .http()
        .get(url)
        .header(REFERER, "https://y.qq.com/")
        .send()
        .await?
        .text()
        .await?;
    let v = parse_jsonish(&raw)?;
    let data = &v["data"];
    let artist = data["singername"].as_str().unwrap_or("").to_string();
    let artist_id = data["singermid"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let cover = Some(format!(
        "https://y.qq.com/music/photo_new/T002R300x300M000{id}.jpg"
    ));
    let mut tracks = Vec::new();
    for song in data["list"].as_array().cloned().unwrap_or_default() {
        tracks.push(qq_song_hit(&song, cover.clone()));
    }
    Ok(AlbumPage {
        id: id.into(),
        source: "qq".into(),
        title: data["name"].as_str().unwrap_or("").into(),
        artist,
        artist_id,
        cover_url: cover,
        tracks,
        complete: true,
        note: None,
    })
}

async fn qq_artist(client: &Client, id: &str) -> Result<ArtistPage> {
    let body = json!({
        "singer": {
            "method": "get_singer_detail_info",
            "param": { "sort": 5, "singermid": id, "sin": 0, "num": 30 },
            "module": "music.web_singer_info_svr"
        }
    });
    let v: Value = client
        .http()
        .post("https://u.y.qq.com/cgi-bin/musicu.fcg")
        .header(REFERER, "https://y.qq.com/")
        .json(&body)
        .send()
        .await?
        .json()
        .await?;
    let data = &v["singer"]["data"];
    let name = data["singer_info"]["name"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let mut songs = Vec::new();
    for song in data["songlist"].as_array().cloned().unwrap_or_default() {
        songs.push(qq_song_hit(&song, None));
    }

    let album_url = format!(
        "https://c.y.qq.com/v8/fcg-bin/fcg_v8_singer_album.fcg?singermid={}&order=time&begin=0&num=40&format=json",
        urlencoding::encode(id)
    );
    let raw = client
        .http()
        .get(album_url)
        .header(REFERER, "https://y.qq.com/")
        .send()
        .await?
        .text()
        .await
        .unwrap_or_default();
    let mut albums = Vec::new();
    if let Ok(album_v) = parse_jsonish(&raw) {
        for album in album_v["data"]["list"].as_array().cloned().unwrap_or_default() {
            let mid = album["albumMID"]
                .as_str()
                .or_else(|| album["album_mid"].as_str())
                .unwrap_or("");
            if mid.is_empty() {
                continue;
            }
            albums.push(AlbumHit {
                id: mid.into(),
                source: "qq".into(),
                title: album["albumName"]
                    .as_str()
                    .or_else(|| album["album_name"].as_str())
                    .unwrap_or("")
                    .into(),
                artist: name.clone(),
                artist_id: Some(id.into()),
                cover_url: Some(format!(
                    "https://y.qq.com/music/photo_new/T002R300x300M000{mid}.jpg"
                )),
                track_count: album["song_count"]
                    .as_u64()
                    .or_else(|| album["latest_song"]["song_count"].as_u64())
                    .map(|n| n as u32),
            });
        }
    }
    let complete = !albums.is_empty() && !songs.is_empty();
    let note = if complete {
        None
    } else if albums.is_empty() && songs.is_empty() {
        Some("QQ Music did not return a listing for this artist.".into())
    } else if albums.is_empty() {
        Some("QQ Music listed songs for this artist. A full album list was not available from that source.".into())
    } else {
        Some("QQ Music listed albums for this artist. A song list was not available from that source.".into())
    };
    Ok(ArtistPage {
        id: id.into(),
        source: "qq".into(),
        name,
        cover_url: None,
        albums,
        songs,
        complete,
        note,
    })
}

fn qq_song_hit(song: &Value, fallback_cover: Option<String>) -> TrackHit {
    let artist = song["singer"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x["name"].as_str())
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .unwrap_or_default();
    let album_mid = song["album"]["mid"]
        .as_str()
        .or_else(|| song["albummid"].as_str())
        .unwrap_or("");
    let cover = if album_mid.is_empty() {
        fallback_cover
    } else {
        Some(format!(
            "https://y.qq.com/music/photo_new/T002R300x300M000{album_mid}.jpg"
        ))
    };
    TrackHit {
        id: song["mid"]
            .as_str()
            .or_else(|| song["songmid"].as_str())
            .unwrap_or("")
            .into(),
        source: "qq".into(),
        title: song["name"]
            .as_str()
            .or_else(|| song["title"].as_str())
            .or_else(|| song["songname"].as_str())
            .unwrap_or("")
            .into(),
        artist,
        album: song["album"]["name"]
            .as_str()
            .or_else(|| song["albumname"].as_str())
            .unwrap_or("")
            .into(),
        duration_secs: song["interval"].as_f64(),
        cover_url: cover,
        preview_url: None,
        has_translation: true,
        album_id: if album_mid.is_empty() {
            None
        } else {
            Some(album_mid.into())
        },
        artist_id: song["singer"]
            .as_array()
            .and_then(|a| a.first())
            .and_then(|a| a["mid"].as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string()),
    }
}

async fn kugou_album(client: &Client, id: &str) -> Result<AlbumPage> {
    let info_url = format!("https://mobilecdn.kugou.com/api/v3/album/info?albumid={id}");
    let info: Value = client.http().get(info_url).send().await?.json().await?;
    let data = &info["data"];
    let title = data["albumname"].as_str().unwrap_or("").to_string();
    let artist = data["singername"].as_str().unwrap_or("").to_string();
    let artist_id = data["singerid"].as_i64().map(|n| n.to_string());
    let cover = kugou_cover(data["imgurl"].as_str());
    let songs_url = format!(
        "https://mobilecdn.kugou.com/api/v3/album/song?version=9108&albumid={id}&page=1&pagesize=50"
    );
    let songs: Value = client.http().get(songs_url).send().await?.json().await?;
    let mut tracks = Vec::new();
    for song in songs["data"]["info"].as_array().cloned().unwrap_or_default() {
        tracks.push(kugou_song_hit(&song, &title, cover.clone(), artist_id.clone()));
    }
    Ok(AlbumPage {
        id: id.into(),
        source: "kugou".into(),
        title,
        artist,
        artist_id,
        cover_url: cover,
        tracks,
        complete: true,
        note: None,
    })
}

async fn kugou_artist(client: &Client, id: &str) -> Result<ArtistPage> {
    let info: Value = client
        .http()
        .get(format!(
            "https://mobilecdn.kugou.com/api/v3/singer/info?singerid={id}"
        ))
        .send()
        .await?
        .json()
        .await?;
    let name = info["data"]["singername"].as_str().unwrap_or("").to_string();
    let cover = kugou_cover(info["data"]["imgurl"].as_str());
    let albums_v: Value = client
        .http()
        .get(format!(
            "https://mobilecdn.kugou.com/api/v3/singer/album?singerid={id}&page=1&pagesize=40"
        ))
        .send()
        .await?
        .json()
        .await
        .unwrap_or(Value::Null);
    let songs_v: Value = client
        .http()
        .get(format!(
            "https://mobilecdn.kugou.com/api/v3/singer/song?singerid={id}&page=1&pagesize=40"
        ))
        .send()
        .await?
        .json()
        .await
        .unwrap_or(Value::Null);
    let mut albums = Vec::new();
    for album in albums_v["data"]["info"].as_array().cloned().unwrap_or_default() {
        albums.push(AlbumHit {
            id: album["albumid"]
                .as_i64()
                .map(|n| n.to_string())
                .or_else(|| album["albumid"].as_str().map(|s| s.to_string()))
                .unwrap_or_default(),
            source: "kugou".into(),
            title: album["albumname"].as_str().unwrap_or("").into(),
            artist: name.clone(),
            artist_id: Some(id.into()),
            cover_url: kugou_cover(album["imgurl"].as_str()),
            track_count: album["songcount"].as_u64().map(|n| n as u32),
        });
    }
    let mut songs = Vec::new();
    for song in songs_v["data"]["info"].as_array().cloned().unwrap_or_default() {
        songs.push(kugou_song_hit(&song, "", cover.clone(), Some(id.into())));
    }
    let complete = !albums.is_empty() && !songs.is_empty();
    Ok(ArtistPage {
        id: id.into(),
        source: "kugou".into(),
        name,
        cover_url: cover,
        albums,
        songs,
        complete,
        note: if complete {
            None
        } else {
            Some("Kugou returned a partial listing for this artist.".into())
        },
    })
}

fn kugou_song_hit(
    song: &Value,
    album_fallback: &str,
    cover: Option<String>,
    artist_id: Option<String>,
) -> TrackHit {
    let filename = song["filename"].as_str().unwrap_or("");
    let (artist, title) = split_kugou_filename(filename, song["singername"].as_str(), song["songname"].as_str());
    TrackHit {
        id: song["hash"].as_str().unwrap_or("").into(),
        source: "kugou".into(),
        title,
        artist,
        album: song["album_name"]
            .as_str()
            .or_else(|| song["albumname"].as_str())
            .unwrap_or(album_fallback)
            .into(),
        duration_secs: song["duration"].as_f64(),
        cover_url: cover,
        preview_url: None,
        has_translation: false,
        album_id: song["album_id"]
            .as_str()
            .map(|s| s.to_string())
            .or_else(|| song["album_id"].as_i64().map(|n| n.to_string()))
            .or_else(|| song["albumid"].as_i64().map(|n| n.to_string())),
        artist_id,
    }
}

fn split_kugou_filename(filename: &str, singer: Option<&str>, songname: Option<&str>) -> (String, String) {
    if let (Some(artist), Some(title)) = (singer, songname) {
        if !artist.is_empty() && !title.is_empty() {
            return (artist.into(), title.into());
        }
    }
    if let Some((artist, title)) = filename.split_once(" - ") {
        return (artist.trim().into(), title.trim().into());
    }
    (singer.unwrap_or("").into(), if filename.is_empty() { songname.unwrap_or("").into() } else { filename.into() })
}

fn kugou_cover(url: Option<&str>) -> Option<String> {
    url.map(|s| s.replace("{size}", "400").replacen("http://", "https://", 1))
}

async fn itunes_album(client: &Client, id: &str) -> Result<AlbumPage> {
    let url = format!("https://itunes.apple.com/lookup?id={id}&entity=song");
    let v: Value = client.http().get(url).send().await?.json().await?;
    let results = v["results"].as_array().cloned().unwrap_or_default();
    let collection = results
        .iter()
        .find(|item| item["wrapperType"].as_str() == Some("collection"))
        .cloned()
        .unwrap_or(Value::Null);
    let mut tracks = Vec::new();
    for item in results {
        if item["wrapperType"].as_str() != Some("track") {
            continue;
        }
        tracks.push(itunes_track_hit(&item));
    }
    Ok(AlbumPage {
        id: id.into(),
        source: "itunes".into(),
        title: collection["collectionName"].as_str().unwrap_or("").into(),
        artist: collection["artistName"].as_str().unwrap_or("").into(),
        artist_id: collection["artistId"].as_i64().map(|n| n.to_string()),
        cover_url: collection["artworkUrl100"]
            .as_str()
            .map(|s| s.replace("100x100bb", "600x600bb")),
        tracks,
        complete: true,
        note: None,
    })
}

async fn itunes_artist(client: &Client, id: &str) -> Result<ArtistPage> {
    let albums_v: Value = client
        .http()
        .get(format!(
            "https://itunes.apple.com/lookup?id={id}&entity=album&limit=40"
        ))
        .send()
        .await?
        .json()
        .await?;
    let songs_v: Value = client
        .http()
        .get(format!(
            "https://itunes.apple.com/lookup?id={id}&entity=song&limit=40"
        ))
        .send()
        .await?
        .json()
        .await?;
    let artist_row = albums_v["results"]
        .as_array()
        .and_then(|rows| rows.iter().find(|item| item["wrapperType"].as_str() == Some("artist")))
        .cloned()
        .unwrap_or(Value::Null);
    let name = artist_row["artistName"].as_str().unwrap_or("").to_string();
    let mut albums = Vec::new();
    for item in albums_v["results"].as_array().cloned().unwrap_or_default() {
        if item["wrapperType"].as_str() != Some("collection") {
            continue;
        }
        albums.push(AlbumHit {
            id: item["collectionId"].as_i64().unwrap_or(0).to_string(),
            source: "itunes".into(),
            title: item["collectionName"].as_str().unwrap_or("").into(),
            artist: item["artistName"].as_str().unwrap_or(&name).into(),
            artist_id: Some(id.into()),
            cover_url: item["artworkUrl100"]
                .as_str()
                .map(|s| s.replace("100x100bb", "600x600bb")),
            track_count: item["trackCount"].as_u64().map(|n| n as u32),
        });
    }
    let mut songs = Vec::new();
    for item in songs_v["results"].as_array().cloned().unwrap_or_default() {
        if item["wrapperType"].as_str() != Some("track") {
            continue;
        }
        songs.push(itunes_track_hit(&item));
    }
    let cover = albums.first().and_then(|a| a.cover_url.clone());
    Ok(ArtistPage {
        id: id.into(),
        source: "itunes".into(),
        name,
        cover_url: cover,
        complete: !albums.is_empty() || !songs.is_empty(),
        note: None,
        albums,
        songs,
    })
}

fn itunes_track_hit(item: &Value) -> TrackHit {
    TrackHit {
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
        album_id: item["collectionId"].as_i64().map(|n| n.to_string()),
        artist_id: item["artistId"].as_i64().map(|n| n.to_string()),
    }
}

async fn itunes_album_by_name(client: &Client, title: &str, artist: &str) -> Result<AlbumPage> {
    if title.trim().is_empty() {
        anyhow::bail!("no album title");
    }
    let query = format!("{title} {artist}");
    let url = format!(
        "https://itunes.apple.com/search?term={}&entity=album&limit=8",
        urlencoding::encode(query.trim())
    );
    let v: Value = client.http().get(url).send().await?.json().await?;
    let mut best: Option<(i32, i64)> = None;
    for item in v["results"].as_array().cloned().unwrap_or_default() {
        let name = item["collectionName"].as_str().unwrap_or("");
        let who = item["artistName"].as_str().unwrap_or("");
        let mut score = 0;
        if name.eq_ignore_ascii_case(title) {
            score += 50;
        } else if name.to_lowercase().contains(&title.to_lowercase()) {
            score += 20;
        }
        if !artist.is_empty()
            && (who.to_lowercase().contains(&artist.to_lowercase())
                || artist.to_lowercase().contains(&who.to_lowercase()))
        {
            score += 30;
        }
        if let Some(id) = item["collectionId"].as_i64() {
            if best.map(|(s, _)| score > s).unwrap_or(true) && score >= 40 {
                best = Some((score, id));
            }
        }
    }
    let Some((_, id)) = best else {
        anyhow::bail!("no itunes album");
    };
    let mut page = itunes_album(client, &id.to_string()).await?;
    page.note = Some("Track list from Apple Music.".into());
    Ok(page)
}

async fn itunes_artist_by_name(client: &Client, name: &str) -> Result<ArtistPage> {
    if name.trim().is_empty() {
        anyhow::bail!("no artist name");
    }
    let url = format!(
        "https://itunes.apple.com/search?term={}&entity=musicArtist&limit=5",
        urlencoding::encode(name)
    );
    let v: Value = client.http().get(url).send().await?.json().await?;
    let mut best: Option<(i32, i64, String)> = None;
    for item in v["results"].as_array().cloned().unwrap_or_default() {
        let who = item["artistName"].as_str().unwrap_or("");
        let mut score = 0;
        if who.eq_ignore_ascii_case(name) {
            score += 50;
        } else if who.to_lowercase().contains(&name.to_lowercase())
            || name.to_lowercase().contains(&who.to_lowercase())
        {
            score += 20;
        }
        if let Some(id) = item["artistId"].as_i64() {
            if best.as_ref().map(|(s, _, _)| score > *s).unwrap_or(true) && score >= 20 {
                best = Some((score, id, who.to_string()));
            }
        }
    }
    let Some((_, id, _)) = best else {
        anyhow::bail!("no itunes artist");
    };
    let mut page = itunes_artist(client, &id.to_string()).await?;
    if page.name.is_empty() {
        page.name = name.into();
    }
    page.note = Some("Artist listing from Apple Music.".into());
    Ok(page)
}

async fn fallback_album(
    client: &Client,
    source: &str,
    id: &str,
    title: &str,
    artist: &str,
    artist_id: &str,
) -> Result<AlbumPage> {
    let query = format!("{title} {artist}");
    let hits = client.search(query.trim()).await.unwrap_or_default();
    let tracks: Vec<TrackHit> = hits
        .into_iter()
        .filter(|hit| {
            let album_match = title.is_empty()
                || hit.album.eq_ignore_ascii_case(title)
                || hit.album.to_lowercase().contains(&title.to_lowercase());
            let artist_match = artist.is_empty()
                || hit.artist.to_lowercase().contains(&artist.to_lowercase())
                || artist.to_lowercase().contains(&hit.artist.to_lowercase());
            album_match && artist_match
        })
        .collect();
    let cover = tracks.first().and_then(|t| t.cover_url.clone());
    Ok(AlbumPage {
        id: if id.is_empty() { title.into() } else { id.into() },
        source: if source.is_empty() { "search".into() } else { source.into() },
        title: title.into(),
        artist: artist.into(),
        artist_id: if artist_id.is_empty() {
            tracks.first().and_then(|t| t.artist_id.clone())
        } else {
            Some(artist_id.into())
        },
        cover_url: cover,
        complete: false,
        note: Some(
            "A full album listing is unavailable. These tracks are matches from search and opened songs.".into(),
        ),
        tracks,
    })
}

async fn fallback_artist(client: &Client, source: &str, id: &str, name: &str) -> Result<ArtistPage> {
    let hits = client.search(name).await.unwrap_or_default();
    let songs: Vec<TrackHit> = hits
        .into_iter()
        .filter(|hit| {
            name.is_empty()
                || hit.artist.to_lowercase().contains(&name.to_lowercase())
                || name.to_lowercase().contains(&hit.artist.to_lowercase())
        })
        .collect();
    let mut albums = Vec::new();
    for song in &songs {
        if song.album.is_empty() {
            continue;
        }
        let album_id = song
            .album_id
            .clone()
            .unwrap_or_else(|| format!("{}:{}", song.source, song.album));
        if albums.iter().any(|album: &AlbumHit| album.id == album_id && album.source == song.source) {
            continue;
        }
        albums.push(AlbumHit {
            id: album_id,
            source: song.source.clone(),
            title: song.album.clone(),
            artist: song.artist.clone(),
            artist_id: song.artist_id.clone(),
            cover_url: song.cover_url.clone(),
            track_count: None,
        });
    }
    Ok(ArtistPage {
        id: if id.is_empty() { name.into() } else { id.into() },
        source: if source.is_empty() { "search".into() } else { source.into() },
        name: name.into(),
        cover_url: songs.first().and_then(|s| s.cover_url.clone()),
        complete: false,
        note: Some(
            "A full artist listing is unavailable. These albums and songs are matches from search.".into(),
        ),
        albums,
        songs,
    })
}
