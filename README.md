# Overload

Personal League of Legends companion for the **second monitor**, in a Ryze theme. Private tool for oggi's own accounts,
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

```bash
npm install
npm run app          # build the UI and start (finds the League client by itself)
npm run mock         # same, with a mock League client: test every page without League installed
npm test             # draft model + live-data derivation
npm run dist         # portable Overload-<version>-portable.exe in release/
```

With `npm run mock` a selector appears at the top right to step the mock client through lobby, champ select, in game
and end of game. The mock records every write instead of touching a client.

## How it works

- **Electron**. `electron/main.mjs` owns the window (placed on the non-primary display, changeable under Settings) and
  routes one request channel (`call`) and one event channel to the React UI in `src/`.
- **Stats: dpm.lol's own API through a bridge window** (`electron/dpm-bridge.mjs`). dpm.lol sits behind a Cloudflare bot
  wall, so plain HTTP from Node gets 403. A hidden Chromium window is parked on dpm.lol and every `/v1/...` call runs as a
  same-origin `fetch` inside that page. One call at a time, cached on disk. If you sign in to DPM by hand in that window
  (Settings → Open DPM window), premium endpoints run under your own subscription. Overload never reads or stores a
  password. Endpoint catalogue: [docs/dpm-api.md](docs/dpm-api.md).
- **League client (LCU)** (`electron/lcu.mjs`): found through the lockfile in the install folder, read over its local
  HTTPS API and event socket. Writes happen only on your click or the toggles under Settings: rune page, summoner
  spells, item set file, ready-check accept, spectator launch.
- **Live game** (`electron/live.mjs`, `live-derive.mjs`): polls the game's own `127.0.0.1:2999/liveclientdata/allgamedata`
  once a second. Nothing is injected into the game and no memory is read.
- **Draft model** (`electron/draft.mjs`): log-odds sum of champion win rate, matchup effects (weighted by lane, shrunk
  by sample size), synergy and your own record on the champion. An estimate from public win rates, not a trained model.
- **Accounts**: `Cyber Wombat#33333` (main) and `SamboCup#ZRH` are preset. With "Follow the League client" on, whoever is
  logged into the client becomes the active account and is added to the list.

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
