use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=native/spectrum.swift");
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let profile = env::var("PROFILE").unwrap_or_else(|_| "debug".into());
    let target = env::var("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| manifest.join("target"));
    let out = target.join(profile).join("handline-spectrum");
    if let Some(parent) = out.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let status = Command::new("swiftc")
        .args([
            "-O",
            "-framework",
            "CoreAudio",
            "-framework",
            "Accelerate",
            "-framework",
            "Foundation",
            "-o",
        ])
        .arg(&out)
        .arg(manifest.join("native/spectrum.swift"))
        .status();
    match status {
        Ok(code) if code.success() => {}
        Ok(code) => panic!("swiftc failed with {code}"),
        Err(err) => panic!("swiftc could not run: {err}"),
    }
}
