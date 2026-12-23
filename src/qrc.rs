use anyhow::{anyhow, Result};
use flate2::read::{DeflateDecoder, ZlibDecoder};
use std::io::Read;

const IP: [usize; 64] = [
    34, 42, 50, 58, 2, 10, 18, 26, 36, 44, 52, 60, 4, 12, 20, 28, 38, 46, 54, 62, 6, 14, 22, 30, 40,
    48, 56, 64, 8, 16, 24, 32, 33, 41, 49, 57, 1, 9, 17, 25, 35, 43, 51, 59, 3, 11, 19, 27, 37, 45,
    53, 61, 5, 13, 21, 29, 39, 47, 55, 63, 7, 15, 23, 31,
];
const FP: [usize; 64] = [
    37, 5, 45, 13, 53, 21, 61, 29, 38, 6, 46, 14, 54, 22, 62, 30, 39, 7, 47, 15, 55, 23, 63, 31, 40,
    8, 48, 16, 56, 24, 64, 32, 33, 1, 41, 9, 49, 17, 57, 25, 34, 2, 42, 10, 50, 18, 58, 26, 35, 3,
    43, 11, 51, 19, 59, 27, 36, 4, 44, 12, 52, 20, 60, 28,
];
const E: [usize; 48] = [
    32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17, 16, 17, 18,
    19, 20, 21, 20, 21, 22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];
const SBOX: [[u8; 64]; 8] = [
    [
        14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12,
        11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1,
        7, 5, 11, 3, 14, 10, 0, 6, 13,
    ],
    [
        15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1,
        10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15,
        4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
    ],
    [
        10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14,
        12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8,
        7, 4, 15, 14, 3, 11, 5, 2, 12,
    ],
    [
        7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12,
        1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 10, 13,
        8, 9, 4, 5, 11, 12, 7, 2, 14,
    ],
    [
        2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15,
        10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2,
        13, 6, 15, 0, 9, 10, 4, 5, 3,
    ],
    [
        12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13,
        14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15,
        10, 11, 14, 1, 7, 6, 0, 8, 13,
    ],
    [
        4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5,
        12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4,
        10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
    ],
    [
        13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6,
        11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8,
        13, 15, 12, 9, 0, 3, 5, 6, 11,
    ],
];
const OUTPUT_PERMS: [[usize; 4]; 8] = [
    [0, 1, 2, 3],
    [2, 0, 3, 1],
    [3, 1, 0, 2],
    [3, 2, 1, 0],
    [3, 0, 1, 2],
    [0, 2, 3, 1],
    [3, 1, 2, 0],
    [0, 2, 3, 1],
];
const BLOCK_P_POS: [[usize; 4]; 8] = [
    [8, 16, 22, 30],
    [1, 12, 17, 27],
    [5, 15, 23, 29],
    [0, 9, 19, 25],
    [2, 7, 13, 24],
    [3, 10, 18, 28],
    [6, 11, 21, 31],
    [4, 14, 20, 26],
];

fn hex_bytes(input: &str) -> Result<Vec<u8>> {
    let clean: String = input.chars().filter(|ch| !ch.is_whitespace()).collect();
    if clean.len() % 2 != 0 {
        return Err(anyhow!("qrc hex length"));
    }
    (0..clean.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&clean[i..i + 2], 16).map_err(|_| anyhow!("qrc hex")))
        .collect()
}

fn subkeys(hex: &str) -> Vec<u8> {
    hex_bytes(hex).unwrap_or_default()
}

fn bytes_to_bits(bytes: &[u8]) -> Vec<u8> {
    let mut bits = Vec::with_capacity(bytes.len() * 8);
    for byte in bytes {
        for i in 0..8 {
            bits.push((byte >> (7 - i)) & 1);
        }
    }
    bits
}

fn bits_to_bytes(bits: &[u8]) -> Vec<u8> {
    bits.chunks(8)
        .map(|chunk| chunk.iter().fold(0u8, |acc, bit| (acc << 1) | bit))
        .collect()
}

fn permute(bits: &[u8], table: &[usize]) -> Vec<u8> {
    table.iter().map(|i| bits[i - 1]).collect()
}

fn feistel(r_bits: &[u8], k_bits: &[u8]) -> [u8; 32] {
    let x: Vec<u8> = (0..48).map(|i| r_bits[E[i] - 1] ^ k_bits[i]).collect();
    let mut out = [0u8; 32];
    for b in 0..8 {
        let c = &x[b * 6..b * 6 + 6];
        let row = (c[0] << 1) | c[5];
        let col = (c[1] << 3) | (c[2] << 2) | (c[3] << 1) | c[4];
        let v = SBOX[b][(row * 16 + col) as usize];
        let op = OUTPUT_PERMS[b];
        let positions = BLOCK_P_POS[b];
        for k in 0..4 {
            out[positions[k]] = (v >> (3 - op[k])) & 1;
        }
    }
    out
}

fn des_block(block: &[u8], subkeys: &[u8]) -> Vec<u8> {
    let bits = permute(&bytes_to_bits(block), &IP);
    let mut left = bits[..32].to_vec();
    let mut right = bits[32..].to_vec();
    for i in 0..16 {
        let k_bits = bytes_to_bits(&subkeys[i * 6..i * 6 + 6]);
        let k_bits = &k_bits[..48];
        let next_left = right.clone();
        let f = feistel(&right, k_bits);
        right = left.iter().zip(f.iter()).map(|(a, b)| a ^ b).collect();
        left = next_left;
    }
    let mut joined = right;
    joined.extend(left);
    bits_to_bytes(&permute(&joined, &FP))
}

fn des_run(data: &[u8], subkeys: &[u8]) -> Result<Vec<u8>> {
    if data.len() % 8 != 0 {
        return Err(anyhow!("qrc block length"));
    }
    let mut out = Vec::with_capacity(data.len());
    for chunk in data.chunks(8) {
        out.extend(des_block(chunk, subkeys));
    }
    Ok(out)
}

fn inflate(data: &[u8]) -> Result<Vec<u8>> {
    let mut zlib_out = Vec::new();
    if ZlibDecoder::new(data).read_to_end(&mut zlib_out).is_ok() && !zlib_out.is_empty() {
        return Ok(zlib_out);
    }
    let mut deflate_out = Vec::new();
    DeflateDecoder::new(data)
        .read_to_end(&mut deflate_out)
        .map_err(|err| anyhow!("qrc inflate: {err}"))?;
    if deflate_out.is_empty() {
        return Err(anyhow!("qrc inflate empty"));
    }
    Ok(deflate_out)
}

pub fn decrypt_qrc(hex: &str) -> Result<String> {
    let k1 = subkeys(
        "f03a0018caa23082024b5020d0808e1914194984a0408e98532401c28864042d8504106101691007508a1048496a001f13109032b0412502890462c9a90113dc008602c12330060664c140a1e2004054568b205000b640144c1120182600682c",
    );
    let k2 = subkeys(
        "30a04440a0c9c03c5464a45944e6402b944a42d5220cd422e881430c4c6421c20bc8c8d021119281c6193408d19b160008595019123604694d1548a40365010028d5490da1a3a095d1a0892306831186821e00077018864640c4003e2044a8c2",
    );
    let k3 = subkeys(
        "d02c0400ca8210a40443422050288c981011190c80000e88132089c2c0240d09890810410b41110544880641494a8016075110721040244251046209a01152c8008220d222320404e0824200e201c094268b00c040a620140415400c26102808",
    );
    let mut data = hex_bytes(hex)?;
    data = des_run(&data, &k1)?;
    data = des_run(&data, &k2)?;
    data = des_run(&data, &k3)?;
    while data.last() == Some(&0) {
        data.pop();
    }
    let plain = inflate(&data)?;
    String::from_utf8(plain).map_err(|err| anyhow!("qrc utf8: {err}"))
}

pub fn decrypt_krc(data: &[u8]) -> Result<String> {
    if data.len() < 4 || &data[..4] != b"krc1" {
        return Err(anyhow!("krc header"));
    }
    const KEY: [u8; 16] = [
        0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e,
        0x69,
    ];
    let decoded: Vec<u8> = data[4..]
        .iter()
        .enumerate()
        .map(|(i, byte)| byte ^ KEY[i % 16])
        .collect();
    let plain = inflate(&decoded)?;
    String::from_utf8(plain).map_err(|err| anyhow!("krc utf8: {err}"))
}

pub fn qrc_lyric_content(xml: &str) -> String {
    let Some(start) = xml.find("LyricContent=\"") else {
        return xml.to_string();
    };
    let mut rest = &xml[start + 14..];
    if let Some(next) = rest.find("<Lyric_") {
        rest = &rest[..next];
    }
    if let Some(end) = qrc_content_end(rest) {
        return decode_xml_attr(&rest[..end]);
    }
    xml.to_string()
}

fn qrc_content_end(rest: &str) -> Option<usize> {
    let mut last = None;
    for (idx, _) in rest.match_indices('"') {
        if rest[idx + 1..].trim_start().starts_with("/>") {
            last = Some(idx);
        }
    }
    last.or_else(|| rest.rfind('"'))
}

fn decode_xml_attr(input: &str) -> String {
    input
        .replace("&#10;", "\n")
        .replace("&#13;", "\r")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_lyric_content_after_an_unescaped_quote() {
        let xml = concat!(
            r#"<Lyric_1 LyricType="1" LyricContent="[0,100]hello(0,100)"#,
            "\n",
            r#"[100,100]say "hi"(100,80)now(180,20)"/>"#,
        );
        let content = qrc_lyric_content(xml);
        assert!(content.contains("[100,100]"));
        assert!(content.contains("say \"hi\""));
        assert!(!content.contains("/>"));
    }
}
