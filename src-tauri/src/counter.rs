//! Counter items: what to buy against what the enemies are and what they have bought so far.
//! For any champion. A need (magic resist, armour, anti-heal, penetration, ...) comes up from the enemy champions
//! and their inventories, with the lane opponent counting double; the item for it is the one players of your
//! champion buy most (DPM pick rates), or the one that fits your champion's kind when the data has none.

use std::collections::HashMap;

use serde_json::{json, Value};

/// Items that cut healing, finished ones and their component.
pub(crate) const ANTIHEAL: [i64; 8] = [3123, 3033, 6609, 3916, 3165, 3011, 3076, 3075];
/// Percent armour / magic penetration (lethality and flat penetration do not answer stacked resistances).
pub(crate) const ARMOR_PEN: [i64; 5] = [3036, 6694, 3033, 3071, 3302];
pub(crate) const MAGIC_PEN: [i64; 4] = [3135, 3137, 8010, 3302];
pub(crate) const HP_SHRED_PHYSICAL: [i64; 2] = [3153, 3036];
pub(crate) const HP_SHRED_MAGIC: [i64; 1] = [6653];
const ANTI_CRIT: [i64; 1] = [3143];

pub struct Enemy {
    pub champion: String,
    pub key: String,
    pub items: Vec<i64>,
    pub opponent: bool,
}

pub(crate) struct Items<'a>(pub(crate) &'a Value);
impl Items<'_> {
    pub(crate) fn it(&self, id: i64) -> &Value {
        &self.0[id.to_string()]
    }
    pub(crate) fn tag(&self, id: i64, t: &str) -> bool {
        self.it(id)["tags"].as_array().is_some_and(|a| a.iter().any(|x| x == t))
    }
    pub(crate) fn gold(&self, id: i64) -> f64 {
        self.it(id)["gold"].as_f64().unwrap_or(0.0)
    }
    pub(crate) fn name(&self, id: i64) -> String {
        self.it(id)["name"].as_str().unwrap_or("").to_string()
    }
    pub(crate) fn boots(&self, id: i64) -> bool {
        self.tag(id, "Boots") && self.gold(id) >= 900.0
    }
    /// The pair you buy first: Sorcerer's Shoes for Spellslinger's Shoes, which is its upgrade late in a game.
    /// Players' final items name the upgrade, and a suggestion to buy it would be one nobody can follow at that point.
    pub(crate) fn first_pair(&self, id: i64) -> i64 {
        self.direct(id).into_iter().find(|p| self.boots(*p)).unwrap_or(id)
    }
    /// A finished item of Summoner's Rift that the shop sells (not a component, not another mode's copy).
    pub(crate) fn finished(&self, id: i64) -> bool {
        let it = self.it(id);
        id < 10_000
            && it.is_object()
            && it["store"] != false
            && it["maps11"] != false
            && (self.boots(id) || (it["into"].as_array().map_or(true, |a| a.is_empty()) && self.gold(id) >= 2000.0))
    }
    /// Every item `id` is built from, at any depth.
    pub(crate) fn parts(&self, id: i64, out: &mut Vec<i64>) {
        for p in self.it(id)["from"].as_array().into_iter().flatten().filter_map(|x| x.as_i64().or_else(|| x.as_str().and_then(|s| s.parse().ok()))) {
            if !out.contains(&p) {
                out.push(p);
                self.parts(p, out);
            }
        }
    }
    /// The items `id` is combined from, one level down.
    pub(crate) fn direct(&self, id: i64) -> Vec<i64> {
        self.it(id)["from"].as_array().into_iter().flatten().filter_map(|x| x.as_i64().or_else(|| x.as_str().and_then(|s| s.parse().ok()))).collect()
    }
    fn all_finished(&self, f: impl Fn(i64) -> bool) -> Vec<i64> {
        self.0.as_object().into_iter().flatten().filter_map(|(k, _)| k.parse().ok()).filter(|id| self.finished(*id) && f(*id)).collect()
    }
}

/// Items the statistics list in their transformed form; you buy the base form.
pub(crate) const BASE_FORM: [(i64, i64); 3] = [(3040, 3003), (3042, 3004), (3121, 3119)];
const BOOTS: i64 = 1001;
const MERCS: i64 = 3111;
const STEELCAPS: i64 = 3047;

/// The damage an enemy deals now: what they bought decides once it is clear (an attack damage Teemo), else the champion.
fn damage_kind(db: &Items, e: &Enemy) -> Option<&'static str> {
    let gold = |tags: &[&str]| e.items.iter().filter(|id| tags.iter().any(|t| db.tag(**id, t))).map(|id| db.gold(*id)).sum::<f64>();
    let (ap, ad) = (gold(&["SpellDamage"]), gold(&["Damage", "CriticalStrike"]));
    if ap.max(ad) >= 800.0 && ap >= ad * 1.5 {
        return Some("magic");
    }
    if ap.max(ad) >= 800.0 && ad >= ap * 1.5 {
        return Some("physical");
    }
    let p = crate::coach::profile(&e.key)?;
    let d = |k: &str| p["damage"][k].as_f64().unwrap_or(0.0);
    if d("magic") >= 0.6 {
        Some("magic")
    } else if d("physical") >= 0.6 {
        Some("physical")
    } else {
        None
    }
}

/// Gold still needed for `id`: the recipe minus what is in the bag (each owned part counts once).
fn need(db: &Items, id: i64, bag: &mut Vec<i64>) -> f64 {
    if let Some(i) = bag.iter().position(|x| *x == id) {
        bag.remove(i);
        return 0.0;
    }
    let parts = db.direct(id);
    if parts.is_empty() {
        return db.gold(id);
    }
    let combine = (db.gold(id) - parts.iter().map(|p| db.gold(*p)).sum::<f64>()).max(0.0);
    let mut rest = 0.0;
    for p in parts {
        rest += need(db, p, bag);
    }
    combine + rest
}

struct Part {
    id: i64,
    score: f64,
    reason: String,
    boots: bool,
}

/// Which boots, and when: "before" the item, "early" (plain Boots on the first back) or "after" the first item. None once you own a pair.
/// Mercury's Treads into magic damage with hard crowd control or magic poke from range, Plated Steelcaps into a basic
/// attacker, each only if players of the champion buy them; plain Boots early as a melee champion into a ranged one.
pub(crate) fn boots_choice(db: &Items, me_key: &str, my_items: &[i64], opponent: Option<&Enemy>, pool: &HashMap<i64, (f64, f64)>, default_boots: Option<i64>) -> Option<(i64, &'static str, String)> {
    let me_ranged = crate::coach::profile(me_key).is_some_and(|p| p["ranged"] == true);
    let kind = opponent.and_then(|o| damage_kind(db, o));
    let them = opponent.map(|o| o.champion.clone()).unwrap_or_else(|| "your opponent".to_string());
    let prof = opponent.and_then(|o| crate::coach::profile(&o.key));
    let pn = |k: &str| prof.map(|p| p[k].as_f64().unwrap_or(0.0)).unwrap_or(0.0);
    let opp_ranged = prof.is_some_and(|p| p["ranged"] == true);
    // plain Boots are a step on the way: the upgrade is still to be chosen
    let have_boots = my_items.iter().any(|id| *id != BOOTS && db.boots(*id));
    let bought = |id: i64| db.it(id).is_object() && pool.iter().any(|(p, x)| x.0 >= 5.0 && (*p == id || db.boots(*p) && db.first_pair(*p) == id));
    let usual = default_boots.filter(|id| db.it(*id).is_object()).map(|id| db.first_pair(id));
    if have_boots {
        None
    } else if kind == Some("magic") && pn("cc") >= 3.0 && bought(MERCS) {
        Some((MERCS, "before", format!("{them} deals magic damage and has hard crowd control")))
    } else if kind == Some("magic") && opp_ranged && !me_ranged && bought(MERCS) {
        Some((MERCS, "before", format!("{them} pokes you with magic damage from range: resist and speed to reach them")))
    } else if kind == Some("physical") && pn("sustained_dps") >= 3.0 && bought(STEELCAPS) {
        Some((STEELCAPS, "before", format!("{them} fights with basic attacks, Steelcaps blunt them")))
    } else if opponent.is_some() && opp_ranged && !me_ranged {
        usual.map(|id| (id, "early", format!("{them} is ranged: plain Boots on the first back to dodge and close the gap")))
    } else {
        usual.map(|id| (id, "after", format!("nothing about {them} calls for early boots")))
    }
}

/// The way to the next item (`target`) against the lane opponent: which part first, whether boots come before it,
/// and, with `gold` known, what to buy right now.
/// Parts: the one that defends against the opponent's damage first; health first when behind in lane; else damage.
/// Boots before the item: Mercury's Treads into magic damage with hard crowd control or magic poke from range, Plated Steelcaps into a basic
/// attacker, each only if players of the champion buy them; plain Boots early as a melee champion into a ranged one.
#[allow(clippy::too_many_arguments)]
pub fn buy_plan(
    me_key: &str,
    my_items: &[i64],
    gold: Option<f64>,
    lane_gold: Option<f64>,
    target: i64,
    opponent: Option<&Enemy>,
    pool: &HashMap<i64, (f64, f64)>,
    default_boots: Option<i64>,
    items: &Value,
) -> Value {
    let db = Items(items);
    let target = BASE_FORM.iter().find(|(shown, _)| *shown == target).map(|(_, bought)| *bought).unwrap_or(target);
    if !db.it(target).is_object() {
        return Value::Null;
    }
    let me = crate::coach::profile(me_key);
    let mine = |k: &str| me.map(|p| p["damage"][k].as_f64().unwrap_or(0.0)).unwrap_or(0.0);
    let kind = opponent.and_then(|o| damage_kind(&db, o));
    let them = opponent.map(|o| o.champion.clone()).unwrap_or_else(|| "your opponent".to_string());
    let cost = |id: i64| need(&db, id, &mut my_items.to_vec());
    let owned = |id: i64| my_items.contains(&id);

    // ---- boots; on the way to a pair of boots there is nothing more to choose ----
    let boots = if db.boots(target) { None } else { boots_choice(&db, me_key, my_items, opponent, pool, default_boots) };

    // ---- the parts of the item, by what matters against this opponent ----
    let defence = match kind {
        Some("magic") => "SpellBlock",
        Some("physical") => "Armor",
        _ => "",
    };
    let rate = |id: i64| -> (f64, String) {
        if !defence.is_empty() && db.tag(id, defence) {
            return (3.0, format!("{them} deals {} damage", kind.unwrap_or("")));
        }
        if lane_gold.is_some_and(|g| g <= -300.0) && db.tag(id, "Health") {
            return (2.0, "you are behind in lane: health first".to_string());
        }
        if (mine("magic") >= 0.55 && db.tag(id, "SpellDamage")) || (mine("physical") >= 0.55 && db.tag(id, "Damage")) {
            let why = if lane_gold.is_some_and(|g| g >= 300.0) { "you are ahead: damage first" } else { "damage first" };
            return (1.0 + db.gold(id) / 10_000.0, why.to_string());
        }
        (db.gold(id) / 10_000.0, String::new())
    };
    let mut order: Vec<Part> = Vec::new();
    let mut bag = my_items.to_vec();
    for d in db.direct(target) {
        if let Some(i) = bag.iter().position(|x| *x == d) {
            bag.remove(i);
            continue;
        }
        if order.iter().any(|p| p.id == d) {
            continue;
        }
        let (score, reason) = rate(d);
        order.push(Part { id: d, score, reason, boots: false });
    }
    if let Some((id, when, why)) = &boots {
        if *when == "before" {
            order.push(Part { id: *id, score: 4.0, reason: why.clone(), boots: true });
        } else if *when == "early" && !owned(BOOTS) {
            order.push(Part { id: BOOTS, score: 3.5, reason: why.clone(), boots: true });
        }
    }
    order.sort_by(|a, b| b.score.total_cmp(&a.score));

    // ---- with the gold at hand ----
    let full = cost(target);
    let boots_first = boots.as_ref().is_some_and(|b| b.1 == "before");
    let mut now = Value::Null;
    let mut save = Value::Null;
    if let Some(g) = gold {
        if g >= full && !boots_first {
            now = json!({ "id": target, "name": db.name(target), "gold": full, "reason": "you can finish it", "finish": true });
        } else {
            for p in &order {
                if cost(p.id) <= g {
                    now = json!({ "id": p.id, "name": db.name(p.id), "gold": cost(p.id), "reason": p.reason });
                    break;
                }
                let mut subs: Vec<(f64, String, i64)> = db
                    .direct(p.id)
                    .into_iter()
                    .filter(|s| !owned(*s))
                    .map(|s| {
                        let (score, why) = rate(s);
                        (score, why, s)
                    })
                    .collect();
                subs.sort_by(|a, b| b.0.total_cmp(&a.0));
                if let Some(s) = subs.iter().find(|s| db.gold(s.2) <= g) {
                    now = json!({ "id": s.2, "name": db.name(s.2), "gold": db.gold(s.2), "reason": if s.1.is_empty() && p.boots { p.reason.clone() } else { s.1.clone() }, "toward": db.name(p.id) });
                    break;
                }
            }
            if now.is_null() {
                if let Some(p) = order.first() {
                    save = json!({ "id": p.id, "name": db.name(p.id), "missing": (cost(p.id) - g).max(0.0) });
                }
            }
        }
    }
    json!({
        "target": { "id": target, "name": db.name(target), "gold": full },
        "now": now, "save": save, "kind": kind,
        "order": order.iter().map(|p| json!({ "id": p.id, "name": db.name(p.id), "gold": cost(p.id), "reason": p.reason, "boots": p.boots })).collect::<Vec<_>>(),
        "boots": boots.as_ref().map(|(id, when, why)| json!({ "id": id, "name": db.name(*id), "gold": cost(*id), "when": when, "reason": why })),
    })
}

struct Need {
    kind: &'static str,
    title: &'static str,
    threat: f64,
    now: bool,
    reason: String,
    candidates: Vec<i64>,
    /// The cheap part to start with carries this tag ("" = one of the anti-heal parts, "-" = none).
    part_tag: &'static str,
}

fn list(names: &[String]) -> String {
    match names.len() {
        0 => String::new(),
        1 => names[0].clone(),
        n => format!("{} and {}", names[..n - 1].join(", "), names[n - 1]),
    }
}

/// `pool`: item id -> (pick rate in percent, win rate 0..1) for the user's champion and lane.
pub fn advise(me_key: &str, lane: &str, my_items: &[i64], enemies: &[Enemy], pool: &HashMap<i64, (f64, f64)>, items: &Value) -> Vec<Value> {
    advise_for(me_key, lane, my_items, enemies, pool, items, &[])
}

/// `advise`, where an item that is in the build anyway (`planned`) answers a need before any other.
pub fn advise_for(me_key: &str, lane: &str, my_items: &[i64], enemies: &[Enemy], pool: &HashMap<i64, (f64, f64)>, items: &Value, planned: &[i64]) -> Vec<Value> {
    let db = Items(items);
    let prof = |key: &str| crate::coach::profile(key);
    let n = |p: Option<&Value>, k: &str| p.map(|p| p[k].as_f64().unwrap_or(0.0)).unwrap_or(0.0);
    let dmg = |p: Option<&Value>, k: &str| p.map(|p| p["damage"][k].as_f64().unwrap_or(0.0)).unwrap_or(0.0);
    let me = prof(me_key);
    let (phys, magic) = (dmg(me, "physical") >= 0.55, dmg(me, "magic") >= 0.55);
    let ranged = me.is_some_and(|p| p["ranged"] == true);
    let tanky = n(me, "tankiness") >= 2.0;

    let weight = |e: &Enemy| if e.opponent { 1.0 } else { 0.5 };
    let tagged = |e: &Enemy, tags: &[&str]| -> Vec<i64> { e.items.iter().copied().filter(|id| tags.iter().any(|t| db.tag(*id, t))).collect() };
    let gold_of = |ids: &[i64]| ids.iter().map(|id| db.gold(*id)).sum::<f64>();
    let has_finished = |e: &Enemy, tags: &[&str]| tagged(e, tags).iter().any(|id| db.finished(*id) && !db.boots(*id));
    let opp = enemies.iter().find(|e| e.opponent);
    let names_of = |ids: &[i64]| -> Vec<String> {
        let mut v: Vec<i64> = ids.to_vec();
        v.sort_by(|a, b| db.gold(*b).total_cmp(&db.gold(*a)));
        v.dedup();
        v.iter().take(3).map(|id| db.name(*id)).collect()
    };

    let mut needs: Vec<Need> = Vec::new();

    // ---- their damage: magic -> magic resist, physical -> armour ----
    for (kind, title, dmg_tags, share, defence, word, stat) in [
        ("mr", "Magic resist", &["SpellDamage"][..], "magic", "SpellBlock", "magic", "ability power"),
        ("armor", "Armour", &["Damage", "CriticalStrike"][..], "physical", "Armor", "physical", "attack damage"),
    ] {
        let by_nature = |e: &Enemy| dmg(prof(&e.key), share) >= 0.6 && n(prof(&e.key), "damage_rating") >= 2.0;
        let threat: f64 = enemies
            .iter()
            .map(|e| {
                weight(e)
                    * (gold_of(&tagged(e, dmg_tags))
                        + if !by_nature(e) {
                            0.0
                        } else if e.opponent {
                            700.0
                        } else {
                            400.0
                        })
            })
            .sum();
        if threat < 700.0 {
            continue;
        }
        let builders: Vec<&Enemy> = enemies.iter().filter(|e| has_finished(e, dmg_tags)).collect();
        let now = opp.is_some_and(|o| has_finished(o, dmg_tags)) || builders.len() >= 3;
        let mut reason = match opp {
            Some(o) if !tagged(o, dmg_tags).is_empty() => format!("{} has {}", o.champion, list(&names_of(&tagged(o, dmg_tags)))),
            Some(o) if by_nature(o) => format!("{} deals mostly {word} damage", o.champion),
            _ => String::new(),
        };
        let others: Vec<String> =
            enemies.iter().filter(|e| !e.opponent && (gold_of(&tagged(e, dmg_tags)) >= 1000.0 || (reason.is_empty() && by_nature(e)))).map(|e| e.champion.clone()).collect();
        if !others.is_empty() {
            reason = if reason.is_empty() {
                format!("{} bring {word} damage", list(&others))
            } else {
                format!("{reason}; {} also build{} {stat}", list(&others), if others.len() == 1 { "s" } else { "" })
            };
        }
        needs.push(Need { kind, title, threat, now, reason, candidates: db.all_finished(|id| db.tag(id, defence)), part_tag: defence });
    }

    // ---- healing -> anti-heal ----
    {
        let heals = |e: &Enemy| n(prof(&e.key), "healing") >= 2.0;
        let tags = ["LifeSteal", "SpellVamp"];
        let threat: f64 = enemies
            .iter()
            .map(|e| {
                weight(e) * gold_of(&tagged(e, &tags))
                    + if heals(e) {
                        if e.opponent {
                            1500.0
                        } else {
                            500.0
                        }
                    } else {
                        0.0
                    }
            })
            .sum();
        if threat >= 1500.0 {
            let healers: Vec<String> = enemies.iter().filter(|e| heals(e)).map(|e| e.champion.clone()).collect();
            let sustain: Vec<i64> = enemies.iter().flat_map(|e| tagged(e, &tags)).filter(|id| db.finished(*id)).collect();
            let reason = match (healers.is_empty(), sustain.is_empty()) {
                (false, true) => format!("{} heal{} a lot", list(&healers), if healers.len() == 1 { "s" } else { "" }),
                (false, false) => format!("{} heal{} a lot, and they have {}", list(&healers), if healers.len() == 1 { "s" } else { "" }, list(&names_of(&sustain))),
                (true, _) => format!("They have {}", list(&names_of(&enemies.iter().flat_map(|e| tagged(e, &tags)).collect::<Vec<_>>()))),
            };
            let now = opp.is_some_and(|o| heals(o) || has_finished(o, &tags));
            needs.push(Need {
                kind: "antiheal",
                title: "Anti-heal",
                threat,
                now,
                reason,
                candidates: ANTIHEAL.iter().copied().filter(|id| db.finished(*id)).collect(),
                part_tag: "",
            });
        }
    }

    // ---- their resistances -> penetration (only the kind of damage you deal) ----
    for (kind, title, on, defence, word, candidates) in
        [("armorpen", "Armour penetration", phys, "Armor", "armour", &ARMOR_PEN[..]), ("magicpen", "Magic penetration", magic, "SpellBlock", "magic resist", &MAGIC_PEN[..])]
    {
        if !on {
            continue;
        }
        let tags = [defence];
        let threat: f64 = enemies.iter().map(|e| weight(e) * gold_of(&tagged(e, &tags).into_iter().filter(|id| !db.boots(*id)).collect::<Vec<_>>())).sum();
        let builders: Vec<&Enemy> = enemies.iter().filter(|e| has_finished(e, &tags)).collect();
        if threat < 2000.0 && builders.len() < 2 {
            continue;
        }
        let who: Vec<String> = enemies.iter().filter(|e| gold_of(&tagged(e, &tags)) >= 800.0).map(|e| e.champion.clone()).collect();
        let bought: Vec<i64> = enemies.iter().flat_map(|e| tagged(e, &tags)).filter(|id| !db.boots(*id)).collect();
        let reason = format!("{} build{} {word}: {}", list(&who), if who.len() == 1 { "s" } else { "" }, list(&names_of(&bought)));
        let now = builders.len() >= 2 || opp.is_some_and(|o| has_finished(o, &tags));
        needs.push(Need {
            kind,
            title,
            threat,
            now,
            reason,
            candidates: candidates.iter().copied().filter(|id| db.finished(*id)).collect(),
            part_tag: if kind == "armorpen" { "ArmorPenetration" } else { "MagicPenetration" },
        });
    }

    // ---- stacked health -> percent health damage ----
    if phys || magic {
        let stackers: Vec<(&Enemy, usize)> =
            enemies.iter().map(|e| (e, e.items.iter().filter(|id| db.finished(**id) && !db.boots(**id) && db.tag(**id, "Health")).count())).filter(|(_, c)| *c > 0).collect();
        let total: usize = stackers.iter().map(|(_, c)| c).sum();
        let opp_count = stackers.iter().find(|(e, _)| e.opponent).map(|(_, c)| *c).unwrap_or(0);
        if total >= 3 || opp_count >= 2 {
            let who: Vec<String> = stackers.iter().map(|(e, _)| e.champion.clone()).collect();
            let candidates: &[i64] = if phys { &HP_SHRED_PHYSICAL } else { &HP_SHRED_MAGIC };
            needs.push(Need {
                kind: "hp",
                title: "Percent health damage",
                threat: total as f64 * 900.0 + opp_count as f64 * 900.0,
                now: opp_count >= 2 || total >= 4,
                reason: format!("{} stack{} health ({total} health items finished)", list(&who), if who.len() == 1 { "s" } else { "" }),
                candidates: candidates.iter().copied().filter(|id| db.finished(*id)).collect(),
                part_tag: "-",
            });
        }
    }

    // ---- crit -> Randuin's, for champions that stand in front ----
    if tanky {
        let tags = ["CriticalStrike"];
        let threat: f64 = enemies.iter().map(|e| weight(e) * gold_of(&tagged(e, &tags))).sum();
        if threat >= 2500.0 {
            let who: Vec<String> = enemies.iter().filter(|e| has_finished(e, &tags)).map(|e| e.champion.clone()).collect();
            if !who.is_empty() {
                let bought: Vec<i64> = enemies.iter().flat_map(|e| tagged(e, &tags)).collect();
                needs.push(Need {
                    kind: "crit",
                    title: "Against crit",
                    threat,
                    now: who.len() >= 2 || opp.is_some_and(|o| has_finished(o, &tags)),
                    reason: format!("{} build{} crit: {}", list(&who), if who.len() == 1 { "s" } else { "" }, list(&names_of(&bought))),
                    candidates: ANTI_CRIT.iter().copied().filter(|id| db.finished(*id)).collect(),
                    part_tag: "Armor",
                });
            }
        }
    }

    // ---- the item for each need ----
    let fit = |id: i64| -> f64 {
        let mut f = 0.0;
        let (ad, ap) = (db.tag(id, "Damage"), db.tag(id, "SpellDamage"));
        if db.tag(id, "Health") && (tanky || !ranged) {
            f += 2.0;
        }
        if ad {
            f += if phys { 2.0 } else { -4.0 };
        }
        if ap {
            f += if magic { 2.0 } else { -4.0 };
        }
        if !ad && !ap && ranged && !tanky {
            f -= 2.0;
        }
        if lane != "UTILITY" && (db.tag(id, "Aura") || db.tag(id, "ManaRegen")) {
            f -= 3.0;
        }
        f
    };
    let score = |id: i64| pool.get(&id).map(|(pick, _)| *pick).unwrap_or(0.0) + fit(id) * 3.0;
    let have_boots = my_items.iter().any(|id| *id != BOOTS && db.boots(*id));
    let rated = |id: i64| json!({ "id": id, "name": db.name(id), "gold": db.gold(id), "pick": pool.get(&id).map(|x| x.0), "winrate": pool.get(&id).map(|x| x.1) });

    let mut out: Vec<(bool, bool, f64, Value)> = Vec::new();
    for need in needs {
        let have = my_items.iter().copied().find(|id| need.candidates.contains(id) && !db.boots(*id));
        // on equal scores the first of the list wins
        let best = |boots: bool| need.candidates.iter().rev().copied().filter(|id| db.boots(*id) == boots).max_by(|a, b| score(*a).total_cmp(&score(*b)));
        // an item nobody on your champion buys and that does not fit its kind is no advice
        let in_build = planned.iter().copied().find(|id| need.candidates.contains(id) && !db.boots(*id));
        let item = in_build.or_else(|| best(false)).filter(|id| pool.contains_key(id) || fit(*id) >= 0.0);
        let boots = if have_boots { None } else { best(true) };
        if have.is_none() && item.is_none() && boots.is_none() {
            continue;
        }
        let part = item.filter(|_| have.is_none()).and_then(|id| {
            let mut parts = Vec::new();
            db.parts(id, &mut parts);
            parts
                .into_iter()
                .filter(|p| match need.part_tag {
                    "-" => false,
                    "" => ANTIHEAL.contains(p),
                    t => db.tag(*p, t),
                })
                .min_by(|a, b| db.gold(*a).total_cmp(&db.gold(*b)))
        });
        let v = json!({
            "kind": need.kind, "title": need.title, "now": need.now, "threat": need.threat.round(), "reason": need.reason,
            "have": have.map(|id| json!({ "id": id, "name": db.name(id) })),
            "item": if have.is_some() { Value::Null } else { item.map(rated).unwrap_or(Value::Null) },
            "boots": boots.map(rated),
            "part": part.map(|p| json!({ "id": p, "name": db.name(p), "gold": db.gold(p), "owned": my_items.contains(&p) })),
        });
        out.push((have.is_some(), !need.now, -need.threat, v));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.total_cmp(&b.2)));
    out.into_iter().take(5).map(|x| x.3).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn items() -> Value {
        let it = |name: &str, gold: i64, tags: &[&str], from: &[i64], into: &[i64]| json!({ "name": name, "gold": gold, "tags": tags, "from": from.iter().map(|x| x.to_string()).collect::<Vec<_>>(), "into": into.iter().map(|x| x.to_string()).collect::<Vec<_>>(), "maps11": true, "store": true });
        json!({
            "3115": it("Nashor's Tooth", 2900, &["AttackSpeed", "SpellDamage"], &[], &[]),
            "1052": it("Amplifying Tome", 400, &["SpellDamage"], &[], &[3115]),
            "4401": it("Force of Nature", 2800, &["Health", "SpellBlock"], &[1057], &[]),
            "3065": it("Spirit Visage", 2700, &["Health", "SpellBlock"], &[1033], &[]),
            "3102": it("Banshee's Veil", 3000, &["SpellDamage", "SpellBlock"], &[1033], &[]),
            "3190": it("Locket of the Iron Solari", 2200, &["Health", "SpellBlock", "Armor", "Aura"], &[1033], &[]),
            "323190": it("Locket of the Iron Solari", 2200, &["Health", "SpellBlock"], &[], &[]),
            "1033": it("Null-Magic Mantle", 400, &["SpellBlock"], &[], &[1057, 3065]),
            "1057": it("Negatron Cloak", 850, &["SpellBlock"], &[1033], &[4401]),
            "3111": it("Mercury's Treads", 1250, &["Boots", "SpellBlock"], &[1033], &[3173]),
            "3047": it("Plated Steelcaps", 1200, &["Boots", "Armor"], &[], &[3174]),
            "3033": it("Mortal Reminder", 3000, &["Damage", "CriticalStrike", "ArmorPenetration"], &[3123], &[]),
            "6609": it("Chempunk Chainsword", 3000, &["Health", "Damage"], &[3123], &[]),
            "3165": it("Morellonomicon", 2850, &["Health", "SpellDamage"], &[3916], &[]),
            "3075": it("Thornmail", 2450, &["Health", "Armor"], &[3076], &[]),
            "3123": it("Executioner's Calling", 800, &["Damage"], &[], &[3033, 6609]),
            "3916": it("Oblivion Orb", 800, &["SpellDamage"], &[], &[3165]),
            "3076": it("Bramble Vest", 800, &["Armor"], &[], &[3075]),
            "3036": it("Lord Dominik's Regards", 3100, &["Damage", "CriticalStrike", "ArmorPenetration"], &[3035], &[]),
            "3035": it("Last Whisper", 1450, &["Damage", "ArmorPenetration"], &[], &[3036]),
            "3143": it("Randuin's Omen", 2700, &["Health", "Armor"], &[], &[]),
            "3110": it("Frozen Heart", 2500, &["Armor", "Mana", "Aura"], &[], &[]),
            "3072": it("Bloodthirster", 3400, &["Damage", "LifeSteal"], &[], &[]),
        })
    }
    fn enemy(key: &str, items: &[i64], opponent: bool) -> Enemy {
        Enemy { champion: key.to_string(), key: key.to_string(), items: items.to_vec(), opponent }
    }
    fn find<'a>(v: &'a [Value], kind: &str) -> Option<&'a Value> {
        v.iter().find(|x| x["kind"] == kind)
    }

    #[test]
    fn trundle_against_teemo_gets_magic_resist_and_it_turns_urgent_once_teemo_finishes_an_item() {
        let db = items();
        let pool: HashMap<i64, (f64, f64)> = [(3065, (12.0, 0.53)), (4401, (4.0, 0.55))].into();
        // minute one: nothing bought, Teemo is magic damage by nature
        let early = advise("Trundle", "TOP", &[], &[enemy("Teemo", &[], true), enemy("Garen", &[], false)], &pool, &db);
        let mr = find(&early, "mr").expect("magic resist comes up from the champion alone");
        assert_eq!((mr["now"].as_bool(), mr["reason"].as_str()), (Some(false), Some("Teemo deals mostly magic damage")));
        assert_eq!(mr["item"]["id"], 3065, "the item Trundle players buy most, not the mage or support one");
        assert_eq!((mr["boots"]["id"].as_i64(), mr["part"]["id"].as_i64()), (Some(3111), Some(1033)));
        // Teemo finished Nashor's Tooth
        let later = advise("Trundle", "TOP", &[1033], &[enemy("Teemo", &[3115, 1052], true)], &pool, &db);
        let mr = find(&later, "mr").unwrap();
        assert_eq!((mr["now"].as_bool(), mr["reason"].as_str()), (Some(true), Some("Teemo has Nashor's Tooth and Amplifying Tome")));
        assert_eq!(mr["part"]["owned"], true);
        assert_eq!(later[0]["kind"], "mr", "urgent needs come first");
        // bought: the line stays, as covered, and moves to the end
        let done = advise(
            "Trundle",
            "TOP",
            &[3065, 3111],
            &[enemy("Teemo", &[3115], true), enemy("Aatrox", &[], false), enemy("Soraka", &[], false), enemy("Vladimir", &[], false)],
            &pool,
            &db,
        );
        let mr = find(&done, "mr").unwrap();
        assert_eq!((mr["have"]["id"].as_i64(), mr["item"].is_null(), mr["boots"].is_null()), (Some(3065), true, true));
        assert_eq!(done.last().unwrap()["kind"], "mr");
    }

    fn recipes() -> Value {
        let it = |name: &str, gold: i64, tags: &[&str], from: &[i64]| json!({ "name": name, "gold": gold, "tags": tags, "from": from.iter().map(|x| x.to_string()).collect::<Vec<_>>(), "into": [], "maps11": true, "store": true });
        json!({
            "3065": it("Spirit Visage", 2700, &["Health", "SpellBlock"], &[3211, 3067]),
            "3211": it("Spectre's Cowl", 1250, &["Health", "SpellBlock"], &[1028, 1033]),
            "3067": it("Kindlegem", 800, &["Health"], &[1028]),
            "1028": it("Ruby Crystal", 400, &["Health"], &[]),
            "1033": it("Null-Magic Mantle", 400, &["SpellBlock"], &[]),
            "1029": it("Cloth Armor", 300, &["Armor"], &[]),
            "1036": it("Long Sword", 350, &["Damage"], &[]),
            "1001": it("Boots", 300, &["Boots"], &[]),
            "3111": it("Mercury's Treads", 1250, &["Boots", "SpellBlock"], &[1001, 1033]),
            "3047": it("Plated Steelcaps", 1200, &["Boots", "Armor"], &[1001, 1029]),
            "3006": it("Berserker's Greaves", 1100, &["Boots"], &[1001]),
            "3078": it("Trinity Force", 3333, &["Health", "Damage"], &[3057, 3044]),
            "3057": it("Sheen", 900, &[], &[]),
            "3044": it("Phage", 1100, &["Health", "Damage"], &[1028, 1036]),
        })
    }

    #[test]
    fn buy_plan_orders_the_parts_against_the_opponent_and_moves_boots_forward_when_the_matchup_asks() {
        let db = recipes();
        let pool: HashMap<i64, (f64, f64)> = [(3111, (30.0, 0.5)), (3047, (12.0, 0.5))].into();
        let ids = |v: &Value| v["order"].as_array().unwrap().iter().map(|p| p["id"].as_i64().unwrap()).collect::<Vec<_>>();
        // Trundle into Teemo: Mercury's Treads before Spirit Visage, then the magic resist part, then the rest
        let teemo = enemy("Teemo", &[], true);
        let p = buy_plan("Trundle", &[], None, None, 3065, Some(&teemo), &pool, Some(3006), &db);
        assert_eq!(ids(&p), [3111, 3211, 3067]);
        assert_eq!((p["boots"]["id"].as_i64(), p["boots"]["when"].as_str(), p["now"].is_null()), (Some(3111), Some("before"), true));
        // 450 gold: not enough for the boots, so their magic resist part
        let p = buy_plan("Trundle", &[], Some(450.0), None, 3065, Some(&teemo), &pool, Some(3006), &db);
        assert_eq!((p["now"]["id"].as_i64(), p["now"]["toward"].as_str(), p["now"]["reason"].as_str()), (Some(1033), Some("Mercury's Treads"), Some("Teemo deals magic damage")));
        // nothing affordable: say what to save for
        let p = buy_plan("Trundle", &[], Some(200.0), None, 3065, Some(&teemo), &pool, Some(3006), &db);
        assert_eq!((p["now"].is_null(), p["save"]["id"].as_i64(), p["save"]["missing"].as_f64()), (true, Some(3111), Some(1050.0)));
        // boots owned: no boots advice, the item's own parts, and what is owned is not asked for again
        let p = buy_plan("Trundle", &[3111, 3211], Some(900.0), None, 3065, Some(&teemo), &pool, Some(3006), &db);
        assert_eq!((p["boots"].is_null(), ids(&p), p["now"]["id"].as_i64(), p["target"]["gold"].as_f64()), (true, vec![3067], Some(3067), Some(1450.0)));
        // plain Boots in the bag: the upgrade is still advised, and the Boots count toward it
        let p = buy_plan("Trundle", &[1001], None, None, 3065, Some(&teemo), &pool, Some(3006), &db);
        assert_eq!((p["boots"]["id"].as_i64(), p["boots"]["gold"].as_f64()), (Some(3111), Some(1250.0 - 300.0)));
        // an attack damage Teemo is answered by what he bought: Steelcaps instead of Mercury's Treads
        let odd = enemy("Teemo", &[1036, 1036, 1036], true);
        assert_eq!(buy_plan("Trundle", &[], None, None, 3065, Some(&odd), &pool, Some(3006), &db)["boots"]["id"], 3047);
        // melee into melee without a reason: the usual boots after the item; ahead takes damage, behind takes health
        let garen = enemy("Garen", &[], true);
        let p = buy_plan("Trundle", &[], Some(3400.0), Some(400.0), 3078, Some(&garen), &pool, Some(3006), &db);
        assert_eq!((p["boots"]["id"].as_i64(), p["boots"]["when"].as_str(), p["order"][0]["reason"].as_str()), (Some(3006), Some("after"), Some("you are ahead: damage first")));
        assert_eq!((p["now"]["id"].as_i64(), p["now"]["finish"].as_bool()), (Some(3078), Some(true)));
        let p = buy_plan("Trundle", &[], Some(1100.0), Some(-400.0), 3078, Some(&garen), &pool, Some(3006), &db);
        assert_eq!((p["now"]["id"].as_i64(), p["now"]["reason"].as_str()), (Some(3044), Some("you are behind in lane: health first")));
        assert!(buy_plan("Trundle", &[], None, None, 999, None, &pool, None, &db).is_null());
    }

    #[test]
    fn healing_brings_anti_heal_that_fits_the_champion_with_its_cheap_part() {
        let db = items();
        let pool = HashMap::new();
        let foes = [enemy("Aatrox", &[3072], true), enemy("Soraka", &[], false)];
        let ad = advise("Trundle", "TOP", &[], &foes, &pool, &db);
        let a = find(&ad, "antiheal").unwrap();
        assert!(a["now"] == true && a["reason"].as_str().unwrap().contains("heal a lot"), "{a}");
        assert!([3033, 6609, 3075].contains(&a["item"]["id"].as_i64().unwrap()), "{a}");
        assert!([3123, 3076].contains(&a["part"]["id"].as_i64().unwrap()));
        let ap = advise("Ryze", "MIDDLE", &[], &foes, &pool, &db);
        assert_eq!((find(&ap, "antiheal").unwrap()["item"]["id"].as_i64(), find(&ap, "antiheal").unwrap()["part"]["id"].as_i64()), (Some(3165), Some(3916)));
    }

    #[test]
    fn armour_stacking_brings_penetration_only_for_physical_damage_and_copies_of_other_modes_are_never_advised() {
        let db = items();
        let pool = HashMap::new();
        let foes = [enemy("Malphite", &[3075, 3143], true), enemy("Rammus", &[3110], false)];
        let yi = advise("MasterYi", "JUNGLE", &[], &foes, &pool, &db);
        let pen = find(&yi, "armorpen").expect("physical damage against three armour items");
        assert_eq!((pen["item"]["id"].as_i64(), pen["part"]["id"].as_i64(), pen["now"].as_bool()), (Some(3036), Some(3035), Some(true)));
        assert!(find(&yi, "hp").is_some(), "three finished health items");
        let ryze = advise("Ryze", "MIDDLE", &[], &foes, &pool, &db);
        assert!(find(&ryze, "armorpen").is_none());
        for list in [&yi, &ryze] {
            assert!(list.iter().all(|x| x["item"]["id"].as_i64().unwrap_or(0) < 10_000));
        }
        assert!(advise("Trundle", "TOP", &[], &[], &pool, &db).is_empty());
    }
}
