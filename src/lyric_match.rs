//! Song identity matching for lyric lookup.
//! The rules follow what Lyrimuse does, written for this app: settle which song and
//! which recording it is by title, artist, album, and duration, then prefer word timing.
//! Word timing never makes up for a worse title match or for another recording.

#[derive(Debug, Clone, Copy)]
pub struct SongQuery<'a> {
    pub title: &'a str,
    pub artist: &'a str,
    pub album: &'a str,
    pub duration_secs: Option<f64>,
}

#[derive(Debug, Clone, Copy)]
pub struct SongCandidate<'a> {
    pub title: &'a str,
    pub artist: &'a str,
    pub album: &'a str,
    pub duration_secs: Option<f64>,
}

const SOURCE_DURATION_TOLERANCE: f64 = 0.12;
const DURATION_FIT_TOLERANCE: f64 = 0.25;
const CLOSE_DURATION_SECS: f64 = 3.0;
const RECORDING_DURATION_SECS: f64 = 1.5;
/// Two releases of one recording differ by a few seconds of silence. Beyond that it is likely
/// another edit or performance, and its word times would drift from what is playing.
const SAME_TIMELINE_SECS: f64 = 5.0;

pub fn search_queries(title: &str, artist: &str, album: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut push = |value: String| {
        let trimmed = value.split_whitespace().collect::<Vec<_>>().join(" ");
        if !trimmed.is_empty() && !out.iter().any(|seen| seen == &trimmed) {
            out.push(trimmed);
        }
    };
    let title = title.trim();
    let artist = artist.trim();
    let album = album.trim();
    if !title.is_empty() && !artist.is_empty() {
        push(format!("{title} {artist}"));
    }
    let stripped = strip_parens_and_feat(title);
    if !stripped.is_empty() && stripped != title && !artist.is_empty() {
        push(format!("{stripped} {artist}"));
    }
    for alias in title_aliases(title) {
        if alias != normalize(title) && !artist.is_empty() {
            push(format!("{alias} {artist}"));
        }
    }
    if !artist.is_empty() && !album.is_empty() {
        push(format!("{artist} {album}"));
    }
    if out.is_empty() && !title.is_empty() {
        out.push(title.to_string());
    }
    out
}

pub fn title_aliases(title: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut push = |value: &str| {
        let normalized = normalize(value);
        if !normalized.is_empty() && !out.iter().any(|seen| seen == &normalized) {
            out.push(normalized);
        }
        let stripped = normalize(&strip_parens_and_feat(value));
        if !stripped.is_empty() && !out.iter().any(|seen| seen == &stripped) {
            out.push(stripped);
        }
    };
    push(title);
    for part in title.split(|ch| matches!(ch, '/' | '／' | '|' | '｜')) {
        push(part);
    }
    out
}

pub fn candidate_acceptable(query: SongQuery<'_>, candidate: SongCandidate<'_>) -> bool {
    candidate_acceptable_with_aliases(query, candidate, &[])
}

pub fn candidate_acceptable_with_aliases(
    query: SongQuery<'_>,
    candidate: SongCandidate<'_>,
    aliases: &[String],
) -> bool {
    if title_points_with_aliases(query.title, candidate.title, aliases) == 0 {
        return false;
    }
    recording_acceptable(query, candidate)
}

pub fn identity_band_with_aliases(
    query: SongQuery<'_>,
    candidate: SongCandidate<'_>,
    aliases: &[String],
) -> i32 {
    if candidate_acceptable_with_aliases(query, candidate, aliases)
        && title_points_with_aliases(query.title, candidate.title, aliases) >= 120
        && artist_acceptable(query, candidate)
        && !duration_conflicts(query.duration_secs, candidate.duration_secs)
    {
        return 2;
    }
    if candidate_acceptable_with_aliases(query, candidate, aliases)
        || recording_fallback_acceptable(query, candidate)
    {
        return 1;
    }
    0
}

pub fn recording_fallback_acceptable(query: SongQuery<'_>, candidate: SongCandidate<'_>) -> bool {
    if title_points(query.title, candidate.title) > 0 {
        return false;
    }
    if !titles_cross_script(query.title, candidate.title) {
        return false;
    }
    if query.album.trim().is_empty() || candidate.album.trim().is_empty() {
        return false;
    }
    if album_points(query.album, candidate.album) < 40 {
        return false;
    }
    if !duration_within(query.duration_secs, candidate.duration_secs, RECORDING_DURATION_SECS) {
        return false;
    }
    recording_acceptable(query, candidate)
}

pub fn latin_title(title: &str) -> bool {
    let trimmed = title.trim();
    !trimmed.is_empty() && !contains_cjk(trimmed)
}

pub fn origin_title_usable(query: SongQuery<'_>, candidate: SongCandidate<'_>) -> bool {
    if !latin_title(query.title) || !contains_cjk(candidate.title) {
        return false;
    }
    if !artist_matches(query.artist, candidate.artist) {
        return false;
    }
    if version_mismatch(query.title, query.album, candidate.title, candidate.album) {
        return false;
    }
    match (query.duration_secs, candidate.duration_secs) {
        (Some(query_secs), Some(candidate_secs)) if query_secs > 0.0 && candidate_secs > 0.0 => {
            (query_secs - candidate_secs).abs() <= 4.0
        }
        _ => false,
    }
}

pub fn duration_unique_enough(query_secs: Option<f64>, candidate_secs: Option<f64>, sibling_secs: &[Option<f64>]) -> bool {
    let (Some(query), Some(candidate)) = (query_secs, candidate_secs) else {
        return false;
    };
    let delta = (query - candidate).abs();
    if delta > RECORDING_DURATION_SECS {
        return false;
    }
    let next = sibling_secs
        .iter()
        .flatten()
        .map(|secs| (query - secs).abs())
        .filter(|other| (*other - delta).abs() > 0.05)
        .min_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    match next {
        Some(other) => other >= delta + 1.0,
        None => delta <= 1.0,
    }
}

pub fn score_candidate(query: SongQuery<'_>, candidate: SongCandidate<'_>) -> i32 {
    score_candidate_with_aliases(query, candidate, &[])
}

pub fn score_candidate_with_aliases(
    query: SongQuery<'_>,
    candidate: SongCandidate<'_>,
    aliases: &[String],
) -> i32 {
    let mut score = 0;
    let titles = title_points_with_aliases(query.title, candidate.title, aliases);
    score += if titles > 0 {
        titles
    } else if recording_fallback_acceptable(query, candidate) {
        120
    } else {
        0
    };
    score += artist_points(query.artist, candidate.artist);
    score += album_points(query.album, candidate.album);
    score += duration_points(query.duration_secs, candidate.duration_secs);
    if version_mismatch(query.title, query.album, candidate.title, candidate.album) {
        score -= 600;
    }
    score
}

pub fn lyric_duration_points(duration_secs: Option<f64>, last_line_secs: Option<f64>) -> i32 {
    let (Some(duration), Some(last)) = (duration_secs, last_line_secs) else {
        return 0;
    };
    if duration <= 0.0 {
        return 0;
    }
    if last > duration + 5.0 {
        return -700;
    }
    let ratio = (last - duration).abs() / duration;
    if ratio <= DURATION_FIT_TOLERANCE {
        100 + (200.0 * (1.0 - ratio / DURATION_FIT_TOLERANCE)) as i32
    } else {
        -500
    }
}

/// Whether times made for the candidate can be trusted on the playing recording.
/// An unknown duration is not evidence against it.
pub fn same_timeline(query_secs: Option<f64>, candidate_secs: Option<f64>) -> bool {
    match (query_secs, candidate_secs) {
        (Some(query), Some(candidate)) if query > 0.0 && candidate > 0.0 => {
            (query - candidate).abs() <= SAME_TIMELINE_SECS
        }
        _ => true,
    }
}

/// The same song and artist, for a search result that carries no duration or album.
pub fn same_title_and_artist(title: &str, artist: &str, other_title: &str, other_artist: &str) -> bool {
    title_points(title, other_title) >= 120
        && artist_matches(artist, other_artist)
        && !version_mismatch(title, "", other_title, "")
}

pub fn same_title(title: &str, other: &str) -> bool {
    title_points(title, other) > 0
}

pub fn uses_cjk(text: &str) -> bool {
    contains_cjk(text)
}

fn recording_acceptable(query: SongQuery<'_>, candidate: SongCandidate<'_>) -> bool {
    if !artist_acceptable(query, candidate) {
        return false;
    }
    if duration_conflicts(query.duration_secs, candidate.duration_secs) {
        return false;
    }
    if version_mismatch(query.title, query.album, candidate.title, candidate.album) {
        return false;
    }
    true
}

fn title_points(query: &str, candidate: &str) -> i32 {
    title_points_with_aliases(query, candidate, &[])
}

fn title_points_with_aliases(query: &str, candidate: &str, extra: &[String]) -> i32 {
    let mut q_aliases = title_aliases(query);
    for alias in extra {
        for item in title_aliases(alias) {
            if !q_aliases.iter().any(|seen| seen == &item) {
                q_aliases.push(item);
            }
        }
    }
    let c_aliases = title_aliases(candidate);
    if q_aliases.is_empty() || c_aliases.is_empty() {
        return 0;
    }
    if q_aliases.iter().any(|q| c_aliases.iter().any(|c| q == c)) {
        let q = normalize(query);
        let c = normalize(candidate);
        if q == c {
            return 120;
        }
        let qs = normalize(&strip_parens_and_feat(query));
        let cs = normalize(&strip_parens_and_feat(candidate));
        if !qs.is_empty() && qs == cs {
            return if version_tags(query).is_empty() && version_tags(candidate).is_empty() {
                120
            } else {
                60
            };
        }
        return 120;
    }
    if bilingual_title_equal(&normalize(&strip_parens(query)), &normalize(&strip_parens(candidate)))
        || bilingual_title_equal(&normalize(query), &normalize(candidate))
    {
        return 30;
    }
    0
}

fn bilingual_title_equal(a: &str, b: &str) -> bool {
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    if short.is_empty() || short.len() == long.len() || !contains_cjk(short) {
        return false;
    }
    if let Some(rest) = long.strip_prefix(short) {
        return latin_alias_part(rest);
    }
    if let Some(rest) = long.strip_suffix(short) {
        return latin_alias_part(rest);
    }
    false
}

fn latin_alias_part(part: &str) -> bool {
    !part.is_empty()
        && part.chars().all(|ch| ch.is_ascii_lowercase())
        && !version_tags(part).iter().any(|tag| normalize(tag) == part)
}

fn artist_points(query: &str, candidate: &str) -> i32 {
    if artist_matches(query, candidate) {
        if normalize(query) == normalize(candidate) {
            80
        } else {
            60
        }
    } else {
        0
    }
}

fn artist_acceptable(query: SongQuery<'_>, candidate: SongCandidate<'_>) -> bool {
    if query.artist.trim().is_empty() || candidate.artist.trim().is_empty() {
        return true;
    }
    if artist_matches(query.artist, candidate.artist) {
        return true;
    }
    title_points(query.title, candidate.title) >= 120
        && duration_close(query.duration_secs, candidate.duration_secs)
}

fn artist_matches(query: &str, candidate: &str) -> bool {
    let q = normalize(query);
    let c = normalize(candidate);
    if q.is_empty() || c.is_empty() {
        return false;
    }
    if q == c {
        return true;
    }
    let q_parts = artist_parts(query);
    let c_parts = artist_parts(candidate);
    if q_parts.iter().any(|part| c_parts.iter().any(|other| part == other)) {
        return true;
    }
    let q_stripped = normalize(&strip_parens(query));
    let c_stripped = normalize(&strip_parens(candidate));
    !q_stripped.is_empty() && q_stripped == c_stripped
}

fn album_points(query: &str, candidate: &str) -> i32 {
    let q = normalize(query);
    let c = normalize(candidate);
    if q.is_empty() || c.is_empty() {
        return 0;
    }
    if q == c {
        150
    } else if q.contains(&c) || c.contains(&q) {
        75
    } else {
        0
    }
}

fn duration_points(query: Option<f64>, candidate: Option<f64>) -> i32 {
    let (Some(query), Some(candidate)) = (query, candidate) else {
        return 0;
    };
    if query <= 0.0 || candidate <= 0.0 {
        return 0;
    }
    let delta = (query - candidate).abs();
    if delta <= 2.0 {
        return 80;
    }
    let ratio = delta / query.max(candidate);
    if ratio <= 0.05 {
        50
    } else if ratio <= SOURCE_DURATION_TOLERANCE {
        20
    } else if ratio <= DURATION_FIT_TOLERANCE {
        -200
    } else {
        -400
    }
}

fn duration_conflicts(query: Option<f64>, candidate: Option<f64>) -> bool {
    let (Some(query), Some(candidate)) = (query, candidate) else {
        return false;
    };
    if query <= 0.0 || candidate <= 0.0 {
        return false;
    }
    let delta = (query - candidate).abs();
    delta > CLOSE_DURATION_SECS && delta / query.max(candidate) > SOURCE_DURATION_TOLERANCE
}

fn duration_close(query: Option<f64>, candidate: Option<f64>) -> bool {
    duration_within(query, candidate, CLOSE_DURATION_SECS)
}

fn duration_within(query: Option<f64>, candidate: Option<f64>, secs: f64) -> bool {
    let (Some(query), Some(candidate)) = (query, candidate) else {
        return false;
    };
    query > 0.0 && candidate > 0.0 && (query - candidate).abs() <= secs
}

fn version_mismatch(query_title: &str, query_album: &str, candidate_title: &str, candidate_album: &str) -> bool {
    let query = version_tags(&format!("{query_title} {query_album}"));
    let candidate = version_tags(&format!("{candidate_title} {candidate_album}"));
    query != candidate
}

fn version_tags(text: &str) -> Vec<&'static str> {
    let lower = fold(text).replace('-', " ");
    const TAGS: &[(&str, &[&str])] = &[
        ("live", &["live", "concert", "演唱会", "演唱會", "現場", "现场"]),
        ("remix", &["remix"]),
        ("instrumental", &["instrumental", "karaoke", "伴奏", "纯音乐", "純音樂"]),
        ("acoustic", &["acoustic"]),
        ("edit", &["radio edit", "single edit"]),
        ("cover", &["cover", "翻自"]),
        ("demo", &["demo"]),
        ("8bit", &["8bit", "8 bit"]),
        ("lofi", &["lofi", "lo fi"]),
        (
            "english",
            &["english version", "english ver", "london cast", "is the only word"],
        ),
        ("french", &["french version", "french ver", "version francaise"]),
        ("japanese", &["japanese version", "japanese ver", "日本語版", "日文版"]),
        ("korean", &["korean version", "korean ver", "한국어"]),
        ("cantonese", &["cantonese", "粤语", "粵語"]),
        ("mandarin", &["mandarin", "国语", "國語"]),
    ];
    let mut out = Vec::new();
    for (name, needles) in TAGS {
        if needles.iter().any(|needle| contains_tag(&lower, needle)) {
            out.push(*name);
        }
    }
    out
}

fn contains_tag(hay: &str, needle: &str) -> bool {
    if needle.chars().any(|ch| !ch.is_ascii()) {
        return hay.contains(needle);
    }
    hay.split(|ch: char| !ch.is_ascii_alphanumeric())
        .any(|word| word == needle)
        || needle.contains(' ') && hay.contains(needle)
}

fn artist_parts(name: &str) -> Vec<String> {
    let folded = fold(name);
    folded
        .split(|ch| matches!(ch, '/' | ',' | '&' | '、' | ';' | '／'))
        .flat_map(|part| {
            let part = part.trim();
            let cut = [" feat ", " feat. ", " ft ", " ft. ", " featuring "]
                .iter()
                .find_map(|sep| part.split_once(sep).map(|(left, _)| left))
                .unwrap_or(part);
            [normalize(cut)]
        })
        .filter(|part| !part.is_empty())
        .collect()
}

fn strip_parens_and_feat(text: &str) -> String {
    let stripped = strip_parens(text);
    let folded = fold(&stripped);
    for sep in [" feat ", " feat. ", " ft ", " ft. ", " featuring "] {
        if let Some((left, _)) = folded.split_once(sep) {
            return left.trim().to_string();
        }
    }
    stripped
}

fn strip_parens(text: &str) -> String {
    let mut out = String::new();
    let mut depth = 0i32;
    for ch in text.chars() {
        match ch {
            '(' | '（' | '[' | '【' => depth += 1,
            ')' | '）' | ']' | '】' => depth = (depth - 1).max(0),
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out
}

fn titles_cross_script(query: &str, candidate: &str) -> bool {
    contains_cjk(query) != contains_cjk(candidate)
}

fn contains_cjk(text: &str) -> bool {
    text.chars().any(|ch| {
        matches!(
            ch,
            '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{ac00}'..='\u{d7af}'
        )
    })
}

fn normalize(text: &str) -> String {
    fold(text)
        .chars()
        .filter(|ch| ch.is_alphanumeric())
        .collect()
}

fn fold(text: &str) -> String {
    text.chars()
        .flat_map(|ch| ch.to_lowercase())
        .map(fold_char)
        .collect()
}

fn fold_char(ch: char) -> char {
    match ch {
        'à' | 'á' | 'â' | 'ä' | 'ã' | 'å' | 'ā' => 'a',
        'ç' | 'ć' | 'č' => 'c',
        'ď' => 'd',
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ě' => 'e',
        'ì' | 'í' | 'î' | 'ï' | 'ī' => 'i',
        'ñ' | 'ń' => 'n',
        'ò' | 'ó' | 'ô' | 'ö' | 'õ' | 'ø' | 'ō' => 'o',
        'ù' | 'ú' | 'û' | 'ü' | 'ū' => 'u',
        'ý' | 'ÿ' => 'y',
        'ž' | 'ź' | 'ż' => 'z',
        'ß' => 's',
        'œ' => 'o',
        'æ' => 'a',
        _ => ch,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query() -> SongQuery<'static> {
        SongQuery {
            title: "Hikari",
            artist: "Royal Scandal",
            album: "Q&A-Queen and Alice-",
            duration_secs: Some(315.76),
        }
    }

    #[test]
    fn rejects_same_title_different_artist_and_duration() {
        let wrong = SongCandidate {
            title: "Hikari (feat. Substantial)",
            artist: "DJ Vital Force",
            album: "2nd Collection",
            duration_secs: Some(260.44),
        };
        assert!(!candidate_acceptable(query(), wrong));
    }

    #[test]
    fn accepts_same_song_with_folded_artist() {
        let right = SongCandidate {
            title: "Hikari",
            artist: "Royal Scandal",
            album: "Q&A-Queen and Alice-",
            duration_secs: Some(316.0),
        };
        assert!(candidate_acceptable(query(), right));
        assert!(score_candidate(query(), right) > 200);
    }

    #[test]
    fn matches_featured_title_when_artist_and_duration_fit() {
        let query = SongQuery {
            title: "La volupté",
            artist: "Patrick Fiori",
            album: "",
            duration_secs: Some(131.8),
        };
        let candidate = SongCandidate {
            title: "La Volupte",
            artist: "Patrick Fiori / Hélène Ségara",
            album: "Notre Dame de Paris",
            duration_secs: Some(132.0),
        };
        assert!(candidate_acceptable(query, candidate));
    }

    #[test]
    fn rejects_live_version_when_studio_track_is_playing() {
        let query = SongQuery {
            title: "Hikari",
            artist: "Royal Scandal",
            album: "Q&A",
            duration_secs: Some(315.0),
        };
        let live = SongCandidate {
            title: "Hikari (Live)",
            artist: "Royal Scandal",
            album: "Live Tour",
            duration_secs: Some(340.0),
        };
        assert!(!candidate_acceptable(query, live));
    }

    #[test]
    fn matches_slash_alias_title() {
        let candidate = SongCandidate {
            title: "光 / Hikari (빛)",
            artist: "Royal Scandal",
            album: "1st Album -  「Q & A -Queen and Alice-」",
            duration_secs: Some(316.0),
        };
        assert!(candidate_acceptable(query(), candidate));
    }

    #[test]
    fn accepts_cross_script_title_when_album_and_duration_fit() {
        let candidate = SongCandidate {
            title: "光",
            artist: "Royal Scandal",
            album: "Q&A-Queen and Alice-",
            duration_secs: Some(315.76),
        };
        assert!(!candidate_acceptable(query(), candidate));
        assert!(recording_fallback_acceptable(query(), candidate));
        assert!(duration_unique_enough(
            Some(315.76),
            Some(315.76),
            &[Some(316.933), Some(264.146)]
        ));
    }

    #[test]
    fn rejects_english_cast_when_original_album_is_playing() {
        let query = SongQuery {
            title: "Belle",
            artist: "Garou",
            album: "Notre Dame de Paris",
            duration_secs: Some(275.0),
        };
        let english = SongCandidate {
            title: "Belle (Is the Only Word)",
            artist: "Garou / Daniel Lavoie / Steve Balsamo",
            album: "Notre Dame de Paris: London Cast Recording",
            duration_secs: Some(277.0),
        };
        assert!(!candidate_acceptable(query, english));
    }

    #[test]
    fn accepts_origin_title_alias_when_album_names_differ() {
        let query = SongQuery {
            title: "shun-ran",
            artist: "John",
            album: "shun-ran",
            duration_secs: Some(158.72),
        };
        let studio = SongCandidate {
            title: "春嵐",
            artist: "john",
            album: "ROSE",
            duration_secs: Some(161.0),
        };
        let chip = SongCandidate {
            title: "春嵐 (8bit ver.)",
            artist: "john",
            album: "john 8bit",
            duration_secs: Some(158.57),
        };
        assert!(!candidate_acceptable(query, studio));
        assert!(candidate_acceptable_with_aliases(
            query,
            studio,
            &["春嵐".into()]
        ));
        assert_eq!(
            identity_band_with_aliases(query, studio, &["春嵐".into()]),
            2
        );
        assert!(!candidate_acceptable_with_aliases(
            query,
            chip,
            &["春嵐".into()]
        ));
        assert!(origin_title_usable(query, studio));
        assert!(!origin_title_usable(query, chip));
    }

    #[test]
    fn word_times_from_a_longer_performance_are_not_trusted() {
        assert!(same_timeline(Some(113.9), Some(116.0)));
        assert!(!same_timeline(Some(275.0), Some(296.0)));
        assert!(same_timeline(Some(275.0), None));
    }

    #[test]
    fn title_and_artist_must_both_match_without_a_duration() {
        assert!(same_title_and_artist("Idol", "YOASOBI", "Idol", "YOASOBI"));
        assert!(!same_title_and_artist("Idol", "YOASOBI", "Idol", "BTS"));
        assert!(!same_title_and_artist("Idol", "YOASOBI", "Idol (Live)", "YOASOBI"));
    }
}
