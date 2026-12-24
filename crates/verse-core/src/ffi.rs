//! The door Swift comes in through: one function that takes a request as JSON and answers with JSON.

use crate::api::{self, Failure};
use crate::sources::Client;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::sync::OnceLock;
use tokio::runtime::{Builder, Runtime};

/// Called once for every request, on a background thread. `reply` is only valid during the call.
type Done = extern "C" fn(token: u64, reply: *const c_char);

#[derive(Deserialize)]
struct Request {
    method: String,
    #[serde(default)]
    params: Value,
}

struct Engine {
    runtime: Runtime,
    client: Client,
}

fn engine() -> Result<&'static Engine, &'static str> {
    static ENGINE: OnceLock<Result<Engine, String>> = OnceLock::new();
    ENGINE
        .get_or_init(|| {
            let runtime = Builder::new_multi_thread()
                .worker_threads(2)
                .thread_name("verse-engine")
                .enable_all()
                .build()
                .map_err(|err| err.to_string())?;
            let client = Client::new().map_err(|err| err.to_string())?;
            Ok(Engine { runtime, client })
        })
        .as_ref()
        .map_err(|_| "The lyric engine could not start.")
}

/// Starts a request such as `{"method":"lyrics","params":{"title":"…"}}` and returns at once.
/// The reply is `{"ok":…}`, or `{"error":"a sentence to show"}`.
///
/// # Safety
/// `request` must be null or point to a string that ends in a zero byte.
#[no_mangle]
pub unsafe extern "C" fn verse_request(request: *const c_char, token: u64, done: Done) {
    let text = if request.is_null() {
        String::new()
    } else {
        CStr::from_ptr(request).to_string_lossy().into_owned()
    };
    let engine = match engine() {
        Ok(engine) => engine,
        Err(message) => return reply(token, done, json!({ "error": message })),
    };
    engine.runtime.spawn(async move {
        // A second task, so that a crash in a parser still gets an answer.
        let answer = tokio::spawn(answer(&engine.client, text))
            .await
            .unwrap_or_else(|_| json!({ "error": api::LYRICS_FAILED }));
        reply(token, done, answer);
    });
}

fn reply(token: u64, done: Done, value: Value) {
    // JSON escapes zero bytes, so this cannot fail.
    let text = CString::new(value.to_string()).unwrap_or_default();
    done(token, text.as_ptr());
}

async fn answer(client: &Client, text: String) -> Value {
    let Ok(Request { method, params }) = serde_json::from_str::<Request>(&text) else {
        return json!({ "error": "The app sent a request the lyric engine could not read." });
    };
    let result = match method.as_str() {
        "search" => match read(params) {
            Ok(q) => api::search(client, q).await.map(value),
            Err(err) => Err(err),
        },
        "lyrics" => match read(params) {
            Ok(q) => api::lyrics(client, q).await.map(value),
            Err(err) => Err(err),
        },
        "sources" => match read(params) {
            Ok(q) => Ok(value(api::lyric_sources(client, q).await)),
            Err(err) => Err(err),
        },
        "align" => match read(params) {
            Ok(body) => api::align_lyrics(body).await.map(value),
            Err(err) => Err(err),
        },
        other => Err(Failure::new(
            anyhow::anyhow!("unknown method {other}"),
            "The app asked for something the lyric engine does not have.",
        )),
    };
    match result {
        Ok(value) => json!({ "ok": value }),
        Err(failure) => {
            tracing::warn!("{method} failed: {:#}", failure.err);
            json!({ "error": failure.message })
        }
    }
}

fn read<T: DeserializeOwned>(params: Value) -> Result<T, Failure> {
    serde_json::from_value(params).map_err(|err| Failure::new(err, "The app sent a request the lyric engine could not read."))
}

fn value(data: impl Serialize) -> Value {
    serde_json::to_value(data).unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Sender};
    use std::sync::Mutex;
    use std::time::Duration;

    static REPLIES: Mutex<Option<Sender<(u64, String)>>> = Mutex::new(None);

    extern "C" fn done(token: u64, reply: *const c_char) {
        let text = unsafe { CStr::from_ptr(reply) }.to_string_lossy().into_owned();
        REPLIES.lock().unwrap().as_ref().unwrap().send((token, text)).unwrap();
    }

    #[test]
    fn answers_every_request_with_its_token() {
        let (send, receive) = channel();
        *REPLIES.lock().unwrap() = Some(send);
        let ask = |token: u64, text: &str| {
            let text = CString::new(text).unwrap();
            unsafe { verse_request(text.as_ptr(), token, done) };
            let (back, reply) = receive.recv_timeout(Duration::from_secs(5)).unwrap();
            assert_eq!(back, token);
            serde_json::from_str::<Value>(&reply).unwrap()
        };
        let sample = crate::sample::samples()[0].id;
        let song = ask(1, &format!(r#"{{"method":"lyrics","params":{{"source":"sample","id":"{sample}"}}}}"#));
        assert_eq!(song["ok"]["source"], "sample");
        assert!(!song["ok"]["lines"].as_array().unwrap().is_empty());
        assert!(ask(2, "not json")["error"].is_string());
        assert!(ask(3, r#"{"method":"nope"}"#)["error"].is_string());
        assert_eq!(ask(4, r#"{"method":"search","params":{"q":" "}}"#)["ok"], json!([]));
        unsafe { verse_request(std::ptr::null(), 5, done) };
        assert_eq!(receive.recv_timeout(Duration::from_secs(5)).unwrap().0, 5);
    }
}
