# iOS wrapper

This Mac currently has Command Line Tools, not full Xcode, so the native target cannot be compiled here.

When Xcode is installed:

1. Create an iOS App target named Handline.
2. Replace the generated app entry with `Handline/HandlineApp.swift`.
3. Start the Rust server: `cargo run`.
4. Run the iOS target in Simulator. It loads the local Handline server.

The lyric engine stays in Rust. The iPhone UI is the web surface in `web/`, which is also what you can add to the Home Screen from Safari.
