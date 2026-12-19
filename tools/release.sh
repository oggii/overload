#!/usr/bin/env bash
# Build a signed release and publish it. Run on the build PC (git-bash) from the repo root, after bumping the version
# in package.json, src-tauri/Cargo.toml and src-tauri/tauri.conf.json:
#   tools/release.sh "What changed, one line per point"
# Needs the signing key at ~/.tauri/og-overload.key (never commit it; without it installed copies cannot be updated).
# Installed copies read latest.json from the newest release of this (public) repo.
set -euo pipefail
notes="${1:?release notes}"
v=$(node -p "require('./package.json').version")
repo=oggii/overload
export TAURI_SIGNING_PRIVATE_KEY="$(cygpath -w ~/.tauri/og-overload.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
npx tauri build
out=captures/rel; rm -rf "$out"; mkdir -p "$out"
nsis="src-tauri/target/release/bundle/nsis/OG Overload_${v}_x64-setup.exe"
cp "$nsis" "$out/OG-Overload_${v}_x64-setup.exe"
cp "$nsis.sig" "$out/OG-Overload_${v}_x64-setup.exe.sig"
cp src-tauri/target/release/overload.exe "$out/OG-Overload-${v}-portable.exe"
V="$v" NOTES="$notes" REPO="$repo" OUT="$out" node -e '
const fs = require("fs"), { V, NOTES, REPO, OUT } = process.env;
const sig = fs.readFileSync(`${OUT}/OG-Overload_${V}_x64-setup.exe.sig`, "utf8");
fs.writeFileSync(`${OUT}/latest.json`, JSON.stringify({ version: V, notes: NOTES, pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature: sig, url: `https://github.com/${REPO}/releases/download/v${V}/OG-Overload_${V}_x64-setup.exe` } } }, null, 2));'
gh release create "v$v" "$out"/* --repo "$repo" --target master --title "OG Overload $v" --notes "$notes" --latest
echo "published: installed copies will offer $v"
rm -rf "$out"
