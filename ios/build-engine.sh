#!/bin/sh
# Xcode runs this before it compiles the app. Builds the lyric engine in crates/verse-core for the phone or the simulator.
set -e

case "$PLATFORM_NAME" in
  iphoneos) target=aarch64-apple-ios ;;
  iphonesimulator) target=aarch64-apple-ios-sim ;;
  *) echo "error: Verse builds for iPhone and the iPhone simulator, not $PLATFORM_NAME"; exit 1 ;;
esac

# Xcode does not read the shell's settings, so Rust has to be found by hand.
PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
if ! command -v cargo >/dev/null; then
  echo "error: Rust is not installed. Install it from https://rustup.rs, then build again."
  exit 1
fi
if command -v rustup >/dev/null && ! rustup target list --installed | grep -qx "$target"; then
  rustup target add "$target"
fi

[ "$CONFIGURATION" = Debug ] && profile=dev folder=debug || profile=release folder=release
cd "$SRCROOT/.."
# Xcode's own settings point Rust's build tools at the iPhone, although they run on this Mac. Pass on only what is needed.
env -i HOME="$HOME" PATH="$PATH" ${DEVELOPER_DIR:+DEVELOPER_DIR="$DEVELOPER_DIR"} \
  ${RUSTUP_HOME:+RUSTUP_HOME="$RUSTUP_HOME"} ${CARGO_HOME:+CARGO_HOME="$CARGO_HOME"} \
  IPHONEOS_DEPLOYMENT_TARGET="$IPHONEOS_DEPLOYMENT_TARGET" \
  cargo build --package verse-core --lib --locked --target "$target" --profile "$profile"

mkdir -p "$BUILT_PRODUCTS_DIR"
cp "target/$target/$folder/libverse_core.a" "$BUILT_PRODUCTS_DIR/libverse_core.a"
