use serde::Serialize;
use std::env;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

const BANDS: usize = 24;

#[derive(Clone, Debug, Serialize)]
pub struct Spectrum {
    pub ok: bool,
    pub bands: Vec<f32>,
    pub level: f32,
    pub error: Option<String>,
}

impl Default for Spectrum {
    fn default() -> Self {
        Self {
            ok: false,
            bands: vec![0.0; BANDS],
            level: 0.0,
            error: Some("Spotify audio is not being read yet.".into()),
        }
    }
}

#[derive(Clone)]
pub struct SpectrumHub {
    latest: Arc<Mutex<Spectrum>>,
}

impl SpectrumHub {
    pub fn start() -> Self {
        let latest = Arc::new(Mutex::new(Spectrum::default()));
        let hub = Self {
            latest: latest.clone(),
        };
        thread::spawn(move || loop {
            if let Err(err) = run_helper(&latest) {
                if let Ok(mut slot) = latest.lock() {
                    *slot = Spectrum {
                        ok: false,
                        bands: vec![0.0; BANDS],
                        level: 0.0,
                        error: Some(err),
                    };
                }
            }
            thread::sleep(Duration::from_secs(2));
        });
        hub
    }

    pub fn snapshot(&self) -> Spectrum {
        self.latest
            .lock()
            .map(|slot| slot.clone())
            .unwrap_or_default()
    }
}

fn helper_path() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("HANDLINE_SPECTRUM") {
        let path = PathBuf::from(explicit);
        if path.exists() {
            return Some(path);
        }
    }
    let exe = env::current_exe().ok()?;
    let beside = exe.parent()?.join("handline-spectrum");
    if beside.exists() {
        return Some(beside);
    }
    None
}

fn run_helper(latest: &Arc<Mutex<Spectrum>>) -> Result<(), String> {
    let path = helper_path().ok_or_else(|| "Spectrum helper is missing.".to_string())?;
    let mut child: Child = Command::new(path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| format!("Spectrum helper could not start: {err}"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Spectrum helper produced no output.".to_string())?;
    let reader = BufReader::new(stdout);
    for line in reader.lines() {
        let Ok(line) = line else { break };
        if let Ok(parsed) = serde_json::from_str::<HelperLine>(&line) {
            if let Ok(mut slot) = latest.lock() {
                *slot = Spectrum {
                    ok: parsed.ok,
                    bands: if parsed.bands.len() == BANDS {
                        parsed.bands
                    } else {
                        vec![0.0; BANDS]
                    },
                    level: parsed.level,
                    error: parsed.error,
                };
            }
        }
    }
    let _ = child.kill();
    Err("Spectrum helper stopped.".into())
}

#[derive(serde::Deserialize)]
struct HelperLine {
    ok: bool,
    bands: Vec<f32>,
    level: f32,
    error: Option<String>,
}
