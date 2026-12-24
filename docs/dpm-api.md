# dpm.lol API map (captured 19.12.2026, site build of that day, desktop app 1.10.0)

Base: `https://dpm.lol` (same origin as the site). Behind Cloudflare: plain HTTP gets 403, a real Chromium page passes
(Brave, Electron and a hidden WebView2 all did).
All calls below are `GET`, JSON. "free" = answered without login on 19.12.2026.

## Players

| Path | Params | Access | Returns |
|---|---|---|---|
| `/v1/players/search` | `gameName`, `tagLine` | free | puuid (DPM's own), platform, profileIcon, summonerLevel, updatedAt, `ranks[]` (queue, tier, rank, leaguePoints, wins, losses, rankTop, rankPosition), isLive, isPremium |
| `/v1/players/{puuid}/update` | | free | re-reads the account from Riot ("Update now") |
| `/v1/players/{puuid}/match-history` | `page` (15 per page) | free | `matches[]` with ONE participant (the player, 112 keys), `totalCount` |
| `/v1/players/{puuid}/match/{PLATFORM_gameId}` | | free | match with all 10 participants |
| `/v1/players/{puuid}/champions` | | free | per champion: gamesPlayed, win, winrate, kda, csm, averageScore, dpm, gpm, ... |
| `/v1/players/{puuid}/champions/synergy` | | free | per lane: championName, games, win |
| `/v1/players/{puuid}/champions/versus` | `championName` | free | `items[]`: opponentChampionName, games, win, winrate, kda, avgGoldDiffAt15, avgCsDiffAt15 |
| `/v1/players/{puuid}/widgets/rank-history` | | free | `histogram[]` (date, tier, rank, leaguePoints, score, games), peakElo, averageRank |
| `/v1/players/{puuid}/widgets/role-stats` | | free | lane, games, winrate |
| `/v1/players/{puuid}/widgets/recent-performances` | | free | last 30: champions, games, kda, rank {rank, mvp, ace}, dpmScore |
| `/v1/players/{puuid}/widgets/best-champs`, `/played-with`, `/pings` | | free | |
| `/v1/players/{puuid}/live` | | free | 404 when not in game. Shape while live NOT captured yet (needs encryptionKey + gameId for spectate) |
| `/v1/players/{puuid}/identity` | | free | 404 without a DPM page |
| `/v1/players/{puuid}/widgets` | | **401** | premium / login |
| `/v1/lens/{puuid}` | `lane`, `tier`, more (422 "Invalid tier" with only lane) | not mapped | DPM Lens. Params and shape to capture with oggi's login |

Participant fields worth knowing: `dpmScore`, `dpmScoreDetails` (areas global / lane / objectives / team / gameState /
role, each with `score` and `details`), `dpmScoreRank`, `lp` (LP change of that game, can be null), `tier`/`rank`/`leaguePoints`
at game time, `csDiffAt15`, `goldDiffAt15`, `xpDiffAt15`, `isFirstToHitLevel2`, `opponentChampionName`, `lane`, `itemIds`,
`itemActions[]` (timestamp ms, id, action), `skillLevelUps`, ping counts, `killParticipation` (percent),
`teamDamagePercentage` (percent), `damagePerMinute`, `goldPerMinute`, `csm`, `visionScorePerMinute`, `soloKills`,
`turretPlatesTaken`, `controlWardsPlaced`.

## Meta

| Path | Params | Access | Returns |
|---|---|---|---|
| `/v1/tierlist` | `tier=emerald_plus`, `timeframe=<patch e.g. 16.24>`, `gameMode=ranked` | free | `champions[]` per champion AND lane: championName (Riot key), championId, lane, winrate (percent), pickrate (percent), banrate, count, tierScore, lanesPickrate; `total` |
| `/v1/builds/{championKey}` | `lane` (top/jungle/middle/bottom/utility, required), `tier`, `timeframe` | free | summoners, skillLevelUp, startItems, boots, `runes` (per slot: Id, winrate, pickrate, games), `items.item1..5`, `coreBuilds.coreItem2..5`, winrateOverTime, csDiffAt15, goldDiffAt15, xpDiffAt15, isFirstToHitLevel2/6, dragonSouls, `championStats`, winrate/pickrate/banrateOverDays, **`enemyMatchups`** and **`allyMatchups`** per lane (championName, winrate as fraction, count, delta; same-lane rows also csDiffAt15, goldDiffAt15, xpDiffAt15) |
| `/v1/builds/{championKey}/variants` | same | free | `variants[]`: coreItems, games, winrate, pickrate, and the best summoners / skills / startItems / boots / coreBuilds / runes for that variant |
| `/v1/builds/{championKey}/pro` | `lane` | free | pro builds + `matches[]` |
| `/v1/matchups/{championKey}` | `page`, `opponent`, `side`, `lane`, `outcome`, `queue`, `duration`, `region`, `streamer` | free | high-elo games of that matchup (the "matchup videos" page) |
| `/v1/tierlist/duo` | `duoType` (required), `tier` | free | duo synergy list |
| `/v1/leaderboards/soloq` | `page`, `platform` (euw1, kr, ...), `isPro` | free | 50 players per page: rank, puuid, gameName, tagLine, displayName, team, role, lane, championIds, kda, **isLive**; challengerCutoff, grandmasterCutoff |
| `/v1/leaderboards/flex`, `/champions`, `/champions/{key}` (needs `page`), `/custom/{id}` | | free | |
| `/v1/live/popular-games` | | **401** | premium: the app's Spectate list |
| `/v1/esport/*` | | free | pro scene (matches, teams, players, soloq top teams) |

tierScore percentiles on 16.24 emerald+ (main-lane rows): p25 19.6, p50 29.1, p75 37.4, p90 44.0, p97 52.4, max 75.6.
Overload's letters cut there: S+ ≥ 52, S ≥ 44, A ≥ 37, B ≥ 29, C ≥ 19, else D.

## Added with 0.16.0 (player search, ladder, live game of others, movers, duos)

| Path | Params | Access | Returns |
|---|---|---|---|
| `/v1/leaderboards/soloq` | `page` (50 per page, 20 pages), `platform=euw1`, optional `isPro=true` | free | `total`, `challengerCutoff`, `grandmasterCutoff`, `players[]`: rank{tier, leaguePoints, wins, losses}, gameName, tagLine, displayName, team, role (`PRO`, `STREAMER`, `PLAYER`), platform, lane{value, percentage}, championIds, kda, leaderboardPosition. `platform` is required (422 without). |
| `/v1/players/{puuid}/live` | | free | 404 when not in a game. Else gameQueueConfigId, gameStartTime, `participants[]` with everything a scout card needs: riotId, teamId, championId, lane, premade, perks, `ranks[]`, `championStats` (season record on the champion in play), `roleStats[]`, `recentGames[]` (30, with win, kills, deaths, assists, dpmScore, gameCreation), `recentChampionsStats[]`, `tags[]` ({tag, value}) |
| `/v1/tierlist` with an older `timeframe` | `timeframe=16.23` | free | the same shape for the patch before: basis of the patch movers |
| `/v1/tierlist/duo` | `duoType` in capitals (`BOTTOM_UTILITY`, `JUNGLE_MIDDLE`, `TOP_JUNGLE`, ...), `tier`, `timeframe` | free | `duos[]`: champion1Name/Id, champion2Name/Id, count, winrate (percent), pickrate. Over 1 MB and about 10'000 pairs, most played a handful of times: reduced to the 1500 most played before caching. Lower-case or missing `duoType` gives 422. |

What was learnt the hard way:
- **`isLive` is a hint, not a fact.** On the ladder it is `false` for every player (600 checked on three servers). On an account it lags: a player whose DPM data was two months old showed `false` while 20 minutes into a game, and `true` only after `/live` had been asked. The app therefore never says "not in game"; it offers a check, which asks `/live`.
- **The account search also answers with near matches.** `Caps#EUW` returns `Cäps#EUW`, `Agurin#EUW` returns `Agûrin#EUW`. There is no search by part of a name. The app opens a result by itself only when the Riot ID is the one typed.
- **`isPro=true` means "known player"**: pros and streamers (480 on EUW). `displayName` is null for everyone else and may equal the Riot name.
- **DPM's live tags have no published rule** (`MAIN`, `COMFORTPICK`, `OFFPICK`, `SOLOKILLER`, `FARMDIFF`, `RADAR`, `DARKMAP`, `FIRSTBLOODER`, `ONFIRE`, `TILTED`, `VULNERABLE`, `STRUGGLING`). In one real game seven of ten players were `VULNERABLE`. They are shown in the neutral tone with the value DPM sent.

## Account / app

`/api/auth/*` (better-auth session), `/v1/auth/me` (401 anonymous), `/v1/user-pages/me*` (MyPage, linking accounts),
`/v1/payment/*`, `/v1/notifications*`. Not used by Overload.

The desktop app (Electron 1.10.0) loads its UI from `https://dpm.lol/app/...` (sign-in required) and gives that page a
generic bridge: `league:request` (any League client call), `lcu:subscribe`, `ingame:request` (Live Client Data),
`league:spectate-launch`, `item-sets:write-recommended`. So the draft and overlay logic lives in the site's `/app`
bundles, which are only served after login: **not mapped yet**.

Known from the app's main process:
- League folder: `%ProgramData%\Riot Games\Metadata\league_of_legends.live\league_of_legends.live.product_settings.yaml`
  (`product_install_full_path`), then `RiotClientInstalls.json`, then drive letters; credentials from `<folder>\lockfile`.
- Item set: one file `<folder>\Config\Global\Recommended\!!!!dpm-0.json`.
- Spectate: payload `{ encryptionKey, gameId, platform }` → waits for the spectator server
  (`http://spectator.<platform>.lol.pvp.net:8080/observer-mode/rest/consumer/getGameMetaData|getLastChunkInfo/...`)
  → `POST /lol-gameflow/v1/watch/launch` with
  `["spectator <host> <key> <gameId> <PLATFORM>", "-Region=EUW", "-PlatformID=EUW1", "-Product=LoL", "-PlayerID=<summonerId>", "-GameID=<id>", "-PlayerNameMode=ALIAS", "-RiotClientPort=<port>", "-RiotClientAuthToken=<password>"]`.
- Champ select calls seen in the site bundle: `/lol-champ-select/v1/session`, `.../session/actions/{id}`,
  `.../session/bench/swap/{id}`, `/lol-matchmaking/v1/ready-check/accept`, `/lol-lobby/v2/lobby`.

## Still to capture (needs oggi's DPM login, at the home PC)

Run `tools\re\capture-dpm.cmd`, sign in, open Dashboard, Lens, Spectate, Collection and Overlays under `/app`, close the
window. Then: `/v1/lens` params and shape, `/v1/live/popular-games` shape, `/v1/players/{puuid}/live` while in a game,
whatever the `/app` draft page calls for its pick scores and win probability.
