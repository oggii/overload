//! Mock League client + live game, for building and testing on a PC without League (run with `--mock`).
//! Shapes follow the real LCU / Live Client Data API. Every write is recorded in `writes` instead of touching a client.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;

use crate::lcu::{LcuEvent, LcuResponse};
use crate::util::now_ms;

// (cellId, champion, position)
const MY: [(i64, i64, &str); 5] = [(0, 122, "top"), (1, 254, "jungle"), (2, 13, "middle"), (3, 222, "bottom"), (4, 412, "utility")];
const THEIR: [(i64, i64); 5] = [(5, 86), (6, 64), (7, 238), (8, 51), (9, 111)];
const MY_BANS: [i64; 5] = [157, 777, 105, 55, 84];
const THEIR_BANS: [i64; 5] = [11, 141, 39, 950, 35];
/// Pick order (blue side first): cell ids.
const PICK_ORDER: [i64; 10] = [0, 5, 6, 1, 2, 7, 8, 3, 4, 9];

pub const STEPS: [(&str, &str); 10] = [
    ("none", "Client idle"),
    ("lobby", "Lobby"),
    ("ready", "Ready check"),
    ("bans", "Champ select: bans"),
    ("picks3", "Champ select: 3 picks in"),
    ("myturn", "Champ select: my pick"),
    ("picks8", "Champ select: 8 picks in"),
    ("final", "Champ select: finalization"),
    ("ingame", "In game"),
    ("eog", "End of game"),
];

pub fn steps_json() -> Value {
    json!(STEPS.iter().map(|(key, label)| json!({ "key": key, "label": label })).collect::<Vec<_>>())
}

pub struct MockLcu {
    connected: AtomicBool,
    step: AtomicUsize,
    game_start: AtomicU64,
    writes: Mutex<Vec<Value>>,
    pages: Mutex<Vec<Value>>,
    tx: UnboundedSender<LcuEvent>,
}

impl MockLcu {
    pub fn new(tx: UnboundedSender<LcuEvent>) -> Self {
        let pages = vec![
            json!({ "id": 1, "name": "My page", "isEditable": true, "current": true, "primaryStyleId": 8000, "subStyleId": 8100, "selectedPerkIds": [8005, 9111, 9104, 8014, 8139, 8135, 5005, 5008, 5001] }),
        ];
        Self { connected: AtomicBool::new(false), step: AtomicUsize::new(0), game_start: AtomicU64::new(0), writes: Mutex::new(Vec::new()), pages: Mutex::new(pages), tx }
    }

    pub fn start(self: &std::sync::Arc<Self>) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            me.connected.store(true, Ordering::SeqCst);
            let _ = me.tx.send(LcuEvent::Connect);
        });
    }
    pub fn connected(&self) -> bool {
        self.connected.load(Ordering::SeqCst)
    }
    pub fn step(&self) -> usize {
        self.step.load(Ordering::SeqCst)
    }
    pub fn step_key(&self) -> &'static str {
        STEPS[self.step()].0
    }
    pub fn game_start(&self) -> u64 {
        self.game_start.load(Ordering::SeqCst)
    }
    pub fn writes(&self, last: usize) -> Vec<Value> {
        let w = self.writes.lock().unwrap();
        w[w.len().saturating_sub(last)..].to_vec()
    }

    pub fn set_step(&self, n: i64) -> usize {
        let step = n.clamp(0, STEPS.len() as i64 - 1) as usize;
        self.step.store(step, Ordering::SeqCst);
        if self.step_key() == "ingame" {
            self.game_start.store(now_ms().saturating_sub((14.2 * 60_000.0) as u64), Ordering::SeqCst);
        }
        let _ = self.tx.send(LcuEvent::Api { uri: "/lol-gameflow/v1/gameflow-phase".into(), event_type: "Update".into(), data: json!(self.phase()) });
        let in_cs = self.in_champ_select();
        let _ = self.tx.send(LcuEvent::Api {
            uri: "/lol-champ-select/v1/session".into(),
            event_type: if in_cs { "Update" } else { "Delete" }.into(),
            data: if in_cs { self.session() } else { Value::Null },
        });
        step
    }

    fn in_champ_select(&self) -> bool {
        matches!(self.step_key(), "bans" | "picks3" | "myturn" | "picks8" | "final")
    }
    fn phase(&self) -> &'static str {
        match self.step_key() {
            "lobby" => "Lobby",
            "ready" => "ReadyCheck",
            "bans" | "picks3" | "myturn" | "picks8" | "final" => "ChampSelect",
            "ingame" => "InProgress",
            "eog" => "EndOfGame",
            _ => "None",
        }
    }

    fn session(&self) -> Value {
        let k = self.step_key();
        let picked: usize = match k {
            "picks3" => 3,
            "myturn" => 4,
            "picks8" => 8,
            "final" => 10,
            _ => 0,
        };
        let done = |cell: i64| PICK_ORDER[..picked].contains(&cell);
        let bans_done = k != "bans";
        let champ_of = |cell: i64| if cell < 5 { MY[cell as usize].1 } else { THEIR[cell as usize - 5].1 };
        let mut actions: Vec<Value> = Vec::new();
        let mut id = 0;
        let ban_actions: Vec<Value> = (0..10i64)
            .map(|cell| {
                id += 1;
                let champ = if !bans_done {
                    0
                } else if cell < 5 {
                    MY_BANS[cell as usize]
                } else {
                    THEIR_BANS[cell as usize - 5]
                };
                json!({ "id": id, "actorCellId": cell, "championId": champ, "completed": bans_done, "isAllyAction": cell < 5, "isInProgress": !bans_done, "type": "ban" })
            })
            .collect();
        actions.push(json!(ban_actions));
        for cell in PICK_ORDER {
            id += 1;
            let in_progress = bans_done && !done(cell) && PICK_ORDER.get(picked) == Some(&cell);
            actions.push(json!([{ "id": id, "actorCellId": cell, "championId": if done(cell) { champ_of(cell) } else { 0 }, "completed": done(cell), "isAllyAction": cell < 5, "isInProgress": in_progress, "type": "pick" }]));
        }
        let my_team: Vec<Value> = MY
            .iter()
            .map(|(cell, champ, pos)| {
                let me = *cell == 2;
                json!({ "cellId": cell, "championId": if done(*cell) { *champ } else { 0 }, "championPickIntent": if me && !done(2) { 13 } else { 0 }, "assignedPosition": pos,
                    "summonerId": if me { 1 } else { 100 + cell }, "puuid": if me { "mock-puuid" } else { "" }, "spell1Id": 4, "spell2Id": if *pos == "jungle" { 11 } else { 14 }, "team": 1,
                    "nameVisibilityType": if me { "VISIBLE" } else { "HIDDEN" } })
            })
            .collect();
        let their_team: Vec<Value> = THEIR
            .iter()
            .map(|(cell, champ)| json!({ "cellId": cell, "championId": if done(*cell) { *champ } else { 0 }, "championPickIntent": 0, "assignedPosition": "", "summonerId": 0, "puuid": "", "spell1Id": 0, "spell2Id": 0, "team": 2 }))
            .collect();
        json!({
            "gameId": 7000000001i64, "isSpectating": false, "benchEnabled": false, "localPlayerCellId": 2,
            "actions": actions,
            // like the real client in ranked: the two lists stay empty, the bans are only in the actions
            "bans": { "numBans": 10, "myTeamBans": [], "theirTeamBans": [] },
            "myTeam": my_team, "theirTeam": their_team,
            "timer": { "phase": if k == "final" { "FINALIZATION" } else { "BAN_PICK" }, "adjustedTimeLeftInPhase": 24_000, "totalTimeInPhase": 30_000, "internalNowInEpochMs": now_ms() },
        })
    }

    pub fn request(&self, method: &str, url_path: &str, body: Option<Value>) -> LcuResponse {
        let p = url_path.split('?').next().unwrap_or(url_path);
        if method != "GET" {
            self.writes.lock().unwrap().push(json!({ "t": now_ms(), "method": method, "path": url_path, "body": body }));
            let mut pages = self.pages.lock().unwrap();
            if p == "/lol-perks/v1/pages" && method == "POST" {
                let mut page = json!({ "id": 100 + pages.len(), "isEditable": true, "current": true });
                if let (Some(dst), Some(Value::Object(src))) = (page.as_object_mut(), body) {
                    dst.extend(src);
                }
                for x in pages.iter_mut() {
                    x["current"] = json!(false);
                }
                pages.push(page.clone());
                return LcuResponse { status: 200, data: page };
            }
            if method == "DELETE" {
                if let Some(id) = p.strip_prefix("/lol-perks/v1/pages/") {
                    pages.retain(|x| x["id"].to_string() != id);
                }
            }
            return LcuResponse { status: 204, data: Value::Null };
        }
        match self.fixture(p) {
            Some(data) => LcuResponse { status: 200, data },
            None => LcuResponse { status: 404, data: json!({ "message": "mock: no fixture" }) },
        }
    }

    fn fixture(&self, p: &str) -> Option<Value> {
        let eog = self.step_key() == "eog";
        Some(match p {
            "/riotclient/region-locale" => json!({ "region": "EUW", "locale": "en_GB", "webRegion": "euw" }),
            "/lol-summoner/v1/current-summoner" => json!({ "gameName": "Cyber Wombat", "tagLine": "33333", "puuid": "mock-puuid", "summonerId": 1, "accountId": 1, "summonerLevel": 159, "profileIconId": 1114 }),
            "/lol-gameflow/v1/gameflow-phase" => json!(self.phase()),
            "/lol-gameflow/v1/session" => json!({ "phase": self.phase(), "gameData": { "gameId": 7000000001i64, "queue": { "id": 420, "description": "Ranked Solo/Duo" } } }),
            "/lol-champ-select/v1/session" if self.in_champ_select() => self.session(),
            "/lol-perks/v1/pages" => json!(*self.pages.lock().unwrap()),
            "/lol-champion-mastery/v1/local-player/champion-mastery" => json!([(13, 24, 412_300), (11, 18, 301_050), (103, 6, 48_200), (61, 4, 21_400), (134, 7, 96_800), (4, 5, 33_900), (245, 2, 6_100)]
                .iter()
                .map(|(id, level, points)| json!({ "championId": id, "championLevel": level, "championPoints": points }))
                .collect::<Vec<_>>()),
            "/lol-perks/v1/inventory" => json!({ "ownedPageCount": 3 }),
            "/lol-ranked/v1/current-ranked-stats" => json!({ "queueMap": {
                "RANKED_SOLO_5x5": { "tier": "PLATINUM", "division": "IV", "leaguePoints": if eog { 81 } else { 60 }, "wins": if eog { 21 } else { 20 }, "losses": 24, "queueType": "RANKED_SOLO_5x5" },
                "RANKED_FLEX_SR": { "tier": "", "division": "NA", "leaguePoints": 0, "wins": 0, "losses": 0, "queueType": "RANKED_FLEX_SR" } } }),
            "/lol-inventory/v2/inventory/CHAMPION_SKIN" => json!([13001, 13002, 13005, 13009, 13013, 11002, 11005, 11009, 11017, 11052, 412001, 412006, 222004, 238001, 64011, 157036, 103015, 99007]
                .iter()
                .enumerate()
                .map(|(i, item_id): (usize, &i64)| json!({ "itemId": item_id, "ownershipType": "OWNED", "inventoryType": "CHAMPION_SKIN", "purchaseDate": format!("202{}0{}15T120000.000Z", 1 + (i % 5), 1 + (i % 9)), "quantity": 1 }))
                .collect::<Vec<_>>()),
            "/lol-store/v1/catalog" => json!([(13001, 520), (13002, 750), (13005, 975), (13009, 1350), (13013, 1350), (11002, 520), (11005, 975), (11009, 1820), (11017, 1350), (412001, 975), (412006, 1820), (222004, 1820), (238001, 975), (64011, 1350), (157036, 1350), (103015, 3250)]
                .iter()
                .map(|(item_id, cost): &(i64, i64)| json!({ "itemId": item_id, "inventoryType": "CHAMPION_SKIN", "prices": [{ "currency": "RP", "cost": cost }] }))
                .collect::<Vec<_>>()),
            "/lol-end-of-game/v1/eog-stats-block" if eog => json!({ "gameId": 7000000001i64, "gameLength": 1834, "queueType": "RANKED_SOLO_5x5",
                "localPlayer": { "championId": 13, "stats": { "CHAMPIONS_KILLED": 8, "NUM_DEATHS": 3, "ASSISTS": 9, "MINIONS_KILLED": 231, "GOLD_EARNED": 13950, "TOTAL_DAMAGE_DEALT_TO_CHAMPIONS": 28400, "WIN": 1 } },
                "teams": [{ "isWinningTeam": true, "isPlayerTeam": true }, { "isWinningTeam": false, "isPlayerTeam": false }] }),
            _ => return None,
        })
    }
}

// ---- live game (Live Client Data API shape) ----

fn item(id: i64, name: &str, price: i64, slot: i64) -> Value {
    json!({ "itemID": id, "displayName": name, "price": price, "slot": slot, "count": 1, "canUse": false, "consumable": false })
}

#[allow(clippy::too_many_arguments)]
fn player(
    team: &str,
    position: &str,
    champion: &str,
    name: &str,
    level: i64,
    cs: i64,
    kda: (i64, i64, i64),
    items: Vec<Value>,
    spells: (&str, &str),
    respawn: Option<f64>,
) -> Value {
    let raw: String = champion.chars().filter(|c| c.is_ascii_alphabetic()).collect();
    let spell = |s: &str| json!({ "displayName": s, "rawDisplayName": format!("GeneratedTip_SummonerSpell_Summoner{s}_DisplayName") });
    json!({
        "championName": champion, "rawChampionName": format!("game_character_displayname_{raw}"), "isBot": false, "isDead": respawn.is_some(), "respawnTimer": respawn.unwrap_or(0.0), "level": level, "position": position, "team": team,
        "riotId": format!("{name}#EUW"), "riotIdGameName": name, "riotIdTagLine": "EUW", "summonerName": name, "skinID": 0,
        "items": items, "scores": { "assists": kda.2, "creepScore": cs, "deaths": kda.1, "kills": kda.0, "wardScore": 12.4 },
        "runes": { "keystone": { "id": 8229, "displayName": "Arcane Comet" }, "primaryRuneTree": { "id": 8200, "displayName": "Sorcery" }, "secondaryRuneTree": { "id": 8400, "displayName": "Resolve" } },
        "summonerSpells": { "summonerSpellOne": spell(spells.0), "summonerSpellTwo": spell(spells.1) },
    })
}

/// A plausible mid-game snapshot; farm scales with the game time.
pub fn mock_live(game_time: f64) -> Value {
    let t = game_time.max(60.0);
    let g = |base: f64| (base * (t / 852.0).min(1.6)).round() as i64;
    let mut me = player(
        "ORDER",
        "MIDDLE",
        "Ryze",
        "Cyber Wombat",
        12,
        g(121.0),
        (5, 1, 4),
        vec![
            item(6657, "Rod of Ages", 2600, 0),
            item(3070, "Tear of the Goddess", 400, 1),
            item(3171, "Ionian Boots of Lucidity", 900, 2),
            item(1052, "Amplifying Tome", 400, 3),
            item(1026, "Blasting Wand", 850, 4),
        ],
        ("Flash", "Teleport"),
        None,
    );
    me["riotId"] = json!("Cyber Wombat#33333");
    me["riotIdTagLine"] = json!("33333");
    let all_players = vec![
        player(
            "ORDER",
            "TOP",
            "Darius",
            "Kidda",
            11,
            g(98.0),
            (2, 3, 1),
            vec![item(3078, "Trinity Force", 3333, 0), item(3047, "Plated Steelcaps", 1200, 1), item(1028, "Ruby Crystal", 400, 2)],
            ("Flash", "Ghost"),
            None,
        ),
        player(
            "ORDER",
            "JUNGLE",
            "Vi",
            "Jungle Diff",
            10,
            g(84.0),
            (4, 2, 6),
            vec![item(6692, "Eclipse", 2900, 0), item(3111, "Mercury's Treads", 1250, 1), item(1036, "Long Sword", 350, 2)],
            ("Flash", "Smite"),
            None,
        ),
        me,
        player(
            "ORDER",
            "BOTTOM",
            "Jinx",
            "Rocket Girl",
            10,
            g(112.0),
            (3, 2, 3),
            vec![item(3031, "Infinity Edge", 3450, 0), item(3006, "Berserker's Greaves", 1100, 1), item(1055, "Doran's Blade", 450, 2)],
            ("Flash", "Barrier"),
            None,
        ),
        player(
            "ORDER",
            "UTILITY",
            "Thresh",
            "Lantern Pls",
            8,
            g(18.0),
            (0, 4, 9),
            vec![item(3869, "Celestial Opposition", 400, 0), item(3190, "Locket of the Iron Solari", 2200, 1), item(1001, "Boots", 300, 2)],
            ("Flash", "Ignite"),
            None,
        ),
        player(
            "CHAOS",
            "TOP",
            "Garen",
            "Spin2Win",
            11,
            g(104.0),
            (3, 2, 2),
            vec![item(3078, "Trinity Force", 3333, 0), item(3006, "Berserker's Greaves", 1100, 1), item(1018, "Cloak of Agility", 600, 2)],
            ("Flash", "Ignite"),
            None,
        ),
        player("CHAOS", "JUNGLE", "LeeSin", "Insec", 9, g(72.0), (3, 4, 5), vec![item(6692, "Eclipse", 2900, 0), item(1001, "Boots", 300, 1)], ("Flash", "Smite"), Some(14.2)),
        player(
            "CHAOS",
            "MIDDLE",
            "Zed",
            "Shadow Main",
            11,
            g(108.0),
            (4, 3, 2),
            vec![item(6692, "Eclipse", 2900, 0), item(3158, "Ionian Boots of Lucidity", 900, 1), item(3134, "Serrated Dirk", 1000, 2)],
            ("Flash", "Ignite"),
            None,
        ),
        player(
            "CHAOS",
            "BOTTOM",
            "Caitlyn",
            "Headshot",
            10,
            g(118.0),
            (2, 3, 3),
            vec![item(6672, "Kraken Slayer", 3100, 0), item(3006, "Berserker's Greaves", 1100, 1)],
            ("Flash", "Heal"),
            None,
        ),
        player(
            "CHAOS",
            "UTILITY",
            "Nautilus",
            "Anchor",
            8,
            g(14.0),
            (0, 2, 8),
            vec![item(3877, "Bloodsong", 400, 0), item(3050, "Zeke's Convergence", 2200, 1)],
            ("Flash", "Ignite"),
            None,
        ),
    ];
    let events: Vec<Value> = vec![
        json!({ "EventID": 0, "EventName": "GameStart", "EventTime": 0.03 }),
        json!({ "EventID": 1, "EventName": "MinionsSpawning", "EventTime": 65 }),
        json!({ "EventID": 2, "EventName": "FirstBlood", "EventTime": 201, "Recipient": "Cyber Wombat" }),
        json!({ "EventID": 3, "EventName": "ChampionKill", "EventTime": 201, "KillerName": "Cyber Wombat", "VictimName": "Shadow Main", "Assisters": ["Jungle Diff"] }),
        json!({ "EventID": 4, "EventName": "DragonKill", "EventTime": 362, "KillerName": "Jungle Diff", "DragonType": "Fire", "Stolen": "False", "Assisters": ["Cyber Wombat"] }),
        json!({ "EventID": 5, "EventName": "HordeKill", "EventTime": 470, "KillerName": "Insec", "Stolen": "False", "Assisters": [] }),
        json!({ "EventID": 6, "EventName": "TurretKilled", "EventTime": 612, "KillerName": "Rocket Girl", "TurretKilled": "Turret_T2_R_03_A", "Assisters": ["Lantern Pls"] }),
        json!({ "EventID": 7, "EventName": "DragonKill", "EventTime": 705, "KillerName": "Insec", "DragonType": "Water", "Stolen": "False", "Assisters": ["Shadow Main"] }),
        json!({ "EventID": 8, "EventName": "ChampionKill", "EventTime": 838, "KillerName": "Jungle Diff", "VictimName": "Insec", "Assisters": ["Cyber Wombat", "Kidda"] }),
    ]
    .into_iter()
    .filter(|e| e["EventTime"].as_f64().unwrap_or(0.0) <= t)
    .collect();
    json!({
        "activePlayer": { "riotId": "Cyber Wombat#33333", "riotIdGameName": "Cyber Wombat", "riotIdTagLine": "33333", "summonerName": "Cyber Wombat", "level": 12, "currentGold": 742.5,
            "abilities": { "Q": { "abilityLevel": 5, "displayName": "Overload" }, "W": { "abilityLevel": 1, "displayName": "Rune Prison" }, "E": { "abilityLevel": 4, "displayName": "Spell Flux" }, "R": { "abilityLevel": 2, "displayName": "Realm Warp" } },
            "championStats": { "abilityPower": 214, "armor": 68, "magicResist": 44, "maxHealth": 2140, "currentHealth": 1630, "resourceMax": 2380, "resourceValue": 1410, "abilityHaste": 25, "moveSpeed": 385 },
            "fullRunes": { "keystone": { "id": 8229, "displayName": "Arcane Comet" }, "primaryRuneTree": { "id": 8200, "displayName": "Sorcery" }, "secondaryRuneTree": { "id": 8400, "displayName": "Resolve" } } },
        "allPlayers": all_players, "events": { "Events": events },
        "gameData": { "gameMode": "CLASSIC", "gameTime": t, "mapName": "Map11", "mapNumber": 11, "mapTerrain": if t > 705.0 { "Ocean" } else { "Default" } },
        // the rift takes its element once the second dragon has died (705 s above)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mock() -> (MockLcu, tokio::sync::mpsc::UnboundedReceiver<LcuEvent>) {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        (MockLcu::new(tx), rx)
    }

    #[test]
    fn champ_select_session_follows_the_step() {
        let (m, mut rx) = mock();
        assert!(m.request("GET", "/lol-champ-select/v1/session", None).status == 404, "no session outside champ select");
        m.set_step(5); // my pick
        let s = m.request("GET", "/lol-champ-select/v1/session", None).data;
        assert_eq!(s["myTeam"][2]["championPickIntent"], 13);
        assert_eq!(s["myTeam"][2]["championId"], 0);
        assert_eq!(s["theirTeam"].as_array().unwrap().iter().filter(|p| p["championId"] != 0).count(), 2);
        let mine: Vec<&Value> = s["actions"].as_array().unwrap().iter().flat_map(|a| a.as_array().unwrap()).filter(|a| a["actorCellId"] == 2 && a["type"] == "pick").collect();
        assert_eq!(mine[0]["isInProgress"], true);
        // the step change announced phase and session
        assert!(matches!(rx.try_recv(), Ok(LcuEvent::Api { uri, .. }) if uri == "/lol-gameflow/v1/gameflow-phase"));
        assert!(matches!(rx.try_recv(), Ok(LcuEvent::Api { uri, event_type, .. }) if uri == "/lol-champ-select/v1/session" && event_type == "Update"));
    }

    #[test]
    fn writes_are_recorded_and_rune_pages_replaced() {
        let (m, _rx) = mock();
        m.request("DELETE", "/lol-perks/v1/pages/1", None);
        let r = m.request("POST", "/lol-perks/v1/pages", Some(json!({ "name": "Overload: Ryze", "selectedPerkIds": [1, 2] })));
        assert_eq!(r.status, 200);
        let pages = m.request("GET", "/lol-perks/v1/pages", None).data;
        assert_eq!(pages.as_array().unwrap().len(), 1);
        assert_eq!(pages[0]["name"], "Overload: Ryze");
        assert_eq!(m.writes(20).len(), 2);
    }
}
