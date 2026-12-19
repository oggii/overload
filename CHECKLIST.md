# Overload checklist

Status 19.12.2026, version 0.1.0. Built and tested on the office PC, which has no League installed.

## Done and verified (real dpm.lol data, mock League client)

- [x] DPM bridge: hidden window gets past the bot wall, `/v1` calls work, disk cache (tested: tier list, builds, profile)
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
- [x] 16 unit tests (draft model, live derivation)

## Not tested yet: needs the home PC with League

- [ ] Real League client: lockfile discovery, event socket, champ-select session shape
- [ ] Rune import, spell set and item-set file against the real client
- [ ] Live Client Data in a real game (event names, turret ids, positions)
- [ ] LP sampling after a real game, post-game hand-over
- [ ] Spectate launch (the `/live` shape while a pro is in game is not captured, so the spectator key lookup is a guess)
- [ ] Skin collection against the real inventory and store catalogue
- [ ] Portable build on the home PC

## Open

- [ ] Capture the premium / `/app` calls with oggi's DPM login (`tools\re\capture-dpm.cmd`), then: real DPM Lens,
      "popular games" for Spectate, the app's own draft scores for comparison
- [ ] Yi kill check in Live: wire the cowsep damage engine to the live enemy items and levels
- [ ] Objective first-spawn times (only respawns after a kill are shown; spawn times change per season)
- [ ] Fallback stats source (u.gg static JSON, endpoints verified on 16.24) if the DPM bridge ever breaks
- [ ] Tray icon, start with Windows, global hotkeys
