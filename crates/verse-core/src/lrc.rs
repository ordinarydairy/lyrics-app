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
        if is_credit_line(&text) || meta_re().is_match(&text) {
            continue;
        }
        if text.is_empty() {
            for t in times {
                out.push((Some(t), String::new()));
            }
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
            let translated = if text.trim().is_empty() {
                None
            } else {
                match time {
                    Some(ms) => translation
                        .iter()
                        .filter_map(|(t, s)| t.map(|tt| (tt.abs_diff(*ms), s)))
                        .min_by_key(|(d, _)| *d)
                        .filter(|(d, _)| *d <= 450)
                        .map(|(_, s)| s.clone()),
                    None => translation.get(i).map(|(_, s)| s.clone()),
                }
                .filter(|s| !s.trim().is_empty() && s.trim() != text.trim())
            };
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
        if is_credit_line(&original) {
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
            if is_credit_line(&original) {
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
        if is_credit_line(&original) {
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
        if is_credit_line(&original) {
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
        if is_credit_line(&original) {
            continue;
        }
        if original.is_empty() && time_ms.is_none() {
            continue;
        }
        let translation = if original.is_empty() {
            None
        } else {
            translation.map(|(_, text)| text)
        };
        out.push(LyricLine {
            time_ms,
            original,
            translation,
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

/// Letters and digits only, lowercased, so two transcriptions of a line compare equal.
fn line_key(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .filter(|ch| ch.is_alphanumeric())
        .collect()
}

/// Lines somebody sings: not the empty or symbol-only lines that mark a break.
fn is_sung(line: &LyricLine) -> bool {
    line.original.chars().any(char::is_alphanumeric)
}

/// Copies word times onto lines. The same text within a few seconds wins over a line that is only
/// close in time, and each timed line is used once.
pub fn attach_words(lines: &mut [LyricLine], timed: &[LyricLine]) -> usize {
    const SAME_TEXT_MS: u32 = 2500;
    const NEAR_MS: u32 = 900;
    let keys: Vec<String> = timed.iter().map(|item| line_key(&item.original)).collect();
    let mut used = vec![false; timed.len()];
    let mut attached = 0;
    for line in lines.iter_mut().filter(|line| is_sung(line)) {
        let Some(time) = line.time_ms else {
            continue;
        };
        let key = line_key(&line.original);
        let found = timed
            .iter()
            .enumerate()
            .filter(|(i, item)| !used[*i] && !item.words.is_empty())
            .filter_map(|(i, item)| {
                let away = item.time_ms?.abs_diff(time);
                let other_text = keys[i] != key;
                (away <= if other_text { NEAR_MS } else { SAME_TEXT_MS }).then_some((other_text, away, i))
            })
            .min();
        if let Some((_, _, i)) = found {
            line.words = timed[i].words.clone();
            used[i] = true;
            attached += 1;
        }
    }
    attached
}

/// Share of the sung lines in `timed` whose text also appears in `lines`.
pub fn text_agreement(lines: &[LyricLine], timed: &[LyricLine]) -> f64 {
    let known: std::collections::HashSet<String> = lines.iter().map(|line| line_key(&line.original)).collect();
    let sung: Vec<&LyricLine> = timed.iter().filter(|line| is_sung(line)).collect();
    if sung.is_empty() {
        return 0.0;
    }
    let same = sung.iter().filter(|line| known.contains(&line_key(&line.original))).count();
    same as f64 / sung.len() as f64
}

/// Overlap of two songs' words from 0 to 1, by runs of three characters, so it does not matter
/// where each one breaks its lines.
pub fn text_similarity(a: &[LyricLine], b: &[LyricLine]) -> f64 {
    let runs = |lines: &[LyricLine]| -> std::collections::HashSet<[char; 3]> {
        let text: Vec<char> = lines.iter().flat_map(|line| line_key(&line.original).chars().collect::<Vec<_>>()).collect();
        text.windows(3).map(|run| [run[0], run[1], run[2]]).collect()
    };
    let (a, b) = (runs(a), runs(b));
    let all = a.union(&b).count();
    if all == 0 {
        return 0.0;
    }
    a.intersection(&b).count() as f64 / all as f64
}

/// Drops an opening "Title - Artist" line. Some libraries put the song's own name in the first line.
pub fn drop_title_line(lines: &mut Vec<LyricLine>, title: &str) {
    let title = line_key(title);
    let is_title = lines.first().is_some_and(|line| {
        line.original
            .split_once(" - ")
            .is_some_and(|(name, _)| !title.is_empty() && line_key(name).starts_with(&title))
    });
    if is_title && lines.len() > 1 {
        lines.remove(0);
    }
}

/// Puts the translations of `existing` on the lines of `base`, by the same text first and then by time.
pub fn carry_translations(base: &[LyricLine], existing: &[LyricLine]) -> Vec<LyricLine> {
    const SAME_TEXT_MS: u32 = 5000;
    let by_time = overlay_translation(base, existing);
    by_time
        .into_iter()
        .map(|mut line| {
            let key = line_key(&line.original);
            let Some(ms) = line.time_ms.filter(|_| !key.is_empty()) else {
                return line;
            };
            let same = existing
                .iter()
                .filter(|item| item.translation.is_some() && line_key(&item.original) == key)
                .filter_map(|item| item.time_ms.map(|t| (t.abs_diff(ms), item)))
                .filter(|(away, _)| *away <= SAME_TEXT_MS)
                .min_by_key(|(away, _)| *away);
            if let Some((_, item)) = same {
                line.translation = item.translation.clone();
            }
            line
        })
        .collect()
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
            .filter(|text| {
                !line.original.trim().is_empty()
                    && !text.trim().is_empty()
                    && text.trim() != line.original.trim()
            });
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

/// Share of the sung lines that have word times.
pub fn word_coverage(lines: &[LyricLine]) -> f64 {
    let sung = lines.iter().filter(|line| is_sung(line)).count();
    if sung == 0 {
        return 0.0;
    }
    let timed = lines.iter().filter(|line| is_sung(line) && !line.words.is_empty()).count();
    timed as f64 / sung as f64
}

/// Whether the word times are complete enough to call the song word-timed. A fragment that stops
/// partway would light words for a while and then quietly fall back to whole lines.
pub fn has_word_timing(lines: &[LyricLine]) -> bool {
    let Some(last_sung) = last_sung_ms(lines) else {
        return false;
    };
    let last_timed = lines
        .iter()
        .filter(|line| !line.words.is_empty())
        .filter_map(|line| line.time_ms)
        .max()
        .unwrap_or(0);
    word_coverage(lines) >= 0.6 && last_timed as f64 >= last_sung as f64 * 0.8
}

/// When the last sung line starts. Trailing empty lines are a marker for the end of the track, not lyrics.
pub fn last_sung_ms(lines: &[LyricLine]) -> Option<u32> {
    lines.iter().filter(|line| is_sung(line)).filter_map(|line| line.time_ms).max()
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
    fn keeps_empty_timed_lines_for_instrumental_breaks() {
        let lines = parse_lrc("[00:12.00]Hello night\n[00:20.00]\n[00:28.00]Stay with me\n");
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[1], (Some(20_000), String::new()));
        let merged = merge_translation(&lines, &parse_lrc("[00:20.10]instrumental translation\n"));
        assert_eq!(merged[1].original, "");
        assert_eq!(merged[1].translation, None);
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

    fn timed_line(ms: u32, text: &str, words: bool) -> LyricLine {
        LyricLine {
            time_ms: Some(ms),
            original: text.into(),
            translation: None,
            words: if words {
                vec![LyricWord { time_ms: ms, duration_ms: 400, text: text.into() }]
            } else {
                vec![]
            },
        }
    }

    #[test]
    fn a_fragment_of_word_times_is_not_word_timing() {
        let full: Vec<_> = (0..10).map(|i| timed_line(i * 1000, "la", true)).collect();
        let start_only: Vec<_> = (0..10).map(|i| timed_line(i * 1000, "la", i < 3)).collect();
        assert!(has_word_timing(&full));
        assert!(!has_word_timing(&start_only));
        assert!(!has_word_timing(&[]));
    }

    #[test]
    fn breaks_and_end_markers_do_not_count_against_word_timing() {
        let mut lines: Vec<_> = (0..4).map(|i| timed_line(i * 1000, "la", true)).collect();
        lines.push(timed_line(90_000, "", false));
        assert!(has_word_timing(&lines));
        assert_eq!(last_sung_ms(&lines), Some(3000));
    }

    #[test]
    fn words_go_to_the_line_with_the_same_text() {
        let mut lines = vec![timed_line(1000, "One", false), timed_line(1800, "Two", false)];
        let timed = vec![timed_line(1700, "one", true), timed_line(2500, "two", true)];
        assert_eq!(attach_words(&mut lines, &timed), 2);
        assert_eq!(lines[0].words[0].text, "one");
        assert_eq!(lines[1].words[0].text, "two");
    }

    #[test]
    fn translations_follow_the_text_when_times_differ() {
        let mut old = timed_line(1000, "Hello", false);
        old.translation = Some("Bonjour".into());
        let carried = carry_translations(&[timed_line(3000, "hello", true)], &[old]);
        assert_eq!(carried[0].translation.as_deref(), Some("Bonjour"));
        assert_eq!(carried[0].words.len(), 1);
    }

    #[test]
    fn compares_words_without_minding_line_breaks() {
        let a = [timed_line(0, "one two", false), timed_line(1, "three four", false)];
        let b = [timed_line(0, "One two three", false), timed_line(1, "four", false)];
        let other = [timed_line(0, "nothing alike here", false)];
        assert_eq!(text_similarity(&a, &b), 1.0);
        assert!(text_similarity(&a, &other) < 0.1);
    }

    #[test]
    fn drops_the_songs_own_name_but_not_a_lyric() {
        let mut lines = vec![timed_line(0, "Belle (Live) - Garou", true), timed_line(1, "Belle - oh", true)];
        drop_title_line(&mut lines, "Belle");
        assert_eq!(lines.len(), 1);
        let mut sung = vec![timed_line(0, "Belle", true), timed_line(1, "Oh", true)];
        drop_title_line(&mut sung, "Belle");
        assert_eq!(sung.len(), 2);
    }
}
