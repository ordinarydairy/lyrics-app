#!/bin/sh
# Checks the app's logic on a Mac, without Xcode or an iPhone. Needs Rust, Node and the Xcode command line tools.
set -e
cd "$(dirname "$0")/.."
out=target/ios-checks
mkdir -p "$out"

[ -d web/node_modules ] || (cd web && npm ci)
web/node_modules/.bin/esbuild ios/Checks/parity.mjs --bundle --platform=node --format=esm --log-level=error --outfile="$out/parity.mjs"
node "$out/parity.mjs" "$out/parity.json"
cargo build --quiet --package verse-core --lib
swiftc -swift-version 5 -Onone -import-objc-header ios/Shared/VerseEngine.h ios/Shared/Core/*.swift ios/Live/*.swift ios/Checks/*.swift \
  -L target/debug -lverse_core -framework Security -framework SystemConfiguration -o "$out/checks"
"$out/checks" "$out/parity.json"
