use crate::lrc::{merge_translation, parse_lrc, LyricLine, LyricWord};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct SampleSong {
    pub id: &'static str,
    pub title: &'static str,
    pub artist: &'static str,
    pub album: &'static str,
    pub duration_secs: u32,
    pub cover_url: &'static str,
    pub preview_url: &'static str,
    pub sample: bool,
    pub translator: &'static str,
    pub translation_language: &'static str,
    pub source: &'static str,
    pub lines: Vec<LyricLine>,
}

pub fn samples() -> Vec<SampleSong> {
    vec![lamp_song(), river_song()]
}

pub fn album_id_for(album: &str) -> &'static str {
    match album {
        "Kitchen Hours" => "sample-kitchen-hours",
        "Night Bus" => "sample-night-bus",
        _ => "sample-album",
    }
}

pub fn artist_id_for(artist: &str) -> &'static str {
    match artist {
        "Mira Sato" => "sample-mira-sato",
        "June Park" => "sample-june-park",
        _ => "sample-artist",
    }
}

fn lamp_song() -> SampleSong {
    let original = parse_lrc(
        "\
[00:04.00]台所の灯をひとつ残す
[00:09.20]帰らない靴の音を待つ
[00:14.40]やかんが小さく息をする
[00:19.80]窓の外はまだ青い
[00:25.00]名前を呼ばない約束
[00:30.40]それでも椅子は二つある
[00:36.00]夜が薄くなるまで
[00:41.20]灯をひとつ残す
",
    );
    let translation = parse_lrc(
        "\
[00:04.00]I leave one kitchen lamp on
[00:09.20]I wait for shoes that will not return
[00:14.40]The kettle takes a small breath
[00:19.80]Outside the window it is still blue
[00:25.00]A promise not to say the name
[00:30.40]Still, there are two chairs
[00:36.00]Until the night thins out
[00:41.20]I leave one lamp on
",
    );
    let mut lines = merge_translation(&original, &translation);
    attach_sample_words(
        &mut lines,
        &[
            &[(4000, 420, "台所"), (4420, 280, "の"), (4700, 360, "灯"), (5060, 240, "を"), (5300, 520, "ひとつ"), (5820, 700, "残す")],
            &[(9200, 700, "帰らない"), (9900, 420, "靴"), (10320, 240, "の"), (10560, 360, "音"), (10920, 240, "を"), (11160, 640, "待つ")],
            &[(14400, 620, "やかん"), (15020, 220, "が"), (15240, 560, "小さく"), (15800, 420, "息"), (16220, 220, "を"), (16440, 700, "する")],
            &[(19800, 420, "窓"), (20220, 220, "の"), (20440, 360, "外"), (20800, 220, "は"), (21020, 420, "まだ"), (21440, 760, "青い")],
            &[(25000, 520, "名前"), (25520, 220, "を"), (25740, 640, "呼ばない"), (26380, 700, "約束")],
            &[(30400, 560, "それでも"), (30960, 420, "椅子"), (31380, 220, "は"), (31600, 520, "二つ"), (32120, 640, "ある")],
            &[(36000, 360, "夜"), (36360, 220, "が"), (36580, 640, "薄くなる"), (37220, 700, "まで")],
            &[(41200, 360, "灯"), (41560, 220, "を"), (41780, 560, "ひとつ"), (42340, 860, "残す")],
        ],
    );
    SampleSong {
        id: "sample-lamp",
        title: "One Lamp",
        artist: "Mira Sato",
        album: "Kitchen Hours",
        duration_secs: 48,
        cover_url: "/covers/one-lamp.jpg",
        preview_url: "/audio/one-lamp.wav",
        sample: true,
        translator: "Handline sample, written for this app",
        translation_language: "en",
        source: "sample",
        lines,
    }
}

fn river_song() -> SampleSong {
    let original = parse_lrc(
        "\
[00:03.50]강물이 버스 창을 따라온다
[00:08.80]나는 네 이름을 접어 넣는다
[00:14.10]종점까지 남은 정류장 셋
[00:19.40]젖은 신발이 바닥을 찍는다
[00:24.80]말하지 않은 말이 제일 무겁다
[00:30.20]그래도 창은 열어 둔다
[00:35.60]강물이 먼저 도착한다
",
    );
    let translation = parse_lrc(
        "\
[00:03.50]The river keeps pace with the bus window
[00:08.80]I fold your name and put it away
[00:14.10]Three stops left until the last one
[00:19.40]Wet shoes print the floor
[00:24.80]The unsaid line is the heaviest
[00:30.20]Still I leave the window open
[00:35.60]The river arrives first
",
    );
    let mut lines = merge_translation(&original, &translation);
    attach_sample_words(
        &mut lines,
        &[
            &[(3500, 620, "강물이 "), (4120, 480, "버스 "), (4600, 420, "창을 "), (5020, 780, "따라온다")],
            &[(8800, 480, "나는 "), (9280, 360, "네 "), (9640, 620, "이름을 "), (10260, 520, "접어 "), (10780, 720, "넣는다")],
            &[(14100, 700, "종점까지 "), (14800, 520, "남은 "), (15320, 680, "정류장 "), (16000, 620, "셋")],
            &[(19400, 480, "젖은 "), (19880, 560, "신발이 "), (20440, 620, "바닥을 "), (21060, 740, "찍는다")],
            &[(24800, 560, "말하지 "), (25360, 480, "않은 "), (25840, 420, "말이 "), (26260, 520, "제일 "), (26780, 820, "무겁다")],
            &[(30200, 560, "그래도 "), (30760, 420, "창은 "), (31180, 520, "열어 "), (31700, 780, "둔다")],
            &[(35600, 620, "강물이 "), (36220, 520, "먼저 "), (36740, 860, "도착한다")],
        ],
    );
    SampleSong {
        id: "sample-river",
        title: "Last Three Stops",
        artist: "June Park",
        album: "Night Bus",
        duration_secs: 42,
        cover_url: "/covers/last-three-stops.jpg",
        preview_url: "/audio/last-three-stops.wav",
        sample: true,
        translator: "Handline sample, written for this app",
        translation_language: "en",
        source: "sample",
        lines,
    }
}

fn attach_sample_words(lines: &mut [LyricLine], words: &[&[(u32, u32, &str)]]) {
    for (line, timed) in lines.iter_mut().zip(words.iter()) {
        line.words = timed
            .iter()
            .map(|(time_ms, duration_ms, text)| LyricWord {
                time_ms: *time_ms,
                duration_ms: *duration_ms,
                text: (*text).to_string(),
            })
            .collect();
    }
}
