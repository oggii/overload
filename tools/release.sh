#!/usr/bin/env bash
# Build a signed release and publish it. Run on the home PC (git-bash) from the repo root, after bumping the version
# in package.json, src-tauri/Cargo.toml and src-tauri/tauri.conf.json:
#   tools/release.sh "What changed, one line per point"
# Needs the signing key at ~/.tauri/og-overload.key (never commit it; without it installed copies cannot be updated).
# UPDATE_REPO (default oggii/og-overload-releases) is the public repo installed copies read latest.json from;
# it is skipped with a note while that repo does not exist.
set -euo pipefail
notes="${1:?release notes}"
v=$(node -p "require('./package.json').version")
code_repo=oggii/overload
update_repo="${UPDATE_REPO:-oggii/og-overload-releases}"
export TAURI_SIGNING_PRIVATE_KEY="$(cygpath -w ~/.tauri/og-overload.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
npx tauri build
out=captures/rel; rm -rf "$out"; mkdir -p "$out"
nsis="src-tauri/target/release/bundle/nsis/OG Overload_${v}_x64-setup.exe"
cp "$nsis" "$out/OG-Overload_${v}_x64-setup.exe"
cp "$nsis.sig" "$out/OG-Overload_${v}_x64-setup.exe.sig"
cp src-tauri/target/release/overload.exe "$out/OG-Overload-${v}-portable.exe"
V="$v" NOTES="$notes" REPO="$update_repo" OUT="$out" node -e '
const fs = require("fs"), { V, NOTES, REPO, OUT } = process.env;
const sig = fs.readFileSync(`${OUT}/OG-Overload_${V}_x64-setup.exe.sig`, "utf8");
fs.writeFileSync(`${OUT}/latest.json`, JSON.stringify({ version: V, notes: NOTES, pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature: sig, url: `https://github.com/${REPO}/releases/download/v${V}/OG-Overload_${V}_x64-setup.exe` } } }, null, 2));'
gh release create "v$v" "$out"/* --repo "$code_repo" --target master --title "OG Overload $v" --notes "$notes"
if gh repo view "$update_repo" >/dev/null 2>&1; then
  gh release create "v$v" "$out/OG-Overload_${v}_x64-setup.exe" "$out/latest.json" --repo "$update_repo" --title "OG Overload $v" --notes "$notes" --latest
  echo "published to $update_repo: installed copies will offer $v"
else
  echo "NOTE: $update_repo does not exist, so installed copies will not see $v"
fi
rm -rf "$out"
