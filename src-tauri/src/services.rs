//! App services: everything the UI asks for. Glues the stats provider, the League client and the store.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::draft::{assign_lanes, ban_suggestions, logit, norm_lane, score_candidate, shrink, team_win_probability, Candidate, Lane, LaneGuess, Member, Personal, LANES};
use crate::lcu::Client;
use crate::provider::{Build, Provider};
use crate::static_data::StaticData;
use crate::store::Store;
use crate::util::{log, truthy, Fail, Res};

fn spectator_host(platform: &str) -> Option<String> {
    matches!(platform, "BR1" | "EUN1" | "EUW1" | "JP1" | "KR" | "LA1" | "LA2" | "NA1" | "OC1" | "TR1" | "RU")
        .then(|| format!("spectator.{}.lol.pvp.net:8080", platform.to_lowercase()))
}
fn region(platform: &str) -> &str {
    match platform {
        "BR1" => "BR",
        "EUN1" => "EUNE",
        "EUW1" => "EUW",
        "JP1" => "JP",
        "LA1" => "LAN",
        "LA2" => "LAS",
        "NA1" => "NA",
        "OC1" => "OCE",
        "TR1" => "TR",
        other => other,
    }
}
/// RP by rarity, only used when the store has no price for a skin.
fn rarity_rp(rarity: &str) -> i64 {
    match rarity {
        "kEpic" => 1350,
        "kLegendary" => 1820,
        "kUltimate" => 3250,
        "kNoRarity" => 975,
        _ => 0,
    }
}

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn f(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}
fn mean(xs: &[f64]) -> Option<f64> {
    (!xs.is_empty()).then(|| xs.iter().sum::<f64>() / xs.len() as f64)
}
fn riot_id_of(a: &Value) -> String {
    format!("{}#{}", s(&a["gameName"]), s(&a["tagLine"]))
}
fn obj(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// "name#tag" → (name, tag). The tag is what follows the LAST '#'.
pub fn parse_riot_id(id: &str) -> Option<(String, String)> {
    let i = id.rfind('#').filter(|i| *i > 0)?;
    Some((id[..i].trim().to_string(), id[i + 1..].trim().to_string()))
}

/// One row of the match history, from DPM's match with the player's participant.
pub fn shape_match_row(m: &Value, puuid: &str) -> Value {
    let ps = arr(&m["participants"]);
    let me = ps.iter().find(|x| x["puuid"] == puuid).or(ps.first()).unwrap_or(&Value::Null);
    json!({
        "id": format!("{}_{}", s(&m["platformId"]), m["gameId"]), "gameId": m["gameId"], "platform": m["platformId"], "queue": m["queueId"], "start": m["gameCreation"], "duration": m["gameDuration"],
        "win": truthy(&me["win"]), "remake": m["gameDuration"].as_f64().unwrap_or(0.0) < 300.0, "champion": me["championName"], "lane": if truthy(&me["lane"]) { me["lane"].clone() } else { Value::Null },
        "opponent": if truthy(&me["opponentChampionName"]) { me["opponentChampionName"].clone() } else { Value::Null },
        "kills": me["kills"], "deaths": me["deaths"], "assists": me["assists"], "kp": me["killParticipation"],
        "cs": me["totalMinionsKilled"].as_i64().unwrap_or(0) + me["neutralMinionsKilled"].as_i64().unwrap_or(0), "csm": me["csm"],
        "score": me["dpmScore"], "scoreRank": me["dpmScoreRank"], "items": arr(&me["itemIds"]), "spells": [me["summoner1Id"], me["summoner2Id"]], "keystone": me["primaryRuneId"], "subStyle": me["secondaryRuneId"],
        "cs15": me["csDiffAt15"], "gold15": me["goldDiffAt15"], "xp15": me["xpDiffAt15"], "lp": me["lp"], "tier": me["tier"], "division": me["rank"], "leaguePoints": me["leaguePoints"],
        "dpm": me["damagePerMinute"], "gpm": me["goldPerMinute"], "vision": me["visionScorePerMinute"], "soloKills": me["soloKills"], "level": me["champLevel"],
    })
}

type Picked = (String, Lane, f64, Option<Arc<Build>>);
fn members(v: &[Picked]) -> Vec<Member<'_>> {
    v.iter().map(|(key, lane, wr, b)| Member { key, lane: Some(lane), wr: Some(*wr), build: b.as_ref().map(|b| &b.m) }).collect()
}

/// The games of `rows` played as `champion` against `opponent` in lane: the newest five, and the record over all of them.
pub fn own_matchup_games(rows: &[Value], champion: &str, opponent: &str) -> Value {
    let hits: Vec<&Value> =
        rows.iter().filter(|r| r["remake"] != true && s(&r["champion"]).eq_ignore_ascii_case(champion) && s(&r["opponent"]).eq_ignore_ascii_case(opponent)).collect();
    let wins = hits.iter().filter(|r| r["win"] == true).count();
    json!({ "games": hits.iter().take(5).collect::<Vec<_>>(), "total": hits.len(), "wins": wins, "read": rows.len() })
}

/// One line of the Lens table: my average against the champion's benchmark.
fn metric(label: &str, mine: Option<f64>, bench: Option<f64>, higher: bool, unit: &str, digits: u8, scale: Option<f64>) -> Option<Value> {
    let mine = mine?;
    let rel = bench.map(|b| (if higher { 1.0 } else { -1.0 }) * ((mine - b) / scale.unwrap_or(if b.abs() > 0.0 { b.abs() } else { 1.0 })));
    Some(
        json!({ "label": label, "mine": mine, "bench": bench, "delta": bench.map(|b| mine - b), "better": bench.map(|b| if higher { mine >= b } else { mine <= b }), "rel": rel, "unit": unit, "digits": digits }),
    )
}

const TRINKETS: [i64; 4] = [3340, 3363, 3364, 3330];
const DORANS_SHIELD: i64 = 1054;

/// A start as a sorted list without the trinket, so the same purchase always compares equal.
fn start_set(ids: &Value) -> Vec<i64> {
    let mut v: Vec<i64> = arr(ids).iter().filter_map(Value::as_i64).filter(|id| *id > 0 && !TRINKETS.contains(id)).collect();
    v.sort();
    v
}

/// What the players of the matchup games started with: (start, won).
pub fn game_starts(raw: &Value) -> Vec<(Vec<i64>, bool)> {
    arr(&raw["matches"])
        .iter()
        .map(|m| &m["participants"][0])
        .filter(|p| p.is_object())
        .map(|p| (start_set(&p["startItems"]), truthy(&p["win"])))
        .filter(|(s, _)| !s.is_empty())
        .collect()
}

/// Starting items against one lane opponent, with the reason. In this order:
/// what high-elo players of this exact matchup started with, if most of at least four games agree;
/// a defensive start (Doran's Shield) as a melee champion into a ranged one or into a lane that is lost on average,
/// if players of the champion do start with it; otherwise the most picked start.
pub fn start_advice(me_key: &str, opp_key: &str, opp_name: &str, gold15: Option<f64>, options: &Value, games: &[(Vec<i64>, bool)], items: &Value) -> Value {
    let opts: Vec<(Vec<i64>, f64, Option<f64>)> =
        arr(options).iter().map(|o| (start_set(&o["ids"]), o["pickrate"].as_f64().unwrap_or(0.0), o["winrate"].as_f64())).filter(|o| !o.0.is_empty()).collect();
    let name = |id: i64| items[id.to_string()]["name"].as_str().unwrap_or("").to_string();
    let mut seen: Vec<(Vec<i64>, usize, usize)> = Vec::new();
    for (set, win) in games {
        match seen.iter_mut().find(|x| &x.0 == set) {
            Some(x) => {
                x.1 += 1;
                x.2 += *win as usize;
            }
            None => seen.push((set.clone(), 1, *win as usize)),
        }
    }
    seen.sort_by(|a, b| b.1.cmp(&a.1));
    let ranged = |key: &str| crate::coach::profile(key).is_some_and(|p| p["ranged"] == true);
    let shield = opts.iter().find(|o| o.0.contains(&DORANS_SHIELD) && o.1 >= 3.0);
    let agreed = seen.first().filter(|top| games.len() >= 4 && top.1 * 5 >= games.len() * 3);
    let (set, reason, source): (Vec<i64>, String, &str) = if let Some(top) = agreed {
        (top.0.clone(), format!("{} of {} high-elo games against {opp_name} started with it ({} won)", top.1, games.len(), top.2), "games")
    } else if let Some(sh) = shield.filter(|_| ranged(opp_key) && !ranged(me_key)) {
        (sh.0.clone(), format!("{opp_name} is ranged and pokes you in lane: {} sustains through it", name(DORANS_SHIELD)), "rule")
    } else if let Some(sh) = shield.filter(|_| gold15.is_some_and(|g| g <= -250.0)) {
        (sh.0.clone(), format!("A hard lane ({:+.0} gold at 15 on average): start defensive", gold15.unwrap_or(0.0)), "rule")
    } else if let Some(first) = opts.first() {
        (first.0.clone(), format!("The usual start ({:.0}% take it); nothing about {opp_name} calls for another", first.1), "default")
    } else {
        return Value::Null;
    };
    let stats = opts.iter().find(|o| o.0 == set);
    json!({
        "items": set, "names": set.iter().map(|id| name(*id)).collect::<Vec<_>>(), "reason": reason, "source": source,
        "pickrate": stats.map(|o| o.1), "winrate": stats.and_then(|o| o.2),
        "options": opts.iter().map(|o| json!({ "items": o.0, "pickrate": o.1, "winrate": o.2 })).collect::<Vec<_>>(),
        "games": seen.iter().map(|x| json!({ "items": x.0, "games": x.1, "wins": x.2 })).collect::<Vec<_>>(),
    })
}

/// The order in which Q, W and E reach five points in a level-up sequence (1 = Q ... 4 = R), unfinished ones by points.
pub fn max_order(seq: &[i64]) -> Vec<i64> {
    let mut done: Vec<(i64, usize, usize)> =
        (1..=3).map(|sk| (sk, seq.iter().enumerate().filter(|(_, x)| **x == sk).nth(4).map(|(i, _)| i).unwrap_or(usize::MAX), seq.iter().filter(|x| **x == sk).count())).collect();
    done.sort_by(|a, b| a.1.cmp(&b.1).then(b.2.cmp(&a.2)));
    done.into_iter().map(|x| x.0).collect()
}

/// Point per level (18 entries) for a max order, and how many of the given games it rests on.
/// From the games that max in that order: their most common sequence. With none: one point each, then max in
/// order, R at 6, 11 and 16.
pub fn skill_levels(order: &[i64], seqs: &[Vec<i64>]) -> (Vec<i64>, usize) {
    let usable: Vec<&Vec<i64>> = seqs.iter().filter(|s| s.len() >= 13 && s.iter().all(|x| (1..=4).contains(x)) && max_order(s) == order).collect();
    let derived = || {
        let mut out: Vec<i64> = Vec::new();
        for level in 1..=18usize {
            let points = |sk: i64, out: &[i64]| out.iter().filter(|x| **x == sk).count();
            let next = if level <= 3 {
                order[level - 1]
            } else if [6, 11, 16].contains(&level) {
                4
            } else {
                order.iter().copied().find(|sk| points(*sk, &out) < 5).unwrap_or(4)
            };
            out.push(next);
        }
        out
    };
    if usable.is_empty() {
        return (derived(), 0);
    }
    // the most common first 13 levels decide; the first game with them gives the path
    let head = |s: &Vec<i64>| s[..13].to_vec();
    let best = usable.iter().max_by_key(|s| (usable.iter().filter(|o| head(o) == head(s)).count(), std::cmp::Reverse(usable.iter().position(|o| head(o) == head(s))))).unwrap();
    let mut levels: Vec<i64> = (*best).clone();
    levels.truncate(18);
    // a game that ended early: finish the path by the usual pattern
    let fill = derived();
    while levels.len() < 18 {
        let level = levels.len() + 1;
        let points = |sk: i64| levels.iter().filter(|x| **x == sk).count();
        let next = if [6, 11, 16].contains(&level) && points(4) < 3 { 4 } else { order.iter().copied().find(|sk| points(*sk) < 5).unwrap_or(fill[level - 1]) };
        levels.push(next);
    }
    (levels, usable.len())
}

/// What players of a champion buy: item id -> (pick rate in percent, win rate 0..1), over all item slots and the boots.
pub fn item_pool(build: &Value) -> HashMap<i64, (f64, f64)> {
    let mut pool: HashMap<i64, (f64, f64)> = HashMap::new();
    let options = &build["options"];
    for o in options["items"].as_object().into_iter().flat_map(|m| m.values()).flat_map(arr).chain(arr(&options["boots"])) {
        if let (Some(id), Some(pick)) = (o["id"].as_i64(), o["pickrate"].as_f64()) {
            let e = pool.entry(id).or_insert((0.0, 0.0));
            if pick > e.0 {
                *e = (pick, o["winrate"].as_f64().unwrap_or(0.0));
            }
        }
    }
    pool
}

/// The games of DPM's matchup page as rows, plus what they add up to: wins, and per finished item and keystone
/// in how many games it was bought and how many of those were won. Samples are small; the counts are shown as they are.
pub fn matchup_games(sd: &crate::static_data::Data, raw: &Value) -> Value {
    let items = &sd.json["items"];
    let finished = |id: i64| {
        let it = &items[id.to_string()];
        let gold = it["gold"].as_i64().unwrap_or(0);
        let boots = arr(&it["tags"]).iter().any(|t| t == "Boots");
        it.is_object() && ((boots && gold >= 900) || (!boots && arr(&it["into"]).is_empty() && gold >= 2000))
    };
    fn bump(list: &mut Vec<(i64, i64, i64)>, id: i64, win: bool) {
        match list.iter_mut().find(|x| x.0 == id) {
            Some(x) => {
                x.1 += 1;
                x.2 += win as i64;
            }
            None => list.push((id, 1, win as i64)),
        }
    }
    let mut item_n: Vec<(i64, i64, i64)> = Vec::new(); // id, games, wins
    let mut key_n: Vec<(i64, i64, i64)> = Vec::new();
    let mut rows: Vec<Value> = Vec::new();
    for m in arr(&raw["matches"]).iter().take(30) {
        let p = &m["participants"][0];
        if !p.is_object() {
            continue;
        }
        let win = truthy(&p["win"]);
        let perks: Vec<i64> =
            ["primaryRuneId", "primaryRuneId2", "primaryRuneId3", "primaryRuneId4", "secondaryRuneId2", "secondaryRuneId3", "perksStat1", "perksStat2", "perksStat3"]
                .iter()
                .filter_map(|k| p[*k].as_i64().filter(|id| *id != 0))
                .collect();
        let page = match (perks.len() == 9, perks.first().and_then(|x| sd.perk_style.get(x)), p["secondaryRuneId"].as_i64()) {
            (true, Some(primary), Some(sub)) => json!({ "primaryStyle": primary, "subStyle": sub, "perks": perks }),
            _ => Value::Null,
        };
        let bought: Vec<i64> = arr(&p["itemIds"]).iter().filter_map(Value::as_i64).filter(|id| *id > 0).collect();
        let mut seen: Vec<i64> = Vec::new();
        for id in bought.iter().copied().filter(|id| finished(*id)) {
            if !seen.contains(&id) {
                seen.push(id);
                bump(&mut item_n, id, win);
            }
        }
        if let Some(k) = perks.first().copied() {
            bump(&mut key_n, k, win);
        }
        let name = p["displayName"].as_str().filter(|x| !x.is_empty()).unwrap_or_else(|| s(&p["gameName"]));
        rows.push(json!({ "pro": name, "tier": p["tier"], "lp": p["leaguePoints"], "at": m["gameCreation"], "duration": m["gameDuration"], "patch": m["gameVersion"], "win": win,
            "kills": p["kills"], "deaths": p["deaths"], "assists": p["assists"], "runes": page, "spells": [p["summoner1Id"], p["summoner2Id"]], "items": bought, "start": arr(&p["startItems"]) }));
    }
    let wins = rows.iter().filter(|r| r["win"] == true).count();
    let ranked = |mut list: Vec<(i64, i64, i64)>| {
        list.sort_by(|a, b| b.1.cmp(&a.1).then(b.2.cmp(&a.2)));
        list.into_iter().take(10).map(|(id, games, wins)| json!({ "id": id, "games": games, "wins": wins })).collect::<Vec<_>>()
    };
    json!({ "total": raw["total"], "shown": rows.len(), "wins": wins, "rows": rows, "items": ranked(item_n), "keystones": ranked(key_n) })
}

/// One Scout card from what DPM knows about a player. `rows` are the latest games, newest first; `now` in ms.
/// Tags name a strength ("good"), a weakness ("bad") or a fact ("info"), each with the numbers behind it.
#[allow(clippy::too_many_arguments)]
pub fn scout_row(id: &str, key: &str, lane: &str, a: &Value, champs: Option<&Value>, roles: Option<&Value>, with: Option<&Value>, rows: &[Value], now: f64) -> Value {
    let list: Vec<&Value> = champs.map(|c| arr(c).iter().collect()).unwrap_or_default();
    let games = |c: &Value| c["gamesPlayed"].as_f64().unwrap_or(0.0);
    let won = |c: &Value| c["win"].as_f64().unwrap_or(0.0);
    let total: f64 = list.iter().map(|c| games(c)).sum();
    let share = |c: &Value| if total > 0.0 { games(c) / total } else { 0.0 };
    let on = list.iter().copied().find(|c| s(&c["championName"]).eq_ignore_ascii_case(key));
    let mut top = list.clone();
    top.sort_by(|x, y| games(y).total_cmp(&games(x)));
    let champ_json = |c: &Value| json!({ "champion": c["championName"], "games": games(c), "wins": won(c), "share": share(c), "kills": c["kills"], "deaths": c["deaths"], "assists": c["assists"] });

    let role_list: &[Value] = roles.map(arr).unwrap_or(&[]);
    let role_games = |r: &Value| r["games"].as_f64().unwrap_or(0.0);
    let role_total: f64 = role_list.iter().map(role_games).sum();
    let main_role = role_list.iter().max_by(|x, y| role_games(x).total_cmp(&role_games(y)));
    let main_share = main_role.map(|r| if role_total > 0.0 { role_games(r) / role_total } else { 0.0 }).unwrap_or(0.0);

    let played: Vec<&Value> = rows.iter().filter(|m| m["remake"] != true).collect();
    let n = played.len();
    let wins = played.iter().filter(|m| m["win"] == true).count();
    let avg = |k: &str| mean(&played.iter().filter_map(|m| m[k].as_f64()).collect::<Vec<f64>>());
    let ended = |m: &Value| m["start"].as_f64().unwrap_or(0.0) + m["duration"].as_f64().unwrap_or(0.0) * 1000.0;
    let last12: Vec<&Value> = played.iter().copied().filter(|m| now - ended(m) < 12.0 * 3_600_000.0).collect();
    let wins12 = last12.iter().filter(|m| m["win"] == true).count();
    let mut streak = 0i64; // positive = wins in a row, negative = losses
    for m in &played {
        let w = m["win"] == true;
        if streak == 0 {
            streak = if w { 1 } else { -1 };
        } else if (streak > 0) == w {
            streak += if w { 1 } else { -1 };
        } else {
            break;
        }
    }

    let mut tags: Vec<Value> = Vec::new();
    let mut tag = |label: String, tone: &str, why: String| tags.push(json!({ "label": label, "tone": tone, "why": why }));
    if let Some(t) = top.first().copied() {
        if share(t) >= 0.5 && games(t) >= 20.0 {
            tag(format!("OTP {}", s(&t["championName"])), "good", format!("{:.0}% of {:.0} games this season on it", share(t) * 100.0, total));
        }
    }
    if !key.is_empty() && total >= 10.0 {
        match on {
            Some(c) if games(c) >= 15.0 && won(c) / games(c) >= 0.58 => {
                tag("Strong on it".into(), "good", format!("{:.0}% won in {:.0} games on this champion", won(c) / games(c) * 100.0, games(c)))
            }
            Some(c) if games(c) >= 15.0 && won(c) / games(c) <= 0.42 => {
                tag("Weak on it".into(), "bad", format!("{:.0}% won in {:.0} games on this champion", won(c) / games(c) * 100.0, games(c)))
            }
            Some(c) if games(c) < 5.0 => tag("New on it".into(), "bad", format!("{:.0} games on this champion this season", games(c))),
            None => tag("New on it".into(), "bad", "no game on this champion this season".into()),
            _ => {}
        }
    }
    if n >= 5 {
        let games_word = format!("last {n} games");
        if let Some(g) = avg("gold15") {
            if g >= 400.0 {
                tag("Aggressive laner".into(), "good", format!("{g:+.0} gold at 15 min on average, {games_word}"));
            } else if g <= -400.0 {
                tag("Vulnerable laner".into(), "bad", format!("{g:+.0} gold at 15 min on average, {games_word}"));
            }
        }
        if let Some(c) = avg("csm").filter(|_| matches!(lane, "TOP" | "MIDDLE" | "BOTTOM")) {
            if c < 5.5 {
                tag("Bad CSer".into(), "bad", format!("{c:.1} CS per minute, {games_word}"));
            } else if c >= 7.8 {
                tag("Good CSer".into(), "good", format!("{c:.1} CS per minute, {games_word}"));
            }
        }
        if let Some(v) = avg("vision") {
            if v < if lane == "UTILITY" { 1.2 } else { 0.45 } {
                tag("Bad vision".into(), "bad", format!("{v:.2} vision score per minute, {games_word}"));
            }
        }
        if let Some(d) = avg("deaths").filter(|d| *d >= 8.0) {
            tag("Dies a lot".into(), "bad", format!("{d:.1} deaths per game, {games_word}"));
        }
    }
    if let Some(r) = main_role.filter(|r| !lane.is_empty() && main_share >= 0.6 && role_total >= 10.0 && s(&r["lane"]) != lane) {
        tag("Autofilled?".into(), "info", format!("{:.0}% of their games are on {}", main_share * 100.0, s(&r["lane"]).to_lowercase()));
    }
    if streak >= 3 {
        tag("Win streak".into(), "good", format!("won the last {streak}"));
    } else if streak <= -3 {
        tag("Losing streak".into(), "bad", format!("lost the last {}", -streak));
    }
    if last12.len() >= 3 && (wins12 as f64) / (last12.len() as f64) <= 0.34 {
        tag("Bad mood".into(), "bad", format!("{} of {} won in the last 12 hours", wins12, last12.len()));
    }

    let friends: Vec<Value> = with
        .map(arr)
        .unwrap_or(&[])
        .iter()
        .map(|w| json!({ "id": format!("{}#{}", s(&w["gameName"]), s(&w["tagLine"])).to_lowercase(), "games": w["games"], "wins": w["wins"] }))
        .collect();
    json!({
        "riotId": id, "found": true, "solo": a["solo"], "level": a["level"], "games": total,
        "champ": on.map(champ_json), "top": top.iter().take(3).map(|c| champ_json(c)).collect::<Vec<_>>(),
        "roles": role_list, "mainRole": main_role.map(|r| r["lane"].clone()), "mainShare": main_share,
        "recent": { "games": n, "wins": wins, "kills": avg("kills"), "deaths": avg("deaths"), "assists": avg("assists"), "gpm": avg("gpm"), "dpm": avg("dpm"), "vision": avg("vision"), "csm": avg("csm"), "gold15": avg("gold15") },
        "last12h": { "games": last12.len(), "wins": wins12 }, "streak": streak, "playedWith": friends, "tags": tags,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Seat {
    cell_id: i64,
    champion_id: i64,
    key: Option<String>,
    locked: bool,
    intent: bool,
    lane: Option<Lane>,
    is_me: bool,
    spells: [Value; 2],
    #[serde(skip_serializing_if = "Option::is_none")]
    lane_guessed: Option<bool>,
    /// Lane set by hand on the Draft page (a swap the client does not report).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    lane_set: bool,
}

/// The players of the running game, looked up once and kept for the whole game, so the Scout page and the popup
/// over the game show them at once however often they are opened. A quick card (all ten from one DPM answer) is
/// kept until the full lookup of that player is in.
#[derive(Default)]
pub struct ScoutCache(HashMap<String, Value>);

impl ScoutCache {
    fn key(riot_id: &str, champion: &str) -> String {
        format!("{}|{champion}", riot_id.to_lowercase())
    }
    /// `full_only` leaves the quick cards out: a full lookup is still to be done for them.
    pub fn get(&self, riot_id: &str, champion: &str, full_only: bool) -> Option<Value> {
        self.0.get(&Self::key(riot_id, champion)).filter(|r| !(full_only && r["quick"] == true)).cloned()
    }
    pub fn put_full(&mut self, riot_id: &str, champion: &str, row: Value) {
        self.0.insert(Self::key(riot_id, champion), row);
    }
    /// Never replaces what is there: a full row is worth more, and a quick one is the same again.
    pub fn put_quick(&mut self, riot_id: &str, champion: &str, mut card: Value) -> bool {
        let key = Self::key(riot_id, champion);
        if self.0.contains_key(&key) || !card.is_object() {
            return false;
        }
        card["quick"] = json!(true);
        self.0.insert(key, card);
        true
    }
    pub fn clear(&mut self) {
        self.0.clear();
    }
}

pub struct Services {
    pub provider: Arc<Provider>,
    pub lcu: Client,
    pub store: Arc<Store>,
    pub sd: Arc<StaticData>,
    /// Bumped for every new champ-select state: a running draft computation stops when it is outdated.
    pub draft_gen: AtomicU64,
    client_summoner: Mutex<Option<(String, String)>>,
    http: reqwest::Client,
    /// Hand-made changes to the running champ select: seat → lane, and champions added to the candidates.
    draft_lanes: Mutex<HashMap<i64, Lane>>,
    draft_extra: Mutex<Vec<String>>,
    last_session: Mutex<Option<Value>>,
    scout_cache: Mutex<ScoutCache>,
    /// Bumped with every new game: a lookup run for the game before stops.
    scout_gen: AtomicU64,
    /// One player is looked up at a time; whoever waited finds the answer in the cache.
    scout_turn: tokio::sync::Mutex<()>,
}

impl Services {
    pub fn new(provider: Arc<Provider>, lcu: Client, store: Arc<Store>, sd: Arc<StaticData>) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).build().unwrap_or_default();
        Self {
            provider,
            lcu,
            store,
            sd,
            draft_gen: AtomicU64::new(0),
            client_summoner: Mutex::new(None),
            http,
            draft_lanes: Mutex::new(HashMap::new()),
            draft_extra: Mutex::new(Vec::new()),
            last_session: Mutex::new(None),
            scout_cache: Mutex::new(ScoutCache::default()),
            scout_gen: AtomicU64::new(0),
            scout_turn: tokio::sync::Mutex::new(()),
        }
    }

    // ---------- accounts ----------
    pub fn active_riot_id(&self) -> String {
        if self.store.flag("autoDetectAccount") {
            if let Some((name, tag)) = self.client_summoner.lock().unwrap().as_ref() {
                return format!("{name}#{tag}");
            }
        }
        let active = self.store.str("activeAccount");
        if !active.is_empty() {
            active
        } else {
            self.store.get("accounts").as_array().and_then(|a| a.first()).map(riot_id_of).unwrap_or_default()
        }
    }
    fn riot_id_or_active(&self, args: &Value) -> String {
        args["riotId"].as_str().filter(|x| !x.is_empty()).map(String::from).unwrap_or_else(|| self.active_riot_id())
    }
    pub async fn account(&self, riot_id: &str) -> Res<Value> {
        if riot_id.trim().is_empty() {
            return Err(Fail::new("No account yet. Start the League client, or add your Riot ID in Settings."));
        }
        let (name, tag) = parse_riot_id(riot_id).ok_or_else(|| Fail::new(format!("\"{riot_id}\" is not a Riot ID (name#tag)")))?;
        self.provider.account(&name, &tag).await
    }

    /// Called when the client connects or a summoner logs in: remembers the account and adds it to the list.
    pub fn on_client_summoner(&self, summoner: Option<&Value>) {
        let who = summoner.filter(|x| truthy(&x["gameName"])).map(|x| (s(&x["gameName"]).to_string(), s(&x["tagLine"]).to_string()));
        *self.client_summoner.lock().unwrap() = who.clone();
        let Some((name, tag)) = who else { return };
        let id = format!("{name}#{tag}").to_lowercase();
        let mut accounts = self.store.get("accounts").as_array().cloned().unwrap_or_default();
        if !accounts.iter().any(|a| riot_id_of(a).to_lowercase() == id) {
            accounts.push(json!({ "gameName": name, "tagLine": tag, "platform": "EUW1", "detected": true }));
            self.store.set(&json!({ "accounts": accounts }));
        }
    }

    // ---------- profile ----------
    pub async fn profile(&self, args: &Value) -> Res<Value> {
        let account = self.account(&self.riot_id_or_active(args)).await?;
        let p = s(&account["puuid"]).to_string();
        let soft = |r: Res<Value>, fallback: Value| {
            r.unwrap_or_else(|e| {
                log(format!("[profile] part failed: {e}"));
                fallback
            })
        };
        let (matches, rank_history, champions, roles, recent, played_with) = tokio::join!(
            self.provider.matches(&p, 1),
            self.provider.rank_history(&p),
            self.provider.champions(&p),
            self.provider.role_stats(&p),
            self.provider.recent(&p),
            self.provider.played_with(&p)
        );
        let matches = soft(matches, json!({ "matches": [], "totalCount": 0 }));
        let rows: Vec<Value> = arr(&matches["matches"]).iter().map(|m| shape_match_row(m, &p)).collect();
        Ok(json!({
            "matches": rows, "totalMatches": matches["totalCount"].as_i64().unwrap_or(0),
            "rankHistory": soft(rank_history, Value::Null), "champions": soft(champions, json!([])), "roles": soft(roles, json!([])), "recent": soft(recent, Value::Null), "playedWith": soft(played_with, json!([])),
            "lpSamples": self.store.lp_samples(&riot_id_of(&account)), "account": account,
        }))
    }
    pub async fn matches(&self, args: &Value) -> Res<Value> {
        let a = self.account(&self.riot_id_or_active(args)).await?;
        let puuid = s(&a["puuid"]);
        let r = self.provider.matches(puuid, args["page"].as_u64().unwrap_or(1).max(1)).await?;
        let rows: Vec<Value> = arr(&r["matches"]).iter().map(|m| shape_match_row(m, puuid)).collect();
        Ok(json!({ "matches": rows, "total": r["totalCount"].as_i64().unwrap_or(0) }))
    }
    pub async fn refresh(&self, riot_id: &str) -> Res<Value> {
        let a = self.account(riot_id).await?;
        let r = self.provider.update(s(&a["puuid"])).await;
        match r["error"].as_str() {
            Some(e) => Err(Fail::new(format!("DPM could not update the account: {e}"))),
            None => Ok(r),
        }
    }

    /// Full match with the ten players, grouped by team, plus my benchmark for the post-game page.
    /// Champ select is over and a game starts: keep who banned what for this game's post-game view.
    pub async fn remember_bans(&self) {
        let Some(session) = self.last_session.lock().unwrap().clone() else { return };
        let Ok(sd) = self.sd.load().await else { return };
        if let Some(record) = crate::draft::ban_record(&session, |id| sd.champ_by_id(id).map(|c| c.key.clone())) {
            log(format!("[bans] recorded {} bans of this champ select", record["bans"].as_array().map_or(0, Vec::len)));
            self.store.add_ban_record(record);
        }
    }
    pub async fn match_detail(&self, args: &Value) -> Res<Value> {
        let a = self.account(&self.riot_id_or_active(args)).await?;
        let puuid = s(&a["puuid"]);
        let match_id = s(&args["id"]);
        let m = self.provider.match_detail(puuid, match_id).await?;
        let ps: Vec<Value> = arr(&m["participants"])
            .iter()
            .map(|x| {
                json!({
                    "puuid": x["puuid"], "name": x["gameName"], "tag": x["tagLine"], "team": x["teamId"], "win": truthy(&x["win"]), "champion": x["championName"], "lane": x["lane"], "level": x["champLevel"],
                    "kills": x["kills"], "deaths": x["deaths"], "assists": x["assists"], "kp": x["killParticipation"],
                    "cs": x["totalMinionsKilled"].as_i64().unwrap_or(0) + x["neutralMinionsKilled"].as_i64().unwrap_or(0), "csm": x["csm"],
                    "gold": x["goldEarned"], "damage": x["totalDamageDealtToChampions"], "taken": x["totalDamageTaken"], "dpm": x["damagePerMinute"], "gpm": x["goldPerMinute"], "vision": x["visionScorePerMinute"],
                    "score": x["dpmScore"], "scoreRank": x["dpmScoreRank"], "scoreDetails": x["dpmScoreDetails"], "items": arr(&x["itemIds"]), "spells": [x["summoner1Id"], x["summoner2Id"]],
                    "runes": { "primary": [x["primaryRuneId"], x["primaryRuneId2"], x["primaryRuneId3"], x["primaryRuneId4"]], "secondary": [x["secondaryRuneId2"], x["secondaryRuneId3"]], "subStyle": x["secondaryRuneId"], "shards": [x["perksStat1"], x["perksStat2"], x["perksStat3"]] },
                    "cs15": x["csDiffAt15"], "gold15": x["goldDiffAt15"], "xp15": x["xpDiffAt15"], "firstTo2": x["isFirstToHitLevel2"], "soloKills": x["soloKills"], "plates": x["turretPlatesTaken"], "objDamage": x["damageDealtToObjectives"],
                    "tier": x["tier"], "division": x["rank"], "leaguePoints": x["leaguePoints"], "lp": x["lp"], "role": x["role"], "proName": x["displayName"], "proTeam": x["team"],
                    "itemActions": arr(&x["itemActions"]), "skillOrder": arr(&x["skillLevelUps"]), "isMe": x["puuid"] == puuid, "opponent": x["opponentChampionName"],
                    "pings": { "missing": x["enemyMissingPings"], "omw": x["onMyWayPings"], "assist": x["assistMePings"], "vision": x["enemyVisionPings"], "push": x["pushPings"] },
                    "casts": [x["spell1Casts"], x["spell2Casts"], x["spell3Casts"], x["spell4Casts"]], "controlWards": x["controlWardsPlaced"], "damageShare": x["teamDamagePercentage"], "towers": x["turretTakedowns"],
                    // these five are the team's totals, repeated on every player
                    "teamObj": { "barons": x["baron"], "dragons": x["dragon"], "heralds": x["riftHerald"], "grubs": x["horde"], "towers": x["tower"] },
                })
            })
            .collect();
        let me = ps.iter().find(|p| p["isMe"] == true).cloned();
        let mut benchmark = Value::Null;
        if let Some(me) = me.as_ref().filter(|me| truthy(&me["lane"]) && truthy(&me["champion"])) {
            if let Ok(b) = self.provider.build(s(&me["champion"]), s(&me["lane"]), None).await {
                let matchup = b.m.enemy.get(b.lane).and_then(|t| t.get(s(&me["opponent"])));
                benchmark = json!({ "stats": b.json["stats"], "diffs": b.json["diffs"], "baseWr": b.base_wr(), "tier": b.json["tier"], "matchup": matchup });
            }
        }
        let teams: Vec<Value> = [100, 200]
            .iter()
            .map(|id| {
                let players: Vec<&Value> = ps.iter().filter(|p| p["team"] == *id).collect();
                let sum = |k: &str| players.iter().map(|p| p[k].as_f64().unwrap_or(0.0)).sum::<f64>();
                let best = players.iter().max_by(|x, y| x["score"].as_f64().unwrap_or(0.0).total_cmp(&y["score"].as_f64().unwrap_or(0.0))).map(|p| p["puuid"].clone());
                json!({ "id": id, "win": players.first().map(|p| p["win"] == true).unwrap_or(false), "players": players, "best": best,
                    "objectives": players.first().map(|p| p["teamObj"].clone()),
                    "totals": { "kills": sum("kills"), "gold": sum("gold"), "damage": sum("damage"), "taken": sum("taken"), "vision": sum("vision") * m["gameDuration"].as_f64().unwrap_or(0.0) / 60.0 } })
            })
            .collect();
        // who banned what: known when this game's champ select was recorded (same ten champions)
        let players: Vec<(String, i64, Value, Value)> =
            ps.iter().map(|p| (s(&p["champion"]).to_string(), p["team"].as_i64().unwrap_or(0), p["puuid"].clone(), p["name"].clone())).collect();
        let sorted = |mut v: Vec<String>| {
            v.sort();
            v
        };
        let picks = sorted(players.iter().map(|p| p.0.to_lowercase()).collect());
        let records = self.store.ban_records();
        let record = records.iter().rev().find(|r| sorted(arr(&r["picks"]).iter().map(|x| s(x).to_lowercase()).collect()) == picks);
        let ban_ids: Vec<i64> = arr(&m["bans"]).iter().map(|b| b.as_i64().unwrap_or(0)).collect();
        let ban_teams = crate::draft::attribute_bans(&ban_ids, &players, record);
        Ok(
            json!({ "id": match_id, "queue": m["queueId"], "start": m["gameCreation"], "duration": m["gameDuration"], "bans": arr(&m["bans"]), "banTeams": ban_teams, "teams": teams, "me": me, "benchmark": benchmark }),
        )
    }

    // ---------- tier list / builds ----------
    pub async fn tierlist(&self, args: &Value) -> Res<Value> {
        let tl = self.provider.tierlist(args["tier"].as_str().filter(|t| !t.is_empty())).await?;
        let lane = args["lane"].as_str().and_then(norm_lane);
        let mut rows: Vec<_> = tl.rows.iter().filter(|r| r.lane_share >= 8.0 && r.pickrate >= 0.3 && lane.map(|l| r.lane == l).unwrap_or(true)).collect();
        rows.sort_by(|a, b| b.score.unwrap_or(f64::MIN).total_cmp(&a.score.unwrap_or(f64::MIN)));
        Ok(json!({ "tier": tl.tier, "patch": tl.patch, "total": tl.total, "rows": rows }))
    }

    pub async fn build(&self, args: &Value) -> Res<Value> {
        let tier = args["tier"].as_str().filter(|t| !t.is_empty());
        let champion = s(&args["champion"]);
        let tl = self.provider.tierlist(tier).await?;
        let sd = self.sd.load().await?;
        let c = sd.champ_by_key(champion).ok_or_else(|| Fail::new(format!("Unknown champion \"{champion}\"")))?;
        let key = tl.key_of(c.id).unwrap_or(&c.key).to_string();
        let lane = args["lane"].as_str().and_then(norm_lane).or_else(|| tl.main_lane(&key)).unwrap_or("MIDDLE");
        let b = self.provider.build(&key, lane, tier).await?;
        let list = |rows: Option<&HashMap<String, crate::draft::Row>>| -> Vec<(String, crate::draft::Row)> {
            let mut v: Vec<_> = rows.into_iter().flatten().filter(|(_, r)| r.n >= 80.0).map(|(k, r)| (k.clone(), *r)).collect();
            v.sort_by(|a, b| a.0.cmp(&b.0));
            v
        };
        let row_json = |(k, r): &(String, crate::draft::Row)| {
            let mut o = json!({ "key": k });
            o.as_object_mut().unwrap().extend(obj(serde_json::to_value(r).unwrap_or_default()));
            o
        };
        // rank matchups by the sample-adjusted effect so 100-game oddities do not lead the list
        let adj = |r: &crate::draft::Row| shrink(logit(r.wr) - logit(b.base_wr()), r.n, 250.0);
        let mut same_lane = list(b.m.enemy.get(lane));
        same_lane.sort_by(|x, y| adj(&y.1).total_cmp(&adj(&x.1)));
        let best: Vec<Value> = same_lane.iter().take(8).map(row_json).collect();
        let worst: Vec<Value> = same_lane.iter().rev().take(8).map(row_json).collect();
        let lanes: Vec<Lane> = LANES.iter().copied().filter(|l| tl.lane_share(&key, l) >= 8.0).collect();
        let synergies: Map<String, Value> = LANES
            .iter()
            .filter(|l| **l != lane)
            .map(|l| {
                let mut v = list(b.m.ally.get(*l));
                v.sort_by(|x, y| y.1.wr.total_cmp(&x.1.wr));
                (l.to_string(), json!(v.iter().take(5).map(row_json).collect::<Vec<_>>()))
            })
            .collect();
        let mut out = obj(b.json.clone());
        out.extend(obj(json!({ "championId": c.id, "name": c.name, "lanes": lanes, "best": best, "worst": worst, "synergies": synergies })));
        Ok(Value::Object(out))
    }

    // ---------- draft ----------
    /// Champ select is over: forget the hand-made changes.
    pub fn reset_draft(&self) {
        self.draft_lanes.lock().unwrap().clear();
        self.draft_extra.lock().unwrap().clear();
        *self.last_session.lock().unwrap() = None;
    }
    /// Put a seat on a lane (None = back to what the client says). Returns the session to recompute, if one is running.
    pub fn set_draft_lane(&self, cell: i64, lane: Option<Lane>) -> Option<Value> {
        match lane {
            Some(l) => self.draft_lanes.lock().unwrap().insert(cell, l),
            None => self.draft_lanes.lock().unwrap().remove(&cell),
        };
        self.last_session.lock().unwrap().clone()
    }
    pub fn add_draft_candidate(&self, key: &str) -> Option<Value> {
        let mut extra = self.draft_extra.lock().unwrap();
        if !key.is_empty() && !extra.iter().any(|k| k.eq_ignore_ascii_case(key)) {
            extra.push(key.to_string());
        }
        self.last_session.lock().unwrap().clone()
    }

    async fn cached_build(&self, cache: &mut HashMap<String, Option<Arc<Build>>>, key: &str, lane: &str) -> Option<Arc<Build>> {
        let k = format!("{key}|{lane}");
        if !cache.contains_key(&k) {
            let b = self.provider.build(key, lane, None).await.map_err(|e| log(format!("[draft] build failed {key} {lane}: {e}"))).ok();
            cache.insert(k.clone(), b);
        }
        cache[&k].clone()
    }

    /// Reads a champ-select session into teams with lanes, then scores candidates. Emits progressively
    /// through `emit`; returns the final state, or None when a newer session took over.
    pub async fn compute_draft(&self, session: &Value, emit: &(dyn Fn(Value) + Send + Sync)) -> Res<Option<Value>> {
        let gen = self.draft_gen.fetch_add(1, Ordering::SeqCst) + 1;
        *self.last_session.lock().unwrap() = Some(session.clone());
        let current = || self.draft_gen.load(Ordering::SeqCst) == gen;
        let sd = self.sd.load().await?;
        let tl = self.provider.tierlist(None).await?;
        let key_of = |id: i64| -> Option<String> {
            if id == 0 {
                None
            } else {
                tl.key_of(id).map(String::from).or_else(|| sd.champ_by_id(id).map(|c| c.key.clone()))
            }
        };
        let local = session["localPlayerCellId"].as_i64();
        let actions: Vec<&Value> = arr(&session["actions"]).iter().flat_map(arr).collect();
        let pick_done = |cell: i64| actions.iter().any(|a| a["type"] == "pick" && a["actorCellId"] == cell && a["completed"] == true);
        let side = |team: &Value, mine: bool| -> Vec<Seat> {
            arr(team)
                .iter()
                .map(|p| {
                    let champ = p["championId"].as_i64().unwrap_or(0);
                    let intent = p["championPickIntent"].as_i64().unwrap_or(0);
                    let shown = if champ != 0 { champ } else { intent };
                    let cell = p["cellId"].as_i64().unwrap_or(-1);
                    Seat {
                        cell_id: cell,
                        champion_id: shown,
                        key: key_of(shown),
                        locked: champ != 0 && pick_done(cell),
                        intent: champ == 0 && intent != 0,
                        lane: norm_lane(s(&p["assignedPosition"])),
                        is_me: mine && Some(cell) == local,
                        spells: [p["spell1Id"].clone(), p["spell2Id"].clone()],
                        lane_guessed: None,
                        lane_set: false,
                    }
                })
                .collect()
        };
        let mut my = side(&session["myTeam"], true);
        let mut their = side(&session["theirTeam"], false);
        // lanes set by hand: the seat takes the lane, and whoever had it takes the seat's old one
        let over = self.draft_lanes.lock().unwrap().clone();
        let apply = |list: &mut Vec<Seat>| {
            for (cell, lane) in &over {
                let Some(i) = list.iter().position(|c| c.cell_id == *cell) else { continue };
                let old = list[i].lane;
                if let Some(j) = list.iter().position(|c| c.cell_id != *cell && c.lane == Some(*lane) && !over.contains_key(&c.cell_id)) {
                    list[j].lane = old;
                }
                list[i].lane = Some(*lane);
                list[i].lane_set = true;
            }
        };
        apply(&mut my);
        apply(&mut their);
        let lane_of = |list: &[Seat]| -> HashMap<i64, LaneGuess> {
            let keyed: Vec<&Seat> = list.iter().filter(|c| c.key.is_some()).collect();
            let input: Vec<(&str, Option<Lane>)> = keyed.iter().map(|c| (c.key.as_deref().unwrap_or(""), c.lane)).collect();
            keyed.iter().map(|c| c.cell_id).zip(assign_lanes(&input, |k| tl.lane_pick(k))).collect()
        };
        let guess = lane_of(&their);
        for c in their.iter_mut() {
            let g = guess.get(&c.cell_id);
            c.lane = g.and_then(|g| g.lane).or(c.lane);
            c.lane_guessed = Some(g.is_some_and(|g| g.guessed));
        }
        if my.iter().any(|c| c.key.is_some() && c.lane.is_none()) {
            let guess = lane_of(&my);
            for c in my.iter_mut() {
                c.lane = c.lane.or_else(|| guess.get(&c.cell_id).and_then(|g| g.lane));
            }
        }
        let me = my.iter().find(|c| c.is_me).cloned();
        let my_cells: HashSet<i64> = arr(&session["myTeam"]).iter().filter_map(|p| p["cellId"].as_i64()).collect();
        let (my_bans, their_bans) = crate::draft::bans_by_team(&session["bans"], &actions, &my_cells);
        let mut banned_all: Vec<i64> = Vec::new();
        for id in my_bans
            .iter()
            .chain(&their_bans)
            .copied()
            .chain(actions.iter().filter(|a| a["type"] == "ban" && a["completed"] == true).filter_map(|a| a["championId"].as_i64()).filter(|id| *id != 0))
        {
            if !banned_all.contains(&id) {
                banned_all.push(id);
            }
        }
        let banned: HashSet<i64> = banned_all.iter().copied().collect();
        let taken: HashSet<i64> = my.iter().chain(&their).filter(|c| c.champion_id != 0 && !c.is_me).map(|c| c.champion_id).collect();
        let mine_now = |a: &&&Value| a["actorCellId"].as_i64() == local && a["isInProgress"] == true && a["completed"] != true;
        let my_action = actions.iter().find(mine_now).map(|a| a["type"].clone());
        let base = obj(json!({
            "gen": gen, "phase": s(&session["timer"]["phase"]), "timeLeft": session["timer"]["adjustedTimeLeftInPhase"], "myTurn": my_action.is_some(), "myAction": my_action, "me": me, "my": my, "their": their,
            "bans": { "my": my_bans, "their": their_bans, "all": banned_all },
            "lane": me.as_ref().and_then(|m| m.lane), "tier": tl.tier, "patch": tl.patch, "candidates": [], "winProbability": null, "banIdeas": [], "build": null, "loading": true,
        }));
        let with = |extra: Value| {
            let mut m = base.clone();
            m.extend(obj(extra));
            Value::Object(m)
        };
        emit(Value::Object(base.clone()));
        let Some(me) = me else { return Ok(None) };

        let account = self.account(&self.active_riot_id()).await.ok();
        let personal_list: Vec<Value> = match &account {
            Some(a) => self.provider.champions(s(&a["puuid"])).await.ok().and_then(|v| v.as_array().cloned()).unwrap_or_default(),
            None => Vec::new(),
        };
        let personal: HashMap<String, Personal> = personal_list
            .iter()
            .map(|c| (s(&c["championName"]).to_lowercase(), Personal { games: c["gamesPlayed"].as_f64().unwrap_or(0.0), wins: c["win"].as_f64().unwrap_or(0.0) }))
            .collect();
        let mastery_raw = self.lcu.get("/lol-champion-mastery/v1/local-player/champion-mastery").await;
        let mastery: HashMap<i64, (i64, i64)> = mastery_raw
            .iter()
            .flat_map(arr)
            .filter_map(|m| Some((m["championId"].as_i64()?, (m["championLevel"].as_i64().unwrap_or(0), m["championPoints"].as_i64().unwrap_or(0)))))
            .collect();
        let extra: Vec<String> = self.draft_extra.lock().unwrap().clone();
        let mains: Vec<String> = self.store.mains();
        let is_main = |key: &str| mains.iter().any(|m| m.eq_ignore_ascii_case(key));
        let lane: Lane = me.lane.or_else(|| me.key.as_deref().and_then(|k| tl.main_lane(k))).unwrap_or("MIDDLE");

        // candidate pool: my hover + mains + my most played + the tier list's best for this lane
        let mut pool: Vec<(String, i64)> = Vec::new();
        let mut add = |key: &str| -> bool {
            let row = tl.get(key, lane);
            let Some(id) = row.map(|r| r.id).or_else(|| sd.champ_by_key(key).map(|c| c.id)).filter(|id| *id != 0) else { return false };
            if banned.contains(&id) || taken.contains(&id) || pool.iter().any(|(k, _)| k.eq_ignore_ascii_case(key)) {
                return false;
            }
            pool.push((row.map(|r| r.key.clone()).unwrap_or_else(|| key.to_string()), id));
            true
        };
        if let Some(k) = &me.key {
            add(k);
        }
        for m in mains.iter().chain(&extra) {
            add(m);
        }
        let mut most_played: Vec<&Value> = personal_list.iter().collect();
        most_played.sort_by(|a, b| b["gamesPlayed"].as_f64().unwrap_or(0.0).total_cmp(&a["gamesPlayed"].as_f64().unwrap_or(0.0)));
        for c in most_played.iter().take(8) {
            let name = s(&c["championName"]);
            // champions I play a lot stay in, even off their usual lane: the page can hide off-meta picks
            if tl.lane_share(name, lane) >= 5.0 || is_main(name) || c["gamesPlayed"].as_f64().unwrap_or(0.0) >= 10.0 {
                add(name);
            }
        }
        let mut lane_rows: Vec<_> = tl.rows.iter().filter(|r| r.lane == lane && r.lane_share >= 15.0 && r.pickrate >= 0.8).collect();
        lane_rows.sort_by(|a, b| b.score.unwrap_or(f64::MIN).total_cmp(&a.score.unwrap_or(f64::MIN)));
        let mut from_tier = 0;
        for r in lane_rows {
            if from_tier >= 10 {
                break;
            }
            if add(&r.key) {
                from_tier += 1;
            }
        }

        let pairs =
            |list: &[Seat], skip_me: bool| -> Vec<(String, Lane)> { list.iter().filter(|c| !(skip_me && c.is_me)).filter_map(|c| Some((c.key.clone()?, c.lane?))).collect() };
        let allies = pairs(&my, true);
        let enemies = pairs(&their, false);
        let mut builds: HashMap<String, Option<Arc<Build>>> = HashMap::new();

        let mut candidates: Vec<Value> = Vec::new();
        for (key, id) in &pool {
            if !current() {
                return Ok(None); // a newer session arrived
            }
            let Some(b) = self.cached_build(&mut builds, key, lane).await else { continue };
            let row = tl.get(key, lane);
            let scored = score_candidate(Candidate {
                key,
                lane,
                build: &b.m,
                wr: row.and_then(|r| r.winrate),
                allies: &allies,
                enemies: &enemies,
                personal: personal.get(&key.to_lowercase()).copied(),
                is_main: is_main(key),
            });
            let mut c = obj(serde_json::to_value(&scored).unwrap_or_default());
            c.extend(obj(json!({ "id": id, "letter": row.map(|r| r.tier).unwrap_or("?"), "pickrate": row.map(|r| r.pickrate), "isMain": is_main(key), "current": me.key.as_deref().is_some_and(|k| k.eq_ignore_ascii_case(key)),
                "mastery": mastery.get(id).map(|(level, points)| json!({ "level": level, "points": points })),
                "offMeta": row.map(|r| r.lane_share < 15.0 || r.pickrate < 0.8).unwrap_or(true),
                "inPool": is_main(key) || personal.get(&key.to_lowercase()).is_some_and(|p| p.games >= 3.0),
                "added": extra.iter().any(|k| k.eq_ignore_ascii_case(key)) })));
            candidates.push(Value::Object(c));
            candidates.sort_by(|x, y| y["total"].as_f64().unwrap_or(0.0).total_cmp(&x["total"].as_f64().unwrap_or(0.0)));
            emit(with(json!({ "candidates": candidates })));
        }

        // my champion's build + ban ideas
        let mut build = Value::Null;
        let mut ban_ideas: Vec<Value> = Vec::new();
        let focus = me.key.clone().or_else(|| candidates.first().map(|c| s(&c["key"]).to_string()));
        if let Some(focus) = focus {
            if let Some(b) = self.cached_build(&mut builds, &focus, lane).await {
                let opp = enemies.iter().find(|e| e.1 == lane);
                let j = &b.json;
                build = json!({ "key": b.key, "lane": lane, "runes": j["runes"], "spells": j["spells"], "skills": j["skills"], "startItems": j["startItems"], "boots": j["boots"], "core": j["core"], "baseWr": b.base_wr(), "games": j["games"], "stats": j["stats"],
                    "matchup": opp.map(|o| b.matchup_json(lane, &o.0)), "forIntent": !me.locked });
                ban_ideas = ban_suggestions(&b.m, lane, |k| tl.get(k, lane).map(|r| (r.pickrate, r.banrate)), 5)
                    .into_iter()
                    .filter_map(|r| {
                        let id = tl.get(&r.key, lane).map(|t| t.id).filter(|id| *id != 0 && !banned.contains(id))?;
                        let mut o = obj(serde_json::to_value(&r).unwrap_or_default());
                        o.insert("id".into(), json!(id));
                        Some(Value::Object(o))
                    })
                    .collect();
            }
        }
        if !current() {
            return Ok(None);
        }
        emit(with(json!({ "candidates": candidates, "build": build, "banIdeas": ban_ideas })));

        // team win probability, with whatever is picked so far
        let mut sides: [Vec<Picked>; 2] = [Vec::new(), Vec::new()];
        for (i, list) in [&my, &their].into_iter().enumerate() {
            for c in list.iter() {
                let (Some(key), Some(l)) = (c.key.as_deref(), c.lane) else { continue };
                let b = self.cached_build(&mut builds, key, l).await;
                let wr = tl.get(key, l).and_then(|r| r.winrate).or_else(|| b.as_ref().map(|b| b.base_wr())).unwrap_or(0.5);
                sides[i].push((key.to_string(), l, wr, b));
            }
        }
        if !current() {
            return Ok(None);
        }
        // physical against magic damage of each side, from what the picked champions deal on average
        let split = |v: &[Picked]| {
            let dmg = |k: &str| v.iter().filter_map(|p| p.3.as_ref()).map(|b| b.json["stats"][k].as_f64().unwrap_or(0.0)).sum::<f64>();
            let (ad, ap) = (dmg("physicalDamage"), dmg("magicDamage"));
            if ad + ap > 0.0 {
                json!({ "ad": ad / (ad + ap), "ap": ap / (ad + ap) })
            } else {
                Value::Null
            }
        };
        let comp = json!({ "my": split(&sides[0]), "their": split(&sides[1]) });
        let (my_t, their_t) = (members(&sides[0]), members(&sides[1]));
        let wp = if !my_t.is_empty() && !their_t.is_empty() {
            let wp = team_win_probability(&my_t, &their_t);
            json!({ "p": wp.p, "parts": wp.parts, "pairs": wp.pairs.iter().take(8).collect::<Vec<_>>(), "picked": [my_t.len(), their_t.len()] })
        } else {
            Value::Null
        };
        let state = with(json!({ "candidates": candidates, "build": build, "banIdeas": ban_ideas, "loading": false, "winProbability": wp, "comp": comp }));
        emit(state.clone());
        Ok(Some(state))
    }

    // ---------- one-click imports (the only writes into the client) ----------
    pub async fn import_runes(&self, champion: &str, lane: &str) -> Res<Value> {
        let b = self.provider.build(champion, lane, None).await?;
        self.import_rune_page(champion, &b.json["runes"], None).await
    }

    /// Writes one rune page ({ primaryStyle, subStyle, perks[9] }) into the client, replacing Overload's previous page.
    pub async fn import_rune_page(&self, champion: &str, runes: &Value, label: Option<&str>) -> Res<Value> {
        if !runes.is_object() || arr(&runes["perks"]).len() != 9 {
            return Err(Fail::new("No complete rune page in the data for this champion and lane"));
        }
        let sd = self.sd.load().await?;
        let champ = sd.champ_by_key(champion).map(|c| c.name.as_str()).unwrap_or(champion);
        let name = match label.filter(|l| !l.is_empty()) {
            Some(l) => format!("Overload: {champ} ({l})"),
            None => format!("Overload: {champ}"),
        };
        let pages = self.lcu.get("/lol-perks/v1/pages").await.and_then(|v| v.as_array().cloned()).unwrap_or_default();
        let editable = |p: &&Value| p["isEditable"] == true;
        let mine = pages
            .iter()
            .filter(editable)
            .find(|p| s(&p["name"]).starts_with("Overload"))
            .or_else(|| pages.iter().filter(editable).find(|p| p["current"] == true))
            .or_else(|| pages.iter().find(editable));
        if let Some(p) = mine {
            self.lcu.request("DELETE", &format!("/lol-perks/v1/pages/{}", p["id"]), None).await?;
        }
        let page = json!({ "name": name, "primaryStyleId": runes["primaryStyle"], "subStyleId": runes["subStyle"], "selectedPerkIds": runes["perks"], "current": true });
        let r = self.lcu.request("POST", "/lol-perks/v1/pages", Some(page)).await?;
        if r.status >= 300 {
            return Err(Fail::new(format!("Client refused the rune page ({}): {}", r.status, s(&r.data["message"]))));
        }
        Ok(json!({ "ok": true, "name": name, "replaced": mine.map(|p| p["name"].clone()), "mock": self.lcu.is_mock() }))
    }

    pub async fn import_spells(&self, champion: &str, lane: &str) -> Res<Value> {
        let b = self.provider.build(champion, lane, None).await?;
        let (Some(mut a), Some(mut c)) = (b.json["spells"][0].as_i64(), b.json["spells"][1].as_i64()) else { return Err(Fail::new("No summoner spell data")) };
        let flash_key = self.store.str("flashKey");
        if (a == 4 && flash_key == "F") || (c == 4 && flash_key == "D") {
            std::mem::swap(&mut a, &mut c);
        }
        let r = self.lcu.request("PATCH", "/lol-champ-select/v1/session/my-selection", Some(json!({ "spell1Id": a, "spell2Id": c }))).await?;
        if r.status >= 300 {
            return Err(Fail::new(format!("Client refused the spells ({})", r.status)));
        }
        Ok(json!({ "ok": true, "spells": [a, c], "mock": self.lcu.is_mock() }))
    }

    /// Item set file in the game's own folder (Config/Global/Recommended), the way the DPM app does it.
    pub async fn write_item_set(&self, champion: &str, lane: &str) -> Res<Value> {
        let b = self.provider.build(champion, lane, None).await?;
        let sd = self.sd.load().await?;
        let c = sd.champ_by_key(champion);
        // the same build the app shows, in the same four groups
        let plan = crate::itembuild::plan(champion, b.lane, &b.json, None, &[], &[], &item_pool(&b.json), &sd.json["items"]);
        let blocks = crate::itembuild::shop_blocks(&plan);
        let set = json!({ "title": format!("Overload {} {} ({})", c.map(|c| c.name.as_str()).unwrap_or(champion), b.lane.to_lowercase(), s(&b.json["patch"])), "type": "custom", "map": "any", "mode": "any", "priority": true, "sortrank": 0,
            "associatedChampions": c.map(|c| vec![c.id]).unwrap_or_default(), "associatedMaps": [11], "blocks": blocks });
        if self.lcu.is_mock() {
            return Ok(json!({ "ok": true, "mock": true, "set": set, "error": null }));
        }
        let Some(install_dir) = self.lcu.install_dir() else {
            return Ok(json!({ "ok": false, "mock": false, "set": set, "error": "League install folder not found yet (start the client once)" }));
        };
        let dir = std::path::Path::new(&install_dir).join("Config").join("Global").join("Recommended");
        std::fs::create_dir_all(&dir).map_err(|e| Fail::new(format!("Could not create {}: {e}", dir.display())))?;
        let file = dir.join("!overload-0.json");
        std::fs::write(&file, set.to_string()).map_err(|e| Fail::new(format!("Could not write {}: {e}", file.display())))?;
        Ok(json!({ "ok": true, "file": file.display().to_string(), "set": set }))
    }

    // ---------- from the client: one finished game minute by minute ----------
    /// Gold, CS and XP per minute, every kill and objective of one game, from the viewed player's side (timeline.rs).
    /// `{ found: false }` when the client is not running or has no timeline for the game.
    pub async fn timeline(&self, args: &Value) -> Res<Value> {
        let none = json!({ "found": false, "minutes": [], "events": [] });
        let id = s(&args["id"]);
        let game_id = id.rsplit('_').next().unwrap_or("");
        if game_id.is_empty() || !game_id.chars().all(|c| c.is_ascii_digit()) {
            return Ok(none);
        }
        let sd = self.sd.load().await?;
        let Some(game) = self.lcu.get(&format!("/lol-match-history/v1/games/{game_id}")).await else { return Ok(none) };
        let Some(tl) = self.lcu.get(&format!("/lol-match-history/v1/game-timelines/{game_id}")).await else { return Ok(none) };
        let champion_of = |cid: i64| sd.champ_by_id(cid).map(|c| c.key.clone());
        Ok(crate::timeline::reduce(&tl, &game, &self.riot_id_or_active(args), s(&args["opponent"]), &champion_of).unwrap_or(none))
    }

    // ---------- from the client: champion mastery of the players of a game ----------
    /// Mastery level and points of each player on the champion they play, and their account level. Asks the League
    /// client (two calls a player).
    pub async fn mastery(&self, args: &Value) -> Res<Value> {
        let sd = self.sd.load().await?;
        let mut out: Vec<Value> = Vec::new();
        for p in arr(&args["players"]).iter().take(10) {
            let (id, key) = (s(&p["riotId"]), s(&p["key"]));
            let Some(c) = sd.champ_by_key(key) else { continue };
            if !id.contains('#') {
                continue;
            }
            let Some(sm) = self.lcu.get(&format!("/lol-summoner/v1/summoners?name={}", urlencoding::encode(id))).await else { continue };
            let puuid = s(&sm["puuid"]).to_string();
            if puuid.is_empty() {
                continue;
            }
            let list = self.lcu.get(&format!("/lol-champion-mastery/v1/{puuid}/champion-mastery")).await.unwrap_or(Value::Null);
            // no mastery on the champion yet: the account level is still worth showing
            let mut m = crate::extras::mastery_of(&list, c.id).unwrap_or_else(|| json!({ "level": 0, "points": 0 }));
            m["riotId"] = json!(id);
            m["accountLevel"] = sm["summonerLevel"].clone();
            out.push(m);
        }
        Ok(json!(out))
    }

    // ---------- playbook: combos and game plan of a champion (sorena-ai/awesome-league-of-legends, Apache 2.0) ----------
    async fn fetch_text(&self, url: &str) -> Option<String> {
        let r = self.http.get(url).send().await.ok()?;
        if !r.status().is_success() {
            return None;
        }
        r.text().await.ok()
    }
    /// Combos, strengths, weaknesses and the plan per game phase. Two small files from GitHub, kept until the app closes.
    pub async fn playbook(&self, args: &Value) -> Res<Value> {
        const BASE: &str = "https://raw.githubusercontent.com/sorena-ai/awesome-league-of-legends/main";
        static KEPT: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();
        let sd = self.sd.load().await?;
        let c = sd.champ_by_key(s(&args["champion"])).ok_or_else(|| Fail::new(format!("Unknown champion \"{}\"", s(&args["champion"]))))?;
        let slug = c.key.to_lowercase();
        let wanted = crate::extras::playbook_role(args["lane"].as_str().and_then(norm_lane).unwrap_or("MIDDLE"));
        let key = format!("{slug}|{wanted}");
        let kept = KEPT.get_or_init(|| Mutex::new(HashMap::new()));
        if let Some(hit) = kept.lock().unwrap().get(&key) {
            return Ok(hit.clone());
        }
        let combos = self.fetch_text(&format!("{BASE}/champion-combos/{slug}.toml")).await;
        // the guide of the lane played; a champion without one for that lane falls back to another lane's guide
        let mut guide: Option<(String, &str)> = None;
        for role in std::iter::once(wanted).chain(["mid", "top", "jungle", "adc", "support"].into_iter().filter(|r| *r != wanted)) {
            if let Some(text) = self.fetch_text(&format!("{BASE}/champion-guide/{slug}/{slug}-guide-{role}.toml")).await {
                guide = Some((text, role));
                break;
            }
        }
        if combos.is_none() && guide.is_none() {
            return Err(Fail::new(format!("The playbook has nothing on {}, or GitHub could not be reached.", c.name)));
        }
        let mut out = crate::extras::playbook(combos.as_deref(), guide.as_ref().map(|g| g.0.as_str()), guide.as_ref().map(|g| g.1).unwrap_or(wanted));
        out["champion"] = json!(c.key);
        out["wanted"] = json!(wanted);
        kept.lock().unwrap().insert(key, out.clone());
        Ok(out)
    }

    /// Your own last games in one matchup (your champion against a lane opponent), newest first, from the match history.
    pub async fn matchup_history(&self, args: &Value) -> Res<Value> {
        let (champion, opponent) = (s(&args["champion"]), s(&args["opponent"]));
        if champion.is_empty() || opponent.is_empty() {
            return Ok(json!({ "games": [], "total": 0, "wins": 0, "read": 0 }));
        }
        let a = self.account(&self.riot_id_or_active(args)).await?;
        let puuid = s(&a["puuid"]);
        let mut rows: Vec<Value> = Vec::new();
        for p in 1..=6 {
            let Ok(r) = self.provider.matches(puuid, p).await else { break };
            let ms = arr(&r["matches"]);
            rows.extend(ms.iter().map(|m| shape_match_row(m, puuid)));
            if ms.len() < 15 {
                break;
            }
        }
        Ok(own_matchup_games(&rows, champion, opponent))
    }

    // ---------- players: search, watchlist, ladder, someone's live game ----------
    /// Looks up what was typed in the search field. A bare name is tried with a handful of tags; found players come back
    /// with rank and whether they are in a game.
    pub async fn find_players(&self, args: &Value) -> Res<Value> {
        let query = s(&args["query"]).trim();
        let own: Vec<String> = arr(&self.store.get("accounts")).iter().map(|a| s(&a["tagLine"]).to_string()).filter(|t| !t.is_empty()).collect();
        let candidates = crate::players::search_candidates(query, &own);
        if candidates.is_empty() {
            return Err(Fail::new("Type a Riot ID like name#tag, or a name of two letters or more"));
        }
        let mut found: Vec<Value> = Vec::new();
        for (name, tag) in &candidates {
            match self.provider.account_quiet(name, tag).await {
                Ok(a) => found.push(a),
                Err(e) if matches!(e.status, Some(404) | Some(422)) => {}
                Err(e) if candidates.len() == 1 => return Err(e),
                Err(e) => log(format!("[search] {name}#{tag}: {e}")),
            }
        }
        let tried: Vec<String> = candidates.iter().map(|(n, t)| format!("{n}#{t}")).collect();
        Ok(json!({ "query": query, "exact": query.contains('#'), "tried": tried, "players": found }))
    }

    /// Rank and live state of a list of Riot IDs (the watchlist), one lookup each.
    pub async fn players_list(&self, args: &Value) -> Res<Value> {
        let mut out: Vec<Value> = Vec::new();
        for id in arr(&args["ids"]).iter().filter_map(Value::as_str).take(30) {
            let row = match parse_riot_id(id) {
                Some((name, tag)) => match self.provider.account_quiet(&name, &tag).await {
                    Ok(a) => a,
                    // gone (renamed) is said plainly by the page; anything else keeps its reason
                    Err(e) if matches!(e.status, Some(404) | Some(422)) => json!({ "gameName": name, "tagLine": tag, "missing": true }),
                    Err(e) => json!({ "gameName": name, "tagLine": tag, "missing": true, "error": e.message }),
                },
                None => json!({ "gameName": id, "tagLine": "", "missing": true, "error": "not a Riot ID" }),
            };
            out.push(row);
        }
        Ok(json!(out))
    }

    /// One page of a server's solo queue ladder. Without a platform: the server of the active account.
    pub async fn ladder(&self, args: &Value) -> Res<Value> {
        let asked = s(&args["platform"]).to_lowercase();
        let platform = if asked.is_empty() {
            let active = self.active_riot_id().to_lowercase();
            arr(&self.store.get("accounts"))
                .iter()
                .find(|a| riot_id_of(a).to_lowercase() == active)
                .map(|a| s(&a["platform"]).to_lowercase())
                .filter(|p| !p.is_empty())
                .unwrap_or_else(|| "euw1".into())
        } else {
            asked
        };
        if platform.len() > 5 || !platform.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(Fail::new(format!("Unknown server \"{platform}\"")));
        }
        let page = args["page"].as_u64().unwrap_or(1).clamp(1, 20);
        let raw = self.provider.ladder(&platform, page, truthy(&args["pros"])).await?;
        let mut out = crate::players::ladder(&raw, page);
        out["platform"] = json!(platform.to_uppercase());
        Ok(out)
    }

    /// The game a player is in right now, with a Scout card for each of the ten players (one call to DPM).
    pub async fn live_game(&self, args: &Value) -> Res<Value> {
        let account = self.account(s(&args["riotId"])).await?;
        let puuid = s(&account["puuid"]).to_string();
        let raw = match self.provider.live(&puuid).await {
            Ok(raw) => raw,
            Err(e) if e.status == Some(404) => return Ok(json!({ "live": false, "account": account })),
            Err(e) => return Err(e),
        };
        let sd = self.sd.load().await?;
        let mut out = crate::players::live_game(&raw, &puuid, &|id| sd.champ_by_id(id).map(|c| (c.key.clone(), c.name.clone())), crate::util::now_ms() as f64);
        out["account"] = account;
        Ok(out)
    }

    // ---------- meta: what changed with the patch, which pairs work ----------
    pub async fn tier_movers(&self, args: &Value) -> Res<Value> {
        let tier = args["tier"].as_str().filter(|t| !t.is_empty()).map(String::from).unwrap_or_else(|| self.store.tier());
        let cur = self.provider.tierlist(Some(&tier)).await?;
        let lane = args["lane"].as_str().and_then(norm_lane);
        for patch in crate::players::previous_patches(&cur.patch) {
            match self.provider.tierlist_at(&tier, &patch).await {
                Ok(prev) if !prev.rows.is_empty() => return Ok(crate::players::movers(&cur, &prev, lane)),
                Ok(_) => {}
                Err(e) => log(format!("[movers] patch {patch}: {e}")),
            }
        }
        Err(Fail::new(format!("DPM has no data for the patch before {}", cur.patch)))
    }

    pub async fn duos(&self, args: &Value) -> Res<Value> {
        const PAIRS: [&str; 10] =
            ["BOTTOM_UTILITY", "JUNGLE_MIDDLE", "TOP_JUNGLE", "JUNGLE_UTILITY", "TOP_MIDDLE", "TOP_BOTTOM", "TOP_UTILITY", "MIDDLE_BOTTOM", "MIDDLE_UTILITY", "JUNGLE_BOTTOM"];
        let pair = s(&args["pair"]).to_uppercase();
        let pair = PAIRS.iter().find(|p| **p == pair).copied().unwrap_or("BOTTOM_UTILITY");
        let reduced = self.provider.duos(pair, args["tier"].as_str().filter(|t| !t.is_empty())).await?;
        let mut out = crate::players::duo_view(&reduced, args["champion"].as_str());
        out["pair"] = json!(pair);
        Ok(out)
    }

    // ---------- spectate ----------
    pub async fn spectate_list(&self) -> Res<Value> {
        let premium = match self.provider.popular_games().await {
            Ok(v) => v,
            Err(e) => json!({ "error": if e.status == Some(401) { "login".to_string() } else { e.message } }),
        };
        let mut out: Vec<Value> = Vec::new();
        for platform in ["euw1", "kr"] {
            for page in 1..=3 {
                let Ok(r) = self.provider.pro_leaderboard(platform, page).await else { break };
                let players = arr(&r["players"]);
                if players.is_empty() {
                    break;
                }
                for p in players {
                    out.push(json!({ "puuid": p["puuid"], "name": if truthy(&p["displayName"]) { &p["displayName"] } else { &p["gameName"] }, "team": p["team"], "riotId": riot_id_of(p), "platform": p["platform"],
                        "lane": if truthy(&p["lane"]["value"]) { p["lane"]["value"].clone() } else { Value::Null }, "champions": arr(&p["championIds"]), "lp": p["rank"]["leaguePoints"], "tier": p["rank"]["tier"],
                        "position": p["leaderboardPosition"], "isLive": truthy(&p["isLive"]) }));
                }
                if players.len() < 50 {
                    break;
                }
            }
        }
        let live: Vec<&Value> = out.iter().filter(|p| p["isLive"] == true).collect();
        let top: Vec<&Value> = out.iter().filter(|p| p["isLive"] != true).take(24).collect();
        Ok(json!({ "live": live, "all": out.len(), "top": top, "premium": premium }))
    }

    async fn spectator_get(&self, host: &str, path: &str) -> Res<Value> {
        let res = self
            .http
            .get(format!("http://{host}/observer-mode/rest/consumer/{path}/token"))
            .send()
            .await
            .map_err(|e| Fail::new(format!("Spectator server did not answer: {e}")))?;
        res.json().await.map_err(|e| Fail::new(format!("Spectator server sent an unreadable answer: {e}")))
    }
    /// Same wait the DPM app does: the spectator stream starts a few minutes into the game.
    async fn wait_for_stream(&self, host: &str, platform: &str, game_id: &str) -> Res<()> {
        let id = format!("{platform}/{game_id}");
        if truthy(&self.spectator_get(host, &format!("getGameMetaData/{id}/1")).await?["gameEnded"]) {
            return Err(Fail::new("This game is already over"));
        }
        let deadline = Instant::now() + Duration::from_secs(240);
        while Instant::now() < deadline {
            let o = self.spectator_get(host, &format!("getLastChunkInfo/{id}/1")).await?;
            if o["keyFrameId"].as_i64().unwrap_or(0) > 0 || o["chunkId"].as_i64().unwrap_or(0) > o["endStartupChunkId"].as_i64().unwrap_or(0) + 1 {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
        Err(Fail::new("The spectator server did not start streaming this game"))
    }

    pub async fn spectate(&self, args: &Value) -> Res<Value> {
        let live = self.provider.live(s(&args["puuid"])).await.map_err(|e| if e.status == Some(404) { Fail::new("That player is not in a game any more") } else { e })?;
        let first = |candidates: &[&Value]| candidates.iter().find(|v| !v.is_null()).map(|v| v.as_str().map(String::from).unwrap_or_else(|| v.to_string()));
        let key = first(&[&live["encryptionKey"], &live["observers"]["encryptionKey"], &live["observer"]["encryptionKey"]]);
        let game_id = first(&[&live["gameId"], &live["game"]["gameId"]]);
        let platform = first(&[&live["platformId"], &live["platform"], &args["platform"]]).unwrap_or_else(|| "EUW1".into()).to_uppercase();
        let (Some(key), Some(game_id)) = (key, game_id) else {
            let keys: Vec<&str> = live.as_object().map(|m| m.keys().take(12).map(String::as_str).collect()).unwrap_or_default();
            return Err(Fail::new(format!("The live-game data carries no spectator key (shape not mapped yet: {})", keys.join(", "))));
        };
        let host = spectator_host(&platform).ok_or_else(|| Fail::new(format!("No spectator server known for {platform}")))?;
        if !self.lcu.connected() {
            return Err(Fail::new("League client is not running. Open it and try again."));
        }
        if self.lcu.is_mock() {
            return Ok(json!({ "ok": true, "mock": true, "gameId": game_id, "platform": platform }));
        }
        self.wait_for_stream(&host, &platform, &game_id).await?;
        let me = self.lcu.get("/lol-summoner/v1/current-summoner").await.unwrap_or_default();
        let creds = self.lcu.creds().ok_or_else(|| Fail::new("League client is not running. Open it and try again."))?;
        let launch = json!([
            format!("spectator {host} {key} {game_id} {platform}"),
            format!("-Region={}", region(&platform)),
            format!("-PlatformID={platform}"),
            "-Product=LoL",
            format!("-PlayerID={}", me["summonerId"].as_i64().unwrap_or(0)),
            format!("-GameID={game_id}"),
            "-PlayerNameMode=ALIAS",
            format!("-RiotClientPort={}", creds.port),
            format!("-RiotClientAuthToken={}", creds.password)
        ]);
        let r = self.lcu.request("POST", "/lol-gameflow/v1/watch/launch", Some(launch)).await?;
        if r.status >= 300 {
            return Err(Fail::new(format!("Client refused to launch the spectator ({}): {}", r.status, s(&r.data["message"]))));
        }
        Ok(json!({ "ok": true, "gameId": game_id, "platform": platform }))
    }

    // ---------- skin collection ----------
    // ---------- pro builds / scouting ----------
    /// What pros built on this champion in their last solo-queue games; each row carries an importable rune page.
    pub async fn pro_builds(&self, args: &Value) -> Res<Value> {
        let champion = s(&args["champion"]);
        let lane = norm_lane(s(&args["lane"])).unwrap_or("MIDDLE");
        let sd = self.sd.load().await?;
        let raw = self.provider.pro_builds(champion, lane).await?;
        let rows: Vec<Value> = arr(&raw["matches"])
            .iter()
            .take(40)
            .map(|m| {
                let d = &m["details"];
                let perks: Vec<i64> = ["primaryRuneId", "primaryRuneId2", "primaryRuneId3", "primaryRuneId4", "secondaryRuneId2", "secondaryRuneId3", "perksStat1", "perksStat2", "perksStat3"]
                    .iter()
                    .filter_map(|k| d[*k].as_i64().filter(|id| *id != 0))
                    .collect();
                let page = match (perks.len() == 9, perks.first().and_then(|p| sd.perk_style.get(p)), d["secondaryRuneId"].as_i64()) {
                    (true, Some(primary), Some(sub)) => json!({ "primaryStyle": primary, "subStyle": sub, "perks": perks }),
                    _ => Value::Null,
                };
                json!({ "pro": m["displayName"], "team": m["team"], "platform": m["platform"], "at": m["gameCreation"], "duration": m["gameDuration"], "opponent": m["opponentChampionName"],
                    "win": truthy(&d["win"]), "kills": d["kills"], "deaths": d["deaths"], "assists": d["assists"], "score": d["dpmScore"], "riotId": format!("{}#{}", s(&d["gameName"]), s(&d["tagLine"])),
                    "runes": page, "spells": [d["summoner1Id"], d["summoner2Id"]], "items": arr(&m["itemIds"]), "start": arr(&d["startItems"]), "skills": arr(&d["skillLevelUps"]) })
            })
            .collect();
        Ok(json!({ "champion": champion, "lane": lane, "total": raw["total"], "matches": rows }))
    }

    /// Everything the Scout page shows for the players of a game: rank, record on the played champion, roles,
    /// recent form and tags. One player per call from the page, so cards fill in one by one.
    /// `cachedOnly` answers at once with what is known (a quick card counts), null for the others.
    pub async fn scout(&self, args: &Value) -> Res<Value> {
        let cached_only = args["cachedOnly"] == true;
        let mut out: Vec<Value> = Vec::new();
        for p in arr(&args["players"]).iter().take(10) {
            let (id, key, lane) = (s(&p["riotId"]), s(&p["key"]), s(&p["lane"]));
            if cached_only {
                out.push(self.scout_cache.lock().unwrap().get(id, key, false).unwrap_or(Value::Null));
                continue;
            }
            let _turn = self.scout_turn.lock().await;
            if let Some(row) = self.scout_cache.lock().unwrap().get(id, key, true) {
                out.push(row);
                continue;
            }
            let row = match self.account(id).await {
                Ok(a) => {
                    let puuid = s(&a["puuid"]).to_string();
                    let (champs, roles, with, matches) =
                        tokio::join!(self.provider.champions(&puuid), self.provider.role_stats(&puuid), self.provider.played_with(&puuid), self.provider.matches(&puuid, 1));
                    let rows: Vec<Value> = matches.ok().map(|m| arr(&m["matches"]).iter().map(|m| shape_match_row(m, &puuid)).collect()).unwrap_or_default();
                    scout_row(id, key, lane, &a, champs.ok().as_ref(), roles.ok().as_ref(), with.ok().as_ref(), &rows, crate::util::now_ms() as f64)
                }
                Err(e) => json!({ "riotId": id, "found": false, "error": e.to_string() }),
            };
            // a failed lookup is not kept: the next opening tries again
            if row["found"] == true {
                self.scout_cache.lock().unwrap().put_full(id, key, row.clone());
            }
            out.push(row);
        }
        Ok(json!(out))
    }

    /// A new game: forget the players of the last one.
    pub fn scout_reset(&self) {
        self.scout_cache.lock().unwrap().clear();
        self.scout_gen.fetch_add(1, Ordering::SeqCst);
    }

    /// All ten players of your own running game from one DPM answer: shorter cards, on screen within a moment and
    /// replaced one by one as the full lookups come in. DPM knows a game a moment after it started loading.
    pub async fn scout_quick(&self) -> Res<Value> {
        let game = self.live_game(&json!({ "riotId": self.active_riot_id() })).await?;
        let mut added = 0;
        if game["live"] == true {
            let mut cache = self.scout_cache.lock().unwrap();
            for p in arr(&game["players"]) {
                if s(&p["riotId"]).contains('#') && cache.put_quick(s(&p["riotId"]), s(&p["key"]), p["card"].clone()) {
                    added += 1;
                }
            }
        }
        Ok(json!({ "live": game["live"], "added": added }))
    }

    /// Started when a game begins loading, whether the Scout page is open or not: by the time it is opened, the
    /// players are there. The enemy team first. Stops with the next game, or after two minutes.
    pub async fn scout_prefetch(self: Arc<Self>) {
        let gen = self.scout_gen.load(Ordering::SeqCst);
        let mut quick = false;
        for _ in 0..20 {
            if self.scout_gen.load(Ordering::SeqCst) != gen {
                return;
            }
            if !quick {
                quick = matches!(self.scout_quick().await, Ok(v) if v["live"] == true);
            }
            let lobby = self.scout_lobby().await.unwrap_or(Value::Null);
            let mut players: Vec<&Value> = arr(&lobby["players"]).iter().filter(|p| s(&p["riotId"]).contains('#') && truthy(&p["key"])).collect();
            players.sort_by_key(|p| p["team"] == lobby["myTeam"]);
            let named = players.len();
            for p in players {
                if self.scout_gen.load(Ordering::SeqCst) != gen {
                    return;
                }
                let _ = self.scout(&json!({ "players": [{ "riotId": p["riotId"], "key": p["key"], "lane": p["lane"] }] })).await;
            }
            if named >= 10 {
                log(format!("[scout] all {named} players looked up ahead"));
                return;
            }
            tokio::time::sleep(Duration::from_secs(6)).await;
        }
    }

    /// The ten players as the client knows them while the game is still loading (before the game's own live data exists).
    /// The client may hide the other team; the page then waits for the running game.
    pub async fn scout_lobby(&self) -> Res<Value> {
        let sd = self.sd.load().await?;
        let session = self.lcu.get("/lol-gameflow/v1/session").await.unwrap_or(Value::Null);
        let me = self.lcu.get("/lol-summoner/v1/current-summoner").await.unwrap_or(Value::Null);
        let my_puuid = s(&me["puuid"]).to_string();
        let gd = &session["gameData"];
        let picks: HashMap<String, i64> = arr(&gd["playerChampionSelections"]).iter().filter_map(|p| Some((p["puuid"].as_str()?.to_string(), p["championId"].as_i64()?))).collect();
        let mut players: Vec<Value> = Vec::new();
        for (team, list) in [(1, &gd["teamOne"]), (2, &gd["teamTwo"])] {
            for p in arr(list) {
                let puuid = s(&p["puuid"]);
                let champ = p["championId"].as_i64().filter(|c| *c != 0).or_else(|| picks.get(puuid).copied()).and_then(|id| sd.champ_by_id(id));
                let mut riot_id = String::new();
                if !puuid.is_empty() {
                    if let Some(sm) = self.lcu.get(&format!("/lol-summoner/v2/summoners/puuid/{puuid}")).await {
                        if truthy(&sm["gameName"]) {
                            riot_id = format!("{}#{}", s(&sm["gameName"]), s(&sm["tagLine"]));
                        }
                    }
                }
                let name = riot_id.split('#').next().unwrap_or("").to_string();
                players.push(json!({ "team": team, "riotId": riot_id, "name": name, "key": champ.map(|c| c.key.clone()), "champion": champ.map(|c| c.name.clone()),
                    "lane": norm_lane(s(&p["selectedPosition"])), "party": p["teamParticipantId"], "isMe": !puuid.is_empty() && puuid == my_puuid }));
            }
        }
        let named = players.iter().filter(|p| truthy(&p["riotId"])).count();
        log(format!("[scout] client roster: {} players, {} with names, phase {}", players.len(), named, s(&session["phase"])));
        let my_team = players.iter().find(|p| p["isMe"] == true).map(|p| p["team"].clone());
        Ok(json!({ "phase": session["phase"], "queue": gd["queue"]["description"], "custom": gd["isCustomGame"], "myTeam": my_team, "players": players }))
    }

    /// Advice from the user's own rules (Ryze, Master Yi) for this lobby; null for every other champion.
    pub async fn coach(&self, a: &Value) -> Res<Value> {
        let champion = s(&a["champion"]);
        if !crate::coach::has_rules(champion) {
            return Ok(Value::Null);
        }
        let sd = self.sd.load().await?;
        let keys = |v: &Value| arr(v).iter().filter_map(|x| x.as_str().map(String::from)).collect::<Vec<String>>();
        let mut m = crate::coach::Metrics::new();
        crate::coach::summarize("enemy", &keys(&a["enemies"]), &mut m);
        crate::coach::summarize("ally", &keys(&a["allies"]), &mut m);
        if a["enemyItems"].is_array() {
            let inv: Vec<(String, Vec<i64>)> =
                arr(&a["enemyItems"]).iter().map(|e| (s(&e["champion"]).to_string(), arr(&e["items"]).iter().filter_map(Value::as_i64).collect())).collect();
            crate::coach::live_metrics(&inv, &sd.json["items"], &mut m);
        }
        // the three small stat runes: the first of each row
        let shards: Vec<i64> =
            sd.styles.first().map(|st| st.slots.iter().filter(|(kind, _)| kind == "kStatMod").filter_map(|(_, perks)| perks.first().copied()).collect()).unwrap_or_default();
        Ok(crate::coach::advise(champion, &m, a["variant"].as_str(), &sd.json["items"], &sd.json["perks"], &sd.perk_style, &shards).unwrap_or(Value::Null))
    }

    /// Counter items for the running game: what to buy against the enemy champions and their inventories.
    pub async fn item_advice(&self, a: &Value) -> Res<Value> {
        let champion = s(&a["champion"]);
        let sd = self.sd.load().await?;
        let ids = |v: &Value| arr(v).iter().filter_map(Value::as_i64).collect::<Vec<i64>>();
        let enemies: Vec<crate::counter::Enemy> = arr(&a["enemies"])
            .iter()
            .map(|e| crate::counter::Enemy { champion: s(&e["champion"]).to_string(), key: s(&e["key"]).to_string(), items: ids(&e["items"]), opponent: e["opponent"] == true })
            .collect();
        let lane = match a["lane"].as_str().filter(|l| !l.is_empty()) {
            Some(l) => Some(l.to_string()),
            None => self.provider.tierlist(None).await.ok().and_then(|tl| tl.main_lane(champion).map(String::from)),
        };
        let pool = match &lane {
            Some(lane) => self.provider.build(champion, lane, None).await.map(|b| item_pool(&b.json)).unwrap_or_default(),
            None => HashMap::new(),
        };
        Ok(json!(crate::counter::advise(champion, lane.as_deref().unwrap_or(""), &ids(&a["myItems"]), &enemies, &pool, &sd.json["items"])))
    }

    /// The item build for a champion, lane, inventory and enemy team (itembuild.rs): the one suggestion every page shows.
    pub async fn item_build(&self, a: &Value) -> Res<Value> {
        let sd = self.sd.load().await?;
        let tier = a["tier"].as_str().filter(|t| !t.is_empty());
        let tl = self.provider.tierlist(tier).await?;
        let c = sd.champ_by_key(s(&a["champion"])).ok_or_else(|| Fail::new(format!("Unknown champion \"{}\"", s(&a["champion"]))))?;
        let key = tl.key_of(c.id).unwrap_or(&c.key).to_string();
        let lane = a["lane"].as_str().and_then(norm_lane).or_else(|| tl.main_lane(&key)).unwrap_or("MIDDLE");
        let b = self.provider.build(&key, lane, tier).await?;
        let ids = |v: &Value| arr(v).iter().filter_map(Value::as_i64).collect::<Vec<i64>>();
        let mine = ids(&a["myItems"]);
        let enemies: Vec<crate::counter::Enemy> = arr(&a["enemies"])
            .iter()
            .filter(|e| !s(&e["key"]).is_empty())
            .map(|e| {
                let k = s(&e["key"]);
                let name = Some(s(&e["champion"])).filter(|n| !n.is_empty()).map(String::from).or_else(|| sd.champ_by_key(k).map(|c| c.name.clone())).unwrap_or_else(|| k.to_string());
                crate::counter::Enemy { champion: name, key: k.to_string(), items: ids(&e["items"]), opponent: e["opponent"] == true }
            })
            .collect();
        let items = &sd.json["items"];
        // the opening depends on the lane opponent; once something is bought it no longer matters
        let start = match enemies.iter().find(|e| e.opponent) {
            Some(o) if a["opening"] == true => {
                let raw = self.provider.matchup_games(&key, &o.key, lane).await.unwrap_or(Value::Null);
                let row = b.matchup_json(lane, &o.key);
                start_advice(&key, &o.key, &o.champion, row["gold15"].as_f64(), &b.json["options"]["startItems"], &game_starts(&raw), items)
            }
            _ => Value::Null,
        };
        let mut plan = crate::itembuild::plan(&key, lane, &b.json, Some(ids(&start["items"])), &mine, &enemies, &item_pool(&b.json), items);
        plan["startReason"] = start["reason"].clone();
        plan["champion"] = json!(key);
        plan["lane"] = json!(lane);
        Ok(plan)
    }

    /// One champion against one lane opponent: the matchup numbers, what to add to the build against them,
    /// and how high-elo players built the same matchup.
    pub async fn versus(&self, args: &Value) -> Res<Value> {
        let tier = args["tier"].as_str().filter(|t| !t.is_empty());
        let tl = self.provider.tierlist(tier).await?;
        let sd = self.sd.load().await?;
        let key_of = |name: &str| {
            sd.champ_by_key(name).map(|c| (tl.key_of(c.id).unwrap_or(&c.key).to_string(), c.name.clone())).ok_or_else(|| Fail::new(format!("Unknown champion \"{name}\"")))
        };
        let (key, _) = key_of(s(&args["champion"]))?;
        let (opp, opp_name) = key_of(s(&args["opponent"]))?;
        let lane = args["lane"].as_str().and_then(norm_lane).or_else(|| tl.main_lane(&key)).unwrap_or("MIDDLE");
        let b = self.provider.build(&key, lane, tier).await?;
        let foes = [crate::counter::Enemy { champion: opp_name.clone(), key: opp.clone(), items: vec![], opponent: true }];
        let pool = item_pool(&b.json);
        let items = &sd.json["items"];
        let advice = crate::counter::advise(&key, lane, &[], &foes, &pool, items);
        let raw = self.provider.matchup_games(&key, &opp, lane).await.unwrap_or(Value::Null);
        let row = b.matchup_json(lane, &opp);
        let start = start_advice(&key, &opp, &opp_name, row["gold15"].as_f64(), &b.json["options"]["startItems"], &game_starts(&raw), items);
        // the way to the first item of the build
        let core = &b.json["core"];
        let first = ["3", "2", "4"].iter().find_map(|k| core[*k][0]["itemIds"][0].as_i64()).or_else(|| b.json["options"]["items"]["1"][0]["id"].as_i64());
        let plan = first.map(|t| crate::counter::buy_plan(&key, &[], None, None, t, foes.first(), &pool, b.json["boots"].as_i64(), items)).unwrap_or(Value::Null);
        Ok(
            json!({ "champion": key, "opponent": opp, "lane": lane, "base": b.base_wr(), "matchup": row, "advice": advice, "start": start, "plan": plan, "games": matchup_games(&sd, &raw) }),
        )
    }

    /// The point to take at each level for a max order (`skills`, three ability numbers), from pro games with that order.
    pub async fn skill_path(&self, a: &Value) -> Res<Value> {
        let champion = s(&a["champion"]);
        let lane = norm_lane(s(&a["lane"])).unwrap_or("MIDDLE");
        let order: Vec<i64> = arr(&a["skills"]).iter().filter_map(Value::as_i64).collect();
        if order.len() != 3 {
            return Ok(Value::Null);
        }
        let seqs: Vec<Vec<i64>> = match self.provider.pro_builds(champion, lane).await {
            Ok(raw) => arr(&raw["matches"]).iter().map(|m| arr(&m["details"]["skillLevelUps"]).iter().filter_map(Value::as_i64).collect()).collect(),
            Err(_) => Vec::new(),
        };
        let (levels, games) = skill_levels(&order, &seqs);
        let stats = self
            .provider
            .build(champion, lane, None)
            .await
            .ok()
            .and_then(|b| arr(&b.json["skillOptions"]).iter().find(|o| arr(&o["order"]).iter().filter_map(Value::as_i64).eq(order.iter().copied())).cloned());
        Ok(json!({ "order": order, "levels": levels, "source": if games > 0 { "pros" } else { "derived" }, "games": games, "stats": stats }))
    }

    /// During a game: what to buy now on the way to `target` (the next item of the build path), against the lane opponent.
    pub async fn buy_plan(&self, a: &Value) -> Res<Value> {
        let champion = s(&a["champion"]);
        let Some(target) = a["target"].as_i64() else { return Ok(Value::Null) };
        let sd = self.sd.load().await?;
        let ids = |v: &Value| arr(v).iter().filter_map(Value::as_i64).collect::<Vec<i64>>();
        let lane = match a["lane"].as_str().filter(|l| !l.is_empty()) {
            Some(l) => Some(l.to_string()),
            None => self.provider.tierlist(None).await.ok().and_then(|tl| tl.main_lane(champion).map(String::from)),
        };
        let build = match &lane {
            Some(lane) => self.provider.build(champion, lane, None).await.ok(),
            None => None,
        };
        let pool = build.as_ref().map(|b| item_pool(&b.json)).unwrap_or_default();
        let boots = build.as_ref().and_then(|b| b.json["boots"].as_i64());
        let opp = arr(&a["enemies"]).iter().find(|e| e["opponent"] == true).map(|e| crate::counter::Enemy {
            champion: s(&e["champion"]).to_string(),
            key: s(&e["key"]).to_string(),
            items: ids(&e["items"]),
            opponent: true,
        });
        Ok(crate::counter::buy_plan(champion, &ids(&a["myItems"]), a["gold"].as_f64(), a["laneGold"].as_f64(), target, opp.as_ref(), &pool, boots, &sd.json["items"]))
    }

    pub async fn collection(&self) -> Res<Value> {
        if !self.lcu.connected() {
            return Err(Fail::new("League client is not running. The skin list comes from your own client."));
        }
        let (inv, catalog, skins, sd) = tokio::join!(
            self.lcu.get("/lol-inventory/v2/inventory/CHAMPION_SKIN"),
            self.lcu.get("/lol-store/v1/catalog?inventoryType=%5B%22CHAMPION_SKIN%22%5D"),
            self.sd.skins(),
            self.sd.load()
        );
        let (skins, sd) = (skins?, sd?);
        let inv = inv.and_then(|v| v.as_array().cloned()).ok_or_else(|| Fail::new("The client did not return the skin inventory (are you logged in?)"))?;
        let price: HashMap<i64, i64> =
            catalog.iter().flat_map(arr).filter_map(|c| Some((c["itemId"].as_i64()?, arr(&c["prices"]).iter().find(|p| p["currency"] == "RP")?["cost"].as_i64()?))).collect();
        let mut rows: Vec<Value> = inv
            .iter()
            .filter(|i| i["ownershipType"] == "OWNED" || truthy(&i["owned"]))
            .filter_map(|i| {
                let id = i["itemId"].as_i64()?;
                let sk = &skins[id.to_string()];
                if sk["isBase"] == true {
                    return None;
                }
                let rarity = sk["rarity"].as_str().filter(|r| !r.is_empty());
                let rp = price.get(&id).copied();
                let champ = sd.champ_by_id(sk["champId"].as_i64().unwrap_or(id / 1000));
                Some(json!({ "id": id, "name": sk["name"].as_str().filter(|n| !n.is_empty()).map(String::from).unwrap_or_else(|| format!("Skin {id}")), "champion": champ.map(|c| c.name.as_str()).unwrap_or(""), "championId": champ.map(|c| c.id),
                    "rarity": rarity.unwrap_or("kNoRarity").trim_start_matches('k'), "legacy": truthy(&sk["legacy"]), "tile": sk["tile"], "rp": rp.unwrap_or_else(|| rarity.map(rarity_rp).unwrap_or(0)), "estimated": rp.is_none(), "bought": i["purchaseDate"] }))
            })
            .collect();
        let rp_of = |r: &Value| r["rp"].as_i64().unwrap_or(0);
        // everything in the game that is not owned, and how many skins each champion has
        let owned: HashSet<i64> = rows.iter().filter_map(|r| r["id"].as_i64()).collect();
        let mut per_champ: HashMap<i64, i64> = HashMap::new();
        let mut missing: Vec<Value> = Vec::new();
        for (id, sk) in skins.as_object().into_iter().flatten() {
            let Ok(id) = id.parse::<i64>() else { continue };
            if sk["isBase"] == true || !truthy(&sk["name"]) {
                continue;
            }
            let champ = sd.champ_by_id(sk["champId"].as_i64().unwrap_or(id / 1000));
            let Some(champ) = champ else { continue };
            *per_champ.entry(champ.id).or_default() += 1;
            if !owned.contains(&id) {
                let rarity = sk["rarity"].as_str().filter(|r| !r.is_empty());
                let rp = price.get(&id).copied();
                missing.push(json!({ "id": id, "name": sk["name"], "champion": champ.name, "championId": champ.id, "rarity": rarity.unwrap_or("kNoRarity").trim_start_matches('k'), "legacy": truthy(&sk["legacy"]), "tile": sk["tile"],
                    "rp": rp.unwrap_or_else(|| rarity.map(rarity_rp).unwrap_or(0)), "estimated": rp.is_none(), "inStore": rp.is_some(), "owned": false }));
            }
        }
        missing.sort_by(|x, y| s(&x["champion"]).cmp(s(&y["champion"])).then(rp_of(y).cmp(&rp_of(x))));
        let in_game: i64 = per_champ.values().sum();
        let total: i64 = rows.iter().map(rp_of).sum();
        let rate = self.store.get("chfPer1000Rp").as_f64().unwrap_or(0.0);
        let mut by_champ: Vec<Value> = Vec::new();
        let mut by_rarity: Map<String, Value> = Map::new();
        for r in &rows {
            let e = match by_champ.iter().position(|e| e["champion"] == r["champion"]) {
                Some(i) => &mut by_champ[i],
                None => {
                    by_champ.push(
                        json!({ "champion": r["champion"], "championId": r["championId"], "count": 0, "rp": 0, "of": r["championId"].as_i64().and_then(|id| per_champ.get(&id)) }),
                    );
                    by_champ.last_mut().unwrap()
                }
            };
            e["count"] = json!(e["count"].as_i64().unwrap_or(0) + 1);
            e["rp"] = json!(rp_of(e) + rp_of(r));
            let e = by_rarity.entry(s(&r["rarity"]).to_string()).or_insert_with(|| json!({ "count": 0, "rp": 0 }));
            e["count"] = json!(e["count"].as_i64().unwrap_or(0) + 1);
            e["rp"] = json!(rp_of(e) + rp_of(r));
        }
        rows.sort_by_key(|r| std::cmp::Reverse(rp_of(r)));
        by_champ.sort_by_key(|r| std::cmp::Reverse(rp_of(r)));
        Ok(
            json!({ "count": rows.len(), "totalRp": total, "estimatedCount": rows.iter().filter(|r| r["estimated"] == true).count(), "chf": (total as f64 / 1000.0) * rate, "rate": rate,
            "skins": rows, "missing": missing, "inGame": in_game, "completion": if in_game > 0 { rows.len() as f64 / in_game as f64 } else { 0.0 },
            "byChampion": by_champ, "byRarity": by_rarity, "mock": self.lcu.is_mock() }),
        )
    }

    // ---------- lens: my numbers against the champion's benchmark ----------
    pub async fn lens(&self, args: &Value) -> Res<Value> {
        let a = self.account(&self.riot_id_or_active(args)).await?;
        let puuid = s(&a["puuid"]);
        let pages = args["pages"].as_u64().unwrap_or(4).clamp(1, 10);
        let only = args["champion"].as_str().filter(|c| !c.is_empty());
        let mut rows: Vec<Value> = Vec::new();
        for p in 1..=pages {
            let Ok(r) = self.provider.matches(puuid, p).await else { break };
            let ms = arr(&r["matches"]);
            if ms.is_empty() {
                break;
            }
            for m in ms {
                let ps = arr(&m["participants"]);
                let me = ps.iter().find(|x| x["puuid"] == puuid).or(ps.first()).unwrap_or(&Value::Null);
                let mut row = obj(shape_match_row(m, puuid));
                row.extend(obj(json!({ "details": me["dpmScoreDetails"], "controlWards": me["controlWardsPlaced"], "firstTo2": me["isFirstToHitLevel2"] })));
                rows.push(Value::Object(row));
            }
            if ms.len() < 15 {
                break;
            }
        }
        let ranked: Vec<&Value> = rows.iter().filter(|r| r["remake"] != true && (r["queue"] == 420 || r["queue"] == 440)).collect();
        let mut groups: Vec<(String, String, Vec<&Value>)> = Vec::new();
        for r in &ranked {
            let (champ, lane) = (s(&r["champion"]), s(&r["lane"]));
            if champ.is_empty() || lane.is_empty() {
                continue;
            }
            match groups.iter_mut().find(|g| g.0 == champ && g.1 == lane) {
                Some(g) => g.2.push(r),
                None => groups.push((champ.to_string(), lane.to_string(), vec![r])),
            }
        }
        groups.sort_by_key(|g| std::cmp::Reverse(g.2.len()));
        let mut out: Vec<Value> = Vec::new();
        for (champ, lane, games) in groups.iter().take(6) {
            if only.is_some_and(|c| !c.eq_ignore_ascii_case(champ)) {
                continue;
            }
            let b = self.provider.build(champ, lane, None).await.ok();
            let stat = |k: &str| b.as_ref().and_then(|b| f(&b.json["stats"][k]));
            let diff = |k: &str| b.as_ref().and_then(|b| f(&b.json["diffs"][k]));
            let av = |k: &str| mean(&games.iter().filter_map(|g| f(&g[k])).collect::<Vec<_>>());
            let first_to_2 = mean(&games.iter().filter_map(|g| g["firstTo2"].as_bool().map(|x| if x { 100.0 } else { 0.0 })).collect::<Vec<_>>());
            let metrics: Vec<Value> = [
                metric("CS / min", av("csm"), stat("csPerMin"), true, "", 2, None),
                metric("Damage / min", av("dpm"), stat("dmgPerMin"), true, "", 0, None),
                metric("Gold / min", av("gpm"), stat("goldPerMin"), true, "", 0, None),
                metric("Kill participation", av("kp"), stat("killParticipation").map(|x| x * 100.0), true, "%", 0, Some(100.0)),
                metric("Deaths", av("deaths"), stat("deaths"), false, "", 1, None),
                metric("Kills", av("kills"), stat("kills"), true, "", 1, None),
                metric("Assists", av("assists"), stat("assists"), true, "", 1, None),
                metric("Vision / min", av("vision"), stat("visionPerMin"), true, "", 2, None),
                metric("Solo kills", av("soloKills"), stat("soloKills"), true, "", 2, None),
                metric("Control wards", av("controlWards"), stat("controlWards"), true, "", 2, None),
                metric("CS diff @15", av("cs15"), diff("cs15"), true, "", 1, Some(25.0)),
                metric("Gold diff @15", av("gold15"), diff("gold15"), true, "", 0, Some(1500.0)),
                metric("XP diff @15", av("xp15"), diff("xp15"), true, "", 0, Some(1200.0)),
                metric("First to level 2", first_to_2, diff("firstTo2"), true, "%", 0, Some(100.0)),
            ]
            .into_iter()
            .flatten()
            .collect();
            let wins = games.iter().filter(|g| g["win"] == true).count();
            let mut scored: Vec<(&str, f64)> = metrics.iter().filter_map(|m| Some((s(&m["label"]), m["rel"].as_f64()?))).collect();
            scored.sort_by(|x, y| y.1.total_cmp(&x.1));
            let strengths: Vec<&str> = scored.iter().filter(|m| m.1 > 0.03).take(3).map(|m| m.0).collect();
            let weaknesses: Vec<&str> = scored.iter().rev().filter(|m| m.1 < -0.03).take(3).map(|m| m.0).collect();
            let mut parts: Vec<(String, Vec<f64>)> = Vec::new();
            for g in games {
                for (name, part) in g["details"].as_object().into_iter().flatten() {
                    let score = part["score"].as_f64().unwrap_or(0.0);
                    match parts.iter_mut().find(|p| &p.0 == name) {
                        Some(p) => p.1.push(score),
                        None => parts.push((name.clone(), vec![score])),
                    }
                }
            }
            let score_parts: Map<String, Value> = parts.into_iter().map(|(n, xs)| (n, json!(mean(&xs)))).collect();
            // per game, oldest first: the score, and the stats a training goal can be set on
            let trend: Vec<Value> = games
                .iter()
                .rev()
                .map(|g| json!({ "id": g["id"], "t": g["start"], "score": g["score"], "win": g["win"], "csm": g["csm"], "deaths": g["deaths"], "vision": g["vision"], "kp": g["kp"], "controlWards": g["controlWards"], "cs15": g["cs15"], "gold15": g["gold15"] }))
                .collect();
            out.push(json!({ "champion": champ, "lane": lane, "games": games.len(), "wins": wins, "winrate": wins as f64 / games.len() as f64, "benchWr": b.as_ref().map(|b| b.base_wr()), "score": av("score"),
                "metrics": metrics, "strengths": strengths, "weaknesses": weaknesses, "scoreParts": score_parts, "trend": trend }));
        }
        Ok(json!({ "account": a, "gamesRead": rows.len(), "ranked": ranked.len(), "groups": out, "tier": self.store.tier() }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matchup_history_keeps_the_games_of_one_matchup() {
        let g = |c: &str, o: &str, win: bool, dur: i64| json!({ "champion": c, "opponent": o, "win": win, "remake": dur < 300, "duration": dur });
        let rows = vec![g("Ryze", "Zed", true, 1800), g("Ryze", "Ahri", true, 1800), g("ryze", "zed", false, 1700), g("Ryze", "Zed", false, 200), g("MasterYi", "Zed", true, 1500)];
        let m = own_matchup_games(&rows, "Ryze", "Zed");
        assert_eq!((m["total"].as_i64(), m["wins"].as_i64(), m["read"].as_i64(), m["games"].as_array().unwrap().len()), (Some(2), Some(1), Some(5), 2));
        assert_eq!(own_matchup_games(&rows, "Ryze", "Teemo")["total"], 0);
    }

    #[test]
    fn riot_id_splits_at_the_last_hash() {
        assert_eq!(parse_riot_id("Cyber Wombat#33333"), Some(("Cyber Wombat".into(), "33333".into())));
        assert_eq!(parse_riot_id("a#b#EUW"), Some(("a#b".into(), "EUW".into())));
        assert_eq!(parse_riot_id("#EUW"), None);
        assert_eq!(parse_riot_id("no tag"), None);
    }

    #[test]
    fn match_row_reads_the_players_own_participant() {
        let m = json!({ "platformId": "EUW1", "gameId": 8040221373i64, "queueId": 420, "gameCreation": 1, "gameDuration": 1834, "participants": [
            { "puuid": "other", "championName": "Zed", "win": false },
            { "puuid": "me", "championName": "Ryze", "win": true, "lane": "MIDDLE", "opponentChampionName": "Zed", "kills": 5, "deaths": 7, "assists": 14, "totalMinionsKilled": 250, "neutralMinionsKilled": 35, "dpmScore": 73.82, "itemIds": [3171, 6657], "lp": null } ] });
        let r = shape_match_row(&m, "me");
        assert_eq!(r["id"], "EUW1_8040221373");
        assert_eq!((r["champion"].as_str(), r["win"].as_bool(), r["cs"].as_i64()), (Some("Ryze"), Some(true), Some(285)));
        assert_eq!(r["remake"], false);
        assert_eq!(r["lp"], Value::Null);
        assert_eq!(r["items"], json!([3171, 6657]));
        let short = json!({ "platformId": "EUW1", "gameId": 1, "gameDuration": 190, "participants": [{ "puuid": "me" }] });
        assert_eq!(shape_match_row(&short, "me")["remake"], true);
    }

    #[test]
    fn lens_metric_compares_on_a_fixed_scale_and_flips_for_lower_is_better() {
        let m = metric("CS diff @15", Some(5.0), Some(0.2), true, "", 1, Some(25.0)).unwrap();
        assert!((m["rel"].as_f64().unwrap() - 0.192).abs() < 1e-9, "not relative to a benchmark near zero");
        let deaths = metric("Deaths", Some(7.0), Some(5.0), false, "", 1, None).unwrap();
        assert_eq!(deaths["better"], false);
        assert!(deaths["rel"].as_f64().unwrap() < 0.0);
        assert!(metric("x", None, Some(1.0), true, "", 1, None).is_none());
        assert_eq!(metric("x", Some(1.0), None, true, "", 1, None).unwrap()["rel"], Value::Null);
    }

    #[test]
    fn scout_cache_keeps_a_game_and_prefers_the_full_lookup() {
        let mut c = ScoutCache::default();
        assert!(c.put_quick("Ann#EUW", "Ryze", json!({ "found": true })));
        // on screen at once, but still to be looked up in full
        assert!(c.get("ann#euw", "Ryze", false).unwrap()["quick"] == true && c.get("Ann#EUW", "Ryze", true).is_none());
        c.put_full("Ann#EUW", "Ryze", json!({ "found": true, "tags": [] }));
        assert!(c.get("Ann#EUW", "Ryze", true).unwrap()["quick"].is_null());
        assert!(!c.put_quick("Ann#EUW", "Ryze", json!({ "found": true })), "a quick card never replaces a full one");
        assert!(c.get("Ann#EUW", "Ryze", true).is_some() && c.get("Ann#EUW", "Zed", false).is_none());
        c.clear();
        assert!(c.get("Ann#EUW", "Ryze", false).is_none());
    }

    #[test]
    fn scout_row_reads_form_roles_and_tags() {
        let now = 1_800_000_000_000.0;
        let game = |win: bool, hours_ago: f64, gold15: f64, csm: f64| json!({ "win": win, "remake": false, "start": now - hours_ago * 3_600_000.0, "duration": 1800, "kills": 5, "deaths": 9, "assists": 4, "gold15": gold15, "csm": csm, "vision": 0.3, "gpm": 400, "dpm": 600 });
        let rows: Vec<Value> =
            vec![game(false, 2.0, -600.0, 5.0), game(false, 4.0, -500.0, 5.0), game(false, 6.0, -700.0, 5.2), game(true, 30.0, -300.0, 5.1), game(true, 50.0, -400.0, 5.0)];
        let champs =
            json!([{ "championName": "Talon", "gamesPlayed": 40, "win": 26, "kills": 8, "deaths": 5, "assists": 4 }, { "championName": "Zed", "gamesPlayed": 10, "win": 4 }]);
        let roles = json!([{ "lane": "MIDDLE", "games": 45, "winrate": 60.0 }, { "lane": "TOP", "games": 5, "winrate": 20.0 }]);
        let with = json!([{ "gameName": "Kidda", "tagLine": "EUW", "games": 19, "wins": 11 }]);
        let a = json!({ "solo": { "tier": "GOLD", "division": "II", "lp": 40, "wins": 30, "losses": 20 }, "level": 100 });
        let r = scout_row("X#1", "Talon", "TOP", &a, Some(&champs), Some(&roles), Some(&with), &rows, now);
        let labels: Vec<&str> = r["tags"].as_array().unwrap().iter().map(|t| t["label"].as_str().unwrap()).collect();
        assert_eq!(labels, ["OTP Talon", "Strong on it", "Vulnerable laner", "Bad CSer", "Bad vision", "Dies a lot", "Autofilled?", "Losing streak", "Bad mood"]);
        assert_eq!((r["recent"]["games"].as_u64(), r["recent"]["wins"].as_u64(), r["streak"].as_i64()), (Some(5), Some(2), Some(-3)));
        assert_eq!((r["last12h"]["games"].as_u64(), r["last12h"]["wins"].as_u64()), (Some(3), Some(0)));
        assert_eq!(r["champ"]["share"], 0.8);
        assert_eq!(r["mainRole"], "MIDDLE");
        assert_eq!(r["playedWith"][0]["id"], "kidda#euw");
        // a player DPM knows nothing about gets a card without tags, not a crash
        let empty = scout_row("Y#2", "Ryze", "MIDDLE", &json!({}), None, None, None, &[], now);
        assert_eq!(empty["tags"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn skill_levels_follow_the_pro_games_with_that_max_order_or_the_usual_pattern() {
        let qew = vec![1, 3, 2, 1, 1, 4, 1, 3, 1, 3, 4, 3, 3, 2, 2, 4, 2, 2];
        let qew_odd = vec![3, 1, 2, 1, 1, 4, 1, 3, 1, 3, 4, 3, 3, 2, 2, 4, 2, 2];
        let qwe = vec![1, 2, 3, 1, 1, 4, 1, 2, 1, 2, 4, 2, 2, 3, 3, 4, 3, 3];
        assert_eq!(max_order(&qew), [1, 3, 2]);
        assert_eq!(max_order(&qwe), [1, 2, 3]);
        assert_eq!(max_order(&[1, 3, 2, 1, 1, 4, 1, 3]), [1, 3, 2], "a short game: by points so far");
        let games = vec![qew_odd.clone(), qew.clone(), qwe.clone(), qew.clone(), vec![1, 3], qew[..14].to_vec()];
        assert_eq!(skill_levels(&[1, 3, 2], &games), (qew.clone(), 4), "the most common path of the four Q-E-W games; too short ones are left out");
        assert_eq!(skill_levels(&[1, 2, 3], &games), (qwe, 1));
        // nobody maxes W first: derived
        let (levels, n) = skill_levels(&[2, 1, 3], &games);
        assert_eq!((levels, n), (vec![2, 1, 3, 2, 2, 4, 2, 2, 1, 1, 4, 1, 1, 3, 3, 4, 3, 3], 0));
        // an early ended game is completed to 18 levels with 5/5/5/3 points
        let (levels, _) = skill_levels(&[1, 3, 2], &[qew[..14].to_vec()]);
        assert_eq!(levels, qew);
    }

    #[test]
    fn start_items_follow_the_matchup_games_then_the_defensive_rule_then_the_usual_start() {
        let items = json!({ "1054": { "name": "Doran's Shield" }, "1055": { "name": "Doran's Blade" }, "2003": { "name": "Health Potion" }, "1056": { "name": "Doran's Ring" } });
        let options = json!([{ "ids": [1055, 2003, 3340], "pickrate": 70.0, "winrate": 0.5 }, { "ids": [2003, 1054], "pickrate": 25.0, "winrate": 0.51 }]);
        let shield = (vec![1054, 2003], true);
        let blade = (vec![1055, 2003], false);
        // five games, four with the shield: the games decide
        let a = start_advice("Trundle", "Garen", "Garen", Some(100.0), &options, &[shield.clone(), shield.clone(), blade.clone(), shield.clone(), shield.clone()], &items);
        assert_eq!((a["items"].clone(), a["source"].as_str(), a["pickrate"].as_f64()), (json!([1054, 2003]), Some("games"), Some(25.0)));
        assert_eq!(a["reason"], "4 of 5 high-elo games against Garen started with it (4 won)");
        // too few games: melee into ranged takes the shield
        let b = start_advice("Trundle", "Teemo", "Teemo", Some(-100.0), &options, &[blade.clone()], &items);
        assert_eq!((b["items"].clone(), b["source"].as_str()), (json!([1054, 2003]), Some("rule")));
        assert!(b["reason"].as_str().unwrap().starts_with("Teemo is ranged"));
        // melee into melee, lane lost on average
        let c = start_advice("Trundle", "Garen", "Garen", Some(-400.0), &options, &[], &items);
        assert_eq!(c["reason"], "A hard lane (-400 gold at 15 on average): start defensive");
        // nothing special: the usual start
        let d = start_advice("Trundle", "Garen", "Garen", Some(50.0), &options, &[], &items);
        assert_eq!((d["items"].clone(), d["source"].as_str()), (json!([1055, 2003]), Some("default")));
        // no shield among the champion's starts: no defensive advice
        let ring = json!([{ "ids": [1056, 2003, 2003], "pickrate": 90.0, "winrate": 0.5 }]);
        let e = start_advice("Ryze", "Teemo", "Teemo", Some(-400.0), &ring, &[], &items);
        assert_eq!((e["items"].clone(), e["source"].as_str()), (json!([1056, 2003, 2003]), Some("default")));
        assert!(start_advice("Ryze", "Teemo", "Teemo", None, &json!([]), &[], &items).is_null());
    }

    #[test]
    fn spectator_hosts_and_regions() {
        assert_eq!(spectator_host("EUW1").as_deref(), Some("spectator.euw1.lol.pvp.net:8080"));
        assert_eq!(spectator_host("XX"), None);
        assert_eq!((region("EUW1"), region("EUN1"), region("KR")), ("EUW", "EUNE", "KR"));
    }
}
