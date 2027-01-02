//! Player search, the solo queue ladder, another player's live game, and two meta views (patch movers, duos),
//! reduced from DPM's answers. Pure functions: the calls themselves are in provider.rs and services.rs.

use serde_json::{json, Value};

use crate::bridge::ApiError;
use crate::provider::TierList;
use crate::util::truthy;

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

/// Tags tried when a name is typed without one, after the user's own.
const COMMON_TAGS: [&str; 4] = ["EUW", "EUNE", "NA1", "KR1"];

/// The Riot IDs to try for what was typed. "name#tag" is one lookup; a bare name is tried with the tags of the
/// user's own accounts and the usual server tags (DPM only finds exact Riot IDs, there is no search by part of a name).
pub fn search_candidates(query: &str, own_tags: &[String]) -> Vec<(String, String)> {
    let q = query.trim();
    let (name, tag) = match q.rfind('#') {
        Some(i) => (q[..i].trim(), q[i + 1..].trim()),
        None => (q, ""),
    };
    if !(2..=38).contains(&name.chars().count()) {
        return Vec::new();
    }
    if !tag.is_empty() {
        return if tag.chars().count() <= 5 { vec![(name.to_string(), tag.to_string())] } else { Vec::new() };
    }
    let mut tags: Vec<&str> = Vec::new();
    for t in own_tags.iter().map(String::as_str).chain(COMMON_TAGS) {
        if !t.is_empty() && t.chars().count() <= 5 && !tags.iter().any(|x| x.eq_ignore_ascii_case(t)) {
            tags.push(t);
        }
    }
    tags.into_iter().take(5).map(|t| (name.to_string(), t.to_string())).collect()
}

/// One page of the solo queue ladder: 50 players with rank, record, role and most played champions.
/// DPM's "isLive" is left out: on the ladder it is false for everyone, also for players who are in a game.
pub fn ladder(raw: &Value, page: u64) -> Value {
    let players: Vec<Value> = arr(&raw["players"])
        .iter()
        .map(|p| {
            let r = &p["rank"];
            json!({
                "position": p["leaderboardPosition"], "riotId": format!("{}#{}", s(&p["gameName"]), s(&p["tagLine"])), "name": p["gameName"], "tag": p["tagLine"],
                "proName": p["displayName"], "team": p["team"], "pro": p["role"] == "PRO", "streamer": p["role"] == "STREAMER", "platform": p["platform"], "icon": p["profileIcon"],
                "lane": p["lane"]["value"], "champions": arr(&p["championIds"]).iter().take(4).collect::<Vec<_>>(),
                "tier": r["tier"], "lp": r["leaguePoints"], "wins": r["wins"], "losses": r["losses"], "kda": p["kda"],
            })
        })
        .collect();
    json!({ "page": page, "total": raw["total"], "challengerFrom": raw["challengerCutoff"], "grandmasterFrom": raw["grandmasterCutoff"], "players": players })
}

/// DPM's own tags on a live-game player. DPM does not publish their rules (in one real game seven of ten players
/// were "Vulnerable"), so they are shown in the neutral tone and the hint only gives the value DPM sent.
fn dpm_tag(tag: &str, value: &Value) -> (String, &'static str, String) {
    let label = match tag {
        "MAIN" => "Main pick",
        "COMFORTPICK" => "Comfort pick",
        "OFFPICK" => "Off pick",
        "SOLOKILLER" => "Solo killer",
        "FARMDIFF" => "Out-farms the lane",
        "RADAR" => "Wards a lot",
        "DARKMAP" => "Few wards",
        "FIRSTBLOODER" => "Takes first blood",
        "ONFIRE" => "On fire",
        "TILTED" => "Tilted",
        "VULNERABLE" => "Vulnerable",
        "STRUGGLING" => "Struggling",
        _ => "",
    };
    let tone = "info";
    let label = if label.is_empty() { format!("{}{}", &tag[..1.min(tag.len())], tag.get(1..).unwrap_or("").to_lowercase()) } else { label.to_string() };
    let v = value.as_f64().map(|x| if x.fract() == 0.0 { format!("{x:.0}") } else { format!("{x:.1}") }).unwrap_or_else(|| "none".into());
    (label, tone, format!("DPM's own tag ({tag}), value {v}. DPM does not publish the rule behind it"))
}

/// The card of one player in a live game, in the shape of a Scout card, from what DPM sends along with the game:
/// rank, record on the played champion, roles, the last 30 games and DPM's tags. No further lookups needed.
fn live_card(p: &Value, key: &str, lane: &str, champ_key: &dyn Fn(i64) -> Option<(String, String)>, now_ms: f64) -> Value {
    let solo = arr(&p["ranks"]).iter().find(|r| r["queue"] == "RANKED_SOLO_5x5");
    let roles = arr(&p["roleStats"]);
    let role_games = |r: &Value| r["games"].as_f64().unwrap_or(0.0);
    let role_total: f64 = roles.iter().map(role_games).sum();
    let main_role = roles.iter().max_by(|x, y| role_games(x).total_cmp(&role_games(y)));
    let main_share = main_role.map(|r| if role_total > 0.0 { role_games(r) / role_total } else { 0.0 }).unwrap_or(0.0);

    let cs = &p["championStats"];
    let (cg, cw) = (cs["games"].as_f64().unwrap_or(0.0), cs["wins"].as_f64().unwrap_or(0.0));
    let share = if role_total > 0.0 { (cg / role_total).min(1.0) } else { 0.0 };

    let mut recent: Vec<&Value> = arr(&p["recentGames"]).iter().collect();
    recent.sort_by(|a, b| b["gameCreation"].as_f64().unwrap_or(0.0).total_cmp(&a["gameCreation"].as_f64().unwrap_or(0.0)));
    let n = recent.len();
    let wins = recent.iter().filter(|g| g["win"] == true).count();
    let avg = |k: &str| (n > 0).then(|| recent.iter().filter_map(|g| g[k].as_f64()).sum::<f64>() / n as f64);
    let last12: Vec<&&Value> = recent.iter().filter(|g| now_ms - g["gameCreation"].as_f64().unwrap_or(0.0) < 12.0 * 3_600_000.0).collect();
    let wins12 = last12.iter().filter(|g| g["win"] == true).count();
    let mut streak = 0i64;
    for g in &recent {
        let w = g["win"] == true;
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
    let otp = share >= 0.5 && cg >= 20.0;
    if otp {
        tag(format!("OTP {key}"), "good", format!("{:.0}% of {:.0} games this season on it", share * 100.0, role_total));
    }
    if !key.is_empty() && role_total >= 10.0 {
        if cg >= 15.0 && cw / cg >= 0.58 {
            tag("Strong on it".into(), "good", format!("{:.0}% won in {:.0} games on this champion", cw / cg * 100.0, cg));
        } else if cg >= 15.0 && cw / cg <= 0.42 {
            tag("Weak on it".into(), "bad", format!("{:.0}% won in {:.0} games on this champion", cw / cg * 100.0, cg));
        } else if cg < 5.0 {
            tag("New on it".into(), "bad", format!("{cg:.0} games on this champion this season"));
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
    for t in arr(&p["tags"]) {
        let name = s(&t["tag"]);
        // already said by a tag with its numbers above
        if name.is_empty() || (name == "MAIN" && otp) || (name == "ONFIRE" && streak >= 3) || (name == "TILTED" && streak <= -3) {
            continue;
        }
        let (label, tone, why) = dpm_tag(name, &t["value"]);
        tag(label, tone, why);
    }

    let top: Vec<Value> = arr(&p["recentChampionsStats"])
        .iter()
        .take(3)
        .filter_map(|c| Some(json!({ "champion": champ_key(c["championId"].as_i64()?)?.0, "games": c["games"], "wins": c["wins"] })))
        .collect();
    json!({
        "riotId": p["riotId"], "found": true, "level": Value::Null, "games": role_total,
        "solo": solo.map(|r| json!({ "tier": r["tier"], "division": r["rank"], "lp": r["leaguePoints"], "wins": r["wins"], "losses": r["losses"] })),
        "champ": (cg > 0.0).then(|| json!({ "champion": key, "games": cg, "wins": cw, "share": share, "kills": cs["kills"], "deaths": cs["deaths"], "assists": cs["assists"] })),
        "top": top, "roles": roles, "mainRole": main_role.map(|r| r["lane"].clone()), "mainShare": main_share,
        "recent": { "games": n, "wins": wins, "kills": avg("kills"), "deaths": avg("deaths"), "assists": avg("assists"), "score": avg("dpmScore") },
        "last12h": { "games": last12.len(), "wins": wins12 }, "streak": streak, "playedWith": [], "tags": tags,
    })
}

/// A running game as DPM reports it, for the Scout page: ten players, the looked-up player's team first ("ally").
pub fn live_game(raw: &Value, target_puuid: &str, champ_key: &dyn Fn(i64) -> Option<(String, String)>, now_ms: f64) -> Value {
    let ps = arr(&raw["participants"]);
    let target_team = ps.iter().find(|p| p["puuid"] == target_puuid).map(|p| p["teamId"].clone()).unwrap_or(json!(100));
    let players: Vec<Value> = ps
        .iter()
        .map(|p| {
            let (key, name) = p["championId"].as_i64().and_then(champ_key).unwrap_or_default();
            let lane = s(&p["lane"]);
            let is_target = p["puuid"] == target_puuid;
            json!({
                "side": if p["teamId"] == target_team { "ally" } else { "enemy" }, "riotId": p["riotId"], "name": p["gameName"],
                "key": (!key.is_empty()).then_some(key.as_str()), "champion": (!name.is_empty()).then_some(name.as_str()), "lane": (!lane.is_empty()).then_some(lane),
                "party": p["premade"], "isTarget": is_target, "bot": truthy(&p["bot"]), "proName": p["displayName"], "team": p["team"],
                "spells": [p["spell1Id"], p["spell2Id"]], "keystone": p["perks"]["perkIds"][0],
                "card": live_card(p, &key, lane, champ_key, now_ms),
            })
        })
        .collect();
    json!({ "live": true, "queue": raw["gameQueueConfigId"], "start": raw["gameStartTime"], "players": players })
}

/// The patches to try as "the one before": 16.24 → 16.23; the first patch of a year looks at the end of the year before.
pub fn previous_patches(patch: &str) -> Vec<String> {
    let mut parts = patch.split('.');
    let (Some(major), Some(minor)) = (parts.next().and_then(|x| x.parse::<u32>().ok()), parts.next().and_then(|x| x.parse::<u32>().ok())) else { return Vec::new() };
    if minor > 1 {
        vec![format!("{major}.{}", minor - 1)]
    } else if major > 1 {
        [24, 25, 23].iter().map(|m| format!("{}.{m}", major - 1)).collect()
    } else {
        Vec::new()
    }
}

/// Who gained and lost the most win rate and play since the patch before. Only picks played enough in both patches.
pub fn movers(cur: &TierList, prev: &TierList, lane: Option<&str>) -> Value {
    let mut rows: Vec<(f64, f64, Value)> = cur
        .rows
        .iter()
        .filter(|r| r.lane_share >= 8.0 && r.pickrate >= 0.5 && lane.map(|l| r.lane == l).unwrap_or(true))
        .filter_map(|r| {
            let was = prev.get(&r.key, &r.lane).filter(|p| p.pickrate >= 0.3)?;
            let (now, before) = (r.winrate?, was.winrate?);
            let (dw, dp) = ((now - before) * 100.0, r.pickrate - was.pickrate);
            Some((dw, dp, json!({ "key": r.key, "id": r.id, "lane": r.lane, "winrate": now, "was": before, "delta": dw, "pick": r.pickrate, "pickWas": was.pickrate, "pickDelta": dp, "games": r.games, "tier": r.tier })))
        })
        .collect();
    let take = |rows: &[(f64, f64, Value)], n: usize| rows.iter().take(n).map(|r| r.2.clone()).collect::<Vec<_>>();
    rows.sort_by(|a, b| b.0.total_cmp(&a.0));
    let gains = take(&rows.iter().filter(|r| r.0 > 0.0).cloned().collect::<Vec<_>>(), 10);
    rows.reverse();
    let losses = take(&rows.iter().filter(|r| r.0 < 0.0).cloned().collect::<Vec<_>>(), 10);
    rows.sort_by(|a, b| b.1.total_cmp(&a.1));
    let more_played = take(&rows.iter().filter(|r| r.1 > 0.0).cloned().collect::<Vec<_>>(), 8);
    rows.reverse();
    let less_played = take(&rows.iter().filter(|r| r.1 < 0.0).cloned().collect::<Vec<_>>(), 8);
    json!({ "patch": cur.patch, "before": prev.patch, "compared": rows.len(), "gains": gains, "losses": losses, "morePlayed": more_played, "lessPlayed": less_played })
}

/// DPM's duo list is over a megabyte with thousands of pairs played a handful of times: keep the 1500 most played.
pub fn reduce_duos(body: &str) -> Result<Value, ApiError> {
    let raw: Value = serde_json::from_str(body).map_err(|e| ApiError { status: 200, message: format!("DPM duo list: unreadable answer ({e})") })?;
    let mut rows: Vec<&Value> = arr(&raw["duos"]).iter().collect();
    rows.sort_by(|a, b| b["count"].as_f64().unwrap_or(0.0).total_cmp(&a["count"].as_f64().unwrap_or(0.0)));
    let duos: Vec<Value> = rows
        .iter()
        .take(1500)
        .map(|d| json!({ "a": d["champion1Name"], "aId": d["champion1Id"], "b": d["champion2Name"], "bId": d["champion2Id"], "games": d["count"], "winrate": d["winrate"].as_f64().map(|w| w / 100.0), "pick": d["pickrate"] }))
        .collect();
    Ok(json!({ "pairs": arr(&raw["duos"]).len(), "duos": duos }))
}

/// The duo view: with a champion, its partners by win rate; without, the best and the most played pairs.
/// "Best" only counts pairs among the 300 most played, so a pair seen a few dozen times cannot top the list.
pub fn duo_view(reduced: &Value, champion: Option<&str>) -> Value {
    let duos = arr(&reduced["duos"]);
    let games = |d: &Value| d["games"].as_f64().unwrap_or(0.0);
    let wr = |d: &Value| d["winrate"].as_f64().unwrap_or(0.0);
    let by_wr = |mut v: Vec<&Value>, n: usize| {
        v.sort_by(|a, b| wr(b).total_cmp(&wr(a)));
        v.into_iter().take(n).cloned().collect::<Vec<_>>()
    };
    if let Some(c) = champion.filter(|c| !c.is_empty()) {
        let with: Vec<&Value> = duos.iter().filter(|d| (s(&d["a"]).eq_ignore_ascii_case(c) || s(&d["b"]).eq_ignore_ascii_case(c)) && games(d) >= 100.0).collect();
        return json!({ "champion": c, "pairs": reduced["pairs"], "partners": by_wr(with, 30) });
    }
    let floor = duos.get(299.min(duos.len().saturating_sub(1))).map(games).unwrap_or(0.0);
    let solid: Vec<&Value> = duos.iter().filter(|d| games(d) >= floor).collect();
    json!({ "pairs": reduced["pairs"], "minGames": floor, "best": by_wr(solid, 25), "popular": duos.iter().take(25).collect::<Vec<_>>() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_typed_name_becomes_the_riot_ids_to_try() {
        let own = vec!["OGG".to_string(), "euw".to_string()];
        assert_eq!(search_candidates("  TwTv LaMzes # LIVE ", &own), vec![("TwTv LaMzes".to_string(), "LIVE".to_string())]);
        let bare: Vec<String> = search_candidates("Faker", &own).into_iter().map(|(n, t)| format!("{n}#{t}")).collect();
        assert_eq!(bare, ["Faker#OGG", "Faker#euw", "Faker#EUNE", "Faker#NA1", "Faker#KR1"]);
        // too short, a tag longer than Riot allows, and a name ending in '#': the last is a bare name
        assert!(search_candidates("a", &own).is_empty());
        assert!(search_candidates("name#toolong", &own).is_empty());
        assert_eq!(search_candidates("name#", &[]).len(), 4);
    }

    #[test]
    fn a_ladder_page_keeps_rank_record_role_and_live_state() {
        let raw = json!({ "total": 1000, "challengerCutoff": 2502, "grandmasterCutoff": 1887, "players": [{
            "rank": { "rank": "I", "tier": "CHALLENGER", "leaguePoints": 4390, "wins": 1405, "losses": 1202 }, "gameName": "doggokule", "tagLine": "000", "displayName": "Vladi", "profileIcon": 29,
            "team": "FNC", "role": "PRO", "platform": "EUW1", "lane": { "value": "MIDDLE", "percentage": 72 }, "championIds": [13, 126, 69, 268, 1], "kda": 2.73, "isLive": true, "leaderboardPosition": 1 }] });
        let l = ladder(&raw, 1);
        let p = &l["players"][0];
        assert_eq!((l["challengerFrom"].as_i64(), l["grandmasterFrom"].as_i64(), l["total"].as_i64()), (Some(2502), Some(1887), Some(1000)));
        assert_eq!(
            (p["riotId"].as_str(), p["proName"].as_str(), p["pro"].as_bool(), p["streamer"].as_bool(), p["lane"].as_str(), p["lp"].as_i64()),
            (Some("doggokule#000"), Some("Vladi"), Some(true), Some(false), Some("MIDDLE"), Some(4390))
        );
        assert!(p.get("isLive").is_none());
        assert_eq!(p["champions"], json!([13, 126, 69, 268]));
    }

    fn champs(id: i64) -> Option<(String, String)> {
        match id {
            164 => Some(("Camille".into(), "Camille".into())),
            64 => Some(("LeeSin".into(), "Lee Sin".into())),
            _ => None,
        }
    }

    #[test]
    fn a_live_game_becomes_scout_cards_without_further_lookups() {
        let now = 1_798_138_832_353.0;
        let game = |win: bool, ago_h: f64| json!({ "win": win, "lane": "TOP", "championId": 164, "kills": 4, "deaths": 2, "assists": 6, "dpmScore": 60.0, "gameCreation": now - ago_h * 3_600_000.0 });
        let raw = json!({ "gameQueueConfigId": 420, "gameStartTime": now, "participants": [
            { "puuid": "A", "teamId": 200, "championId": 164, "riotId": "tony#lol", "gameName": "tony", "lane": "TOP", "bot": false, "spell1Id": 12, "spell2Id": 4, "perks": { "perkIds": [8437] }, "premade": null,
              "ranks": [{ "queue": "RANKED_SOLO_5x5", "tier": "CHALLENGER", "rank": "I", "leaguePoints": 2890, "wins": 482, "losses": 325 }],
              "championStats": { "wins": 428, "games": 715, "kills": 5.9, "deaths": 4.1, "assists": 5.8 },
              "roleStats": [{ "lane": "TOP", "games": 769, "winrate": 59.5 }, { "lane": "MIDDLE", "games": 20, "winrate": 80 }],
              "recentGames": [game(false, 30.0), game(true, 1.0), game(true, 2.0), game(true, 3.0)], "recentChampionsStats": [{ "championId": 164, "wins": 26, "games": 47 }, { "championId": 9999, "wins": 1, "games": 1 }],
              "tags": [{ "tag": "MAIN", "value": 715 }, { "tag": "SOLOKILLER", "value": 2.1 }, { "tag": "ONFIRE", "value": 6 }] },
            { "puuid": "B", "teamId": 100, "championId": 64, "riotId": "lee#EUW", "gameName": "lee", "lane": "JUNGLE", "bot": false, "ranks": [], "championStats": { "wins": 1, "games": 2 },
              "roleStats": [{ "lane": "UTILITY", "games": 40, "winrate": 50 }, { "lane": "JUNGLE", "games": 4, "winrate": 25 }], "recentGames": [], "recentChampionsStats": [], "tags": [{ "tag": "NEWTHING", "value": null }] },
        ] });
        let g = live_game(&raw, "A", &champs, now);
        let (a, b) = (&g["players"][0], &g["players"][1]);
        assert_eq!(
            (a["side"].as_str(), a["isTarget"].as_bool(), a["key"].as_str(), b["side"].as_str(), b["champion"].as_str()),
            (Some("ally"), Some(true), Some("Camille"), Some("enemy"), Some("Lee Sin"))
        );
        let c = &a["card"];
        assert_eq!(
            (
                c["solo"]["tier"].as_str(),
                c["solo"]["lp"].as_i64(),
                c["champ"]["games"].as_f64(),
                c["recent"]["games"].as_i64(),
                c["recent"]["wins"].as_i64(),
                c["last12h"]["games"].as_i64(),
                c["streak"].as_i64()
            ),
            (Some("CHALLENGER"), Some(2890), Some(715.0), Some(4), Some(3), Some(3), Some(3))
        );
        assert_eq!(c["top"], json!([{ "champion": "Camille", "games": 47, "wins": 26 }]));
        let labels: Vec<&str> = c["tags"].as_array().unwrap().iter().map(|t| t["label"].as_str().unwrap()).collect();
        // DPM's MAIN and ONFIRE are left out where our own tag already says it with numbers
        assert_eq!(labels, ["OTP Camille", "Strong on it", "Win streak", "Solo killer"]);
        assert!(c["tags"][3]["why"].as_str().unwrap().contains("value 2.1"));
        assert_eq!((c["tags"][0]["tone"].as_str(), c["tags"][3]["tone"].as_str()), (Some("good"), Some("info")));
        let lb: Vec<&str> = b["card"]["tags"].as_array().unwrap().iter().map(|t| t["label"].as_str().unwrap()).collect();
        assert_eq!(lb, ["New on it", "Autofilled?", "Newthing"]);
        assert!(b["card"]["solo"].is_null());
    }

    #[test]
    fn the_patch_before_and_the_movers_between_two_patches() {
        assert_eq!(previous_patches("16.24"), ["16.23"]);
        assert_eq!(previous_patches("17.1"), ["16.24", "16.25", "16.23"]);
        assert!(previous_patches("nonsense").is_empty());
        let row = |k: &str, wr: f64, pick: f64| json!({ "championName": k, "championId": 1, "lane": "MIDDLE", "winrate": wr, "pickrate": pick, "banrate": 1.0, "count": 1000, "tierScore": 40.0, "lanesPickrate": { "MIDDLE": 90.0 } });
        let cur = TierList::from_raw(
            "emerald_plus",
            "16.24",
            &json!({ "total": 1, "champions": [row("Ryze", 52.4, 3.0), row("Nilah", 48.0, 1.0), row("Ahri", 50.0, 6.0), row("Rare", 60.0, 0.2), row("Fresh", 55.0, 2.0)] }),
        );
        let prev = TierList::from_raw(
            "emerald_plus",
            "16.23",
            &json!({ "total": 1, "champions": [row("Ryze", 50.0, 2.0), row("Nilah", 49.7, 1.5), row("Ahri", 50.0, 6.0), row("Rare", 50.0, 0.2)] }),
        );
        let m = movers(&cur, &prev, Some("MIDDLE"));
        assert_eq!((m["patch"].as_str(), m["before"].as_str(), m["compared"].as_i64()), (Some("16.24"), Some("16.23"), Some(3)));
        assert_eq!((m["gains"].as_array().unwrap().len(), m["gains"][0]["key"].as_str(), m["losses"][0]["key"].as_str()), (1, Some("Ryze"), Some("Nilah")));
        assert!((m["gains"][0]["delta"].as_f64().unwrap() - 2.4).abs() < 1e-6);
        assert_eq!((m["morePlayed"][0]["key"].as_str(), m["lessPlayed"][0]["key"].as_str()), (Some("Ryze"), Some("Nilah")));
        assert_eq!(movers(&cur, &prev, Some("TOP"))["compared"], 0);
    }

    #[test]
    fn duos_are_cut_to_the_played_ones_and_ranked() {
        let d =
            |a: &str, b: &str, n: i64, wr: f64| json!({ "champion1Name": a, "champion1Id": 1, "champion2Name": b, "champion2Id": 2, "count": n, "winrate": wr, "pickrate": 0.1 });
        let body =
            json!({ "total": 9, "duos": [d("MasterYi", "Zoe", 13, 92.3), d("KogMaw", "Braum", 2664, 57.8), d("Yunara", "Lulu", 102847, 50.6), d("KogMaw", "Lulu", 9000, 55.0)] })
                .to_string();
        let r = reduce_duos(&body).unwrap();
        assert_eq!((r["pairs"].as_i64(), r["duos"][0]["a"].as_str(), r["duos"][0]["winrate"].as_f64()), (Some(4), Some("Yunara"), Some(0.506)));
        let v = duo_view(&r, None);
        assert_eq!((v["popular"][0]["b"].as_str(), v["best"][0]["a"].as_str()), (Some("Lulu"), Some("MasterYi")));
        let k = duo_view(&r, Some("kogmaw"));
        assert_eq!(k["partners"].as_array().unwrap().iter().map(|x| x["b"].as_str().unwrap()).collect::<Vec<_>>(), ["Braum", "Lulu"]);
        assert!(reduce_duos("<html>").is_err());
    }
}
