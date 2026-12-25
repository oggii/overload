//! The minute-by-minute story of one game, reduced from what the League client hands out for a finished game
//! (`/lol-match-history/v1/game-timelines/{gameId}` and `/lol-match-history/v1/games/{gameId}`).
//! Pure functions; the calls to the client are in services.rs.

use serde_json::{json, Value};

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

/// Where on Summoner's Rift a point lies, seen from one team: "base", "enemy base", "top lane", "mid lane",
/// "bot lane", "river near Baron", "river near the dragon", "own jungle", "enemy jungle".
/// Blue (team 100) has its base bottom left. Rough areas, good enough to say where a fight was.
pub fn zone(x: f64, y: f64, blue: bool) -> &'static str {
    const MAX: f64 = 14800.0;
    if x.hypot(y) < 4200.0 {
        return if blue { "base" } else { "enemy base" };
    }
    if (MAX - x).hypot(MAX - y) < 4200.0 {
        return if blue { "enemy base" } else { "base" };
    }
    if x < 2300.0 || y > MAX - 2300.0 {
        return "top lane";
    }
    if y < 2300.0 || x > MAX - 2300.0 {
        return "bot lane";
    }
    if (x - y).abs() < 1500.0 {
        return "mid lane";
    }
    if (x + y - MAX).abs() < 1700.0 {
        return if y > x { "river near Baron" } else { "river near the dragon" };
    }
    let blue_side = x + y < MAX;
    if blue_side == blue {
        "own jungle"
    } else {
        "enemy jungle"
    }
}

fn monster(kind: &str, sub: &str) -> Option<(&'static str, String)> {
    Some(match kind {
        "DRAGON" if sub.contains("ELDER") => ("dragon", "Elder".into()),
        "DRAGON" => ("dragon", sub.trim_end_matches("_DRAGON").to_lowercase()),
        "BARON_NASHOR" => ("baron", String::new()),
        "RIFTHERALD" => ("herald", String::new()),
        "HORDE" => ("grubs", String::new()),
        "ATAKHAN" => ("atakhan", String::new()),
        _ => return None,
    })
}

/// The game as the post-game page and the AI review use it. `riot_id` names the player whose view it is;
/// `champion_of` turns a champion id into its key; `opponent` is the lane opponent's champion key when known.
/// None when the client's data does not hold that player.
pub fn reduce(timeline: &Value, game: &Value, riot_id: &str, opponent: &str, champion_of: &dyn Fn(i64) -> Option<String>) -> Option<Value> {
    let want = riot_id.to_lowercase();
    let my_pid = arr(&game["participantIdentities"]).iter().find(|i| format!("{}#{}", s(&i["player"]["gameName"]), s(&i["player"]["tagLine"])).to_lowercase() == want)?
        ["participantId"]
        .as_i64()?;
    let parts = arr(&game["participants"]);
    let part = |pid: i64| parts.iter().find(|p| p["participantId"].as_i64() == Some(pid));
    let team_of = |pid: i64| part(pid).and_then(|p| p["teamId"].as_i64()).unwrap_or(0);
    let key_of = |pid: i64| part(pid).and_then(|p| p["championId"].as_i64()).and_then(champion_of);
    let my_team = team_of(my_pid);
    let blue = my_team == 100;
    let opp_pid = parts
        .iter()
        .find(|p| p["teamId"].as_i64() != Some(my_team) && p["championId"].as_i64().and_then(champion_of).is_some_and(|k| !opponent.is_empty() && k.eq_ignore_ascii_case(opponent)))
        .and_then(|p| p["participantId"].as_i64());

    let frames = arr(&timeline["frames"]);
    let pf = |f: &Value, pid: i64| f["participantFrames"][pid.to_string()].clone();
    let cs = |p: &Value| p["minionsKilled"].as_i64().unwrap_or(0) + p["jungleMinionsKilled"].as_i64().unwrap_or(0);
    let gold = |p: &Value| p["totalGold"].as_i64().unwrap_or(0);
    let minutes: Vec<Value> = frames
        .iter()
        .enumerate()
        .map(|(m, f)| {
            let me = pf(f, my_pid);
            let team: i64 = parts.iter().filter_map(|p| p["participantId"].as_i64()).map(|pid| if team_of(pid) == my_team { gold(&pf(f, pid)) } else { -gold(&pf(f, pid)) }).sum();
            let vs = opp_pid.map(|o| pf(f, o));
            json!({ "m": m, "gold": gold(&me), "cs": cs(&me), "level": me["level"], "teamGold": team,
                "goldDiff": vs.as_ref().map(|o| gold(&me) - gold(o)), "csDiff": vs.as_ref().map(|o| cs(&me) - cs(o)),
                "xpDiff": vs.as_ref().map(|o| me["xp"].as_i64().unwrap_or(0) - o["xp"].as_i64().unwrap_or(0)) })
        })
        .collect();

    let mut events: Vec<Value> = Vec::new();
    for e in frames.iter().flat_map(|f| arr(&f["events"])) {
        let t = e["timestamp"].as_f64().unwrap_or(0.0) / 1000.0;
        let (x, y) = (e["position"]["x"].as_f64(), e["position"]["y"].as_f64());
        let place = x.zip(y).map(|(x, y)| zone(x, y, blue));
        let killer = e["killerId"].as_i64().unwrap_or(0);
        match s(&e["type"]) {
            "CHAMPION_KILL" => {
                let victim = e["victimId"].as_i64().unwrap_or(0);
                let helpers: Vec<i64> = arr(&e["assistingParticipantIds"]).iter().filter_map(Value::as_i64).collect();
                let role = if victim == my_pid {
                    "death"
                } else if killer == my_pid {
                    "kill"
                } else if helpers.contains(&my_pid) {
                    "assist"
                } else {
                    "other"
                };
                // killer 0: executed by a turret or a monster
                events.push(json!({ "t": t, "kind": role, "mine": team_of(victim) != my_team, "by": key_of(killer), "victim": key_of(victim),
                    "with": helpers.iter().filter_map(|h| key_of(*h)).collect::<Vec<_>>(), "zone": place }));
            }
            "ELITE_MONSTER_KILL" => {
                if let Some((kind, sub)) = monster(s(&e["monsterType"]), s(&e["monsterSubType"])) {
                    events.push(json!({ "t": t, "kind": kind, "sub": sub, "mine": team_of(killer) == my_team, "by": key_of(killer) }));
                }
            }
            "BUILDING_KILL" => {
                // teamId is the team that lost the building
                let kind = if s(&e["buildingType"]).contains("INHIBITOR") { "inhibitor" } else { "tower" };
                let lane = match s(&e["laneType"]) {
                    "TOP_LANE" => "top",
                    "MID_LANE" => "mid",
                    "BOT_LANE" => "bot",
                    _ => "",
                };
                events.push(json!({ "t": t, "kind": kind, "sub": lane, "mine": e["teamId"].as_i64() != Some(my_team), "by": key_of(killer) }));
            }
            _ => {}
        }
    }
    events.sort_by(|a, b| a["t"].as_f64().partial_cmp(&b["t"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    Some(json!({ "found": true, "champion": key_of(my_pid), "opponent": opp_pid.and_then(key_of), "minutes": minutes, "events": events }))
}

fn clock(t: f64) -> String {
    format!("{}:{:02}", (t as i64) / 60, (t as i64) % 60)
}

/// One event as a plain sentence part, for the facts handed to the AI ("6:12 you died to Zed with LeeSin, river near Baron").
pub fn say(e: &Value) -> String {
    let t = clock(e["t"].as_f64().unwrap_or(0.0));
    let who = |v: &Value| if v.is_null() { "a turret or monster".to_string() } else { s(v).to_string() };
    let with = arr(&e["with"]).iter().map(s).collect::<Vec<_>>();
    let helped = if with.is_empty() { String::new() } else { format!(" with {}", with.join(", ")) };
    let place = if e["zone"].is_null() { String::new() } else { format!(", {}", s(&e["zone"])) };
    let side = if e["mine"] == true { "your team" } else { "the enemy" };
    match s(&e["kind"]) {
        "death" => format!("{t} you died to {}{helped}{place}", who(&e["by"])),
        "kill" => format!("{t} you killed {}{helped}{place}", who(&e["victim"])),
        "assist" => format!("{t} you assisted {} killing {}{place}", who(&e["by"]), who(&e["victim"])),
        "other" => format!("{t} {} killed {}{place}", who(&e["by"]), who(&e["victim"])),
        "dragon" => format!("{t} {side} took the {} dragon", s(&e["sub"])),
        "baron" => format!("{t} {side} took Baron"),
        "herald" => format!("{t} {side} took the Rift Herald"),
        "grubs" => format!("{t} {side} took a Voidgrub"),
        "atakhan" => format!("{t} {side} took Atakhan"),
        "tower" => format!("{t} {side} destroyed a {} tower", s(&e["sub"])),
        "inhibitor" => format!("{t} {side} destroyed the {} inhibitor", s(&e["sub"])),
        _ => t,
    }
}

/// The game in a few lines of facts for the AI review: the lane in numbers at 5, 10, 15 and 20 minutes, every death,
/// the objectives, and what happened within 45 seconds of each moment the player marked (`markers`: game seconds).
pub fn digest(reduced: &Value, markers: &[f64]) -> String {
    let mut out: Vec<String> = Vec::new();
    let minutes = arr(&reduced["minutes"]);
    let at: Vec<String> = [5usize, 10, 15, 20]
        .iter()
        .filter_map(|m| minutes.get(*m))
        .filter(|r| r["goldDiff"].is_number())
        .map(|r| format!("{}:00 gold {:+}, CS {:+}", r["m"], r["goldDiff"].as_i64().unwrap_or(0), r["csDiff"].as_i64().unwrap_or(0)))
        .collect();
    if !at.is_empty() {
        out.push(format!("Against the lane opponent ({}): {}", s(&reduced["opponent"]), at.join("; ")));
    }
    let team: Vec<String> = [10usize, 15, 20, 25, 30].iter().filter_map(|m| minutes.get(*m)).map(|r| format!("{}:00 {:+}", r["m"], r["teamGold"].as_i64().unwrap_or(0))).collect();
    if !team.is_empty() {
        out.push(format!("Team gold lead: {}", team.join("; ")));
    }
    let events = arr(&reduced["events"]);
    let deaths: Vec<String> = events.iter().filter(|e| e["kind"] == "death").map(say).collect();
    out.push(if deaths.is_empty() { "Deaths: none".into() } else { format!("Deaths: {}", deaths.join(" | ")) });
    let own: Vec<String> = events.iter().filter(|e| e["kind"] == "kill").map(say).collect();
    if !own.is_empty() {
        out.push(format!("Kills: {}", own.join(" | ")));
    }
    let objectives: Vec<String> = events.iter().filter(|e| matches!(s(&e["kind"]), "dragon" | "baron" | "herald" | "atakhan" | "inhibitor")).map(say).collect();
    if !objectives.is_empty() {
        out.push(format!("Objectives: {}", objectives.join(" | ")));
    }
    for m in markers {
        let near: Vec<String> = events.iter().filter(|e| (e["t"].as_f64().unwrap_or(0.0) - m).abs() <= 45.0).map(say).collect();
        out.push(format!(
            "The player marked {} to look at later. Within 45 seconds of it: {}",
            clock(*m),
            if near.is_empty() { "no kill or objective".to_string() } else { near.join(" | ") }
        ));
    }
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn champ(id: i64) -> Option<String> {
        Some(
            match id {
                13 => "Ryze",
                238 => "Zed",
                64 => "LeeSin",
                254 => "Vi",
                _ => return None,
            }
            .to_string(),
        )
    }
    fn game() -> Value {
        json!({ "participants": [
            { "participantId": 1, "teamId": 100, "championId": 13 }, { "participantId": 2, "teamId": 100, "championId": 254 },
            { "participantId": 6, "teamId": 200, "championId": 238 }, { "participantId": 7, "teamId": 200, "championId": 64 } ],
          "participantIdentities": [ { "participantId": 1, "player": { "gameName": "Cyber Wombat", "tagLine": "33333" } }, { "participantId": 6, "player": { "gameName": "Shadow", "tagLine": "EUW" } } ] })
    }
    fn frame(my_gold: i64, opp_gold: i64, events: Value) -> Value {
        json!({ "events": events, "participantFrames": {
            "1": { "totalGold": my_gold, "minionsKilled": 10, "jungleMinionsKilled": 0, "level": 3, "xp": 900 },
            "2": { "totalGold": 500, "minionsKilled": 0, "jungleMinionsKilled": 8, "level": 3, "xp": 800 },
            "6": { "totalGold": opp_gold, "minionsKilled": 14, "jungleMinionsKilled": 0, "level": 3, "xp": 1000 },
            "7": { "totalGold": 500, "minionsKilled": 0, "jungleMinionsKilled": 9, "level": 3, "xp": 800 } } })
    }

    #[test]
    fn zones_are_named_from_the_team_s_side() {
        assert_eq!((zone(500.0, 500.0, true), zone(500.0, 500.0, false), zone(14000.0, 14000.0, true)), ("base", "enemy base", "enemy base"));
        assert_eq!((zone(1200.0, 9000.0, true), zone(9000.0, 1200.0, true), zone(7400.0, 7500.0, true)), ("top lane", "bot lane", "mid lane"));
        assert_eq!((zone(5000.0, 10400.0, true), zone(9800.0, 4400.0, true)), ("river near Baron", "river near the dragon"));
        // the same spot in the blue-side jungle: own for blue, enemy for red
        assert_eq!((zone(3800.0, 7900.0, true), zone(3800.0, 7900.0, false), zone(11000.0, 6900.0, true)), ("own jungle", "enemy jungle", "enemy jungle"));
    }

    #[test]
    fn the_game_is_told_from_the_player_s_side() {
        let tl = json!({ "frames": [
            frame(500, 500, json!([])),
            frame(900, 1300, json!([
                { "type": "CHAMPION_KILL", "timestamp": 75000, "killerId": 6, "victimId": 1, "assistingParticipantIds": [7], "position": { "x": 5000, "y": 10400 } },
                { "type": "CHAMPION_KILL", "timestamp": 80000, "killerId": 2, "victimId": 7, "assistingParticipantIds": [1], "position": { "x": 7400, "y": 7400 } },
                { "type": "ELITE_MONSTER_KILL", "timestamp": 90000, "killerId": 7, "monsterType": "DRAGON", "monsterSubType": "FIRE_DRAGON" },
                { "type": "BUILDING_KILL", "timestamp": 95000, "killerId": 1, "teamId": 200, "buildingType": "TOWER_BUILDING", "laneType": "MID_LANE" },
                { "type": "ITEM_PURCHASED", "timestamp": 96000 } ])) ] });
        let r = reduce(&tl, &game(), "cyber wombat#33333", "Zed", &champ).unwrap();
        assert_eq!((r["champion"].as_str(), r["opponent"].as_str(), r["minutes"].as_array().unwrap().len()), (Some("Ryze"), Some("Zed"), 2));
        // minute 1: 400 gold behind Zed, 4 CS behind; the team (900 + 500) against (1300 + 500)
        assert_eq!((r["minutes"][1]["goldDiff"].as_i64(), r["minutes"][1]["csDiff"].as_i64(), r["minutes"][1]["teamGold"].as_i64()), (Some(-400), Some(-4), Some(-400)));
        let e = r["events"].as_array().unwrap();
        assert_eq!(e.iter().map(|x| s(&x["kind"])).collect::<Vec<_>>(), ["death", "assist", "dragon", "tower"]);
        assert_eq!((e[0]["mine"].as_bool(), e[1]["mine"].as_bool(), e[2]["mine"].as_bool(), e[3]["mine"].as_bool()), (Some(false), Some(true), Some(false), Some(true)));
        assert_eq!(say(&e[0]), "1:15 you died to Zed with LeeSin, river near Baron");
        assert_eq!(say(&e[2]), "1:30 the enemy took the fire dragon");
        assert_eq!(say(&e[3]), "1:35 your team destroyed a mid tower");
        let d = digest(&r, &[100.0, 900.0]);
        assert!(d.contains("Deaths: 1:15 you died to Zed with LeeSin, river near Baron"), "{d}");
        assert!(
            d.contains("The player marked 1:40 to look at later. Within 45 seconds of it: 1:15 you died to Zed")
                && d.contains("marked 15:00 to look at later. Within 45 seconds of it: no kill or objective"),
            "{d}"
        );
        // a player who is not in the game, and no known opponent
        assert!(reduce(&tl, &game(), "nobody#EUW", "Zed", &champ).is_none());
        let alone = reduce(&tl, &game(), "Cyber Wombat#33333", "", &champ).unwrap();
        assert!(alone["opponent"].is_null() && alone["minutes"][1]["goldDiff"].is_null());
    }
}
