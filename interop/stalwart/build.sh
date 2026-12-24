#!/bin/sh
# Builds the harness that runs Stalwart's own crypto crate for
# smime/test/stalwart-interop.test.mjs. Uses the Stalwart checkout in
# $STALWART_DIR, or clones the pinned revision into interop/.stalwart.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
rev=9944df8083af24022c64d586dd6ac949781ad6e2
link="$here/../.stalwart"

if [ -n "${STALWART_DIR:-}" ]; then
  ln -sfn "$STALWART_DIR" "$link"
elif [ ! -e "$link" ]; then
  git clone --filter=blob:none --no-checkout https://github.com/stalwartlabs/stalwart.git "$link"
  git -C "$link" checkout --quiet "$rev"
fi

# From here, so rustup applies rust-toolchain.toml.
cd "$here"
cargo build --release
