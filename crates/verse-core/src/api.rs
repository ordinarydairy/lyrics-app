//! The requests an app can make, whether they arrive over HTTP or from Swift.

use crate::sources::{Client, LyricsPayload, SourceTiming, TrackHit};
use crate::{align, catalog, sample};
use serde::Deserialize;

pub const LYRICS_FAILED: &str = "Lyrics could not be loaded. Try the search again.";
pub const SEARCH_FAILED: &str = "Search failed. Check the connection and try again.";
pub const ALIGN_FAILED: &str = "Pasted lines could not be matched.";

/// What went wrong, and the sentence to show for it.
#[derive(Debug)]
pub struct Failure {
    pub err: anyhow::Error,
    pub message: &'static str,
}

impl Failure {
    pub fn new(err: impl Into<anyhow::Error>, message: &'static str) -> Self {
        Self { err: err.into(), message }
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct SearchQuery {
    pub q: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct LyricsQuery {
    pub source: Option<String>,
    pub id: Option<String>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_id: Option<String>,
    pub artist_id: Option<String>,
    pub duration: Option<f64>,
    pub lang: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct AlbumQuery {
    pub source: Option<String>,
    pub id: Option<String>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_id: Option<String>,
    pub artist_id: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct ArtistQuery {
    pub source: Option<String>,
    pub id: Option<String>,
    pub name: Option<String>,
}

pub async fn search(client: &Client, q: SearchQuery) -> Result<Vec<TrackHit>, Failure> {
    client
        .search(&q.q.unwrap_or_default())
        .await
        .map_err(|err| Failure::new(err, SEARCH_FAILED))
}

/// Lyrics for a library song when the query has a source and id, or else the best match for a title and artist.
pub async fn lyrics(client: &Client, q: LyricsQuery) -> Result<LyricsPayload, Failure> {
    find_lyrics(client, q).await.map_err(|err| Failure::new(err, LYRICS_FAILED))
}

async fn find_lyrics(client: &Client, q: LyricsQuery) -> anyhow::Result<LyricsPayload> {
    let mut payload = if let (Some(source), Some(id)) = (q.source.clone(), q.id.clone()) {
        if source == "sample" {
            if let Some(song) = sample::samples().into_iter().find(|song| song.id == id) {
                return Ok(sample_payload(song));
            }
        }
        let hit = TrackHit {
            id,
            source,
            title: q.title.unwrap_or_default(),
            artist: q.artist.unwrap_or_default(),
            album: q.album.unwrap_or_default(),
            duration_secs: q.duration,
            cover_url: None,
            preview_url: None,
            has_translation: false,
            album_id: q.album_id,
            artist_id: q.artist_id,
        };
        let mut payload = client.lyrics_for_hit(&hit).await?;
        if payload.duration_secs.is_none() {
            payload.duration_secs = q.duration;
        }
        client.fill_track_identity(&mut payload).await;
        payload
    } else {
        let preferred = q.source.as_deref().filter(|source| *source != "auto" && !source.is_empty());
        client
            .resolve_title_artist_from(
                q.title.as_deref().unwrap_or(""),
                q.artist.as_deref().unwrap_or(""),
                q.album.as_deref().unwrap_or(""),
                q.duration,
                preferred,
                q.lang.as_deref(),
            )
            .await?
    };
    client.fill_catalog_ids(&mut payload).await;
    attach_media(client, &mut payload).await;
    Ok(payload)
}

fn sample_payload(song: sample::SampleSong) -> LyricsPayload {
    LyricsPayload {
        id: song.id.into(),
        source: "sample".into(),
        title: song.title.into(),
        artist: song.artist.into(),
        album: song.album.into(),
        duration_secs: Some(song.duration_secs as f64),
        cover_url: Some(song.cover_url.into()),
        preview_url: Some(song.preview_url.into()),
        translator: Some(song.translator.into()),
        translation_language: Some(song.translation_language.into()),
        translation_kind: "human".into(),
        synced: true,
        word_synced: song.lines.iter().any(|line| !line.words.is_empty()),
        lines: song.lines,
        sample: true,
        album_id: Some(sample::album_id_for(song.album).into()),
        artist_id: Some(sample::artist_id_for(song.artist).into()),
    }
}

async fn attach_media(client: &Client, payload: &mut LyricsPayload) {
    if payload.cover_url.is_some() && payload.preview_url.is_some() {
        return;
    }
    if let Ok((cover, preview)) = client.media_for(&payload.title, &payload.artist).await {
        if payload.cover_url.is_none() {
            payload.cover_url = cover;
        }
        if payload.preview_url.is_none() {
            payload.preview_url = preview;
        }
    }
}

/// Which libraries have the song, and how closely each one times it.
pub async fn lyric_sources(client: &Client, q: LyricsQuery) -> Vec<SourceTiming> {
    client
        .source_timings(
            q.title.as_deref().unwrap_or(""),
            q.artist.as_deref().unwrap_or(""),
            q.album.as_deref().unwrap_or(""),
            q.duration,
        )
        .await
}

pub async fn album(client: &Client, q: AlbumQuery) -> Result<catalog::AlbumPage, Failure> {
    catalog::album_page(
        client,
        q.source.as_deref().unwrap_or(""),
        q.id.as_deref().or(q.album_id.as_deref()).unwrap_or(""),
        q.title.as_deref().unwrap_or(""),
        q.artist.as_deref().unwrap_or(""),
        q.artist_id.as_deref().unwrap_or(""),
    )
    .await
    .map_err(|err| Failure::new(err, LYRICS_FAILED))
}

pub async fn artist(client: &Client, q: ArtistQuery) -> Result<catalog::ArtistPage, Failure> {
    catalog::artist_page(
        client,
        q.source.as_deref().unwrap_or(""),
        q.id.as_deref().unwrap_or(""),
        q.name.as_deref().unwrap_or(""),
    )
    .await
    .map_err(|err| Failure::new(err, LYRICS_FAILED))
}

pub async fn align_lyrics(body: align::AlignRequest) -> Result<align::AlignResponse, Failure> {
    align::align_with_gemini(&body)
        .await
        .map_err(|err| Failure::new(err, ALIGN_FAILED))
}
