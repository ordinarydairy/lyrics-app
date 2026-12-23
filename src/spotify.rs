use anyhow::{anyhow, Result};
use serde::Serialize;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;
use tokio::time::sleep;

const SEP: char = '\u{001f}';

#[derive(Debug, Clone, Serialize)]
pub struct NowPlaying {
    pub available: bool,
    pub running: bool,
    pub playing: bool,
    pub position_secs: f64,
    pub duration_secs: Option<f64>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover_url: Option<String>,
    pub track_id: String,
}

pub async fn now_playing() -> NowPlaying {
    match read_now().await {
        Ok(now) => now,
        Err(_) => NowPlaying {
            available: spotify_installed(),
            running: false,
            playing: false,
            position_secs: 0.0,
            duration_secs: None,
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            cover_url: None,
            track_id: String::new(),
        },
    }
}

pub async fn play() -> Result<NowPlaying> {
    run_spotify("play").await?;
    Ok(now_playing().await)
}

pub async fn pause() -> Result<NowPlaying> {
    run_spotify("pause").await?;
    Ok(now_playing().await)
}

pub async fn seek(position_secs: f64) -> Result<NowPlaying> {
    let position = position_secs.max(0.0);
    run_spotify(&format!("set player position to {position}")).await?;
    Ok(now_playing().await)
}

async fn skip_and_read(command: &str) -> Result<NowPlaying> {
    let before = now_playing().await;
    run_spotify(command).await?;
    for _ in 0..8 {
        sleep(Duration::from_millis(150)).await;
        let now = now_playing().await;
        if now.track_id != before.track_id || (now.position_secs + 1.0) < before.position_secs {
            return Ok(now);
        }
    }
    Ok(now_playing().await)
}

pub async fn next_track() -> Result<NowPlaying> {
    skip_and_read("next track").await
}

pub async fn previous_track() -> Result<NowPlaying> {
    skip_and_read("previous track").await
}

pub async fn open_app() -> Result<()> {
    let status = Command::new("open")
        .args(["-a", "Spotify"])
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(anyhow!("Spotify could not be opened"))
    }
}

fn spotify_installed() -> bool {
    std::path::Path::new("/Applications/Spotify.app").exists()
}

async fn read_now() -> Result<NowPlaying> {
    if !spotify_installed() {
        return Ok(NowPlaying {
            available: false,
            running: false,
            playing: false,
            position_secs: 0.0,
            duration_secs: None,
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            cover_url: None,
            track_id: String::new(),
        });
    }
    if !spotify_running().await? {
        return Ok(NowPlaying {
            available: true,
            running: false,
            playing: false,
            position_secs: 0.0,
            duration_secs: None,
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            cover_url: None,
            track_id: String::new(),
        });
    }
    let script = format!(
        r#"tell application "Spotify"
  set playerState to player state as string
  set pos to player position
  -- These are separate reads, so read again if the song changed in between
  repeat 3 times
    set trackId to id of current track
    set trackName to name of current track
    set trackArtist to artist of current track
    set trackAlbum to album of current track
    set trackDur to duration of current track
    set art to artwork url of current track
    if (id of current track) is trackId then exit repeat
    set pos to player position
  end repeat
  return playerState & "{sep}" & pos & "{sep}" & trackName & "{sep}" & trackArtist & "{sep}" & trackAlbum & "{sep}" & trackDur & "{sep}" & trackId & "{sep}" & art
end tell"#,
        sep = SEP
    );
    let out = match osascript(&script).await {
        Ok(out) => out,
        Err(_) => {
            return Ok(NowPlaying {
                available: true,
                running: true,
                playing: false,
                position_secs: 0.0,
                duration_secs: None,
                title: String::new(),
                artist: String::new(),
                album: String::new(),
                cover_url: None,
                track_id: String::new(),
            });
        }
    };
    let parts: Vec<&str> = out.split(SEP).collect();
    if parts.len() < 8 {
        return Err(anyhow!("Spotify did not return the current track"));
    }
    let duration_ms = parts[5].trim().parse::<f64>().unwrap_or(0.0);
    Ok(NowPlaying {
        available: true,
        running: true,
        playing: parts[0].trim() == "playing",
        position_secs: parts[1].trim().parse::<f64>().unwrap_or(0.0),
        duration_secs: if duration_ms > 0.0 {
            Some(duration_ms / 1000.0)
        } else {
            None
        },
        title: parts[2].trim().to_string(),
        artist: parts[3].trim().to_string(),
        album: parts[4].trim().to_string(),
        track_id: parts[6].trim().to_string(),
        cover_url: {
            let art = parts[7].trim();
            if art.is_empty() {
                None
            } else {
                Some(art.to_string())
            }
        },
    })
}

async fn spotify_running() -> Result<bool> {
    let out = osascript(
        r#"tell application "System Events" to (name of processes) contains "Spotify""#,
    )
    .await?;
    Ok(out.trim() == "true")
}

async fn run_spotify(command: &str) -> Result<()> {
    if !spotify_running().await? {
        open_app().await?;
    }
    osascript(&format!("tell application \"Spotify\" to {command}")).await?;
    Ok(())
}

async fn osascript(script: &str) -> Result<String> {
    let output = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(anyhow!("Spotify could not be read: {err}"));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}
