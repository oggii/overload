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
| Post-game | Written review of the game, in three tones (objective, roast, praise) | `ai:review` |
| Lens | Analysis of the recent ranked games, per lane; questions about your own games | `ai:analysis`, `ai:ask` |
| Live | Three-line briefing for the lane (general matchup knowledge of the model, plus your record and note) | `ai:briefing` |
| Settings → AI | CLI status, model (Haiku, Sonnet, Opus), tone, path, test | `ai:status` |

## Not built
- Voice questions in game: Claude Code has no speech input, and it would need a microphone service running next to the game.
- Reading screenshots: the app already reads the game's own data.

## Releases
The public release line (`tools/release.sh`, installed copies update from it) must be built from a branch without
`ai.rs`. An AI build is installed by hand on a PC that has Claude Code.
