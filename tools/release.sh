#!/usr/bin/env bash
# Build a signed release and publish it. Run on the build PC (git-bash) from the repo root, after bumping the version
# in package.json, src-tauri/Cargo.toml and src-tauri/tauri.conf.json and writing the entry for it in CHANGELOG.md and
# CHANGELOG.de.md:
#   tools/release.sh
# The release notes are that changelog entry (English, then German after a marker line; the app shows the one that
# matches its language). Needs the signing key at ~/.tauri/og-overload.key (never commit it; without it installed
# copies cannot be updated). Installed copies read latest.json from the newest release of this (public) repo.
set -euo pipefail
v=$(node -p "require('./package.json').version")
repo=oggii/overload
notes=$(V="$v" node -e '
const fs = require("fs"), v = process.env.V;
const entry = (file) => { const out = []; let on = false;
  for (const l of fs.readFileSync(file, "utf8").split(/\r?\n/)) { const h = /^##\s+v?(\d+\.\d+\.\d+)/.exec(l); if (h) on = h[1] === v; else if (on && /^\s*-\s+/.test(l)) out.push(l.trim()); }
  if (!out.length) { console.error(`${file} has no entry for ${v}`); process.exit(1); }
  return out.join("\n"); };
console.log(entry("CHANGELOG.md") + "\n--- Deutsch ---\n" + entry("CHANGELOG.de.md"));')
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
