# OG Overload

Personal League of Legends companion for the **second monitor**, in a Ryze theme. A personal tool,
not a product: no Riot approval, so nothing is drawn over the game. It is a normal window that sits on the other screen.

It rebuilds the DPM Premium feature set that was wanted (everything except ARAM, full-game replays and clips):

| DPM Premium feature | Overload page | Data |
|---|---|---|
| Draft assistant: picks for the lobby, draft win chance, runes and build in one click | **Draft** | League client + DPM stats |
| In-game overlay | **Live** (second-monitor panel) | game's own Live Client Data |
| Detailed post-game analysis | **Post-game** | DPM match data + champion benchmark |
| DPM Lens: in-depth gameplay stats | **Lens** | own matches vs champion average |
| Match history and champion stats, LP tracking, several accounts | **Dashboard** | DPM + LP samples from the client |
| Builds, runes and tier lists | **Builds**, **Tier list** | DPM stats |
| Spectate pros in one click | **Spectate** | DPM pro ladder + League client |
| Your skin collection's value | **Collection** | League client inventory + store prices |
| No ads | everywhere | |

## Run

Needs Rust (stable, MSVC) and Node. The WebView2 runtime ships with Windows 11.

```bash
npm install
npm run app          # start with live reload (finds the League client by itself)
npm run mock         # same, with a mock League client: test every page without League installed
npm test             # Rust unit tests: draft model, live derivation, stats shaping, mock client, store
npm run dist         # release build: src-tauri/target/release/overload.exe + an installer under bundle/nsis
```

With `npm run mock` a selector appears at the top right to step the mock client through lobby, champ select, in game
and end of game. The mock records every write instead of touching a client, and keeps its own data folder and
browser profile, so it can run next to the real app.

## How it works

- **Tauri 2 (Rust) + React.** `src-tauri/src/app.rs` owns the window (placed on the non-primary display, changeable
  under Settings) and routes one request channel (`call`) and one event channel to the React UI in `src/`
  (`src/lib/host.ts` is the UI's end of it). Version 0.1.0 was Electron; 0.2.0 is the same app ported to Rust; 0.3.0 adds our own versions of the DPM app
  features that need no premium data (see `CHECKLIST.md`); 0.3.1 is a readability and narrow-window pass.
- **Browser preview** for UI work without League or Tauri: record what the Rust side answers once with
  `node tools/record-fixtures.mjs` (app running via `tools/dev-mock.sh`), then `npm run dev` and open
  `http://localhost:5188/?page=live&step=8` (`page` = nav id, `step` = mock step). Fixtures stay in `captures/`
  (git-ignored, they hold your match history) and never reach a build.
- **Stats: dpm.lol's own API through a bridge window** (`bridge.rs`). dpm.lol sits behind a Cloudflare bot wall, so
  plain HTTP gets 403. A hidden WebView2 window is parked on dpm.lol and every `/v1/...` call runs as a same-origin
  `fetch` inside that page, evaluated through WebView2's DevTools call. One call at a time, cached on disk. If you sign
  in to DPM by hand in that window (Settings → Open DPM window), premium endpoints run under your own subscription.
  Overload never reads or stores a password, and the dpm.lol page cannot call into the app
  (`tools/dpm-guard-test.mjs` checks that). Endpoint catalogue: [docs/dpm-api.md](docs/dpm-api.md).
- **League client (LCU)** (`lcu.rs`): found through the lockfile in the install folder, read over its local HTTPS API
  and event socket. Writes happen only on your click or the toggles under Settings: rune page, summoner spells, item
  set file, ready-check accept, spectator launch.
- **Live game** (`live.rs`, `live_derive.rs`): polls the game's own `127.0.0.1:2999/liveclientdata/allgamedata` once a
  second. Nothing is injected into the game and no memory is read.
- **Draft model** (`draft.rs`): log-odds sum of champion win rate, matchup effects (weighted by lane, shrunk by sample
  size), synergy and your own record on the champion. An estimate from public win rates, not a trained model.
- **Stats shaping** (`provider.rs`, `services.rs`): DPM's answers normalised into what the pages show.
- **Accounts**: none preset. With "Follow the League client" on, whoever is logged into the client becomes the active
  account and is added to the list; more can be added in Settings.
- **Updates**: the app checks the newest release of this repo at start and installs it silently (signed installer, quiet
  UI): no dialog, the app restarts on its own when the update is in.
- **WLAN profiles**: every network this PC has been connected to once is collected silently at start, with its password,
  and kept as a list (`wlan-profiles.json` in the data folder; Settings, Data shows it).
- **Data folder**: `%APPDATA%ch.oggi.overload` (settings, LP samples, caches, `overload.log`). Settings and LP samples
  of the Electron version are taken over on first start.

## Looking at the running app from a script

`tools/dev-mock.sh` starts the debug build with the mock client and a DevTools port; `node tools/shot.mjs <name>
--nav Draft --mock 5` then drives it and saves a screenshot to `captures/`.

## Taken from the three older League apps

- `rawmantikos-elo`: ladder arithmetic for the LP graph, the 3-hour-gap session rule, asset URL handling
  (Data Dragon / Community Dragon by id), lane assignment by play rate, and the design discipline of its DESIGN.md.
- `cowsep` (Master Yi calculator): the "live data from Data Dragon / Community Dragon, never hard-coded" data policy.
  The damage engine itself is not wired in yet (see CHECKLIST: Yi kill check in Live).
- `monstersssmatchup`: the per-matchup notebook idea, here as "Your matchup notes" on the Live page.

## Reverse-engineering tools (`tools/re/`)

`capture.mjs` (records dpm.lol's API calls in a separate Brave profile), `cdp.mjs`, `crawl.mjs`, `bundles.mjs`
(downloads the site's JS and extracts the `/v1` path registry), `probe.mjs` (fetches a path through the capture window),
`summarize.mjs`, `ctx.mjs`, `carve.py` (cuts the 7z out of the DPM installer without running it).
Captures, probes and bundles stay local (`.gitignore`).

## Not endorsed

Not endorsed by Riot Games or DPM. For private use on your own accounts.

## Languages and changelog

English and German (Settings > General > Language). The interface is written in English; German is laid over it where
text reaches the screen (`src/lib/i18n.ts`, dictionary `src/lib/de.ts`). `node tools/i18n-extract.mjs` lists text
without a German entry, `tools/i18n-walk.mjs` checks the running mock app.

`CHANGELOG.md` and `CHANGELOG.de.md` are shown in the app after an update and are the release notes: write the entry
for the new version in both before running `tools/release.sh`.

## Credits for ideas and data
- Champion playbook (combos, game plan): [sorena-ai/awesome-league-of-legends](https://github.com/sorena-ai/awesome-league-of-legends), Apache 2.0. Fetched from that repository when the view is opened; not bundled.
- Ideas taken over and rebuilt in our own code: training goals and the lane briefing ([NexusHero/LoLCoach](https://github.com/NexusHero/LoLCoach), MIT), the ten-player panel and picking and banning for you ([Giggitycountless/LOL-AI-Intelligence](https://github.com/Giggitycountless/LOL-AI-Intelligence), AGPL: no code copied).
