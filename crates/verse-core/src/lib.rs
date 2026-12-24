//! Everything Verse knows about finding and reading lyrics. Nothing here depends on a Mac or a phone.

pub mod align;
pub mod api;
pub mod catalog;
mod ffi;
pub mod lrc;
mod lyric_match;
mod qrc;
pub mod sample;
pub mod sources;
