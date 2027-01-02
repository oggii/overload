//! Draft model: pure functions, no I/O. Everything works in log-odds so champion strength, counters and
//! synergies add up; the result is an ESTIMATE from public win rates, not a trained model.

use std::collections::{HashMap, HashSet};

use serde::Serialize;
use serde_json::{json, Value};

pub type Lane = &'static str;
pub const LANES: [Lane; 5] = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

/// Client positions ("middle", "utility") and stat lanes ("MIDDLE") to one spelling.
pub fn norm_lane(p: &str) -> Option<Lane> {
    match p.to_lowercase().as_str() {
        "top" => Some("TOP"),
        "jungle" => Some("JUNGLE"),
        "middle" | "mid" => Some("MIDDLE"),
        "bottom" | "adc" | "bot" => Some("BOTTOM"),
        "utility" | "support" | "supp" => Some("UTILITY"),
        _ => None,
    }
}

pub fn logit(p: f64) -> f64 {
    let q = p.clamp(0.02, 0.98);
    (q / (1.0 - q)).ln()
}
pub fn sigmoid(x: f64) -> f64 {
    1.0 / (1.0 + (-x).exp())
}
/// Pull a noisy effect toward zero when the sample is small: n games against a prior worth k games.
pub fn shrink(effect: f64, n: f64, k: f64) -> f64 {
    if n > 0.0 {
        effect * (n / (n + k))
    } else {
        0.0
    }
}

const K_COUNTER: f64 = 250.0;
const K_SYNERGY: f64 = 400.0;
const K_PERSONAL: f64 = 20.0;

/// How much a cross-map pair matters compared with the direct lane opponent.
pub fn pair_weight(a: Option<&str>, b: Option<&str>) -> f64 {
    let (Some(a), Some(b)) = (a, b) else { return 0.4 };
    if a == b {
        return 1.0;
    }
    let bot = |l: &str| l == "BOTTOM" || l == "UTILITY";
    if bot(a) && bot(b) {
        return 0.7;
    }
    if a == "JUNGLE" || b == "JUNGLE" {
        return 0.5;
    }
    0.35
}

/// One row of a champion's matchup table: win rate (0..1) over n games, plus lane diffs at 15 where known.
#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct Row {
    pub wr: f64,
    pub n: f64,
    pub cs15: Option<f64>,
    pub gold15: Option<f64>,
    pub xp15: Option<f64>,
}
impl Row {
    pub fn new(wr: f64, n: f64) -> Self {
        Self { wr, n, ..Default::default() }
    }
}
/// lane → champion key → row
pub type Table = HashMap<String, HashMap<String, Row>>;

/// The part of a champion's build data the model needs.
#[derive(Debug, Clone, Default)]
pub struct Matchups {
    pub base_wr: f64,
    pub enemy: Table,
    pub ally: Table,
    pub games: Option<f64>,
}

pub type LanePick = HashMap<String, f64>;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LaneGuess {
    pub lane: Option<Lane>,
    pub guessed: bool,
}

/// Put champions on lanes by where they are actually played (highest joint pick rate over all orders).
/// `champs`: (key, lane already set by the client). Returns one entry per champion, in the same order.
pub fn assign_lanes<'a>(champs: &[(&str, Option<Lane>)], lane_pick: impl Fn(&str) -> Option<&'a LanePick>) -> Vec<LaneGuess> {
    let free: Vec<&str> = champs.iter().filter(|c| c.1.is_none()).map(|c| c.0).collect();
    if free.is_empty() {
        return champs.iter().map(|c| LaneGuess { lane: c.1, guessed: false }).collect();
    }
    let open: Vec<Lane> = LANES.iter().copied().filter(|l| !champs.iter().any(|c| c.1 == Some(*l))).collect();
    let k = free.len().min(open.len());
    let picks: Vec<Option<&LanePick>> = free.iter().map(|key| lane_pick(key)).collect();

    fn permute(open: &[Lane], k: usize, used: &mut Vec<bool>, cur: &mut Vec<Lane>, picks: &[Option<&LanePick>], best: &mut Option<Vec<Lane>>, best_score: &mut f64) {
        if cur.len() == k {
            let s: f64 = cur.iter().enumerate().map(|(i, lane)| picks[i].and_then(|p| p.get(*lane)).copied().unwrap_or(0.0).max(0.05).ln()).sum();
            if s > *best_score {
                *best_score = s;
                *best = Some(cur.clone());
            }
            return;
        }
        for i in 0..open.len() {
            if used[i] {
                continue;
            }
            used[i] = true;
            cur.push(open[i]);
            permute(open, k, used, cur, picks, best, best_score);
            cur.pop();
            used[i] = false;
        }
    }
    let mut best = None;
    let mut best_score = f64::NEG_INFINITY;
    permute(&open, k, &mut vec![false; open.len()], &mut Vec::new(), &picks, &mut best, &mut best_score);

    let mut fi = 0;
    champs
        .iter()
        .map(|c| match c.1 {
            Some(l) => LaneGuess { lane: Some(l), guessed: false },
            None => {
                let lane = best.as_ref().and_then(|b| b.get(fi)).copied();
                fi += 1;
                LaneGuess { lane, guessed: true }
            }
        })
        .collect()
}

#[derive(Debug, Clone, Copy)]
pub struct Effect {
    pub effect: f64,
    pub wr: Option<f64>,
    pub n: f64,
}
const NO_EFFECT: Effect = Effect { effect: 0.0, wr: None, n: 0.0 };

fn table_effect(table: &Table, base_wr: f64, key: &str, lane: Option<&str>, k: f64) -> Effect {
    match lane.and_then(|l| table.get(l)).and_then(|t| t.get(key)) {
        Some(row) if row.n > 0.0 => Effect { effect: shrink(logit(row.wr) - logit(base_wr), row.n, k), wr: Some(row.wr), n: row.n },
        _ => NO_EFFECT,
    }
}
/// Log-odds effect of an enemy on a champion, from that champion's own matchup table.
pub fn counter_effect(build: &Matchups, key: &str, lane: Option<&str>) -> Effect {
    table_effect(&build.enemy, build.base_wr, key, lane, K_COUNTER)
}
pub fn synergy_effect(build: &Matchups, key: &str, lane: Option<&str>) -> Effect {
    table_effect(&build.ally, build.base_wr, key, lane, K_SYNERGY)
}

/// One champion on a team. `build` is optional: a counter pair is read from whichever side has data.
#[derive(Debug, Clone)]
pub struct Member<'a> {
    pub key: &'a str,
    pub lane: Option<Lane>,
    pub wr: Option<f64>,
    pub build: Option<&'a Matchups>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pair {
    pub a: String,
    pub e: String,
    pub lane_a: Option<Lane>,
    pub lane_e: Option<Lane>,
    pub effect: f64,
    pub wr: Option<f64>,
    pub n: f64,
}
#[derive(Debug, Clone, Copy, Serialize)]
pub struct TeamParts {
    pub meta: f64,
    pub counter: f64,
    pub synergy: f64,
}
#[derive(Debug, Clone, Serialize)]
pub struct TeamWp {
    /// Shown value, kept inside 20..80 %: a draft never decides a game.
    pub p: f64,
    pub raw: f64,
    pub parts: TeamParts,
    pub pairs: Vec<Pair>,
}

fn avg(v: &[f64]) -> f64 {
    v.iter().sum::<f64>() / v.len() as f64
}

/// Win probability of `my` vs `enemy`.
pub fn team_win_probability(my: &[Member], enemy: &[Member]) -> TeamWp {
    let mut meta = 0.0;
    let mut counter = 0.0;
    let mut synergy = 0.0;
    let mut pairs = Vec::new();
    for a in my {
        meta += logit(a.wr.unwrap_or(0.5));
    }
    for e in enemy {
        meta -= logit(e.wr.unwrap_or(0.5));
    }
    for a in my {
        for e in enemy {
            let w = pair_weight(a.lane, e.lane);
            let from_a = a.build.map(|b| counter_effect(b, e.key, e.lane));
            let from_e = e.build.map(|b| counter_effect(b, a.key, a.lane));
            let mut vals = Vec::new();
            if let Some(x) = from_a.filter(|x| x.n > 0.0) {
                vals.push(x.effect);
            }
            if let Some(x) = from_e.filter(|x| x.n > 0.0) {
                vals.push(-x.effect);
            }
            if vals.is_empty() {
                continue;
            }
            let eff = w * avg(&vals);
            counter += eff;
            let wr = from_a.and_then(|x| x.wr).or_else(|| from_e.and_then(|x| x.wr).map(|w| 1.0 - w));
            let n = from_a.map(|x| x.n).filter(|n| *n > 0.0).or_else(|| from_e.map(|x| x.n)).unwrap_or(0.0);
            pairs.push(Pair { a: a.key.to_string(), e: e.key.to_string(), lane_a: a.lane, lane_e: e.lane, effect: eff, wr, n });
        }
    }
    let mut side = |team: &[Member], sign: f64| {
        for i in 0..team.len() {
            for j in (i + 1)..team.len() {
                let (x, y) = (&team[i], &team[j]);
                let mut vals = Vec::new();
                if let Some(s) = x.build.map(|b| synergy_effect(b, y.key, y.lane)).filter(|s| s.n > 0.0) {
                    vals.push(s.effect);
                }
                if let Some(s) = y.build.map(|b| synergy_effect(b, x.key, x.lane)).filter(|s| s.n > 0.0) {
                    vals.push(s.effect);
                }
                if !vals.is_empty() {
                    synergy += sign * 0.5 * avg(&vals);
                }
            }
        }
    };
    side(my, 1.0);
    side(enemy, -1.0);
    let total = meta + counter + synergy;
    pairs.sort_by(|x, y| y.effect.abs().total_cmp(&x.effect.abs()));
    TeamWp { p: sigmoid(total).clamp(0.2, 0.8), raw: sigmoid(total), parts: TeamParts { meta, counter, synergy }, pairs }
}

#[derive(Debug, Clone, Serialize)]
pub struct Detail {
    pub kind: &'static str,
    pub key: String,
    pub lane: Lane,
    pub wr: Option<f64>,
    pub n: f64,
    pub effect: f64,
}
#[derive(Debug, Clone, Copy, Serialize)]
pub struct CandidateParts {
    pub meta: f64,
    pub counter: f64,
    pub synergy: f64,
    pub comfort: f64,
}
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Personal {
    pub games: f64,
    pub wins: f64,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scored {
    pub key: String,
    pub lane: Lane,
    pub total: f64,
    pub expected_wr: f64,
    pub parts: CandidateParts,
    pub fit: i64,
    pub details: Vec<Detail>,
    pub personal: Option<Personal>,
    pub data_games: Option<f64>,
}

pub struct Candidate<'a> {
    pub key: &'a str,
    pub lane: Lane,
    pub build: &'a Matchups,
    pub wr: Option<f64>,
    pub allies: &'a [(String, Lane)],
    pub enemies: &'a [(String, Lane)],
    pub personal: Option<Personal>,
    pub is_main: bool,
}

/// Score one candidate for my slot against what is known of the draft. Log-odds parts plus a 0..100 "fit".
pub fn score_candidate(c: Candidate) -> Scored {
    let meta = logit(c.wr.unwrap_or(c.build.base_wr));
    let mut details = Vec::new();
    let mut counter = 0.0;
    let mut synergy = 0.0;
    for (key, lane) in c.enemies {
        let e = counter_effect(c.build, key, Some(lane));
        if e.n <= 0.0 {
            continue;
        }
        let eff = pair_weight(Some(c.lane), Some(lane)) * e.effect;
        counter += eff;
        details.push(Detail { kind: "vs", key: key.clone(), lane, wr: e.wr, n: e.n, effect: eff });
    }
    for (key, lane) in c.allies {
        let s = synergy_effect(c.build, key, Some(lane));
        if s.n <= 0.0 {
            continue;
        }
        let eff = 0.5 * s.effect;
        synergy += eff;
        details.push(Detail { kind: "with", key: key.clone(), lane, wr: s.wr, n: s.n, effect: eff });
    }
    let personal = c.personal.filter(|p| p.games > 0.0);
    let mut comfort = 0.0;
    if let Some(p) = personal {
        let my_wr = (p.wins + 0.5 * K_PERSONAL) / (p.games + K_PERSONAL); // prior 50 %
        comfort = 0.6 * (logit(my_wr) - logit(0.5)) + 0.1 * (p.games / 30.0).min(1.0);
        // form + familiarity
    }
    if c.is_main {
        comfort += 0.08;
    }
    let total = meta + counter + synergy + comfort;
    details.sort_by(|x, y| y.effect.abs().total_cmp(&x.effect.abs()));
    Scored {
        key: c.key.to_string(),
        lane: c.lane,
        total,
        expected_wr: sigmoid(total),
        parts: CandidateParts { meta, counter, synergy, comfort },
        fit: (50.0 + total * 110.0).clamp(0.0, 100.0).round() as i64,
        details,
        personal,
        data_games: c.build.games,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Ban {
    pub key: String,
    pub wr: f64,
    pub n: f64,
    pub effect: f64,
    pub pickrate: f64,
    pub banrate: f64,
    pub threat: f64,
}

/// The bans of each team, in the order they were made.
/// The client's `bans.myTeamBans` / `bans.theirTeamBans` lists stay empty in many queues (ranked draft among them),
/// so the completed ban actions are the source; the two lists only add what the actions do not have.
/// A ban belongs to my team when the action says `isAllyAction`, or else when its seat is one of my team's cells.
pub fn bans_by_team(lists: &Value, actions: &[&Value], my_cells: &HashSet<i64>) -> (Vec<i64>, Vec<i64>) {
    let (mut mine, mut theirs) = (Vec::new(), Vec::new());
    let add = |list: &mut Vec<i64>, id: i64| {
        if id != 0 && !list.contains(&id) {
            list.push(id);
        }
    };
    for a in actions.iter().filter(|a| a["type"] == "ban" && a["completed"] == true) {
        let Some(id) = a["championId"].as_i64() else { continue };
        let ally = a["isAllyAction"].as_bool().unwrap_or_else(|| a["actorCellId"].as_i64().is_some_and(|c| my_cells.contains(&c)));
        add(if ally { &mut mine } else { &mut theirs }, id);
    }
    let ids = |v: &Value| v.as_array().map(|a| a.iter().filter_map(Value::as_i64).collect::<Vec<_>>()).unwrap_or_default();
    for id in ids(&lists["myTeamBans"]) {
        add(&mut mine, id);
    }
    for id in ids(&lists["theirTeamBans"]) {
        add(&mut theirs, id);
    }
    (mine, theirs)
}

/// What champ select showed about the bans, kept for the game that follows: the ten champions picked (keys, sorted)
/// and for every completed ban its champion (0 = none), the side, and the champion the banning player went on to play.
/// The match data only has each team's bans; who banned them is only ever seen here.
/// None unless all ten seats have a champion and there were bans (blind pick and ARAM have none).
pub fn ban_record(session: &Value, key_of: impl Fn(i64) -> Option<String>) -> Option<Value> {
    let mut seats: Vec<(i64, i64, bool)> = Vec::new();
    for (team, mine) in [("myTeam", true), ("theirTeam", false)] {
        for p in session[team].as_array().into_iter().flatten() {
            seats.push((p["cellId"].as_i64().unwrap_or(-1), p["championId"].as_i64().unwrap_or(0), mine));
        }
    }
    if seats.len() != 10 || seats.iter().any(|s| s.1 <= 0) {
        return None;
    }
    let mut picks: Vec<String> = seats.iter().map(|s| key_of(s.1)).collect::<Option<Vec<_>>>()?;
    picks.sort();
    let bans: Vec<Value> = session["actions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_array)
        .flatten()
        .filter(|a| a["type"] == "ban" && a["completed"] == true)
        .filter_map(|a| {
            let seat = seats.iter().find(|s| Some(s.0) == a["actorCellId"].as_i64())?;
            Some(json!({ "champion": a["championId"].as_i64().unwrap_or(0).max(0), "ally": seat.2, "by": key_of(seat.1) }))
        })
        .collect();
    if bans.is_empty() {
        return None;
    }
    Some(json!({ "picks": picks, "bans": bans }))
}

/// Each team's bans in a finished game, and who banned each one when champ select was recorded for it.
/// `bans` is the match's list: blue's five, then red's five (checked against the client's own match history).
/// `players`: (champion key, team, puuid, name) of the ten players. A ban is matched to its player through the
/// champion that player played; a missing ban (0) goes to that team's first open empty slot.
pub fn attribute_bans(bans: &[i64], players: &[(String, i64, Value, Value)], record: Option<&Value>) -> Value {
    let half = bans.len().div_ceil(2);
    let slots = |list: &[i64]| list.iter().map(|c| json!({ "champion": (*c).max(0), "by": null })).collect::<Vec<Value>>();
    let mut teams = [(100, slots(&bans[..half])), (200, slots(&bans[half..]))];
    if let Some(r) = record {
        for b in r["bans"].as_array().into_iter().flatten() {
            let Some(p) = players.iter().find(|p| b["by"].as_str().is_some_and(|k| k.eq_ignore_ascii_case(&p.0))) else { continue };
            let champ = b["champion"].as_i64().unwrap_or(0).max(0);
            let Some((_, list)) = teams.iter_mut().find(|t| t.0 == p.1) else { continue };
            if let Some(slot) = list.iter_mut().find(|s| s["champion"] == champ && s["by"].is_null()) {
                slot["by"] = json!({ "puuid": p.2, "name": p.3, "champion": p.0 });
            }
        }
    }
    let [(_, blue), (_, red)] = teams;
    json!({ "blue": blue, "red": red, "byKnown": record.is_some() })
}

/// Ban ideas for a champion I intend to play: opponents in my lane that beat it and actually get picked.
/// `tier(key)` → (pick rate %, ban rate %) of that opponent in this lane.
pub fn ban_suggestions(build: &Matchups, lane: &str, tier: impl Fn(&str) -> Option<(f64, f64)>, limit: usize) -> Vec<Ban> {
    let mut rows: Vec<Ban> = build
        .enemy
        .get(lane)
        .into_iter()
        .flatten()
        .map(|(key, r)| {
            let t = tier(key);
            let eff = shrink(logit(r.wr) - logit(build.base_wr), r.n, K_COUNTER);
            let pickrate = t.map(|t| t.0).unwrap_or(0.0);
            Ban { key: key.clone(), wr: r.wr, n: r.n, effect: eff, pickrate, banrate: t.map(|t| t.1).unwrap_or(0.0), threat: -eff * t.map(|t| t.0).unwrap_or(0.2).max(0.2).sqrt() }
        })
        .filter(|r| r.n >= 60.0 && r.effect < 0.0)
        .collect();
    rows.sort_by(|a, b| b.threat.total_cmp(&a.threat).then_with(|| a.key.cmp(&b.key)));
    rows.truncate(limit);
    rows
}

/// Letter tier from DPM's tier score. Cut at p97/p90/p75/p50/p25 of the score on patch 16.24.
pub fn letter_tier(score: Option<f64>) -> &'static str {
    match score {
        None => "?",
        Some(s) if s >= 52.0 => "S+",
        Some(s) if s >= 44.0 => "S",
        Some(s) if s >= 37.0 => "A",
        Some(s) if s >= 29.0 => "B",
        Some(s) if s >= 19.0 => "C",
        Some(_) => "D",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn picks() -> HashMap<&'static str, LanePick> {
        let lp = |v: &[(&str, f64)]| v.iter().map(|(k, x)| (k.to_string(), *x)).collect::<LanePick>();
        HashMap::from([
            ("Garen", lp(&[("TOP", 95.0), ("MIDDLE", 4.0)])),
            ("LeeSin", lp(&[("JUNGLE", 97.0), ("TOP", 2.0)])),
            ("Zed", lp(&[("MIDDLE", 90.0), ("JUNGLE", 8.0)])),
            ("Caitlyn", lp(&[("BOTTOM", 99.0)])),
            ("Nautilus", lp(&[("UTILITY", 96.0), ("JUNGLE", 1.0)])),
            ("Lux", lp(&[("UTILITY", 60.0), ("MIDDLE", 40.0)])),
            ("Seraphine", lp(&[("UTILITY", 55.0), ("BOTTOM", 30.0), ("MIDDLE", 15.0)])),
        ])
    }
    fn vs(lane: &str, rows: &[(&str, f64, f64)]) -> Matchups {
        Matchups { base_wr: 0.5, enemy: HashMap::from([(lane.to_string(), rows.iter().map(|(k, wr, n)| (k.to_string(), Row::new(*wr, *n))).collect())]), ..Default::default() }
    }

    #[test]
    fn norm_lane_maps_client_positions() {
        assert_eq!(norm_lane("middle"), Some("MIDDLE"));
        assert_eq!(norm_lane("utility"), Some("UTILITY"));
        assert_eq!(norm_lane("BOTTOM"), Some("BOTTOM"));
        assert_eq!(norm_lane(""), None);
    }

    #[test]
    fn assign_lanes_puts_an_enemy_team_on_its_usual_lanes_in_any_order() {
        let p = picks();
        let out = assign_lanes(&[("Nautilus", None), ("Zed", None), ("Caitlyn", None), ("Garen", None), ("LeeSin", None)], |k| p.get(k));
        let lanes: Vec<_> = out.iter().map(|g| g.lane.unwrap()).collect();
        assert_eq!(lanes, ["UTILITY", "MIDDLE", "BOTTOM", "TOP", "JUNGLE"]);
        assert!(out.iter().all(|g| g.guessed));
    }

    #[test]
    fn assign_lanes_respects_fixed_lanes_and_resolves_flex_picks_around_them() {
        let p = picks();
        let out = assign_lanes(&[("Lux", Some("MIDDLE")), ("Seraphine", None), ("Caitlyn", None)], |k| p.get(k));
        assert_eq!(out[0], LaneGuess { lane: Some("MIDDLE"), guessed: false });
        assert_eq!(out[1].lane, Some("UTILITY"));
        assert_eq!(out[2].lane, Some("BOTTOM"));
    }

    #[test]
    fn assign_lanes_works_on_a_partial_team() {
        let p = picks();
        let out = assign_lanes(&[("Zed", None), ("LeeSin", None)], |k| p.get(k));
        assert_eq!(out.iter().map(|g| g.lane.unwrap()).collect::<Vec<_>>(), ["MIDDLE", "JUNGLE"]);
    }

    #[test]
    fn shrink_damps_small_samples() {
        assert!(shrink(0.4, 10.0, 250.0).abs() < 0.02);
        assert!(shrink(0.4, 5000.0, 250.0) > 0.37);
        assert_eq!(shrink(0.4, 0.0, 250.0), 0.0);
    }

    #[test]
    fn even_draft_is_50_percent_a_counter_moves_it_and_the_move_is_symmetric() {
        let ryze = vs("MIDDLE", &[("Zed", 0.44, 4000.0)]);
        let my = [Member { key: "Ryze", lane: Some("MIDDLE"), wr: Some(0.5), build: Some(&ryze) }];
        let en = [Member { key: "Zed", lane: Some("MIDDLE"), wr: Some(0.5), build: None }];
        let even = team_win_probability(&[Member { key: "Ryze", lane: Some("MIDDLE"), wr: Some(0.5), build: None }], &en);
        assert!((even.p - 0.5).abs() < 1e-9);
        let r = team_win_probability(&my, &en);
        assert!(r.p < 0.5 && r.p > 0.42, "p={}", r.p);
        let flipped = team_win_probability(&en, &my);
        assert!((r.p + flipped.p - 1.0).abs() < 1e-9);
        assert_eq!(r.pairs[0].e, "Zed");
        assert_eq!(r.pairs[0].wr, Some(0.44));
        assert_eq!(flipped.pairs[0].wr.map(|w| (w * 100.0).round()), Some(56.0), "seen from the other side");
    }

    #[test]
    fn direct_lane_counter_outweighs_the_same_counter_across_the_map() {
        assert!(pair_weight(Some("MIDDLE"), Some("MIDDLE")) > pair_weight(Some("MIDDLE"), Some("TOP")));
        assert!(pair_weight(Some("BOTTOM"), Some("UTILITY")) > pair_weight(Some("TOP"), Some("BOTTOM")));
    }

    #[test]
    fn score_candidate_ranks_a_favourable_matchup_above_an_unfavourable_one_comfort_breaks_ties() {
        let enemies = [("Zed".to_string(), "MIDDLE")];
        let liss = vs("MIDDLE", &[("Zed", 0.56, 3000.0)]);
        let ryze = vs("MIDDLE", &[("Zed", 0.44, 3000.0)]);
        let plain = Matchups { base_wr: 0.5, ..Default::default() };
        let c = |key, build, enemies, personal, is_main| score_candidate(Candidate { key, lane: "MIDDLE", build, wr: Some(0.5), allies: &[], enemies, personal, is_main });
        let good = c("Lissandra", &liss, &enemies, None, false);
        let bad = c("Ryze", &ryze, &enemies, None, false);
        assert!(good.total > bad.total);
        assert!(good.fit > 50 && bad.fit < 50);
        let comfy = c("Ryze", &plain, &[], Some(Personal { games: 60.0, wins: 38.0 }), true);
        let fresh = c("Ryze", &plain, &[], None, false);
        assert!(comfy.total > fresh.total);
        assert!(comfy.expected_wr < 0.62, "comfort must not explode the estimate");
    }

    #[test]
    fn a_ban_record_names_the_champion_each_banning_player_went_on_to_play() {
        let seat = |cell: i64, champ: i64| json!({ "cellId": cell, "championId": champ });
        let ban = |cell: i64, champ: i64, done: bool| json!({ "type": "ban", "actorCellId": cell, "championId": champ, "completed": done });
        let session = json!({
            "myTeam": [seat(0, 240), seat(1, 19), seat(2, 13), seat(3, 145), seat(4, 22)],
            "theirTeam": [seat(5, 58), seat(6, 102), seat(7, 134), seat(8, 523), seat(9, 99)],
            "actions": [[ban(0, 51, true), ban(2, 84, true), ban(3, 0, true), ban(5, 35, true), ban(9, 82, false)], [{ "type": "pick", "actorCellId": 2, "championId": 13, "completed": true }]],
        });
        let key = |id: i64| {
            Some(
                match id {
                    13 => "Ryze",
                    240 => "Kled",
                    145 => "Kaisa",
                    58 => "Renekton",
                    _ => "Other",
                }
                .to_string(),
            )
        };
        let r = ban_record(&session, key).unwrap();
        assert_eq!(r["picks"].as_array().unwrap().len(), 10);
        assert_eq!(
            r["bans"],
            json!([
                { "champion": 51, "ally": true, "by": "Kled" }, { "champion": 84, "ally": true, "by": "Ryze" },
                { "champion": 0, "ally": true, "by": "Kaisa" }, { "champion": 35, "ally": false, "by": "Renekton" },
            ])
        );
        // a seat without a champion: no record
        let mut open = session.clone();
        open["theirTeam"][4]["championId"] = json!(0);
        assert!(ban_record(&open, key).is_none());
    }

    #[test]
    fn bans_of_a_finished_game_split_by_team_and_name_who_banned_when_recorded() {
        // the Ryze vs Syndra game of 20.12.2026: blue banned 35 29 238 53 82, red 51 141 84 (none) 10
        let bans = [35, 29, 238, 53, 82, 51, 141, 84, 0, 10];
        let pl = |k: &str, team: i64| (k.to_string(), team, json!(format!("p-{k}")), json!(format!("{k} player")));
        let players = [
            pl("Renekton", 100),
            pl("Shyvana", 100),
            pl("Syndra", 100),
            pl("Aphelios", 100),
            pl("Lux", 100),
            pl("Kled", 200),
            pl("Warwick", 200),
            pl("Ryze", 200),
            pl("Kaisa", 200),
            pl("Ashe", 200),
        ];
        let plain = attribute_bans(&bans, &players, None);
        assert_eq!(plain["blue"].as_array().unwrap().iter().map(|b| b["champion"].as_i64().unwrap()).collect::<Vec<_>>(), [35, 29, 238, 53, 82]);
        assert_eq!(plain["red"].as_array().unwrap().iter().map(|b| b["champion"].as_i64().unwrap()).collect::<Vec<_>>(), [51, 141, 84, 0, 10]);
        assert_eq!(plain["byKnown"], false);
        assert!(plain["red"][2]["by"].is_null());
        let record = json!({ "bans": [
            { "champion": 84, "ally": true, "by": "Ryze" }, { "champion": 0, "ally": true, "by": "Kaisa" },
            { "champion": 35, "ally": false, "by": "renekton" }, { "champion": 77, "ally": false, "by": "Lux" },
        ] });
        let out = attribute_bans(&bans, &players, Some(&record));
        assert_eq!(out["red"][2]["by"]["champion"], "Ryze");
        assert_eq!(out["red"][3]["by"]["name"], "Kaisa player");
        assert_eq!(out["blue"][0]["by"]["puuid"], "p-Renekton");
        // a ban that is not in the match's list names nobody
        assert!(out["blue"].as_array().unwrap().iter().all(|b| b["by"]["champion"] != "Lux"));
        assert_eq!(attribute_bans(&[], &players, None)["blue"], json!([]));
    }

    #[test]
    fn bans_come_from_the_completed_ban_actions_when_the_client_lists_are_empty() {
        let a = |cell: i64, champ: i64, done: bool, ally: Option<bool>| {
            let mut v = json!({ "type": "ban", "actorCellId": cell, "championId": champ, "completed": done });
            if let Some(x) = ally {
                v["isAllyAction"] = json!(x);
            }
            v
        };
        let acts =
            [a(0, 157, true, Some(true)), a(5, 11, true, Some(false)), a(1, 0, true, Some(true)), a(6, 141, false, Some(false)), a(7, 39, true, None), a(2, 105, true, None)];
        let refs: Vec<&Value> = acts.iter().collect();
        let my_cells: HashSet<i64> = (0..5).collect();
        let empty = json!({ "myTeamBans": [], "theirTeamBans": [] });
        // no ban (0) and the one still being hovered are left out; without isAllyAction the seat decides
        assert_eq!(bans_by_team(&empty, &refs, &my_cells), (vec![157, 105], vec![11, 39]));
        // what the client lists add comes after, without doubles
        let lists = json!({ "myTeamBans": [157, 55], "theirTeamBans": [950] });
        assert_eq!(bans_by_team(&lists, &refs, &my_cells), (vec![157, 105, 55], vec![11, 39, 950]));
    }

    #[test]
    fn ban_suggestions_lists_lane_opponents_that_beat_the_champion_skipping_tiny_samples() {
        let build = vs("MIDDLE", &[("Zed", 0.44, 4000.0), ("Kassadin", 0.42, 30.0), ("Annie", 0.55, 2000.0), ("Fizz", 0.46, 1500.0)]);
        let out = ban_suggestions(&build, "MIDDLE", |key| Some((if key == "Zed" { 8.0 } else { 3.0 }, 0.0)), 5);
        assert_eq!(out.iter().map(|r| r.key.as_str()).collect::<Vec<_>>(), ["Zed", "Fizz"]);
    }

    #[test]
    fn logit_is_clamped() {
        assert!(logit(0.0).is_finite() && logit(1.0).is_finite());
    }

    #[test]
    fn letter_tiers_cut_at_the_measured_percentiles() {
        assert_eq!(letter_tier(Some(75.6)), "S+");
        assert_eq!(letter_tier(Some(44.0)), "S");
        assert_eq!(letter_tier(Some(35.4)), "B");
        assert_eq!(letter_tier(Some(11.9)), "D");
        assert_eq!(letter_tier(None), "?");
    }
}
