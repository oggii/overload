#!/usr/bin/env bash
# Starts the debug build with the mock League client and a DevTools port, so tools/shot.mjs can drive it.
# usage: tools/dev-mock.sh [--real]   (--real = no mock client)
cd "$(dirname "$0")/.."
export WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=${CDP_PORT:-9355} --remote-allow-origins=*"
flag="--mock"; [ "$1" = "--real" ] && flag=""
./src-tauri/target/debug/overload.exe $flag > captures/app.log 2>&1 &
echo "started (pid $!)"
