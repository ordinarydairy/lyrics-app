mod align;
mod catalog;
mod lrc;
mod lyric_match;
mod qrc;
mod sample;
mod sources;
mod spectrum;
mod spotify;

use axum::body::Body;
use axum::extract::{Json as JsonBody, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Json, Response};
use axum::routing::{get, post};
use axum::Router;
use serde::Deserialize;
use sources::{Client, LyricsPayload, TrackHit};
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};

#[derive(Clone)]
struct AppState {
    client: Client,
    spectrum: spectrum::SpectrumHub,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
}

#[derive(Deserialize)]
struct LyricsQuery {
    source: Option<String>,
    id: Option<String>,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    album_id: Option<String>,
    artist_id: Option<String>,
    duration: Option<f64>,
    lang: Option<String>,
}

#[derive(Deserialize)]
struct AlbumQuery {
    source: Option<String>,
    id: Option<String>,
    title: Option<String>,
    artist: Option<String>,
    album_id: Option<String>,
    artist_id: Option<String>,
}

#[derive(Deserialize)]
struct ArtistQuery {
    source: Option<String>,
    id: Option<String>,
    name: Option<String>,
}

#[derive(Deserialize)]
struct SeekQuery {
    position: Option<f64>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter("handline=info,tower_http=info")
        .init();

    let state = Arc::new(AppState {
        client: Client::new()?,
        spectrum: spectrum::SpectrumHub::start(),
    });

    let web = std::env::var("HANDLINE_WEB").unwrap_or_else(|_| {
        if Path::new("web/dist/index.html").exists() {
            "web/dist".into()
        } else {
            "web".into()
        }
    });
    let index = format!("{web}/index.html");

    let app = Router::new()
        .route("/api/health", get(|| async { "ok" }))
        .route("/api/samples", get(samples))
        .route("/api/search", get(search))
        .route("/api/album", get(album))
        .route("/api/artist", get(artist))
        .route("/api/lyrics", get(lyrics))
        .route("/api/lyrics/sources", get(lyric_sources))
        .route("/api/lyrics/align", post(align_lyrics))
        .route("/api/cover", get(cover))
        .route("/api/now", get(now))
        .route("/api/now/spectrum", get(now_spectrum))
        .route("/api/now/play", post(now_play))
        .route("/api/now/pause", post(now_pause))
        .route("/api/now/seek", post(now_seek))
        .route("/api/now/next", post(now_next))
        .route("/api/now/previous", post(now_previous))
        .route("/api/now/open", post(now_open))
        .route_service("/", ServeFile::new(index.clone()))
        .route_service("/showcase", ServeFile::new(format!("{web}/showcase.html")))
        .fallback_service(ServeDir::new(web).append_index_html_on_directories(true))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], 8787));
    tracing::info!("Handline listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

async fn samples() -> Json<Vec<sample::SampleSong>> {
    Json(sample::samples())
}

async fn search(
    State(state): State<Arc<AppState>>,
    Query(q): Query<SearchQuery>,
) -> Result<Json<Vec<TrackHit>>, AppError> {
    let query = q.q.unwrap_or_default();
    state
        .client
        .search(&query)
        .await
        .map(Json)
        .map_err(|err| AppError::from_err(err, "Search failed. Check the connection and try again."))
}

async fn lyrics(
    State(state): State<Arc<AppState>>,
    Query(q): Query<LyricsQuery>,
) -> Result<Json<LyricsPayload>, AppError> {
    if let (Some(source), Some(id)) = (q.source.clone(), q.id.clone()) {
        if source == "sample" {
            if let Some(song) = sample::samples().into_iter().find(|s| s.id == id) {
                return Ok(Json(LyricsPayload {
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
                }));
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
        let mut payload = state.client.lyrics_for_hit(&hit).await?;
        if payload.duration_secs.is_none() {
            payload.duration_secs = q.duration;
        }
        state.client.fill_track_identity(&mut payload).await;
        state.client.fill_catalog_ids(&mut payload).await;
        attach_media(&state.client, &mut payload).await;
        return Ok(Json(payload));
    }
    let title = q.title.unwrap_or_default();
    let artist = q.artist.unwrap_or_default();
    let preferred = q.source.as_deref().filter(|source| *source != "auto" && !source.is_empty());
    let mut payload = state
        .client
        .resolve_title_artist_from(
            &title,
            &artist,
            q.album.as_deref().unwrap_or(""),
            q.duration,
            preferred,
            q.lang.as_deref(),
        )
        .await?;
    state.client.fill_catalog_ids(&mut payload).await;
    attach_media(&state.client, &mut payload).await;
    Ok(Json(payload))
}

async fn album(
    State(state): State<Arc<AppState>>,
    Query(q): Query<AlbumQuery>,
) -> Result<Json<catalog::AlbumPage>, AppError> {
    Ok(Json(
        catalog::album_page(
            &state.client,
            q.source.as_deref().unwrap_or(""),
            q.id.as_deref().or(q.album_id.as_deref()).unwrap_or(""),
            q.title.as_deref().unwrap_or(""),
            q.artist.as_deref().unwrap_or(""),
            q.artist_id.as_deref().unwrap_or(""),
        )
        .await?,
    ))
}

async fn artist(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ArtistQuery>,
) -> Result<Json<catalog::ArtistPage>, AppError> {
    Ok(Json(
        catalog::artist_page(
            &state.client,
            q.source.as_deref().unwrap_or(""),
            q.id.as_deref().unwrap_or(""),
            q.name.as_deref().unwrap_or(""),
        )
        .await?,
    ))
}

async fn lyric_sources(
    State(state): State<Arc<AppState>>,
    Query(q): Query<LyricsQuery>,
) -> Json<Vec<sources::SourceTiming>> {
    let title = q.title.unwrap_or_default();
    let artist = q.artist.unwrap_or_default();
    Json(
        state
            .client
            .source_timings(&title, &artist, q.album.as_deref().unwrap_or(""), q.duration)
            .await,
    )
}

async fn align_lyrics(JsonBody(body): JsonBody<align::AlignRequest>) -> Result<Json<align::AlignResponse>, AppError> {
    align::align_with_gemini(&body)
        .await
        .map(Json)
        .map_err(|err| AppError::from_err(err, "Pasted lines could not be matched."))
}

#[derive(Deserialize)]
struct CoverQuery {
    url: Option<String>,
}

async fn cover(
    State(state): State<Arc<AppState>>,
    Query(q): Query<CoverQuery>,
) -> Result<Response, AppError> {
    let mut url = q.url.unwrap_or_default();
    if let Some(rest) = url.strip_prefix("http://") {
        url = format!("https://{rest}");
    }
    if !allowed_cover_url(&url) {
        return Err(AppError::from_err(
            anyhow::anyhow!("cover host is not allowed"),
            "Album art could not be loaded.",
        ));
    }
    let resp = state
        .client
        .http()
        .get(&url)
        .send()
        .await
        .map_err(|err| AppError::from_err(err, "Album art could not be loaded."))?
        .error_for_status()
        .map_err(|err| AppError::from_err(err, "Album art could not be loaded."))?;
    let ctype = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();
    let bytes = resp
        .bytes()
        .await
        .map_err(|err| AppError::from_err(err, "Album art could not be loaded."))?;
    let mut response = Response::new(Body::from(bytes));
    if let Ok(value) = HeaderValue::from_str(&ctype) {
        response.headers_mut().insert(header::CONTENT_TYPE, value);
    }
    Ok(response)
}

fn allowed_cover_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    host == "i.scdn.co"
        || host.ends_with(".scdn.co")
        || host.ends_with(".mzstatic.com")
        || host.ends_with(".music.126.net")
        || host.ends_with(".gtimg.cn")
        || host.ends_with(".qq.com")
        || host.ends_with(".kugou.com")
}

async fn now() -> Json<spotify::NowPlaying> {
    Json(spotify::now_playing().await)
}

async fn now_spectrum(State(state): State<Arc<AppState>>) -> Json<spectrum::Spectrum> {
    Json(state.spectrum.snapshot())
}

async fn now_play() -> Result<Json<spotify::NowPlaying>, AppError> {
    spotify::play()
        .await
        .map(Json)
        .map_err(|err| AppError::from_err(err, "Spotify could not start playback."))
}

async fn now_pause() -> Result<Json<spotify::NowPlaying>, AppError> {
    spotify::pause()
        .await
        .map(Json)
        .map_err(|err| AppError::from_err(err, "Spotify could not pause."))
}

async fn now_seek(Query(q): Query<SeekQuery>) -> Result<Json<spotify::NowPlaying>, AppError> {
    spotify::seek(q.position.unwrap_or(0.0))
        .await
        .map(Json)
        .map_err(|err| AppError::from_err(err, "Spotify could not seek."))
}

async fn now_next() -> Result<Json<spotify::NowPlaying>, AppError> {
    spotify::next_track()
        .await
        .map(Json)
        .map_err(|err| AppError::from_err(err, "Spotify could not skip to the next song."))
}

async fn now_previous() -> Result<Json<spotify::NowPlaying>, AppError> {
    spotify::previous_track()
        .await
        .map(Json)
        .map_err(|err| AppError::from_err(err, "Spotify could not go to the previous song."))
}

async fn now_open() -> Result<Json<spotify::NowPlaying>, AppError> {
    spotify::open_app()
        .await
        .map_err(|err| AppError::from_err(err, "Spotify could not be opened."))?;
    Ok(Json(spotify::now_playing().await))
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

struct AppError {
    err: anyhow::Error,
    message: &'static str,
}

impl AppError {
    fn from_err(err: impl Into<anyhow::Error>, message: &'static str) -> Self {
        Self {
            err: err.into(),
            message,
        }
    }
}

impl<E: Into<anyhow::Error>> From<E> for AppError {
    fn from(err: E) -> Self {
        Self {
            err: err.into(),
            message: "Lyrics could not be loaded. Try the search again.",
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> axum::response::Response {
        tracing::warn!("request failed: {:#}", self.err);
        (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": self.message
            })),
        )
            .into_response()
    }
}
