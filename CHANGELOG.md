# Changelog

The changelog lives here only; the app itself shows nothing. `tools/release.sh` publishes the newest
entry as the release notes. One `## version (date)` heading per release, one `- ` line per point.
The German text lives in `CHANGELOG.de.md`; keep both in step.

## 0.21.5 (2027-01-02)
- UI/UX fixes update.

## 0.21.4 (2027-01-02)
- One item build instead of several suggestions, made for players who are new to the game: the starting items and your build as one row of six, numbered in the order to buy them. "Show more" adds the order with the named parts of each item and the items to swap in. Every item says in a few words what it is for.
- In a game, "Buy next" on top names the one item to buy now, how much gold is missing, and what your gold buys in the meantime. Items you own are ticked.
- An item against the enemy team (anti-heal, armour, magic resist) now takes its place inside the build, with the reason next to it. The separate "Buy against them" section is gone.
- Live, Draft, Builds, the overlay card and the item set written into the game's shop all show this same build.
- Supports: World Atlas is part of the start, and its free upgrade is never shown as something to save gold for. Boots are the pair you can buy, not its late upgrade.
- Quieter pages: your own Ryze and Master Yi item rules open with a click in Coach, item statistics open with a button in Builds, one-trick builds stay in their own tab.
- New look: a black theme with one gold accent. The app no longer downloads a font at start.
- German: items, runes, rune trees, summoner spells and champion titles are shown with the names of the German game client ("Stab der Zeitalter"). Without a connection at start they stay English.
- Simple mode, on for new installs: Draft shows three picks with one plain reason each, Live shows the build, the skill order and the timers, Post-game starts with what went well and what to work on. Each page has a "Show everything" button. If you had the app before, it asks once which view you want; the switch is in Settings, General.
- Why an item is in your build is now one plain sentence, for example "The enemy team deals a lot of physical damage". The exact reason is in the tooltip.
- Scout: the players of a game are looked up once and kept for the whole game, so the page and the popup over the game open at once. The lookup starts when the game starts, enemy team first, and a quick view shows until the details are there.
- German: alerts are spoken in German by a recorded German voice, no longer by an English Windows voice.

## 0.21.3 (2027-01-01)
- UI/UX fixes update.

## 0.21.2 (2027-01-01)
- UI/UX fixes update.

## 0.21.1 (2027-01-01)
- UI/UX fixes update.

## 0.21.0 (2027-01-01)
- UI/UX fixes update.

## 0.20.0 (2026-12-28)
- Objective alerts can fade away by themselves: Settings, Alerts, "Fade away after". Type the seconds an alert should stay (for example 5 or 10). Left at 0, the countdown stays until the objective is there, as before.

## 0.19.1 (2026-12-27)
- The popup over the game (Alt + X) now shows the Scout page: all ten players with rank, record on their champion, recent form and tags. Settings, In-game overlay, "Popup shows" switches it to the Live page.

## 0.19.0 (2026-12-27)
- Live popup over the game: press Alt + X to see the Live page in game (lanes, gold leads, build path, timers), press again to close. The key combination, size and opacity are set in Settings, In-game overlay. Nothing in it can be clicked: clicks still go to the game.
- Fixed: the players panel over the game (F10) showed "No data" for everyone.

## 0.18.0 (2026-12-26)
- Game timeline (Post-game): the game minute by minute. Gold difference to your lane opponent and of your team, your kills and deaths on the chart, and each death in words: when, who killed you, where on the map. Needs the League client running; it only has your own recent games.
- Your markers show on the timeline, with what happened within 45 seconds of each.

## 0.17.1 (2026-12-26)
- Marker key and players panel key: any key or mouse side button. In Settings, In-game overlay, click the button and press the key you want.
- Account level on the Scout cards and in the players panel.

## 0.17.0 (2026-12-25)
- Training goal (Lens): one stat to work on for five games on your most played champion, picked where you are furthest below the champion's average. Passed with four of five games on target; with the stat's trend over your last 20 games.
- Lane briefing (Live): your own last games in this exact matchup, above your matchup note.
- "Go back and buy" in the in-game overlay: the buy card stays up while you hold enough gold to finish your item, or 1500 gold or more.
- Player notes: write a note on any player (Scout card or profile). It shows again when you meet them.
- Players panel over the game: hold F10 to see all ten players (rank, record on their champion, recent form, tags). Release to close. The key can be changed or switched off in Settings, In-game overlay.
- Marker key: press F9 during a game to mark a moment. The marked times show on the post-game page.
- Playbook (Builds, new tab; combos also on the Live page): combos, strengths, weaknesses and the plan per game phase for each champion, from the open playbook awesome-league-of-legends.
- Champion mastery on the Scout cards, read from your League client.
- Ban and pick for you (Settings, Champ select; off by default): bans the first free champion of your list, and shows or locks in your pick per lane. Try it in a normal game first.
- Items with an active to press (Zhonya's Hourglass, Quicksilver Sash and others): the Live page names an alternative that works without a key press.

## 0.16.0 (2026-12-24)
- Player search: a search field in the title bar (Ctrl+K). Type a Riot ID like name#tag and press Enter; without a tag, your own tags and the usual server tags are tried. It remembers the profiles you opened.
- New Players page. Watchlist: your accounts and the players you pin, side by side with rank, record, ladder place and whether they are in a game. Ladder: the best 1000 players of a server, with a "Pros and streamers" switch.
- Live game of any player: "Live game" on a profile, the watchlist, the ladder or a search result shows all ten players with rank, record on their champion, main role, recent form and tags, the way Scout does for your own game.
- Profiles: place on the ladder next to "top x%", a Records box (best single games, each opens its game) and an Activity box (ranked games per day over 12 weeks). Other players' profiles get "Add to watchlist".
- Tier list in three tabs: Tier list, Patch movers (who gained and lost win rate and play since the patch before) and Duos (best and most played champion pairs per lane pair, or the partners of one champion).

## 0.15.1 (2026-12-21)
- LP over time: the left axis no longer stacks dozens of labels on top of each other for Master, Grandmaster and Challenger players. It shows at most nine lines, and above Master the labels are LP values.

## 0.15.0 (2026-12-21)
- Builds page in five tabs: Build, One-tricks, Matchups, Players, Guides. Each tab loads its data when you open it. Search fields for opponents and players.
- Rune pages look the same everywhere (Builds, Draft, one-tricks): every rune and shard the same size, both trees the same height.
- Minimap frame: its own size setting, as a share of the game's height (10% to 45%), so it fits every resolution and minimap scale. Changing the size keeps the frame's bottom right corner where you put it.
- Lighter: the hidden onetricks.gg window closes after two minutes without use and opens again when needed. The guide note in Draft and Live loads when you ask for it. The rings in the side rail no longer turn.
- Look: labels in sentence case instead of capitals, calmer type weights, fewer text sizes, even spacing in tables and buttons.

## 0.14.0 (2026-12-21)
More from onetricks.gg on the Builds page:
- Rune page: the full pages one-tricks play (both trees and shards), with "Import this page" into the client.
- Counters: every lane matchup of the champion's one-tricks with games, win rate, gold and XP at 15 and 1v1 kills. Sort by hardest, easiest or most played. Plus what they ban.
- Best players: the season's ranking for the champion with rank, win rate, KDA and each player's build.
- Guides: the guides written for the champion, readable in the app, with the author's difficulty per lane and matchup notes.
- Draft and Live: the guide author's note on your lane opponent, when there is one.

## 0.13.0 (2026-12-21)
- One-tricks from onetricks.gg: what Masters+ players who mostly play your champion do. Start items, core and full build, which parts they buy first, boots, skill order, spells and keystone, and their hardest lanes, on the Builds page. A short version with your lane opponent on Draft and Live.

## 0.12.8 (2026-12-21)
- In game, before the first purchase: Buy now and the Live page show the start items (for Ryze Doran's Ring and 2 Health Potions) instead of a part of the first item.

## 0.12.7 (2026-12-21)
- Buy now: finish what you started. When you hold a part of an item from your build path or of the item picked against their team, that item comes next, before the rest of the path. Tear, Dark Seal and plain Boots do not count, they are bought early on purpose.
- Buy against them: one clear pick with the reason, the part to start with and whether it is urgent. Other threats are folded below.
- Plain Boots in the bag no longer hide Mercury's Treads or Plated Steelcaps advice.
- Map training: "Spoken: Map" is now the "Map" call from the map awareness video, built in. The Windows voice is gone.

## 0.12.6 (2026-12-20)
- Dashboard on wide screens: the match history column is narrower, and Basic stats, Champions and Played with sit in two columns beside it. The LP chart keeps its text size at any width.
- Post-game on wide screens: Teams, "Where the score came from" and "You vs the average" in one row, the scoreboard beside the player overview and item path.

## 0.12.5 (2026-12-20)
- The sidebar folds to a narrow row of icons with the arrow at its top, and opens again the same way. The app remembers how you left it.

## 0.12.4 (2026-12-20)
- In-game overlay: an opacity slider for each widget (banners, Buy now, Skill point, minimap frame), from fully solid down to 20%, so the game shows through. A change shows the widgets over the game for a moment.

## 0.12.3 (2026-12-20)
- Map training: a random 5 to 10 seconds, and a fixed interval where you type the exact seconds (3 to 600), for example every 5 seconds like the video.

## 0.12.2 (2026-12-20)
- Map training: "Spoken: Map" plays the "Map" from the map awareness video when that sound lies in the app's sounds folder, otherwise a Windows voice.
- Map training: your own sound file now plays. In 0.12.0 and 0.12.1 the app blocked it and fell back to a short tone.

## 0.12.1 (2026-12-20)
- Map training: choose the colour and thickness of the minimap frame. A change shows the frame in the game for a few seconds.

## 0.12.0 (2026-12-20)
- Dashboard (yours and other players'): "At a glance" with tags such as Snowballs, Good CSer or Loses when behind. Hover a tag to see the numbers behind it. Personal patterns show when a player wins more or less than usual. "Basic stats" has season KDA, games, win rate and the roles as a ring.
- Post-game: "Player overview". Pick any of the ten players to see their tags for that game, and six numbers with their place in the lobby.
- Map training (Settings, Alerts): a call at random moments to look at the minimap, with volume, how often, your own sound file, and a frame that lights up around the minimap in the game. Paused while you are dead.

## 0.11.1 (2026-12-20)
- Post-game: bans split by team, and for games played with OG Overload open, which player banned each champion.

## 0.11.0 (2026-12-20)
- Other players' profiles: click a name on the Post-game scoreboard, in Scout or in Played with to open their profile and match history, styled like your Dashboard. A bar at the top leads back to yours.

## 0.10.5 (2026-12-20)
- Draft: bans are shown again. They are now read from the ban actions, which the client fills in every queue.

## 0.10.4 (2026-12-20)
- Draft: a pick or ban no longer throws you back to the top. The lists stay put while the new numbers are worked out, then update in place.

## 0.10.3 (2026-12-20)
- New app icon: the OG mage, a toy-style bald mage with a silver beard and OG glowing on his head.

## 0.10.2 (2026-12-20)
- Text size: make the whole app 10% to 60% bigger (Settings > General).
- In-game overlay: each widget is switched on or off right next to its size. Widgets that are off stay hidden in previews and move mode too.

## 0.10.1 (2026-12-20)
- In-game overlay: alert banners, "Buy now" and the skill point each have their own size (Settings > In-game overlay).

## 0.10.0 (2026-12-20)
- Settings are sorted into tabs: General, Champ select, In-game overlay, Alerts, Data, About and updates.
- Live page: the build path and your matchup notes moved under the lanes, so both columns are filled.
- German: choose the language in Settings > General.
- What is new: after an update the app shows what changed, and Settings > About and updates lists every release.

## 0.9.2 (2026-12-20)
- The overlay size slider shows the widgets on the game screen while you move it.
- Safety fix: the overlay is only shown once it is confirmed click-through.
- Changing an overlay setting no longer resets where you placed the widgets.

## 0.9.1 (2026-12-20)
- Banner colours: one colour per objective, the dragon in its element's colour.
- In-game overlay: "Buy now" and the open skill point, both placeable in move mode.

## 0.9.0 (2026-12-20)
- In-game overlay: alert banners shown over the game. It never takes a click.
- Move mode to drag the widgets into place.

## 0.8.2 (2026-12-20)
- "Update now" on the Dashboard really refreshes, in about four seconds.

## 0.8.1 (2026-12-20)
- Starting items against your lane opponent.
- Buy plan: which part of the next item to buy first, and when boots come first.

## 0.8.0 (2026-12-19)
- Skill order with the point at every level, on Draft, Builds and Live.

## 0.7.2 (2026-12-19)
- Updates come from the public releases; "Check for updates" works.

## 0.7.0 (2026-12-19)
- Builds: pick an enemy laner and see the build against them.
- The app updates itself and asks before it does.

## 0.6.0 (2026-12-19)
- Live: "Buy against them", counter items that follow what the enemies are and what they bought.

## 0.5.2 (2026-12-19)
- The app is now called OG Overload.

## 0.5.0 (2026-12-19)
- Coach: your Ryze and Master Yi rules for build, runes and tips.
- Roles are shown as the game's position icons.

## 0.4.0 (2026-12-19)
- Objective alerts with a chime, a spoken line and a banner.
- Scout: all ten players during loading.
