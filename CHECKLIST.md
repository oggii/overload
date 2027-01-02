# Overload checklist

Status 19.12.2026, version 0.3.0 (0.2.0 = Rust / Tauri port of 0.1.0; 0.3.0 adds the features rebuilt from DPM's
changelog, see "Rebuilt in 0.3.0"). Built and tested on the office PC, which has no League
installed. Every line under "Done" was re-checked on the Rust build.

## Done and verified (real dpm.lol data, mock League client)

- [x] DPM bridge: hidden WebView2 window gets past the bot wall (about 1 s), `/v1` calls work, disk cache (tested: tier list, builds, profile)
- [x] Dashboard for `Cyber Wombat#33333` and `SamboCup#ZRH`: rank, LP graph, match history, champions, roles, duos
- [x] Account switcher; "follow the client" picks the logged-in summoner (mock)
- [x] Tier list and Builds (runes, spells, skills, core paths, matchups, teammates)
- [x] Draft: teams, enemy lanes guessed, candidates scored, draft win chance, ban ideas, build for the hover
- [x] Rune page / spells / item set import: payloads checked against the mock client
- [x] Live panel: lanes, gold leads, timers, enemy spell tracker, CS pace, build path with remaining cost, notes
- [x] Post-game: scoreboard, score areas, you vs champion average, item path
- [x] Lens: per champion and lane, you vs the average player
- [x] Spectate list from the pro ladder (300 pros read; none was live at test time)
- [x] Collection value (mock inventory)
- [x] Window lands on the non-primary display; Settings can move it
- [x] The dpm.lol page in the bridge window cannot call into the app (`tools/dpm-guard-test.mjs`)
- [x] 41 Rust unit tests (draft model, live derivation, stats shaping, mock client, store, client discovery)
- [x] Release build: installer and standalone exe start

## Rebuilt in 0.3.0 (our own versions of DPM app features, from free data; checked on the mock client)

- [x] Draft: filters (my pool, off-meta, minimum mastery), "score a champion" search, lane picker per seat for swaps
      (recomputes), damage mix physical / magic per side
- [x] Builds: pro builds (recent solo-queue games of pros) with "Use runes" for any of their pages
- [x] Live: benchmark (CS, gold, KDA, kill participation, vision per minute against the champion average; level against
      the lane opponent), first spawns five minutes ahead (dragon 5:00, grubs 8:00, Herald 15:00, Baron 20:00),
      "Up now" list, Baron / Elder buff holders (who was dead when it fell, who died since)
- [x] Live: Players, solo-queue rank and record on the played champion for all ten (names come from the game)
- [x] Post-game: teams side by side (totals, objectives, bans), MVP and ACE badges
- [x] Collection: owned of all skins in the game, completion, Owned / Missing / All, rarity, legacy, in-store filters

Not the same as DPM's: the draft score and win chance are our model, the benchmark target is the champion average
in the chosen bracket (DPM lets you pick a rank target), and nothing is drawn over the game.

## Readability pass in 0.3.1 (checked in the browser preview with the flawless-ui-ux inspection CLI, 10 pages at 1920 and 1100 px)

- [x] Contrast: 543 text nodes below 4.5:1 (all of them the `dim` colour) → 0
- [x] Type: nothing below 11 px any more (about 1,990 nodes were 10 to 11.5 px); three named small-type roles
- [x] Section headers: title first, the explanation as a sentence instead of an uppercase line
- [x] Half-screen window (980 px): Live and Draft no longer cut off columns (checked at 980, 1100 and 1920)
- [x] Rows that open a build are reachable by keyboard (one tab stop per table, arrows between rows; tested on the tier list)
- [ ] Not checked: screen reader output, 200 % text scaling, the real app's fonts in these states (the preview ran on Linux)

## 0.4.0: first run on the home PC (real client, custom game with bots, 19.12.2026)

- [x] Real client: found on `E:`, connected 9 s after it started; account detected; LP sample stored; phases followed
- [x] Client endpoints answer as the code expects: mastery, skin inventory, store catalogue, rune pages, ranked stats
- [x] Live data in a real game: positions, items, spells, events read; bot kills now credited (events use "Corki Bot")
- [x] Objective alerts: banner and sound fired for Rift Herald on the mock game; audio plays without a click
- [x] Scout page: cards, tags, premade detection (found a real duo through DPM's played-with list)
- [ ] Scout while loading a real ranked game: does the client name the enemy team? (custom games list only humans)
- [ ] Alerts heard through a whole real game; scuttle respawns and jungle buffs cannot be tracked (the game reports no event)

## 0.7.0: updates through the app

- [x] Signed installer, `latest.json`, prompt at start and every 3 hours, Settings > Check for updates
- [x] End to end on the home PC: a 0.6.9 test build found 0.7.0 on a local test server, downloaded it, checked the signature, installed it and came back as 0.7.0
- [x] A release build refuses a plain http update address
- [x] Installers are published as releases of this repo (public since 0.7.2); copies from 0.7.2 on update themselves
- Release: `tools/release.sh "notes"` on the home PC. Signing key: `~/.tauri/og-overload.key` on the build PC (back it up; never commit it).

## 0.9.0: in-game overlay

- [x] Transparent window over the screen, only the widgets drawn (screen capture on the home PC, mock game)
- [x] Click-through: a click on a banner lands on the window underneath, checked from outside with `tools/overlay-check.ps1`
- [x] Never in front: the overlay was not the foreground window in any check; the app logs a warning if it ever is
- [x] Move mode: takes the mouse only while on, widgets dragged with the real mouse, place kept; Done returns to click-through
- [x] Hidden when no game runs; the overlay window may only ask for the state and report a widget's place
- [x] 0.9.2: size slider shows the widgets as samples on the game screen for 4 seconds, still click-through; changing an overlay setting keeps the widget places
- [x] 0.9.2: against a stand-in game window (`tools/fake-game.ps1`): the overlay lies exactly on its client area, and a real mouse click on a banner arrived in the game window
- [x] 0.9.2: the overlay window is created hidden and is only shown once the window itself reports click-through (0.9.0 and 0.9.1 could lose that setting when two style changes crossed)
- [ ] In a real game: sits on the game window in Borderless and Windowed mode, hides on Alt+Tab, keyboard stays with the game
- Exclusive fullscreen cannot show it (Windows hides every other window there).

## 0.10.0: settings tabs, Live layout, German, changelog

- [x] Settings in six tabs, two columns each; the open tab is remembered
- [x] Live: build path and matchup notes under the lanes, both columns filled at 2560 px (screenshot)
- [x] German: `tools/i18n-extract.mjs` lists no text in `src/` without an entry; `tools/i18n-walk.mjs` walked every mock step and page, what stayed English is game data (champion, item, rune, skin and player names, rune tooltips) and the mock step names
- [x] "What is new" appears once after an update, in the app's language; Settings > About and updates lists every release
- [x] `tools/release.sh` takes the notes from CHANGELOG.md and CHANGELOG.de.md
- [ ] German spoken alerts: needs a German voice installed in Windows, otherwise the default voice reads the German text
- Game names stay English in German mode (items, runes, spells): the data is loaded in English.

## Not tested yet: needs the home PC with League

- [ ] Real League client: lockfile discovery, event socket, champ-select session shape
- [ ] Rune import, spell set and item-set file against the real client
- [ ] Live Client Data in a real game (event names, turret ids, positions)
- [ ] LP sampling after a real game, post-game hand-over
- [ ] Spectate launch (the `/live` shape while a pro is in game is not captured, so the spectator key lookup is a guess)
- [ ] Skin collection against the real inventory and store catalogue
- [ ] Champion mastery read from the real client (draft filter); Baron / Elder holders in a real game
- [ ] Release build on the home PC
- [ ] Signing in to DPM inside the bridge window (the login pop-up is WebView2's default behaviour, never exercised)
- [ ] Dragging the window by its title strip and double-click to maximize (wired, only the buttons were machine-tested)

## Open

- [ ] Optional, only with the login of the premium account: capture the `/app` calls (`tools\re\capture-dpm.cmd`) to
      compare DPM's Lens and draft scores with ours. Decision 19.12.2026: features are rebuilt, not fetched.
- [ ] Yi kill check in Live: wire the cowsep damage engine to the live enemy items and levels
- [ ] Fallback stats source (u.gg static JSON, endpoints verified on 16.24) if the DPM bridge ever breaks
- [ ] Tray icon, start with Windows, global hotkeys
