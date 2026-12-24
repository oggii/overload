//! Stats provider: dpm.lol's own API (through the bridge), normalised into the shapes the app uses.
//! Endpoint catalogue and response shapes: docs/dpm-api.md.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::bridge::{Bridge, Opts};
use crate::draft::{letter_tier, norm_lane, Lane, LanePick, Matchups, Row, Table, LANES};
use crate::static_data::{Data, StaticData};
use crate::store::Store;
use crate::util::{or_null, truthy, Fail, Res};

const H: u64 = 3600;

fn enc(s: &str) -> String {
    urlencoding::encode(s).into_owned()
}
/// Percent → fraction; null stays null.
fn pct(v: &Value) -> Value {
    v.as_f64().map(|x| json!(x / 100.0)).unwrap_or(Value::Null)
}
fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
/// The n most picked entries of a list.
fn top(list: &Value, n: usize) -> Vec<Value> {
    let mut v = arr(list).to_vec();
    v.sort_by(|a, b| b["pickrate"].as_f64().unwrap_or(0.0).total_cmp(&a["pickrate"].as_f64().unwrap_or(0.0)));
    v.truncate(n);
    v
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TierRow {
    pub key: String,
    pub id: i64,
    pub lane: String,
    pub winrate: Option<f64>,
    pub pickrate: f64,
    pub banrate: f64,
    pub games: f64,
    pub score: Option<f64>,
    pub tier: &'static str,
    pub lane_share: f64,
    #[serde(skip)]
    pub lanes_pickrate: LanePick,
}

pub struct TierList {
    pub tier: String,
    pub patch: String,
    pub total: Value,
    pub rows: Vec<TierRow>,
    by_key_lane: HashMap<String, usize>,
    by_key: HashMap<String, usize>,
    by_id: HashMap<i64, usize>,
}

impl TierList {
    pub fn from_raw(tier: &str, patch: &str, raw: &Value) -> Self {
        let rows: Vec<TierRow> = arr(&raw["champions"])
            .iter()
            .map(|c| {
                let lane = c["lane"].as_str().unwrap_or("").to_string();
                let lanes_pickrate: LanePick = c["lanesPickrate"].as_object().map(|m| m.iter().filter_map(|(k, v)| Some((k.clone(), v.as_f64()?))).collect()).unwrap_or_default();
                TierRow {
                    key: c["championName"].as_str().unwrap_or("").to_string(),
                    id: c["championId"].as_i64().unwrap_or(0),
                    winrate: c["winrate"].as_f64().map(|x| x / 100.0),
                    pickrate: c["pickrate"].as_f64().unwrap_or(0.0),
                    banrate: c["banrate"].as_f64().unwrap_or(0.0),
                    games: c["count"].as_f64().unwrap_or(0.0),
                    score: c["tierScore"].as_f64(),
                    tier: letter_tier(c["tierScore"].as_f64()),
                    lane_share: lanes_pickrate.get(&lane).copied().unwrap_or(0.0),
                    lanes_pickrate,
                    lane,
                }
            })
            .collect();
        let mut by_key_lane = HashMap::new();
        let mut by_key = HashMap::new();
        let mut by_id = HashMap::new();
        for (i, r) in rows.iter().enumerate() {
            by_key_lane.insert(format!("{}|{}", r.key.to_lowercase(), r.lane), i);
            by_key.entry(r.key.to_lowercase()).or_insert(i);
            by_id.entry(r.id).or_insert(i);
        }
        Self { tier: tier.to_string(), patch: patch.to_string(), total: raw["total"].clone(), rows, by_key_lane, by_key, by_id }
    }

    pub fn get(&self, key: &str, lane: &str) -> Option<&TierRow> {
        self.by_key_lane.get(&format!("{}|{lane}", key.to_lowercase())).map(|i| &self.rows[*i])
    }
    /// DPM's spelling of a champion key, by Riot's numeric id.
    pub fn key_of(&self, id: i64) -> Option<&str> {
        self.by_id.get(&id).map(|i| self.rows[*i].key.as_str())
    }
    /// Where a champion is played: lane → share in percent.
    pub fn lane_pick(&self, key: &str) -> Option<&LanePick> {
        self.by_key.get(&key.to_lowercase()).map(|i| &self.rows[*i].lanes_pickrate)
    }
    pub fn lane_share(&self, key: &str, lane: &str) -> f64 {
        self.lane_pick(key).and_then(|p| p.get(lane)).copied().unwrap_or(0.0)
    }
    pub fn main_lane(&self, key: &str) -> Option<Lane> {
        let lp = self.lane_pick(key)?;
        let share = |l: &str| lp.get(l).copied().unwrap_or(0.0);
        LANES.iter().copied().reduce(|a, b| if share(b) > share(a) { b } else { a })
    }
}

/// A champion's build in one lane: the JSON the UI gets, plus the matchup tables the draft model reads.
pub struct Build {
    pub key: String,
    pub lane: Lane,
    pub m: Matchups,
    pub json: Value,
}
impl Build {
    pub fn base_wr(&self) -> f64 {
        self.m.base_wr
    }
    /// Matchup row against `opponent` in `lane`, as `{ key, wr, n, cs15, gold15, xp15 }` (only `key` when unknown).
    pub fn matchup_json(&self, lane: &str, opponent: &str) -> Value {
        let mut out = json!({ "key": opponent });
        if let Some(Value::Object(row)) = self.m.enemy.get(lane).and_then(|t| t.get(opponent)).and_then(|r| serde_json::to_value(r).ok()) {
            out.as_object_mut().unwrap().extend(row);
        }
        out
    }
}

/// Full rune page (9 ids + 2 styles) from per-slot picks, or Null when the data does not make a legal page.
pub fn rune_page(sd: &Data, r: &Value) -> Value {
    let first = |list: &Value| arr(list).first().and_then(|x| x["Id"].as_i64()).filter(|id| *id != 0);
    let (Some(p1), Some(p2), Some(p3), Some(p4)) = (first(&r["primaryRuneId"]), first(&r["primaryRuneId2"]), first(&r["primaryRuneId3"]), first(&r["primaryRuneId4"])) else {
        return Value::Null;
    };
    let Some(primary_style) = sd.perk_style.get(&p1).copied() else { return Value::Null };
    // secondary: best rune outside the primary tree, then the best one in the same tree from a different row
    let sec: Vec<i64> = arr(&r["secondaryRuneId"]).iter().filter_map(|x| x["Id"].as_i64()).filter(|id| sd.perk_style.get(id).is_some_and(|s| *s != primary_style)).collect();
    let Some(s1) = sec.first().copied() else { return Value::Null };
    let sub_style = sd.perk_style[&s1];
    let style = sd.styles.iter().find(|s| s.id == sub_style);
    let row_of = |id: i64| style.and_then(|s| s.slots.iter().position(|sl| sl.1.contains(&id)));
    let Some(s2) = sec.iter().copied().find(|id| *id != s1 && sd.perk_style.get(id) == Some(&sub_style) && row_of(*id) != row_of(s1)) else { return Value::Null };
    let (Some(a), Some(b), Some(c)) = (first(&r["perksStat1"]), first(&r["perksStat2"]), first(&r["perksStat3"])) else { return Value::Null };
    json!({ "primaryStyle": primary_style, "subStyle": sub_style, "perks": [p1, p2, p3, p4, s1, s2, a, b, c] })
}

fn table(src: &Value) -> Table {
    LANES
        .iter()
        .map(|lane| {
            let rows = arr(&src[*lane])
                .iter()
                .filter_map(|m| {
                    Some((
                        m["championName"].as_str()?.to_string(),
                        Row {
                            wr: m["winrate"].as_f64()?,
                            n: m["count"].as_f64().unwrap_or(0.0),
                            cs15: m["csDiffAt15"].as_f64(),
                            gold15: m["goldDiffAt15"].as_f64(),
                            xp15: m["xpDiffAt15"].as_f64(),
                        },
                    ))
                })
                .collect();
            (lane.to_string(), rows)
        })
        .collect()
}

/// Normalise DPM's build answer. Pure, so it is testable without the network.
pub fn shape_build(sd: &Data, champion_key: &str, lane: Lane, tier: &str, raw: &Value, variants_raw: &Value, row: Option<&TierRow>) -> Build {
    let over_days = arr(&raw["winrateOverDays"]);
    let base_wr = row.and_then(|r| r.winrate).or_else(|| over_days.last().and_then(|d| d["value"].as_f64()).map(|x| x / 100.0)).unwrap_or(0.5);
    let core_of = |cb: &Value| json!({ "2": cb["coreItem2"].as_array().cloned().unwrap_or_default(), "3": cb["coreItem3"].as_array().cloned().unwrap_or_default(), "4": cb["coreItem4"].as_array().cloned().unwrap_or_default(), "5": cb["coreItem5"].as_array().cloned().unwrap_or_default() });
    let variants: Vec<Value> = arr(&variants_raw["variants"])
        .iter()
        .map(|v| {
            json!({
                "coreItems": v["coreItems"], "games": v["games"], "winrate": pct(&v["winrate"]), "pickrate": v["pickrate"],
                "runes": rune_page(sd, &v["runes"]),
                "spells": if truthy(&v["summoners"]) { json!([v["summoners"]["summonerId1"], v["summoners"]["summonerId2"]]) } else { Value::Null },
                "skills": if truthy(&v["skillLevelUp"]) { json!([v["skillLevelUp"]["skillLevelUp1"], v["skillLevelUp"]["skillLevelUp2"], v["skillLevelUp"]["skillLevelUp3"]]) } else { Value::Null },
                "startItems": or_null(&v["startItems"]["startItems"]), "boots": or_null(&v["boots"]["itemId"]),
                "core": core_of(&v["coreBuilds"]),
            })
        })
        .collect();
    let runes_top: Map<String, Value> = raw["runes"].as_object().map(|m| m.iter().map(|(k, v)| (k.clone(), json!(top(v, 12)))).collect()).unwrap_or_default();
    let fallback_runes = rune_page(sd, &Value::Object(runes_top));
    let main = variants.first().cloned().unwrap_or(Value::Null);
    let pick = |from_main: &Value, fallback: Value| if truthy(from_main) { from_main.clone() } else { fallback };
    let top1 = |list: &Value| top(list, 1).into_iter().next().unwrap_or(Value::Null);
    let options = |list: &Value, n: usize, f: &dyn Fn(&Value) -> Value| -> Vec<Value> { top(list, n).iter().map(f).collect() };
    let rated = |s: &Value| json!({ "id": s["Id"], "winrate": pct(&s["winrate"]), "pickrate": s["pickrate"], "games": s["games"] });
    let sk = &raw["skillLevelUp"][0];
    let json = json!({
        "key": champion_key, "lane": lane, "tier": tier, "patch": sd.patch, "baseWr": base_wr,
        "games": row.map(|r| r.games), "pickrate": row.map(|r| r.pickrate), "banrate": row.map(|r| r.banrate), "letter": row.map(|r| r.tier),
        "runes": pick(&main["runes"], fallback_runes),
        "spells": pick(&main["spells"], { let s = top1(&raw["summoners"]); if truthy(&raw["summoners"][0]) { json!([s["summonerId1"], s["summonerId2"]]) } else { Value::Null } }),
        "skills": pick(&main["skills"], if truthy(sk) { json!([sk["skillLevelUp1"], sk["skillLevelUp2"], sk["skillLevelUp3"]]) } else { Value::Null }),
        // every max order with how many take it and how it does
        "skillOptions": options(&raw["skillLevelUp"], 4, &|s: &Value| json!({ "order": [s["skillLevelUp1"], s["skillLevelUp2"], s["skillLevelUp3"]], "winrate": pct(&s["winrate"]), "pickrate": s["pickrate"], "games": s["games"] })),
        "startItems": pick(&main["startItems"], or_null(&top1(&raw["startItems"])["startItems"])),
        "boots": pick(&main["boots"], or_null(&top1(&raw["boots"])["itemId"])),
        "core": pick(&main["core"], json!({ "2": top(&raw["coreBuilds"]["coreItem2"], 5), "3": top(&raw["coreBuilds"]["coreItem3"], 5), "4": top(&raw["coreBuilds"]["coreItem4"], 5), "5": top(&raw["coreBuilds"]["coreItem5"], 5) })),
        "options": {
            "spells": options(&raw["summoners"], 4, &|s: &Value| json!({ "ids": [s["summonerId1"], s["summonerId2"]], "winrate": pct(&s["winrate"]), "pickrate": s["pickrate"] })),
            "startItems": options(&raw["startItems"], 6, &|s: &Value| json!({ "ids": s["startItems"], "winrate": pct(&s["winrate"]), "pickrate": s["pickrate"] })),
            "boots": options(&raw["boots"], 4, &|s: &Value| json!({ "id": s["itemId"], "winrate": pct(&s["winrate"]), "pickrate": s["pickrate"] })),
            "items": (1..=5).map(|i| (i.to_string(), json!(options(&raw["items"][format!("item{i}")], 6, &rated)))).collect::<Map<String, Value>>(),
            "keystones": options(&raw["runes"]["primaryRuneId"], 4, &rated),
        },
        "variants": variants,
        "stats": or_null(&raw["championStats"]),
        "diffs": { "cs15": raw["csDiffAt15"], "gold15": raw["goldDiffAt15"], "xp15": raw["xpDiffAt15"], "firstTo2": raw["isFirstToHitLevel2"], "firstTo6": raw["isFirstToHitLevel6"] },
        "winrateOverTime": arr(&raw["winrateOverTime"]), "winrateOverDays": over_days,
    });
    Build {
        key: champion_key.to_string(),
        lane,
        m: Matchups { base_wr, enemy: table(&raw["enemyMatchups"]), ally: table(&raw["allyMatchups"]), games: row.map(|r| r.games) },
        json,
    }
}

pub struct Provider {
    pub bridge: Arc<Bridge>,
    /// onetricks.gg: builds of Masters+ one-tricks, read through its own hidden window.
    pub onetricks: Arc<Bridge>,
    sd: Arc<StaticData>,
    store: Arc<Store>,
    tier_cache: Mutex<HashMap<String, (Instant, Arc<TierList>)>>,
}

impl Provider {
    pub fn new(bridge: Arc<Bridge>, onetricks: Arc<Bridge>, sd: Arc<StaticData>, store: Arc<Store>) -> Self {
        Self { bridge, onetricks, sd, store, tier_cache: Mutex::new(HashMap::new()) }
    }

    /// What Masters+ one-tricks of a champion do in a lane (onetricks.gg), cached for six hours.
    pub async fn onetricks(&self, champion: &str, lane: Option<&str>) -> Res<Value> {
        let key: String = champion.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        if key.is_empty() {
            return Ok(Value::Null);
        }
        // the fragment never reaches the site: it is the version of the reduced shape, so a cache written by an
        // older app (without rune pages) is not served
        let path = match lane.and_then(crate::onetricks::role) {
            Some(r) => format!("/champions/builds/{key}?role={r}#2"),
            None => format!("/champions/builds/{key}#2"),
        };
        Ok(self.onetricks.get_parsed(&path, Opts::ttl(6 * 3600), crate::onetricks::parse_page).await?)
    }

    fn onetricks_key(champion: &str) -> String {
        champion.chars().filter(|c| c.is_ascii_alphanumeric()).collect()
    }

    /// Every lane matchup of the champion's one-tricks, and their bans.
    pub async fn onetricks_counters(&self, champion: &str, lane: Option<&str>) -> Res<Value> {
        let key = Self::onetricks_key(champion);
        if key.is_empty() {
            return Ok(Value::Null);
        }
        let path = match lane.and_then(crate::onetricks::role) {
            Some(r) => format!("/champions/counter/{key}?role={r}"),
            None => format!("/champions/counter/{key}"),
        };
        Ok(self.onetricks.get_parsed(&path, Opts::ttl(6 * 3600), crate::onetricks::parse_counters).await?)
    }

    /// The best players of the champion this season.
    pub async fn onetricks_ranking(&self, champion: &str) -> Res<Value> {
        let key = Self::onetricks_key(champion);
        if key.is_empty() {
            return Ok(Value::Null);
        }
        Ok(self.onetricks.get_parsed(&format!("/champions/ranking/{key}"), Opts::ttl(6 * 3600), crate::onetricks::parse_ranking).await?)
    }

    /// The guides written for the champion (list only).
    pub async fn onetricks_guides(&self, champion: &str) -> Res<Value> {
        let key = Self::onetricks_key(champion);
        if key.is_empty() {
            return Ok(Value::Null);
        }
        Ok(self.onetricks.get_parsed(&format!("/champions/guides/{key}"), Opts::ttl(6 * 3600), crate::onetricks::parse_guides).await?)
    }

    /// One guide's text and matchup notes, cached for a day.
    pub async fn onetricks_guide(&self, id: &str, slug: &str) -> Res<Value> {
        let (Some(id), Some(slug)) = (crate::onetricks::safe_segment(id), crate::onetricks::safe_segment(slug)) else { return Ok(Value::Null) };
        Ok(self.onetricks.get_parsed(&format!("/guide/{id}/{slug}"), Opts::ttl(24 * 3600), crate::onetricks::parse_guide).await?)
    }

    // ---------- accounts ----------
    pub async fn account(&self, game_name: &str, tag_line: &str) -> Res<Value> {
        self.account_with(game_name, tag_line, Opts::ttl(120)).await
    }
    /// The same lookup for a search: a Riot ID that does not exist is an expected answer, not an error to report.
    pub async fn account_quiet(&self, game_name: &str, tag_line: &str) -> Res<Value> {
        self.account_with(game_name, tag_line, Opts::ttl(120).quiet()).await
    }
    async fn account_with(&self, game_name: &str, tag_line: &str, opts: Opts) -> Res<Value> {
        let a = self.bridge.get(&format!("/v1/players/search?gameName={}&tagLine={}", enc(game_name), enc(tag_line)), opts).await?;
        let shape = |queue: &str| match arr(&a["ranks"]).iter().find(|r| r["queue"] == queue) {
            Some(r) => {
                json!({ "tier": r["tier"], "division": r["rank"], "lp": r["leaguePoints"], "wins": r["wins"], "losses": r["losses"], "top": r["rankTop"], "position": r["rankPosition"] })
            }
            None => Value::Null,
        };
        Ok(
            json!({ "puuid": a["puuid"], "gameName": a["gameName"], "tagLine": a["tagLine"], "platform": a["platform"], "profileIcon": a["profileIcon"], "level": a["summonerLevel"], "updatedAt": a["updatedAt"],
            "isLive": truthy(&a["isLive"]), "solo": shape("RANKED_SOLO_5x5"), "flex": shape("RANKED_FLEX_SR"),
            "proName": a["displayName"], "team": a["team"], "pro": a["role"] == "PRO", "streamer": a["role"] == "STREAMER", "lane": a["lane"] }),
        )
    }
    /// Ask DPM to re-read the account from Riot (what the site's "Update now" button does).
    pub async fn update(&self, puuid: &str) -> Value {
        // the answer is text that ends with "completed" once DPM has re-read the account
        let r = match self.bridge.get_text(&format!("/v1/players/{puuid}/update")).await {
            Ok(body) => json!({ "done": body.contains("completed"), "answer": body.split_whitespace().last() }),
            // DPM answers 400 when the account was updated a few minutes ago
            Err(e) if e.status == 400 => json!({ "done": false, "recent": true }),
            Err(e) => json!({ "error": e.message }),
        };
        self.bridge.forget(puuid);
        self.bridge.forget("/players/search");
        r
    }
    pub async fn matches(&self, puuid: &str, page: u64) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/match-history?page={page}"), Opts::ttl(90)).await?)
    }
    pub async fn match_detail(&self, puuid: &str, match_id: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/match/{}", enc(match_id)), Opts::ttl(24 * H)).await?)
    }
    pub async fn rank_history(&self, puuid: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/widgets/rank-history"), Opts::ttl(600)).await?)
    }
    pub async fn champions(&self, puuid: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/champions"), Opts::ttl(600)).await?)
    }
    pub async fn role_stats(&self, puuid: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/widgets/role-stats"), Opts::ttl(600)).await?)
    }
    pub async fn recent(&self, puuid: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/widgets/recent-performances"), Opts::ttl(300)).await?)
    }
    pub async fn played_with(&self, puuid: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/widgets/played-with"), Opts::ttl(600)).await?)
    }
    pub async fn live(&self, puuid: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/players/{puuid}/live"), Opts::live().quiet()).await?)
    }

    // ---------- tier list ----------
    pub async fn tierlist(&self, tier: Option<&str>) -> Res<Arc<TierList>> {
        let tier = tier.map(String::from).unwrap_or_else(|| self.store.tier());
        let patch = self.sd.load().await?.patch.clone();
        let key = format!("{tier}|{patch}");
        if let Some((t, v)) = self.tier_cache.lock().unwrap().get(&key) {
            if t.elapsed() < Duration::from_secs(2 * H) {
                return Ok(v.clone());
            }
        }
        let raw = self.bridge.get(&format!("/v1/tierlist?tier={}&timeframe={}&gameMode=ranked", enc(&tier), enc(&patch)), Opts::ttl(2 * H)).await?;
        let v = Arc::new(TierList::from_raw(&tier, &patch, &raw));
        self.tier_cache.lock().unwrap().insert(key, (Instant::now(), v.clone()));
        Ok(v)
    }

    // ---------- builds ----------
    pub async fn build(&self, champion_key: &str, lane: &str, tier: Option<&str>) -> Res<Arc<Build>> {
        let sd = self.sd.load().await?;
        let lane = norm_lane(lane).ok_or_else(|| Fail::new(format!("Unknown lane \"{lane}\"")))?;
        let tier = tier.map(String::from).unwrap_or_else(|| self.store.tier());
        let q = format!("lane={}&tier={}&timeframe={}", lane.to_lowercase(), enc(&tier), enc(&sd.patch));
        let champ = enc(champion_key);
        let raw = self.bridge.get(&format!("/v1/builds/{champ}?{q}"), Opts::ttl(6 * H)).await?;
        let variants = self.bridge.get(&format!("/v1/builds/{champ}/variants?{q}"), Opts::ttl(6 * H)).await.unwrap_or_else(|_| json!({ "variants": [] }));
        let tl = self.tierlist(Some(&tier)).await?;
        Ok(Arc::new(shape_build(&sd, champion_key, lane, &tier, &raw, &variants, tl.get(champion_key, lane))))
    }

    /// Recent solo-queue games of pros on this champion, each with its full rune page and items.
    pub async fn pro_builds(&self, champion_key: &str, lane: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/builds/{}/pro?lane={}", enc(champion_key), lane.to_lowercase()), Opts::ttl(H)).await?)
    }

    /// High-elo games of one matchup (DPM's matchup page): one participant per game with runes, items and result.
    pub async fn matchup_games(&self, champion_key: &str, opponent_key: &str, lane: &str) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/matchups/{}?opponent={}&lane={}&page=1", enc(champion_key), enc(opponent_key), lane.to_lowercase()), Opts::ttl(H)).await?)
    }

    /// The tier list of an earlier patch, for the movers view (not kept in memory: asked for rarely).
    pub async fn tierlist_at(&self, tier: &str, patch: &str) -> Res<TierList> {
        let raw = self.bridge.get(&format!("/v1/tierlist?tier={}&timeframe={}&gameMode=ranked", enc(tier), enc(patch)), Opts::ttl(24 * H).quiet()).await?;
        Ok(TierList::from_raw(tier, patch, &raw))
    }

    /// Champion pairs of two lanes (BOTTOM_UTILITY, JUNGLE_MIDDLE, ...), cut to the played ones before caching.
    pub async fn duos(&self, pair: &str, tier: Option<&str>) -> Res<Value> {
        let tier = tier.map(String::from).unwrap_or_else(|| self.store.tier());
        let patch = self.sd.load().await?.patch.clone();
        let path = format!("/v1/tierlist/duo?duoType={}&tier={}&timeframe={}", enc(pair), enc(&tier), enc(&patch));
        Ok(self.bridge.get_parsed(&path, Opts::ttl(6 * H), crate::players::reduce_duos).await?)
    }

    /// One page (50 players) of a server's solo queue ladder; `pros` keeps the players DPM knows as pros or streamers.
    pub async fn ladder(&self, platform: &str, page: u64, pros: bool) -> Res<Value> {
        let pro = if pros { "&isPro=true" } else { "" };
        Ok(self.bridge.get(&format!("/v1/leaderboards/soloq?page={page}&platform={}{pro}", enc(platform)), Opts::ttl(120)).await?)
    }

    // ---------- pros ----------
    pub async fn pro_leaderboard(&self, platform: &str, page: u64) -> Res<Value> {
        Ok(self.bridge.get(&format!("/v1/leaderboards/soloq?page={page}&platform={platform}&isPro=true"), Opts::ttl(60)).await?)
    }
    /// Premium endpoint (401 without oggi's own login in the bridge window).
    pub async fn popular_games(&self) -> Res<Value> {
        Ok(self.bridge.get("/v1/live/popular-games", Opts { ttl: 45, stale: false, quiet: true }).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::static_data::build as build_static;

    fn sd() -> Data {
        let styles = json!({ "styles": [
            { "id": 8200, "name": "Sorcery", "iconPath": "", "slots": [
                { "type": "kKeyStone", "perks": [8214, 8229, 8230] }, { "type": "kMixedRegularSplashable", "perks": [8224, 8226, 8275] },
                { "type": "kMixedRegularSplashable", "perks": [8210, 8234, 8233] }, { "type": "kMixedRegularSplashable", "perks": [8237, 8232, 8236] },
                { "type": "kStatMod", "perks": [5008, 5005, 5007] }, { "type": "kStatMod", "perks": [5008, 5010, 5001] }, { "type": "kStatMod", "perks": [5011, 5013, 5001] } ] },
            { "id": 8400, "name": "Resolve", "iconPath": "", "slots": [
                { "type": "kKeyStone", "perks": [8437, 8439, 8465] }, { "type": "kMixedRegularSplashable", "perks": [8446, 8463, 8401] },
                { "type": "kMixedRegularSplashable", "perks": [8429, 8444, 8473] }, { "type": "kMixedRegularSplashable", "perks": [8451, 8453, 8242] } ] } ] });
        Data::from_json(build_static("16.24.1", &json!({ "data": {} }), &json!({ "data": {} }), &json!([]), &styles, &json!([]))).unwrap()
    }
    fn ids(v: &[i64]) -> Value {
        json!(v.iter().map(|id| json!({ "Id": id, "pickrate": 10 })).collect::<Vec<_>>())
    }

    #[test]
    fn rune_page_takes_two_secondary_runes_from_different_rows_of_one_tree() {
        let r = json!({ "primaryRuneId": ids(&[8229]), "primaryRuneId2": ids(&[8226]), "primaryRuneId3": ids(&[8234]), "primaryRuneId4": ids(&[8237]),
            // 8226 is in the primary tree (skipped), 8444 shares a row with 8473 (skipped), 8451 is the next legal one
            "secondaryRuneId": ids(&[8226, 8473, 8444, 8451]), "perksStat1": ids(&[5008]), "perksStat2": ids(&[5008]), "perksStat3": ids(&[5011]) });
        let page = rune_page(&sd(), &r);
        assert_eq!(page, json!({ "primaryStyle": 8200, "subStyle": 8400, "perks": [8229, 8226, 8234, 8237, 8473, 8451, 5008, 5008, 5011] }));
    }

    #[test]
    fn rune_page_is_null_when_a_slot_is_missing() {
        let r = json!({ "primaryRuneId": ids(&[8229]), "primaryRuneId2": ids(&[8226]), "primaryRuneId3": ids(&[8234]), "primaryRuneId4": [],
            "secondaryRuneId": ids(&[8473, 8451]), "perksStat1": ids(&[5008]), "perksStat2": ids(&[5008]), "perksStat3": ids(&[5011]) });
        assert_eq!(rune_page(&sd(), &r), Value::Null);
    }

    #[test]
    fn tier_list_lookups_ignore_case_and_find_the_main_lane() {
        let raw = json!({ "total": 2, "champions": [
            { "championName": "Ryze", "championId": 13, "lane": "MIDDLE", "winrate": 49.4, "pickrate": 2.78, "banrate": 0.4, "count": 64172, "tierScore": 11.9, "lanesPickrate": { "MIDDLE": 71.0, "TOP": 28.0 } },
            { "championName": "Ryze", "championId": 13, "lane": "TOP", "winrate": 50.9, "pickrate": 1.1, "banrate": 0.4, "count": 25000, "tierScore": 19.7, "lanesPickrate": { "MIDDLE": 71.0, "TOP": 28.0 } } ] });
        let tl = TierList::from_raw("emerald_plus", "16.24", &raw);
        let mid = tl.get("ryze", "MIDDLE").unwrap();
        assert_eq!((mid.tier, mid.lane_share), ("D", 71.0));
        assert!((mid.winrate.unwrap() - 0.494).abs() < 1e-9);
        assert_eq!(tl.get("Ryze", "TOP").unwrap().tier, "C");
        assert_eq!(tl.main_lane("RYZE"), Some("MIDDLE"));
        assert_eq!(tl.key_of(13), Some("Ryze"));
        assert!(tl.get("Ryze", "JUNGLE").is_none());
        assert!(serde_json::to_value(mid).unwrap().get("lanesPickrate").is_none(), "the lane table stays internal");
    }

    #[test]
    fn build_prefers_the_main_variant_and_falls_back_to_the_most_picked_options() {
        let raw = json!({
            "summoners": [{ "summonerId1": 4, "summonerId2": 14, "pickrate": 20.0, "winrate": 50.0 }, { "summonerId1": 4, "summonerId2": 12, "pickrate": 70.0, "winrate": 52.0 }],
            "skillLevelUp": [{ "skillLevelUp1": 1, "skillLevelUp2": 3, "skillLevelUp3": 2 }],
            "startItems": [{ "startItems": [1056, 2003], "pickrate": 82.0, "winrate": 51.0 }], "boots": [{ "itemId": 3173, "pickrate": 60.0, "winrate": 51.0 }],
            "coreBuilds": { "coreItem3": [{ "itemIds": [6657, 3040, 2522], "pickrate": 9.0, "winrate": 58.9, "games": 5126 }] },
            "winrateOverDays": [{ "value": 49.0 }, { "value": 50.0 }],
            "enemyMatchups": { "MIDDLE": [{ "championName": "Zed", "winrate": 0.44, "count": 4000, "goldDiffAt15": -120.5 }] },
            "allyMatchups": { "JUNGLE": [{ "championName": "Vi", "winrate": 0.53, "count": 900 }] },
            "championStats": { "csPerMin": 7.9 }, "csDiffAt15": 2.5 });
        let b = shape_build(&sd(), "Ryze", "MIDDLE", "emerald_plus", &raw, &json!({ "variants": [] }), None);
        assert_eq!(b.base_wr(), 0.5, "no tier row: the last daily win rate");
        assert_eq!(b.json["spells"], json!([4, 12]), "most picked pair, not the first listed");
        assert_eq!(b.json["skills"], json!([1, 3, 2]));
        assert_eq!(b.json["startItems"], json!([1056, 2003]));
        assert_eq!(b.json["boots"], 3173);
        assert_eq!(b.json["core"]["3"][0]["itemIds"], json!([6657, 3040, 2522]));
        assert_eq!(b.json["runes"], Value::Null);
        assert_eq!(b.json["options"]["spells"][0]["winrate"], 0.52);
        assert_eq!(b.m.enemy["MIDDLE"]["Zed"].gold15, Some(-120.5));
        assert_eq!(b.matchup_json("MIDDLE", "Zed")["wr"], 0.44);
        assert_eq!(b.matchup_json("MIDDLE", "Ahri"), json!({ "key": "Ahri" }));

        let variants = json!({ "variants": [{ "coreItems": [6657, 3040], "games": 52818, "winrate": 51.98, "pickrate": 80.0, "summoners": { "summonerId1": 4, "summonerId2": 14 },
            "boots": { "itemId": 3020 }, "coreBuilds": { "coreItem2": [{ "itemIds": [6657, 3040] }] } }] });
        let b = shape_build(&sd(), "Ryze", "MIDDLE", "emerald_plus", &raw, &variants, None);
        assert_eq!(b.json["spells"], json!([4, 14]));
        assert_eq!(b.json["boots"], 3020);
        assert_eq!(b.json["skills"], json!([1, 3, 2]), "the variant has none: fall back");
        assert_eq!(b.json["core"]["2"][0]["itemIds"], json!([6657, 3040]));
        assert_eq!(b.json["core"]["3"], json!([]), "a variant's core replaces the general one as a whole");
    }
}
