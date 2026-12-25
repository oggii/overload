# Branch `ai`: OG Overload with AI texts

This branch is `friends` plus texts written by Claude. `friends` has no AI code at all; merge `friends` into `ai`
to bring new features over, never the other way round.

## How it works
- The app starts the Claude Code CLI that is installed on the PC (`claude.exe -p`) and uses the account that CLI is
  signed in to. No API key. See `src-tauri/src/ai.rs`.
- The model gets no tools, no settings, no MCP servers and a system prompt of its own; one call is one answer.
- Every number is computed by the app and handed over as a list of facts. The model writes sentences about them.
- Nothing is sent until a button is pressed. Answers are kept until the app closes.

## What it adds
| Where | What | Call |
|---|---|---|
| Post-game | Written review of the game, in three tones (objective, roast, praise). With the League client running it also gets the game minute by minute (deaths with time and place, lane and team gold, objectives) and says what happened around each moment you marked | `ai:review` |
| Lens | Analysis of the recent ranked games, per lane; questions about your own games | `ai:analysis`, `ai:ask` |
| Live | Three-line briefing for the lane (general matchup knowledge of the model, plus your record and note) | `ai:briefing` |
| Settings → AI | CLI status, model (Haiku, Sonnet, Opus), tone, path, test | `ai:status` |

## Not built
- Voice questions in game: Claude Code has no speech input, and it would need a microphone service running next to the game.
- Reading screenshots: the app already reads the game's own data.

## Releases
- The public release line (`tools/release.sh` on `master`, installed copies update from it) never contains `ai.rs`.
- This branch looks for updates at the release tag `ai` instead (`tauri.conf.json`), which is not published. So an
  installed AI build is never replaced by a public update; it says "no release is published at the update address".
- An AI build is built and installed by hand on a PC that has Claude Code: merge `friends` (or `master`) into `ai`,
  then `npx tauri build` with the signing key and run the installer from `src-tauri/target/release/bundle/nsis/`.
