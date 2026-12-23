use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LyricWord {
    pub time_ms: u32,
    pub duration_ms: u32,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LyricLine {
    pub time_ms: Option<u32>,
    pub original: String,
    pub translation: Option<String>,
    #[serde(default)]
    pub words: Vec<LyricWord>,
}

fn time_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]").unwrap())
}

fn meta_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\[([A-Za-z][A-Za-z0-9_-]*):").unwrap())
}

fn yrc_line_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\[(\d+),(\d+)\]").unwrap())
}

fn yrc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\((\d+),(\d+),\d+\)").unwrap())
}

fn ttml_p_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?s)<p\b([^>]*)>(.*?)</p>"#).unwrap())
}

fn ttml_span_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?s)<span\b([^>]*)>(.*?)</span>"#).unwrap())
}

fn qrc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\((\d+),(\d+)\)").unwrap())
}

fn krc_word_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<(\d+),(\d+),\d+>").unwrap())
}

fn attr_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"([:\w-]+)="([^"]*)""#).unwrap())
}

pub fn is_credit_line(text: &str) -> bool {
    let t = text.trim();
    let lower = t.to_lowercase();
    const PREFIXES: &[&str] = &[
        "作词", "作曲", "编曲", "制作人", "製作人", "作詞", "編曲",
        "lyrics by", "composed by", "arranged by", "produced by", "producer",
        "written by", "music by",
    ];
    PREFIXES.iter().any(|p| lower.starts_with(p) || t.starts_with(p))
        || t.contains(" : ") && t.chars().count() < 40
}

pub fn parse_lrc(input: &str) -> Vec<(Option<u32>, String)> {
    let mut out = Vec::new();
    for raw in input.lines() {
        let line = raw.trim();
        if line.is_empty() || meta_re().is_match(line) {
            continue;
        }
        let mut times = Vec::new();
        let mut rest = line;
        while let Some(caps) = time_re().captures(rest) {
            let m = caps.get(0).unwrap();
            if m.start() != 0 {
                break;
            }
            let min: u32 = caps[1].parse().unwrap_or(0);
            let sec: u32 = caps[2].parse().unwrap_or(0);
            let frac = caps.get(3).map(|g| g.as_str()).unwrap_or("0");
            let ms_frac = match frac.len() {
                1 => frac.parse::<u32>().unwrap_or(0) * 100,
                2 => frac.parse::<u32>().unwrap_or(0) * 10,
                _ => frac.chars().take(3).collect::<String>().parse::<u32>().unwrap_or(0),
            };
            times.push(min * 60_000 + sec * 1_000 + ms_frac);
            rest = &rest[m.end()..];
        }
        let text = rest.trim().to_string();
        if text.is_empty() || is_credit_line(&text) || meta_re().is_match(&text) {
            continue;
        }
        if times.is_empty() {
            out.push((None, text));
        } else {
            for t in times {
                out.push((Some(t), text.clone()));
            }
        }
    }
    out.sort_by_key(|(t, _)| t.unwrap_or(u32::MAX));
    out
}

pub fn merge_translation(
    original: &[(Option<u32>, String)],
    translation: &[(Option<u32>, String)],
) -> Vec<LyricLine> {
    original
        .iter()
        .enumerate()
        .map(|(i, (time, text))| {
            let translated = match time {
                Some(ms) => translation
                    .iter()
                    .filter_map(|(t, s)| t.map(|tt| (tt.abs_diff(*ms), s)))
                    .min_by_key(|(d, _)| *d)
                    .filter(|(d, _)| *d <= 450)
                    .map(|(_, s)| s.clone()),
                None => translation.get(i).map(|(_, s)| s.clone()),
            }
            .filter(|s| !s.trim().is_empty() && s.trim() != text.trim());
            LyricLine {
                time_ms: *time,
                original: text.clone(),
                translation: translated,
                words: Vec::new(),
            }
        })
        .collect()
}

pub fn looks_like_lrc(input: &str) -> bool {
    time_re().is_match(input)
}

pub fn looks_like_yrc(input: &str) -> bool {
    input.lines().any(|line| yrc_line_re().is_match(line.trim()) && line.contains('('))
}

pub fn parse_yrc(input: &str) -> Vec<LyricLine> {
    let mut out = Vec::new();
    for raw in input.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('{') {
            continue;
        }
        let Some(caps) = yrc_line_re().captures(line) else {
            continue;
        };
        let start: u32 = caps[1].parse().unwrap_or(0);
        let rest = &line[caps.get(0).unwrap().end()..];
        let mut words = Vec::new();
        let mut cursor = 0;
        let matches: Vec<_> = yrc_word_re().captures_iter(rest).collect();
        for (i, caps) in matches.iter().enumerate() {
            let m = caps.get(0).unwrap();
            if m.start() < cursor {
                continue;
            }
            let time_ms: u32 = caps[1].parse().unwrap_or(0);
            let duration_ms: u32 = caps[2].parse().unwrap_or(0);
            let text_end = matches
                .get(i + 1)
                .and_then(|next| next.get(0).map(|n| n.start()))
                .unwrap_or(rest.len());
            let text = rest[m.end()..text_end].to_string();
            cursor = text_end;
            if text.is_empty() {
                continue;
            }
            words.push(LyricWord {
                time_ms,
                duration_ms,
                text,
            });
        }
        let original: String = words.iter().map(|w| w.text.as_str()).collect();
        let original = original.trim().to_string();
        if original.is_empty() || is_credit_line(&original) {
            continue;
        }
        out.push(LyricLine {
            time_ms: Some(start),
            original,
            translation: None,
            words,
        });
    }
    out
}

pub fn looks_like_qrc(input: &str) -> bool {
    input.lines().any(|line| yrc_line_re().is_match(line.trim()) && line.contains('('))
}

pub fn parse_qrc(input: &str) -> Vec<LyricLine> {
    let mut out = Vec::new();
    for raw in input.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('{') {
            continue;
        }
        let Some(caps) = yrc_line_re().captures(line) else {
            continue;
        };
        let start: u32 = caps[1].parse().unwrap_or(0);
        let rest = &line[caps.get(0).unwrap().end()..];
        let mut words = Vec::new();
        let mut cursor = 0;
        for caps in qrc_word_re().captures_iter(rest) {
            let m = caps.get(0).unwrap();
            if m.start() < cursor {
                continue;
            }
            let text = rest[cursor..m.start()].to_string();
            let time_ms: u32 = caps[1].parse().unwrap_or(0);
            let duration_ms: u32 = caps[2].parse().unwrap_or(0);
            cursor = m.end();
            if text.is_empty() {
                continue;
            }
            words.push(LyricWord {
                time_ms,
                duration_ms,
                text,
            });
        }
        if words.is_empty() {
            let original = rest.trim().to_string();
            if original.is_empty() || is_credit_line(&original) {
                continue;
            }
            out.push(LyricLine {
                time_ms: Some(start),
                original,
                translation: None,
                words: Vec::new(),
            });
            continue;
        }
        let original: String = words.iter().map(|w| w.text.as_str()).collect();
        let original = original.trim().to_string();
        if original.is_empty() || is_credit_line(&original) {
            continue;
        }
        out.push(LyricLine {
            time_ms: Some(start),
            original,
            translation: None,
            words,
        });
    }
    out
}

pub fn parse_krc(input: &str) -> Vec<LyricLine> {
    let mut out = Vec::new();
    for raw in input.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('[') && !yrc_line_re().is_match(line) {
            continue;
        }
        let Some(caps) = yrc_line_re().captures(line) else {
            continue;
        };
        let start: u32 = caps[1].parse().unwrap_or(0);
        let rest = &line[caps.get(0).unwrap().end()..];
        let mut words = Vec::new();
        let matches: Vec<_> = krc_word_re().captures_iter(rest).collect();
        for (i, caps) in matches.iter().enumerate() {
            let m = caps.get(0).unwrap();
            let offset: u32 = caps[1].parse().unwrap_or(0);
            let duration_ms: u32 = caps[2].parse().unwrap_or(0);
            let text_end = matches
                .get(i + 1)
                .and_then(|next| next.get(0).map(|n| n.start()))
                .unwrap_or(rest.len());
            let text = rest[m.end()..text_end].to_string();
            if text.is_empty() {
                continue;
            }
            words.push(LyricWord {
                time_ms: start.saturating_add(offset),
                duration_ms,
                text,
            });
        }
        let original: String = if words.is_empty() {
            rest.trim().to_string()
        } else {
            words.iter().map(|w| w.text.as_str()).collect()
        };
        let original = original.trim().to_string();
        if original.is_empty() || is_credit_line(&original) {
            continue;
        }
        out.push(LyricLine {
            time_ms: Some(start),
            original,
            translation: None,
            words,
        });
    }
    out
}

pub fn parse_ttml(input: &str) -> Vec<LyricLine> {
    let mut out = Vec::new();
    for caps in ttml_p_re().captures_iter(input) {
        let attrs = parse_attrs(&caps[1]);
        let body = &caps[2];
        let time_ms = attrs.get("begin").and_then(|s| parse_clock(s));
        let mut words: Vec<LyricWord> = Vec::new();
        let mut translation = None;
        let mut cursor = 0;
        for span in ttml_span_re().captures_iter(body) {
            let m = span.get(0).unwrap();
            if m.start() > cursor {
                let gap = decode_xml(&strip_tags(&body[cursor..m.start()]));
                if !gap.is_empty() {
                    if let Some(last) = words.last_mut() {
                        last.text.push_str(&gap);
                    }
                }
            }
            cursor = m.end();
            let span_attrs = parse_attrs(&span[1]);
            let role = span_attrs.get("ttm:role").map(String::as_str).unwrap_or("");
            let text = decode_xml(&strip_tags(&span[2]));
            if role == "x-translation" {
                if translation.is_none() && !text.trim().is_empty() {
                    translation = Some((
                        span_attrs
                            .get("xml:lang")
                            .cloned()
                            .unwrap_or_else(|| "und".into()),
                        text,
                    ));
                }
                continue;
            }
            if role == "x-roman" {
                continue;
            }
            if text.is_empty() {
                continue;
            }
            let begin = span_attrs
                .get("begin")
                .and_then(|s| parse_clock(s))
                .or(time_ms)
                .unwrap_or(0);
            let end = span_attrs
                .get("end")
                .and_then(|s| parse_clock(s))
                .unwrap_or(begin);
            words.push(LyricWord {
                time_ms: begin,
                duration_ms: end.saturating_sub(begin),
                text,
            });
        }
        if cursor < body.len() {
            let gap = decode_xml(&strip_tags(&body[cursor..]));
            if !gap.is_empty() {
                if let Some(last) = words.last_mut() {
                    last.text.push_str(&gap);
                }
            }
        }
        let original = if words.is_empty() {
            decode_xml(&strip_tags(body)).trim().to_string()
        } else {
            words.iter().map(|w| w.text.as_str()).collect::<String>().trim().to_string()
        };
        if original.is_empty() || is_credit_line(&original) {
            continue;
        }
        out.push(LyricLine {
            time_ms,
            original,
            translation: translation.map(|(_, text)| text),
            words,
        });
    }
    out
}

pub fn ttml_translation_language(input: &str) -> Option<String> {
    for caps in ttml_span_re().captures_iter(input) {
        let attrs = parse_attrs(&caps[1]);
        if attrs.get("ttm:role").map(String::as_str) == Some("x-translation") {
            return attrs.get("xml:lang").cloned();
        }
    }
    None
}

pub fn attach_words(lines: &mut [LyricLine], timed: &[LyricLine]) -> usize {
    let mut attached = 0;
    for line in lines.iter_mut() {
        let Some(time) = line.time_ms else {
            continue;
        };
        let Some(src) = timed
            .iter()
            .filter(|item| item.time_ms.is_some() && !item.words.is_empty())
            .min_by_key(|item| item.time_ms.unwrap().abs_diff(time))
        else {
            continue;
        };
        if src.time_ms.unwrap().abs_diff(time) <= 900 {
            line.words = src.words.clone();
            attached += 1;
        }
    }
    attached
}

pub fn overlay_translation(base: &[LyricLine], existing: &[LyricLine]) -> Vec<LyricLine> {
    base.iter()
        .map(|line| {
            let translation = match line.time_ms {
                Some(ms) => existing
                    .iter()
                    .filter_map(|item| {
                        item.time_ms
                            .zip(item.translation.clone())
                            .map(|(t, text)| (t.abs_diff(ms), text))
                    })
                    .min_by_key(|(d, _)| *d)
                    .filter(|(d, _)| *d <= 700)
                    .map(|(_, text)| text),
                None => None,
            }
            .or_else(|| line.translation.clone())
            .filter(|text| !text.trim().is_empty() && text.trim() != line.original.trim());
            LyricLine {
                time_ms: line.time_ms,
                original: line.original.clone(),
                translation,
                words: line.words.clone(),
            }
        })
        .collect()
}

pub fn word_line_count(lines: &[LyricLine]) -> usize {
    lines.iter().filter(|line| !line.words.is_empty()).count()
}

pub fn translation_language(text: &str) -> &'static str {
    let mut cjk = 0usize;
    let mut hangul = 0usize;
    let mut kana = 0usize;
    let mut latin = 0usize;
    for ch in text.chars() {
        match ch {
            '\u{AC00}'..='\u{D7AF}' => hangul += 1,
            '\u{3040}'..='\u{30FF}' => kana += 1,
            '\u{4E00}'..='\u{9FFF}' => cjk += 1,
            'A'..='Z' | 'a'..='z' => latin += 1,
            _ => {}
        }
    }
    if hangul > latin && hangul > cjk {
        "ko"
    } else if kana > 0 && kana >= cjk {
        "ja"
    } else if cjk > latin {
        "zh"
    } else if latin > 0 {
        "en"
    } else {
        "und"
    }
}

fn parse_attrs(input: &str) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    for caps in attr_re().captures_iter(input) {
        out.insert(caps[1].to_string(), caps[2].to_string());
    }
    out
}

fn parse_clock(input: &str) -> Option<u32> {
    let raw = input.trim();
    if raw.is_empty() {
        return None;
    }
    let parts: Vec<&str> = raw.split(':').collect();
    let seconds = match parts.as_slice() {
        [sec] => sec.parse::<f64>().ok()?,
        [min, sec] => min.parse::<f64>().ok()? * 60.0 + sec.parse::<f64>().ok()?,
        [hour, min, sec] => {
            hour.parse::<f64>().ok()? * 3600.0
                + min.parse::<f64>().ok()? * 60.0
                + sec.parse::<f64>().ok()?
        }
        _ => return None,
    };
    Some((seconds * 1000.0).round() as u32)
}

fn strip_tags(input: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn decode_xml(input: &str) -> String {
    input
        .replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_timestamps_and_merges_nearby_translation() {
        let original = parse_lrc("[00:12.00]Hello night\n[00:16.50]Stay with me\n");
        let translation = parse_lrc("[00:12.10]こんばんは\n[00:16.40]そばにいて\n");
        let merged = merge_translation(&original, &translation);
        assert_eq!(merged[0].translation.as_deref(), Some("こんばんは"));
        assert_eq!(merged[1].time_ms, Some(16_500));
    }

    #[test]
    fn detects_english_translation() {
        assert_eq!(translation_language("I keep the lamp on"), "en");
        assert_eq!(translation_language("我把灯留着"), "zh");
    }

    #[test]
    fn drops_credit_lines() {
        let lines = parse_lrc("[00:01.00]作词 : Someone\n[00:12.00]Hello night\n");
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].1, "Hello night");
    }

    #[test]
    fn drops_lrc_metadata_tags() {
        let lines = parse_lrc("[source:import]\n[manual:1]\n[00:12.00]Hello night\n[00:16.50][manual:1]\n");
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].1, "Hello night");
    }

    #[test]
    fn parses_yrc_words_and_keeps_parentheses() {
        let lines = parse_yrc("[1200,800](1200,300,0)Go (oh)\n[24080,800](24080,280,0)半(24360,210,0)夜\n");
        assert_eq!(lines[0].original, "Go (oh)");
        assert_eq!(lines[0].words[0].text, "Go (oh)");
        assert_eq!(lines[1].words.len(), 2);
        assert_eq!(lines[1].words[1].time_ms, 24360);
        assert_eq!(lines[1].original, "半夜");
    }

    #[test]
    fn parses_ttml_word_spans_and_skips_romanization() {
        let ttml = r#"<p begin="1.372" end="2.705"><span begin="1.372" end="1.749">夢</span><span begin="1.749" end="1.972">な</span><span ttm:role="x-translation" xml:lang="zh-CN">如果只是一场梦</span><span ttm:role="x-roman">yu me</span></p><p begin="27.173" end="28.516"><span begin="27.173" end="27.407">I&apos;ve</span> <span begin="27.407" end="27.510">been</span></p>"#;
        let lines = parse_ttml(ttml);
        assert_eq!(lines[0].original, "夢な");
        assert_eq!(lines[0].words.len(), 2);
        assert_eq!(lines[0].translation.as_deref(), Some("如果只是一场梦"));
        assert_eq!(lines[1].original, "I've been");
        assert_eq!(lines[1].words[0].text, "I've ");
        assert_eq!(ttml_translation_language(ttml).as_deref(), Some("zh-CN"));
    }

    #[test]
    fn attaches_words_by_nearby_line_time() {
        let original = parse_lrc("[00:01.40]夢ならば\n");
        let mut lines = merge_translation(&original, &[]);
        let timed = parse_ttml(r#"<p begin="1.372" end="2.705"><span begin="1.372" end="1.749">夢</span><span begin="1.749" end="2.705">ならば</span></p>"#);
        assert_eq!(attach_words(&mut lines, &timed), 1);
        assert_eq!(lines[0].words.len(), 2);
    }

    #[test]
    fn parses_qrc_words_after_text() {
        let lines = parse_qrc("[1200,800]Go (oh)(1200,300)now(1500,200)\n");
        assert_eq!(lines[0].original, "Go (oh)now");
        assert_eq!(lines[0].words.len(), 2);
        assert_eq!(lines[0].words[1].time_ms, 1500);
    }

    #[test]
    fn parses_krc_word_offsets() {
        let lines = parse_krc("[24080,800]<0,280,0>半<280,210,0>夜\n");
        assert_eq!(lines[0].words.len(), 2);
        assert_eq!(lines[0].words[1].time_ms, 24360);
        assert_eq!(lines[0].original, "半夜");
    }
}
