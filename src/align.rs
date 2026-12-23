use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const MODELS: [&str; 3] = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"];

#[derive(Debug, Deserialize)]
pub struct AlignRequest {
    pub originals: Vec<String>,
    pub paste: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub api_key: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AlignResponse {
    pub lines: Vec<Option<String>>,
    pub engine: String,
}

#[derive(Debug, Deserialize)]
struct GeminiAssign {
    lines: Vec<Option<String>>,
}

pub fn gemini_key(request_key: Option<&str>) -> Option<String> {
    request_key
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            std::env::var("GEMINI_API_KEY")
                .ok()
                .map(|key| key.trim().to_string())
                .filter(|key| !key.is_empty())
        })
        .or_else(|| {
            std::env::var("GOOGLE_API_KEY")
                .ok()
                .map(|key| key.trim().to_string())
                .filter(|key| !key.is_empty())
        })
}

pub async fn align_with_gemini(req: &AlignRequest) -> Result<AlignResponse> {
    let key = gemini_key(req.api_key.as_deref()).ok_or_else(|| anyhow!("Gemini API key is missing"))?;
    if req.originals.is_empty() {
        return Err(anyhow!("No lyric lines to match"));
    }
    if req.paste.trim().is_empty() {
        return Err(anyhow!("Paste a translation first"));
    }

    let prompt = build_prompt(req);
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()?;

    let mut last_err = anyhow!("Gemini could not match the pasted lines");
    for model in MODELS {
        match call_gemini(&http, model, &key, &prompt).await {
            Ok(lines) => {
                let cleaned = sanitize_lines(&req.originals, &req.paste, lines)?;
                return Ok(AlignResponse {
                    lines: cleaned,
                    engine: "gemini".into(),
                });
            }
            Err(err) => last_err = err,
        }
    }
    Err(last_err)
}

async fn call_gemini(http: &reqwest::Client, model: &str, key: &str, prompt: &str) -> Result<Vec<Option<String>>> {
    match request_gemini(http, model, key, prompt, true).await {
        Ok(lines) => Ok(lines),
        Err(err) => {
            let message = format!("{err:#}");
            if message.contains("thinking") || message.contains("INVALID_ARGUMENT") {
                request_gemini(http, model, key, prompt, false).await
            } else {
                Err(err)
            }
        }
    }
}

async fn request_gemini(
    http: &reqwest::Client,
    model: &str,
    key: &str,
    prompt: &str,
    thinking: bool,
) -> Result<Vec<Option<String>>> {
    let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
    let mut generation = json!({
        "responseMimeType": "application/json"
    });
    if thinking {
        generation["thinkingConfig"] = json!({ "thinkingLevel": "MINIMAL" });
    }
    let body = json!({
        "contents": [{ "parts": [{ "text": prompt }] }],
        "generationConfig": generation
    });
    let response = http
        .post(url)
        .header("x-goog-api-key", key)
        .json(&body)
        .send()
        .await
        .context("Gemini request failed")?;
    let status = response.status();
    let payload: Value = response.json().await.context("Gemini returned unreadable JSON")?;
    if !status.is_success() {
        let message = payload
            .pointer("/error/message")
            .and_then(Value::as_str)
            .unwrap_or("Gemini rejected the match request");
        return Err(anyhow!("{message}"));
    }
    let text = extract_text(&payload).ok_or_else(|| anyhow!("Gemini returned no match"))?;
    parse_assign(&text)
}

fn extract_text(payload: &Value) -> Option<String> {
    let parts = payload.pointer("/candidates/0/content/parts")?.as_array()?;
    let mut chunks = Vec::new();
    for part in parts {
        if part.get("thought").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        if let Some(text) = part.get("text").and_then(Value::as_str) {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                chunks.push(trimmed.to_string());
            }
        }
    }
    if chunks.is_empty() {
        None
    } else {
        Some(chunks.join(""))
    }
}

fn parse_assign(text: &str) -> Result<Vec<Option<String>>> {
    let cleaned = strip_fences(text);
    if let Ok(parsed) = serde_json::from_str::<GeminiAssign>(cleaned) {
        return Ok(parsed.lines);
    }
    if let Ok(lines) = serde_json::from_str::<Vec<Option<String>>>(cleaned) {
        return Ok(lines);
    }
    Err(anyhow!("Gemini match was not valid JSON"))
}

fn strip_fences(text: &str) -> &str {
    let trimmed = text.trim();
    let without_start = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed)
        .trim();
    without_start.strip_suffix("```").unwrap_or(without_start).trim()
}

fn build_prompt(req: &AlignRequest) -> String {
    let originals = req
        .originals
        .iter()
        .enumerate()
        .map(|(i, line)| format!("{i}: {line}"))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "Assign an existing human translation to lyric lines.\n\
         Do not translate, rewrite, shorten, or invent any text.\n\
         Use only wording that already appears in the pasted translation.\n\
         Extra titles, credits, section labels, and notes should stay unused.\n\
         If one lyric line was translated across two pasted lines, join those pasted lines with a space.\n\
         If two lyric lines share one pasted translation, repeat that pasted translation on both lines.\n\
         Assign a translation to every lyric line.\n\
         Use every pasted translation line. Do not leave a pasted line unused unless it is a title, credit, section label, or note.\n\
         If there are fewer pasted lines than lyric lines, share a pasted line across neighboring lyric lines.\n\
         If there are more pasted lines than lyric lines, join the extra pasted lines onto the lyric they belong to.\n\
         Do not return null for a lyric line while any pasted translation line is still unused.\n\
         Keep the original punctuation from the paste.\n\
         Return JSON only, with one entry per lyric line, in order:\n\
         {{\"lines\":[\"translation or null\", ...]}}\n\
         Song: {} — {}\n\
         Lyric lines:\n{}\n\
         Pasted translation:\n{}",
        req.title.as_deref().unwrap_or(""),
        req.artist.as_deref().unwrap_or(""),
        originals,
        req.paste
    )
}

fn sanitize_lines(originals: &[String], paste: &str, lines: Vec<Option<String>>) -> Result<Vec<Option<String>>> {
    if lines.len() != originals.len() {
        return Err(anyhow!("Gemini returned the wrong number of lines"));
    }
    let paste_norm = normalize(paste);
    let paste_lines = paste_fragments(paste);
    let mut out = Vec::with_capacity(lines.len());
    for line in lines {
        match line {
            Some(text) => {
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    out.push(None);
                    continue;
                }
                if paste_contains(&paste_norm, trimmed) {
                    out.push(Some(trimmed.to_string()));
                    continue;
                }
                if let Some(recovered) = recover_from_paste(trimmed, &paste_lines, &paste_norm) {
                    out.push(Some(recovered));
                    continue;
                }
                out.push(None);
            }
            None => out.push(None),
        }
    }
    let assigned = out.iter().filter(|line| line.is_some()).count();
    if assigned == 0 {
        return Err(anyhow!("Gemini did not assign any pasted lines"));
    }
    if originals.len() >= 4 && assigned * 2 < originals.len() {
        return Err(anyhow!("Gemini assigned too few pasted lines"));
    }
    Ok(out)
}

fn paste_fragments(paste: &str) -> Vec<String> {
    paste
        .replace('\r', "\n")
        .split('\n')
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn recover_from_paste(text: &str, paste_lines: &[String], paste_norm: &str) -> Option<String> {
    let want = normalize(text);
    if want.is_empty() {
        return None;
    }
    if let Some(exact) = paste_lines.iter().find(|line| normalize(line) == want) {
        return Some(exact.clone());
    }
    for window in 2..=3 {
        if paste_lines.len() < window {
            break;
        }
        for start in 0..=paste_lines.len() - window {
            let joined = paste_lines[start..start + window].join(" ");
            if normalize(&joined) == want {
                return Some(joined);
            }
        }
    }
    if paste_norm.contains(&want) {
        return Some(text.trim().to_string());
    }
    None
}

fn paste_contains(paste_norm: &str, text: &str) -> bool {
    let joined = normalize(text);
    if joined.is_empty() {
        return false;
    }
    if paste_norm.contains(&joined) {
        return true;
    }
    text.split_whitespace()
        .map(normalize)
        .filter(|part| !part.is_empty())
        .all(|part| paste_norm.contains(&part))
}

fn normalize(text: &str) -> String {
    text.chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}
