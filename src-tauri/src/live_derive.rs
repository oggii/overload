//! Turns the raw Live Client Data snapshot (127.0.0.1:2999/liveclientdata/allgamedata) into what the
//! second-monitor panel shows. Pure function, no I/O.
//!
//! Only what the game itself exposes: items (→ gold in items), CS, KDA, levels, events. No memory reading.

use std::collections::HashMap;

use serde::Serialize;
use serde_json::{json, Value};

use crate::draft::{Lane, LANES};

// Respawn intervals and first spawns (seconds), season 2026: Baron is back at 20:00, grubs and Herald spawn once.
// They change between seasons: check them against the patch notes when a new season starts.
pub const DRAGON_RESPAWN: f64 = 300.0;
pub const BARON_RESPAWN: f64 = 360.0;
pub const INHIBITOR_RESPAWN: f64 = 300.0;
pub const BARON_BUFF: f64 = 180.0;
pub const ELDER_RESPAWN: f64 = 360.0;
pub const ELDER_BUFF: f64 = 150.0;
pub const DRAGON_FIRST: f64 = 300.0;
pub const SCUTTLE_FIRST: f64 = 175.0;
pub const GRUBS_FIRST: f64 = 480.0;
pub const GRUBS_LEAVE: f64 = 885.0;
pub const HERALD_FIRST: f64 = 900.0;
pub const HERALD_LEAVE: f64 = 1185.0;
pub const BARON_FIRST: f64 = 1200.0;
/// A first spawn goes on the clock this long before it happens.
pub const SPAWN_NOTICE: f64 = 300.0;

/// "GeneratedTip_SummonerSpell_SummonerFlash_DisplayName" → "Spell_SummonerFlash" (the UI matches on the spell name inside).
fn spell_key(s: &Value) -> String {
    let raw = s["rawDisplayName"].as_str().unwrap_or("");
    if let Some(start) = raw.find("Summoner") {
        let rest = &raw[start + "Summoner".len()..];
        if let Some(end) = rest.find("_DisplayName") {
            let inner = &rest[..end];
            if !inner.is_empty() && inner.chars().all(|c| c.is_ascii_alphabetic() || c == '_') {
                return inner.strip_prefix("Summoner").unwrap_or(inner).to_string();
            }
        }
    }
    s["displayName"].as_str().unwrap_or("").to_string()
}

/// Riot's champion key from a live player ("LeeSin" for "Lee Sin").
pub fn champ_key(p: &Value) -> String {
    let raw = p["rawChampionName"].as_str().unwrap_or("").replace("game_character_displayname_", "");
    if !raw.is_empty() {
        return raw;
    }
    p["championName"].as_str().unwrap_or("").chars().filter(|c| c.is_ascii_alphabetic()).collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Player {
    name: String,
    riot_id: String,
    champion: String,
    key: String,
    team: String,
    lane: Option<Lane>,
    level: i64,
    dead: bool,
    respawn: f64,
    kills: i64,
    deaths: i64,
    assists: i64,
    cs: i64,
    ward: f64,
    cs_per_min: f64,
    item_gold: i64,
    items: Vec<Value>,
    spells: [String; 2],
    keystone: Value,
    is_me: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Team {
    kills: i64,
    item_gold: i64,
    towers: i64,
    dragons: Vec<String>,
    barons: i64,
    heralds: i64,
    grubs: i64,
    inhibitors: i64,
}

#[derive(Debug, Clone, Serialize)]
struct Timer {
    id: String,
    label: String,
    at: f64,
    team: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    minor: bool,
}

#[derive(Debug, Clone, Serialize)]
struct Feed {
    t: f64,
    team: Option<String>,
    text: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    kill: bool,
}

fn other(team: &str) -> &'static str {
    if team == "ORDER" {
        "CHAOS"
    } else {
        "ORDER"
    }
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn id_of(p: &Value) -> &str {
    p["riotId"].as_str().filter(|x| !x.is_empty()).unwrap_or_else(|| s(&p["summonerName"]))
}

/// Credit an objective to the killer's team, when the killer is a known player.
fn credit(teams: &mut HashMap<&str, Team>, team: Option<&str>, f: impl FnOnce(&mut Team)) {
    if let Some(t) = team.and_then(|k| teams.get_mut(k)) {
        f(t)
    }
}

/// What the snapshot alone cannot tell: the champion's average numbers, and who was alive when a buff was taken.
#[derive(Default)]
pub struct Ctx<'a> {
    pub stats: Option<&'a Value>,
    /// Event id of a Baron or Elder kill → names of the players alive at that moment (recorded by the poller).
    pub alive_at: Option<&'a HashMap<i64, Vec<String>>>,
}

pub fn derive_live(raw: &Value, cs_benchmark: Option<f64>) -> Option<Value> {
    let stats = cs_benchmark.map(|c| json!({ "csPerMin": c }));
    derive_live_with(raw, &Ctx { stats: stats.as_ref(), alive_at: None })
}

pub fn derive_live_with(raw: &Value, ctx: &Ctx) -> Option<Value> {
    let cs_benchmark = ctx.stats.and_then(|st| st["csPerMin"].as_f64());
    let all = raw["allPlayers"].as_array().filter(|a| !a.is_empty())?;
    let t = raw["gameData"]["gameTime"].as_f64().unwrap_or(0.0);
    let minutes = (t / 60.0).max(0.5);
    let me_id = id_of(&raw["activePlayer"]).to_string();

    let players: Vec<Player> = all
        .iter()
        .map(|p| {
            let items = p["items"].as_array().cloned().unwrap_or_default();
            let item_gold = items.iter().map(|it| it["price"].as_i64().unwrap_or(0) * it["count"].as_i64().filter(|c| *c != 0).unwrap_or(1)).sum();
            let mut shown: Vec<&Value> = items.iter().filter(|it| it["slot"].as_i64().unwrap_or(0) < 6).collect();
            shown.sort_by_key(|it| it["slot"].as_i64().unwrap_or(0));
            let cs = p["scores"]["creepScore"].as_i64().unwrap_or(0);
            Player {
                name: p["riotIdGameName"].as_str().filter(|x| !x.is_empty()).unwrap_or_else(|| s(&p["summonerName"])).to_string(),
                riot_id: id_of(p).to_string(),
                champion: s(&p["championName"]).to_string(),
                key: champ_key(p),
                team: s(&p["team"]).to_string(),
                lane: LANES.iter().copied().find(|l| *l == s(&p["position"])),
                level: p["level"].as_i64().unwrap_or(0),
                dead: p["isDead"].as_bool().unwrap_or(false),
                respawn: p["respawnTimer"].as_f64().unwrap_or(0.0),
                kills: p["scores"]["kills"].as_i64().unwrap_or(0),
                deaths: p["scores"]["deaths"].as_i64().unwrap_or(0),
                assists: p["scores"]["assists"].as_i64().unwrap_or(0),
                cs,
                ward: p["scores"]["wardScore"].as_f64().unwrap_or(0.0),
                cs_per_min: cs as f64 / minutes,
                item_gold,
                items: shown.iter().map(|it| json!({ "id": it["itemID"], "name": it["displayName"], "price": it["price"] })).collect(),
                spells: [spell_key(&p["summonerSpells"]["summonerSpellOne"]), spell_key(&p["summonerSpells"]["summonerSpellTwo"])],
                keystone: p["runes"]["keystone"]["id"].clone(),
                is_me: id_of(p) == me_id,
            }
        })
        .collect();
    let me = players.iter().find(|p| p.is_me);
    let my_team: &str = me.map(|m| m.team.as_str()).filter(|t| *t == "ORDER" || *t == "CHAOS").unwrap_or("ORDER");
    let their_team = other(my_team);
    // Events name the killer by game name; bots appear there under their summoner name ("Corki Bot").
    let team_of: HashMap<&str, &str> =
        all.iter().flat_map(|p| [(s(&p["riotIdGameName"]), s(&p["team"])), (s(&p["summonerName"]), s(&p["team"]))]).filter(|(name, _)| !name.is_empty()).collect();

    let mut teams: HashMap<&str, Team> = HashMap::from([("ORDER", Team::default()), ("CHAOS", Team::default())]);
    for p in &players {
        if let Some(team) = teams.get_mut(p.team.as_str()) {
            team.kills += p.kills;
            team.item_gold += p.item_gold;
        }
    }

    let mut timers: Vec<Timer> = Vec::new();
    let mut feed: Vec<Feed> = Vec::new();
    let mut last_dragon: Option<&Value> = None;
    let mut last_baron: Option<&Value> = None;
    let mut last_elder: Option<&Value> = None;
    for e in raw["events"]["Events"].as_array().into_iter().flatten() {
        let kt: Option<&str> = team_of.get(s(&e["KillerName"])).copied();
        let et = e["EventTime"].as_f64().unwrap_or(0.0);
        let mut push = |team: Option<&str>, text: String, kill: bool| feed.push(Feed { t: et, team: team.map(String::from), text, kill });
        match s(&e["EventName"]) {
            "DragonKill" => {
                let kind = e["DragonType"].as_str().filter(|x| !x.is_empty());
                credit(&mut teams, kt, |t| t.dragons.push(kind.unwrap_or("Dragon").to_string()));
                last_dragon = Some(e);
                if kind == Some("Elder") {
                    last_elder = Some(e);
                }
                push(kt, format!("{} dragon{}", kind.unwrap_or(""), if e["Stolen"] == "True" { " (stolen)" } else { "" }).trim().to_string(), false);
            }
            "BaronKill" => {
                credit(&mut teams, kt, |t| t.barons += 1);
                last_baron = Some(e);
                push(kt, "Baron".into(), false);
            }
            "HeraldKill" => {
                credit(&mut teams, kt, |t| t.heralds += 1);
                push(kt, "Rift Herald".into(), false);
            }
            "HordeKill" => {
                credit(&mut teams, kt, |t| t.grubs += 1);
                push(kt, "Voidgrub".into(), false);
            }
            "TurretKilled" => {
                // Turret_T1_* belongs to ORDER, Turret_T2_* to CHAOS: the other side gets the credit.
                let name = s(&e["TurretKilled"]);
                let owner = if name.contains("Turret_T1") {
                    Some("ORDER")
                } else if name.contains("Turret_T2") {
                    Some("CHAOS")
                } else {
                    None
                };
                if let Some(owner) = owner {
                    teams.get_mut(other(owner)).unwrap().towers += 1;
                    push(Some(other(owner)), "Turret".into(), false);
                }
            }
            "InhibKilled" => {
                let name = s(&e["InhibKilled"]);
                let owner = if name.contains("Barracks_T1") {
                    Some("ORDER")
                } else if name.contains("Barracks_T2") {
                    Some("CHAOS")
                } else {
                    None
                };
                if let Some(owner) = owner {
                    teams.get_mut(other(owner)).unwrap().inhibitors += 1;
                    let at = et + INHIBITOR_RESPAWN;
                    if at > t {
                        timers.push(Timer {
                            id: format!("inhib-{}", e["EventID"]),
                            label: format!("{} inhibitor", if owner == my_team { "Our" } else { "Enemy" }),
                            at,
                            team: Some(owner.into()),
                            minor: false,
                        });
                    }
                    push(Some(other(owner)), "Inhibitor".into(), false);
                }
            }
            "ChampionKill" => push(kt, format!("{} killed {}", s(&e["KillerName"]), s(&e["VictimName"])), true),
            "Ace" => push(e["AcingTeam"].as_str(), "Ace".into(), false),
            _ => {}
        }
    }
    if let Some(e) = last_dragon {
        let soul = teams.values().any(|team| team.dragons.iter().filter(|d| *d != "Elder").count() >= 4);
        let at = e["EventTime"].as_f64().unwrap_or(0.0) + if soul { ELDER_RESPAWN } else { DRAGON_RESPAWN };
        if at > t {
            timers.push(Timer { id: "dragon".into(), label: if soul { "Elder dragon" } else { "Next dragon" }.into(), at, team: None, minor: false });
        }
    }
    if let Some(e) = last_baron {
        let kt = team_of.get(s(&e["KillerName"])).copied();
        let killed = e["EventTime"].as_f64().unwrap_or(0.0);
        if killed + BARON_BUFF > t {
            timers.push(Timer {
                id: "baron-buff".into(),
                label: format!("{} Baron buff ends", if kt == Some(my_team) { "Our" } else { "Enemy" }),
                at: killed + BARON_BUFF,
                team: kt.map(String::from),
                minor: false,
            });
        }
        if killed + BARON_RESPAWN > t {
            timers.push(Timer { id: "baron".into(), label: "Next Baron".into(), at: killed + BARON_RESPAWN, team: None, minor: false });
        }
    }
    if let Some(e) = last_elder {
        let kt = team_of.get(s(&e["KillerName"])).copied();
        let ends = e["EventTime"].as_f64().unwrap_or(0.0) + ELDER_BUFF;
        if ends > t {
            timers.push(Timer {
                id: "elder-buff".into(),
                label: format!("{} Elder buff ends", if kt == Some(my_team) { "Our" } else { "Enemy" }),
                at: ends,
                team: kt.map(String::from),
                minor: false,
            });
        }
    }
    for p in &players {
        if p.dead && p.respawn > 0.0 {
            timers.push(Timer { id: format!("rs-{}", p.riot_id), label: format!("{} respawns", p.champion), at: t + p.respawn, team: Some(p.team.clone()), minor: true });
        }
    }

    // First spawns, and what is alive right now. Kills come from the event list, so "up" is a fact, not a guess.
    let mut up: Vec<Value> = Vec::new();
    if matches!(s(&raw["gameData"]["gameMode"]), "CLASSIC" | "") {
        let total = |f: &dyn Fn(&Team) -> i64| teams.values().map(f).sum::<i64>();
        let mut soon = |id: &str, label: &str, at: f64| {
            if at > t && at - t <= SPAWN_NOTICE {
                timers.push(Timer { id: id.into(), label: label.into(), at, team: None, minor: false });
            }
        };
        let soul = teams.values().any(|team| team.dragons.iter().filter(|d| *d != "Elder").count() >= 4);
        let dragon_at = match last_dragon {
            Some(e) => e["EventTime"].as_f64().unwrap_or(0.0) + if soul { ELDER_RESPAWN } else { DRAGON_RESPAWN },
            None => {
                soon("dragon", "First dragon", DRAGON_FIRST);
                DRAGON_FIRST
            }
        };
        if t >= dragon_at {
            up.push(json!({ "id": "dragon", "label": if soul { "Elder dragon" } else { "Dragon" }, "since": dragon_at }));
        }
        soon("scuttle", "Scuttle crabs", SCUTTLE_FIRST);
        soon("grubs", "Voidgrubs", GRUBS_FIRST);
        if (GRUBS_FIRST..GRUBS_LEAVE).contains(&t) && total(&|team| team.grubs) < 3 {
            up.push(json!({ "id": "grubs", "label": "Voidgrubs", "since": GRUBS_FIRST, "leaves": GRUBS_LEAVE, "left": 3 - total(&|team| team.grubs) }));
        }
        soon("herald", "Rift Herald", HERALD_FIRST);
        if (HERALD_FIRST..HERALD_LEAVE).contains(&t) && total(&|team| team.heralds) == 0 {
            up.push(json!({ "id": "herald", "label": "Rift Herald", "since": HERALD_FIRST, "leaves": HERALD_LEAVE }));
        }
        let baron_at = match last_baron {
            Some(e) => e["EventTime"].as_f64().unwrap_or(0.0) + BARON_RESPAWN,
            None => {
                soon("baron", "First Baron", BARON_FIRST);
                BARON_FIRST
            }
        };
        if t >= baron_at {
            up.push(json!({ "id": "baron", "label": "Baron", "since": baron_at }));
        }
    }

    // Who holds Baron or Elder: the killer's team, minus who was dead when it fell, minus who died since.
    let died_since = |name: &str, since: f64| {
        raw["events"]["Events"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|e| s(&e["EventName"]) == "ChampionKill" && s(&e["VictimName"]) == name && e["EventTime"].as_f64().unwrap_or(0.0) > since)
    };
    let mut buffs: Vec<Value> = Vec::new();
    for (id, label, e, lasts) in [("baron", "Baron buff", last_baron, BARON_BUFF), ("elder", "Elder buff", last_elder, ELDER_BUFF)] {
        let Some(e) = e else { continue };
        let killed = e["EventTime"].as_f64().unwrap_or(0.0);
        let Some(team) = team_of.get(s(&e["KillerName"])).copied() else { continue };
        if killed + lasts <= t {
            continue;
        }
        let alive = ctx.alive_at.and_then(|m| m.get(&e["EventID"].as_i64().unwrap_or(-1)));
        let holders: Vec<Value> = players
            .iter()
            .filter(|p| p.team == team)
            .map(|p| {
                let state = if alive.is_some_and(|a| !a.contains(&p.name)) {
                    "dead when it fell"
                } else if died_since(&p.name, killed) {
                    "died since"
                } else {
                    "has it"
                };
                json!({ "key": p.key, "champion": p.champion, "has": state == "has it", "state": state })
            })
            .collect();
        // known = false: the app was not watching when it fell, so "dead when it fell" cannot be told
        buffs.push(json!({ "id": id, "label": label, "team": team, "mine": team == my_team, "ends": killed + lasts, "known": alive.is_some(), "holders": holders }));
    }

    // lane pairs (same position on both sides); falls back to list order when positions are missing
    let mine: Vec<&Player> = players.iter().filter(|p| p.team == my_team).collect();
    let theirs: Vec<&Player> = players.iter().filter(|p| p.team == their_team).collect();
    let pick = |side: &[&Player], lane: Lane, i: usize| -> Option<Player> {
        side.iter().find(|p| p.lane == Some(lane)).copied().or_else(|| if side.iter().all(|p| p.lane.is_none()) { side.get(i).copied() } else { None }).cloned()
    };
    let mut lanes: Vec<Value> = Vec::new();
    let mut my_row: Option<(Option<Player>, Value, Value, Value)> = None;
    for (i, lane) in LANES.iter().copied().enumerate() {
        let a = pick(&mine, lane, i);
        let b = pick(&theirs, lane, i);
        if a.is_none() && b.is_none() {
            continue;
        }
        let diff = |f: &dyn Fn(&Player) -> i64| match (&a, &b) {
            (Some(a), Some(b)) => json!(f(a) - f(b)),
            _ => Value::Null,
        };
        let (gold, cs, level) = (diff(&|p| p.item_gold), diff(&|p| p.cs), diff(&|p| p.level));
        if a.as_ref().is_some_and(|p| p.is_me) {
            my_row = Some((b.clone(), gold.clone(), cs.clone(), level.clone()));
        }
        lanes.push(json!({ "lane": lane, "ally": a, "enemy": b, "goldDiff": gold, "csDiff": cs, "levelDiff": level }));
    }

    let a = teams[my_team].clone();
    let b = teams[their_team].clone();
    let gold_diff = a.item_gold - b.item_gold;
    // Rough live estimate: item gold lead (worth less as the game goes on), towers, dragons, Baron.
    let x = gold_diff as f64 / (1400.0 + 70.0 * minutes)
        + 0.12 * (a.towers - b.towers) as f64
        + 0.15 * (a.dragons.len() as f64 - b.dragons.len() as f64)
        + 0.25 * (a.barons - b.barons) as f64
        + 0.2 * (a.inhibitors - b.inhibitors) as f64;
    let win_probability = (1.0 / (1.0 + (-x).exp())).clamp(0.05, 0.95);

    // Me against the average player of my champion (same numbers the post-game page compares).
    let opp_level = my_row.as_ref().and_then(|r| r.0.as_ref()).map(|p| p.level as f64);
    let benchmark: Vec<Value> = me
        .map(|me| {
            let st = |k: &str| ctx.stats.and_then(|x| x[k].as_f64());
            let held = raw["activePlayer"]["currentGold"].as_f64();
            let ratio = |k: f64, d: f64, a: f64| (k + a) / d.max(1.0);
            let rows = [
                ("CS / min", Some(me.cs_per_min), st("csPerMin"), 1, "average"),
                ("Gold / min", held.map(|h| (me.item_gold as f64 + h) / minutes), st("goldPerMin"), 0, "average"),
                (
                    "KDA",
                    Some(ratio(me.kills as f64, me.deaths as f64, me.assists as f64)),
                    st("kills").zip(st("deaths")).zip(st("assists")).map(|((k, d), a)| ratio(k, d, a)),
                    1,
                    "average",
                ),
                (
                    "Kill part. %",
                    if a.kills != 0 { Some((me.kills + me.assists) as f64 / a.kills as f64 * 100.0) } else { None },
                    st("killParticipation").map(|x| x * 100.0),
                    0,
                    "average",
                ),
                ("Vision / min", Some(me.ward / minutes), st("visionPerMin"), 2, "average"),
                ("Level", Some(me.level as f64), opp_level, 0, "lane opponent"),
            ];
            rows.into_iter()
                .filter_map(|(label, mine, target, digits, against)| Some(json!({ "label": label, "mine": mine?, "target": target, "digits": digits, "against": against })))
                .collect()
        })
        .unwrap_or_default();

    let my_lane = me.map(|me| {
        let (opponent, gold, cs, level) = my_row.unwrap_or((None, Value::Null, Value::Null, Value::Null));
        json!({
            "opponent": opponent, "goldDiff": gold, "csDiff": cs, "levelDiff": level,
            "csPerMin": me.cs_per_min, "csBenchmark": cs_benchmark, "csVsBenchmark": cs_benchmark.filter(|b| *b != 0.0).map(|b| me.cs_per_min - b),
            "kp": if a.kills != 0 { json!((me.kills + me.assists) as f64 / a.kills as f64) } else { Value::Null },
        })
    });

    timers.sort_by(|x, y| x.at.total_cmp(&y.at));
    feed.sort_by(|x, y| y.t.total_cmp(&x.t));
    feed.truncate(14);
    let ap = &raw["activePlayer"];
    Some(json!({
        // the rift's element once it has changed (from the third dragon on): "Ocean", "Infernal", ...; "Default" before
        "terrain": s(&raw["gameData"]["mapTerrain"]),
        "time": t, "mode": s(&raw["gameData"]["gameMode"]), "myTeam": my_team, "me": me, "myLane": my_lane,
        "teams": { "ally": a, "enemy": b }, "goldDiff": gold_diff, "winProbability": win_probability,
        "players": { "ally": mine, "enemy": theirs }, "lanes": lanes,
        "timers": timers, "feed": feed, "up": up, "buffs": buffs, "benchmark": benchmark,
        "active": if ap.is_object() { json!({ "level": ap["level"], "gold": ap["currentGold"], "abilities": ap["abilities"], "stats": ap["championStats"] }) } else { Value::Null },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mock::mock_live;

    #[test]
    fn derives_teams_lanes_and_my_lane_from_a_live_snapshot() {
        let d = derive_live(&mock_live(852.0), Some(7.9)).unwrap();
        assert_eq!(d["myTeam"], "ORDER");
        assert_eq!(d["me"]["champion"], "Ryze");
        assert_eq!(d["players"]["ally"].as_array().unwrap().len(), 5);
        assert_eq!(d["players"]["enemy"].as_array().unwrap().len(), 5);
        let lanes = d["lanes"].as_array().unwrap();
        assert_eq!(lanes.len(), 5);
        let mid = lanes.iter().find(|l| l["lane"] == "MIDDLE").unwrap();
        assert_eq!(mid["ally"]["champion"], "Ryze");
        assert_eq!(mid["enemy"]["champion"], "Zed");
        assert_eq!(mid["goldDiff"], (2600 + 400 + 900 + 400 + 850) - (2900 + 900 + 1000));
        assert_eq!(d["myLane"]["opponent"]["champion"], "Zed");
        assert!((d["myLane"]["csPerMin"].as_f64().unwrap() - 121.0 / 14.2).abs() < 0.01);
        assert!(d["myLane"]["csVsBenchmark"].as_f64().unwrap() > 0.0);
        assert_eq!(d["me"]["spells"][0], "Spell_SummonerFlash");
        assert_eq!(d["players"]["enemy"][1]["key"], "LeeSin");
    }

    #[test]
    fn credits_objectives_to_the_right_side() {
        let d = derive_live(&mock_live(852.0), None).unwrap();
        assert_eq!(d["teams"]["ally"]["dragons"], json!(["Fire"]));
        assert_eq!(d["teams"]["enemy"]["dragons"], json!(["Water"]));
        assert_eq!(d["teams"]["enemy"]["grubs"], 1);
        assert_eq!(d["teams"]["ally"]["towers"], 1, "a T2 (CHAOS) turret fell, ORDER gets it");
        assert_eq!(d["teams"]["ally"]["kills"], 14);
    }

    #[test]
    fn dragon_respawn_timer_runs_five_minutes_from_the_last_kill_and_disappears_once_due() {
        let d = derive_live(&mock_live(852.0), None).unwrap();
        let dragon = d["timers"].as_array().unwrap().iter().find(|x| x["id"] == "dragon").unwrap().clone();
        assert_eq!(dragon["at"], 705.0 + 300.0);
        let later = derive_live(&mock_live(1010.0), None).unwrap();
        assert!(!later["timers"].as_array().unwrap().iter().any(|x| x["id"] == "dragon"));
    }

    #[test]
    fn dead_players_get_a_respawn_timer() {
        let d = derive_live(&mock_live(852.0), None).unwrap();
        let t = d["timers"].as_array().unwrap().iter().find(|x| x["label"] == "LeeSin respawns").unwrap().clone();
        assert_eq!(t["minor"], true);
    }

    #[test]
    fn win_probability_follows_the_gold_lead_and_stays_inside_5_to_95_percent() {
        let d = derive_live(&mock_live(852.0), None).unwrap();
        assert!(d["goldDiff"].as_i64().unwrap() > 0);
        let p = d["winProbability"].as_f64().unwrap();
        assert!(p > 0.5 && p <= 0.95);
    }

    #[test]
    fn first_spawns_go_on_the_clock_five_minutes_ahead_and_alive_objectives_are_listed() {
        let d = derive_live(&mock_live(852.0), None).unwrap();
        let ids = |v: &Value, k: &str| v[k].as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert!(ids(&d, "timers").contains(&"herald".to_string()), "Herald at 15:00 is 48 s away");
        assert!(!ids(&d, "timers").contains(&"baron".to_string()), "Baron at 20:00 is still more than 5 min away");
        assert_eq!(ids(&d, "up"), ["grubs"], "one grub taken, two left until 14:45; the dragon is on its respawn timer");
        assert_eq!(d["up"][0]["left"], 2);
        let later = derive_live(&mock_live(1010.0), None).unwrap();
        assert_eq!(ids(&later, "up"), ["dragon", "herald"]);
        assert!(ids(&later, "timers").contains(&"baron".to_string()));
    }

    #[test]
    fn buff_holders_exclude_who_was_dead_when_it_fell_and_who_died_since() {
        let mut raw = mock_live(1300.0);
        let events = raw["events"]["Events"].as_array_mut().unwrap();
        events.push(json!({ "EventID": 20, "EventName": "BaronKill", "EventTime": 1260, "KillerName": "Jungle Diff", "Stolen": "False", "Assisters": [] }));
        events.push(json!({ "EventID": 21, "EventName": "ChampionKill", "EventTime": 1280, "KillerName": "Insec", "VictimName": "Kidda", "Assisters": [] }));
        let alive: HashMap<i64, Vec<String>> = HashMap::from([(20, vec!["Kidda".to_string(), "Jungle Diff".to_string(), "Cyber Wombat".to_string()])]);
        let d = derive_live_with(&raw, &Ctx { stats: None, alive_at: Some(&alive) }).unwrap();
        let b = &d["buffs"][0];
        assert_eq!((b["id"].as_str(), b["mine"].as_bool(), b["ends"].as_f64(), b["known"].as_bool()), (Some("baron"), Some(true), Some(1440.0), Some(true)));
        let state = |champ: &str| b["holders"].as_array().unwrap().iter().find(|h| h["champion"] == champ).unwrap()["state"].as_str().unwrap().to_string();
        assert_eq!(state("Ryze"), "has it");
        assert_eq!(state("Vi"), "has it");
        assert_eq!(state("Darius"), "died since");
        assert_eq!(b["holders"].as_array().unwrap().iter().filter(|h| h["state"] == "dead when it fell").count(), 2, "the two bot laners were not in the alive list");
        // not watched when it fell: nobody can be called dead at the kill
        let blind = derive_live(&raw, None).unwrap();
        assert_eq!(blind["buffs"][0]["known"], false);
        assert_eq!(blind["buffs"][0]["holders"].as_array().unwrap().iter().filter(|h| h["has"] == true).count(), 4);
        assert!(!d["up"].as_array().unwrap().iter().any(|x| x["id"] == "baron"), "Baron is on its respawn timer");
    }

    #[test]
    fn benchmark_compares_me_with_the_champion_average_and_my_lane_opponent() {
        let stats = json!({ "csPerMin": 7.9, "goldPerMin": 433.0, "kills": 6.2, "deaths": 5.6, "assists": 6.6, "killParticipation": 0.42, "visionPerMin": 0.77 });
        let d = derive_live_with(&mock_live(852.0), &Ctx { stats: Some(&stats), alive_at: None }).unwrap();
        let row = |label: &str| d["benchmark"].as_array().unwrap().iter().find(|r| r["label"] == label).unwrap().clone();
        assert_eq!(row("CS / min")["target"], 7.9);
        assert!((row("Gold / min")["mine"].as_f64().unwrap() - (5150.0 + 742.5) / 14.2).abs() < 0.01, "item gold plus held gold per minute");
        assert_eq!(row("KDA")["mine"], 9.0);
        assert_eq!(row("Level")["against"], "lane opponent");
        assert!(row("Level")["target"].is_number());
    }

    #[test]
    fn returns_none_without_players() {
        assert!(derive_live(&json!({ "allPlayers": [] }), None).is_none());
        assert!(derive_live(&Value::Null, None).is_none());
    }
}
