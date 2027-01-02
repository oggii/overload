//! The one item build the app suggests. Live, Draft, Builds, the overlay and the item set in the game's shop all read
//! it from here, so they can never name two different builds.
//! It starts from the core most players of the champion buy, adds boots and the usual late items, and then follows the
//! game: what you own counts, and an item that answers the enemy team takes a place in the build instead of standing
//! next to it as a second suggestion. The steps are in buying order; the first one you do not own is the next to buy.

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::counter::{advise_for, boots_choice, Enemy, Items, ANTIHEAL, ARMOR_PEN, BASE_FORM, HP_SHRED_MAGIC, HP_SHRED_PHYSICAL, MAGIC_PEN};

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}

/// Items besides boots in a full inventory.
const SLOTS: usize = 5;
/// Items of the core: always shown first, and never pushed out by a late item.
const CORE: usize = 3;
/// The game allows one item per group: everything built from one of these parts ...
const GROUP_PART: [i64; 6] = [3077, 3035, 3057, 3070, 4630, 6660]; // Tiamat, Last Whisper, Sheen, Tear, Blighting Jewel, Bami's Cinder
/// ... and these, which share a passive but no part (Lifeline, spell shield).
const GROUP_LIST: [&[i64]; 2] = [&[3053, 3156, 6673, 3003, 3040], &[3102, 3814]];
/// The support's start item, and what it turns into for free once its quest is done: never something to save gold for.
const WORLD_ATLAS: i64 = 3865;
const QUEST_ITEMS: [i64; 5] = [3869, 3870, 3871, 3876, 3877];
/// Items whose point is the team, whatever their stats say.
const TEAM: [i64; 13] = [2065, 2524, 3050, 3107, 3109, 3190, 3222, 3504, 4005, 6616, 6617, 6620, 6621];
/// Bought early on purpose and finished much later: owning one does not mean "finish this next".
const EARLY_PARTS: [i64; 3] = [1001, 3070, 1082]; // Boots, Tear of the Goddess, Dark Seal
/// A part worth less than this goes into many items and says nothing about which one you are building.
const STARTED_GOLD: f64 = 700.0;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Role {
    Core,
    Late,
    /// answers the enemy team
    Answer,
    /// bought by you, not part of the suggestion
    Own,
    Boots,
    /// what World Atlas turns into
    Quest,
}

struct Step {
    /// What you buy and hold in the shop (Archangel's Staff, not Seraph's Embrace).
    id: i64,
    role: Role,
    have: bool,
    reason: String,
}

fn base(id: i64) -> i64 {
    BASE_FORM.iter().find(|(shown, _)| *shown == id).map(|(_, bought)| *bought).unwrap_or(id)
}

fn ids(v: &Value) -> Vec<i64> {
    arr(v).iter().filter_map(Value::as_i64).collect()
}

/// The most picked path of a length.
fn top_path(core: &Value, len: &str) -> Vec<i64> {
    let mut best: Option<&Value> = None;
    for p in arr(&core[len]) {
        if best.map_or(true, |b| p["pickrate"].as_f64().unwrap_or(0.0) > b["pickrate"].as_f64().unwrap_or(0.0)) {
            best = Some(p);
        }
    }
    best.map(|p| ids(&p["itemIds"])).unwrap_or_default()
}

/// Whether the game refuses to let you hold both.
fn clash(db: &Items, a: i64, b: i64) -> bool {
    if a == b {
        return true;
    }
    if GROUP_LIST.iter().any(|g| g.contains(&a) && g.contains(&b)) {
        return true;
    }
    let parts = |id: i64| {
        let mut v = Vec::new();
        db.parts(id, &mut v);
        v
    };
    let (pa, pb) = (parts(a), parts(b));
    GROUP_PART.iter().any(|g| pa.contains(g) && pb.contains(g))
}

/// What an item is for, in a few words a new player understands.
fn purpose(db: &Items, id: i64) -> &'static str {
    let damage = ["Damage", "SpellDamage", "CriticalStrike", "AttackSpeed"].iter().any(|t| db.tag(id, t));
    if QUEST_ITEMS.contains(&id) {
        "Free: World Atlas turns into it when its quest is done"
    } else if db.boots(id) && !db.tag(id, "Armor") && !db.tag(id, "SpellBlock") {
        "To move faster"
    } else if TEAM.contains(&id) {
        "To help your team"
    } else if ANTIHEAL.contains(&id) {
        "Against healing"
    } else if MAGIC_PEN.contains(&id) {
        "Against magic resist"
    } else if ARMOR_PEN.contains(&id) {
        "Against armour"
    } else if HP_SHRED_PHYSICAL.contains(&id) || HP_SHRED_MAGIC.contains(&id) {
        "Against high health"
    } else if db.tag(id, "SpellBlock") && db.tag(id, "Armor") {
        "To survive longer"
    } else if db.tag(id, "SpellBlock") {
        "Against magic damage"
    } else if db.tag(id, "Armor") {
        "Against physical damage"
    } else if db.tag(id, "LifeSteal") || db.tag(id, "SpellVamp") {
        "To heal in fights"
    } else if db.tag(id, "Health") && damage {
        "For damage and health"
    } else if db.tag(id, "Health") {
        "To survive longer"
    } else if damage {
        "For more damage"
    } else {
        "To help your team"
    }
}

/// Why the enemy team asks for an item, in one sentence a new player understands. The exact reason (who built what)
/// stays available as `detail`.
fn plain(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "armor" => "The enemy team deals a lot of physical damage",
        "mr" => "The enemy team deals a lot of magic damage",
        "antiheal" => "The enemy team heals a lot",
        "armorpen" => "The enemy team builds a lot of armour",
        "magicpen" => "The enemy team builds a lot of magic resist",
        "hp" => "The enemy team has a lot of health",
        "crit" => "The enemy team hits hard with critical strikes",
        _ => return None,
    })
}

/// The part of `id` (any depth) in the bag that shows you have started it.
fn started(db: &Items, id: i64, bag: &[i64]) -> Option<i64> {
    let mut parts = Vec::new();
    db.parts(id, &mut parts);
    parts.into_iter().find(|p| bag.contains(p) && !EARLY_PARTS.contains(p) && db.gold(*p) >= STARTED_GOLD)
}

/// `build`: the shaped build of the champion and lane (provider.rs). `start`: the opening against this lane opponent,
/// when it is known; else the usual one. Without enemies and items this is the standard build.
#[allow(clippy::too_many_arguments)]
pub fn plan(me_key: &str, lane: &str, build: &Value, start: Option<Vec<i64>>, my_items: &[i64], enemies: &[Enemy], pool: &HashMap<i64, (f64, f64)>, items: &Value) -> Value {
    let db = Items(items);
    let core_json = &build["core"];
    let known = |id: &i64| db.it(*id).is_object();
    let usable = |id: i64| known(&id) && !db.boots(id) && !QUEST_ITEMS.contains(&id);

    // ---- the standard build: core, then the items that usually follow it ----
    let mut core: Vec<i64> = top_path(core_json, "3");
    if core.is_empty() {
        core = top_path(core_json, "2");
    }
    // a support's quest item has a place of its own, so one item less is bought
    let quest = if lane == "UTILITY" {
        let held = my_items.iter().find(|id| QUEST_ITEMS.contains(id)).copied();
        let usual = || core.iter().copied().find(|id| QUEST_ITEMS.contains(id));
        let popular = || QUEST_ITEMS.iter().copied().filter(|id| pool.contains_key(id)).max_by(|a, b| pool[a].0.total_cmp(&pool[b].0));
        held.map(|id| (id, true)).or_else(|| usual().or_else(popular).filter(known).map(|id| (id, false)))
    } else {
        None
    };
    let slots = SLOTS - quest.is_some() as usize;
    let mut list: Vec<i64> = Vec::new();
    for id in core.iter().map(|id| base(*id)).filter(|id| usable(*id)) {
        if !list.contains(&id) {
            list.push(id);
        }
    }
    let core_len = list.len().min(CORE);
    // a longer path counts only when it goes on from this same core
    let mut late: Vec<i64> = Vec::new();
    for len in ["5", "4"] {
        let mut paths: Vec<&Value> = arr(&core_json[len]).iter().filter(|p| ids(&p["itemIds"]).starts_with(&core)).collect();
        paths.sort_by(|a, b| b["pickrate"].as_f64().unwrap_or(0.0).total_cmp(&a["pickrate"].as_f64().unwrap_or(0.0)));
        if let Some(p) = paths.first() {
            late.extend(ids(&p["itemIds"]).into_iter().skip(core.len()));
        }
    }
    for slot in ["4", "5", "3", "2", "1"] {
        late.extend(arr(&build["options"]["items"][slot]).iter().filter_map(|o| o["id"].as_i64()));
    }
    for id in late.iter().map(|id| base(*id)) {
        if list.len() >= slots {
            break;
        }
        if usable(id) && db.finished(id) && !list.iter().any(|x| clash(&db, *x, id)) {
            list.push(id);
        }
    }

    // ---- what you own ----
    let bag: Vec<i64> = my_items.iter().map(|id| base(*id)).collect();
    let mut steps: Vec<Step> =
        list.iter().enumerate().map(|(i, id)| Step { id: *id, role: if i < core_len { Role::Core } else { Role::Late }, have: bag.contains(id), reason: String::new() }).collect();
    // finished items of your own choice take a place too; what cannot be held next to them goes
    for id in bag.iter().copied().filter(|id| db.finished(*id) && !db.boots(*id)) {
        if !steps.iter().any(|s| s.id == id) {
            steps.retain(|s| s.have || !clash(&db, s.id, id));
            steps.push(Step { id, role: Role::Own, have: true, reason: String::new() });
        }
    }
    steps.sort_by_key(|s| !s.have); // stable: bought ones first, the rest keeps its order
    let owned = steps.iter().filter(|s| s.have).count();

    // ---- the answer to the enemy team ----
    let planned: Vec<i64> = steps.iter().map(|s| s.id).collect();
    let needs = advise_for(me_key, lane, my_items, enemies, pool, items, &planned);
    let open: Vec<&Value> = needs.iter().filter(|n| n["have"].is_null()).collect();
    let plain_of: HashMap<&str, &str> = needs.iter().filter_map(|n| Some((n["reason"].as_str()?, plain(n["kind"].as_str()?)?))).collect();
    let simple = |why: &str| plain_of.get(why).copied().unwrap_or(why).to_string();
    let answers: Vec<(&Value, i64)> = open.iter().filter_map(|n| n["item"]["id"].as_i64().map(|id| (*n, base(id)))).collect();
    // one at a time, and the one you already hold a part of stays
    let urgent = answers
        .iter()
        .filter(|(n, id)| n["now"] == true && !steps.iter().any(|s| s.have && clash(&db, s.id, *id)))
        .max_by_key(|(_, id)| started(&db, *id, &bag).is_some() as u8 * 2 + steps.iter().any(|s| s.id == *id) as u8);
    // max_by_key returns the last of equals; the list is sorted by urgency, so take the first of the best
    let urgent = urgent.and_then(|best| {
        let rank = |id: i64| started(&db, id, &bag).is_some() as u8 * 2 + steps.iter().any(|s| s.id == id) as u8;
        let top = rank(best.1);
        answers.iter().find(|(n, id)| n["now"] == true && rank(*id) == top && !steps.iter().any(|s| s.have && clash(&db, s.id, *id)))
    });
    // with a full inventory there is no place left: it stays a situational item
    if let Some((need, id)) = urgent.filter(|_| owned < slots) {
        let reason = need["reason"].as_str().unwrap_or("").to_string();
        if let Some(s) = steps.iter_mut().find(|s| s.id == *id && s.role == Role::Core) {
            s.reason = reason;
        } else {
            steps.retain(|s| s.have || !clash(&db, s.id, *id));
            // as early as players of the champion really buy it, never before the first item; else after the core
            let sold_as = |place: usize| arr(&build["options"]["items"][(place + 1).to_string()]).iter().any(|o| o["id"].as_i64().map(base) == Some(*id));
            let at = (owned.max(1)..CORE).find(|p| sold_as(*p)).unwrap_or(owned.max(CORE)).min(steps.len());
            steps.insert(at, Step { id: *id, role: Role::Answer, have: false, reason });
        }
    }
    while steps.len() > slots {
        match steps.iter().rposition(|s| !s.have && s.role != Role::Answer) {
            Some(i) => {
                steps.remove(i);
            }
            None => break,
        }
    }
    // finish what you started: it moves to the front of what is still to buy
    if let Some(first) = steps.iter().position(|s| !s.have) {
        if let Some(i) = (first..steps.len()).find(|i| started(&db, steps[*i].id, &bag).is_some()) {
            let s = steps.remove(i);
            steps.insert(first, s);
        }
    }

    // ---- boots ----
    let have_boots = bag.iter().copied().find(|id| db.boots(*id));
    let lane_opp = enemies.iter().find(|e| e.opponent);
    let boots = match have_boots {
        Some(id) => Some((Step { id, role: Role::Boots, have: true, reason: String::new() }, false)),
        None => boots_choice(&db, me_key, my_items, lane_opp, pool, build["boots"].as_i64()).map(|(id, when, why)| {
            // nothing about the lane asks for special boots: the whole enemy team may
            let team = if when == "after" { open.iter().find(|n| n["now"] == true && n["boots"]["pick"].as_f64().is_some_and(|p| p >= 5.0)) } else { None };
            let (id, reason) = match team.and_then(|n| Some((n["boots"]["id"].as_i64()?, n["reason"].as_str()?.to_string()))) {
                Some((id, why)) => (db.first_pair(id), why),
                None => (id, if when == "after" { String::new() } else { why }),
            };
            (Step { id, role: Role::Boots, have: false, reason }, when == "before")
        }),
    };
    if let Some((b, before)) = boots {
        let at = if b.have {
            steps.iter().filter(|s| s.have).count().min(1)
        } else if before {
            steps.iter().filter(|s| s.have).count()
        } else {
            steps.iter().filter(|s| s.have).count().max(1)
        };
        steps.insert(at.min(steps.len()), b);
    }
    if let Some((id, have)) = quest {
        steps.push(Step { id, role: Role::Quest, have, reason: String::new() });
    }

    // ---- as the app shows it: each owned part is ticked off once, in buying order ----
    let mut rest = bag.clone();
    for s in steps.iter().filter(|s| s.have) {
        if let Some(i) = rest.iter().position(|x| *x == s.id) {
            rest.remove(i);
        }
    }
    let next = steps.iter().find(|s| !s.have && s.role != Role::Quest).map(|s| s.id);
    let started_with = next.and_then(|id| started(&db, id, &bag));
    let rated = |id: i64| {
        let x = pool.get(&id).or_else(|| pool.iter().find(|(p, _)| db.boots(**p) && db.first_pair(**p) == id).map(|(_, x)| x));
        (x.map(|x| x.0), x.map(|x| x.1))
    };
    let rows: Vec<Value> = steps
        .iter()
        .map(|s| {
            let parts: Vec<Value> = if s.have || s.role == Role::Quest {
                vec![]
            } else {
                db.direct(s.id)
                    .into_iter()
                    .filter(|p| known(p))
                    .map(|p| {
                        let have = rest.iter().position(|x| *x == p).map(|i| rest.remove(i)).is_some();
                        json!({ "id": p, "name": db.name(p), "gold": db.gold(p), "have": have })
                    })
                    .collect()
            };
            let role = match s.role {
                Role::Core => "core",
                Role::Late => "late",
                Role::Answer => "answer",
                Role::Own => "own",
                Role::Boots => "boots",
                Role::Quest => "quest",
            };
            let (pick, winrate) = rated(s.id);
            json!({ "id": s.id, "name": db.name(s.id), "gold": db.gold(s.id), "role": role, "have": s.have, "reason": if s.reason.is_empty() { Value::Null } else { json!(simple(&s.reason)) }, "detail": if s.reason.is_empty() { Value::Null } else { json!(s.reason) },
                "purpose": purpose(&db, s.id), "parts": parts, "pick": pick, "winrate": winrate })
        })
        .collect();

    // ---- situational: first what this enemy team asks for, then what players swap in ----
    let mut situational: Vec<Value> = Vec::new();
    let mut taken: Vec<i64> = steps.iter().map(|s| s.id).collect();
    let owned_ids: Vec<i64> = steps.iter().filter(|s| s.have).map(|s| s.id).collect();
    let mut add = |id: i64, reason: Option<&str>| {
        if situational.len() >= 6 || taken.contains(&id) || !db.finished(id) || db.boots(id) || owned_ids.iter().any(|o| clash(&db, *o, id)) {
            return;
        }
        taken.push(id);
        let (pick, winrate) = rated(id);
        situational.push(json!({ "id": id, "name": db.name(id), "gold": db.gold(id), "purpose": purpose(&db, id), "reason": reason.map(simple), "detail": reason, "pick": pick, "winrate": winrate }));
    };
    for (n, id) in &answers {
        add(*id, n["reason"].as_str());
    }
    let mut popular: Vec<(i64, f64)> = pool.iter().map(|(id, x)| (base(*id), x.0)).collect();
    popular.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    for (id, _) in popular {
        add(id, None);
    }

    let mut start: Vec<i64> = start.filter(|s| !s.is_empty()).unwrap_or_else(|| ids(&build["startItems"])).into_iter().filter(known).collect();
    // every support starts with it; the recorded starts leave it out
    if lane == "UTILITY" && known(&WORLD_ATLAS) && !start.is_empty() && !start.contains(&WORLD_ATLAS) {
        start.insert(0, WORLD_ATLAS);
    }
    json!({
        "start": start, "steps": rows, "next": next, "started": started_with.map(|id| json!({ "id": id, "name": db.name(id) })),
        "situational": situational,
    })
}

/// The same build as an item set for the game's shop, in the four groups the app shows. Items are `{ id, count }`.
pub fn shop_blocks(plan: &Value) -> Vec<Value> {
    let block = |kind: &str, list: Vec<i64>| {
        let mut rows: Vec<(i64, i64)> = Vec::new();
        for id in list {
            match rows.iter_mut().find(|r| r.0 == id) {
                Some(r) => r.1 += 1,
                None => rows.push((id, 1)),
            }
        }
        json!({ "type": kind, "items": rows.iter().map(|(id, n)| json!({ "id": id.to_string(), "count": n })).collect::<Vec<_>>() })
    };
    let steps = arr(&plan["steps"]);
    let id = |v: &Value| v["id"].as_i64();
    let order: Vec<i64> =
        steps.iter().filter(|s| s["role"] == "core" || s["role"] == "boots").flat_map(|s| arr(&s["parts"]).iter().filter_map(id).chain(id(s)).collect::<Vec<_>>()).collect();
    [
        block("Starting items", ids(&plan["start"])),
        block("Build order", order),
        block("Finished build", steps.iter().filter_map(id).collect()),
        block("Situational items", arr(&plan["situational"]).iter().filter_map(id).collect()),
    ]
    .into_iter()
    .filter(|b| !arr(&b["items"]).is_empty())
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn items() -> Value {
        let it = |name: &str, gold: i64, tags: &[&str], from: &[i64]| json!({ "name": name, "gold": gold, "tags": tags, "from": from.iter().map(|x| x.to_string()).collect::<Vec<_>>(), "into": [], "maps11": true, "store": true });
        json!({
            "3074": it("Ravenous Hydra", 3300, &["Damage", "LifeSteal"], &[3077, 3133]),
            "3748": it("Titanic Hydra", 3300, &["Damage", "Health"], &[3077, 1028]),
            "3077": it("Tiamat", 1200, &["Damage"], &[1036]),
            "3133": it("Caulfield's Warhammer", 1100, &["Damage"], &[1036, 1036]),
            "3078": it("Trinity Force", 3333, &["Damage", "Health"], &[3057, 3044]),
            "3057": it("Sheen", 900, &[], &[]),
            "3044": it("Phage", 1100, &["Health", "Damage"], &[1028, 1036]),
            "3181": it("Hullbreaker", 3000, &["Damage", "Health"], &[3044]),
            "6333": it("Death's Dance", 3300, &["Damage", "Armor"], &[3133]),
            "3153": it("Blade of The Ruined King", 3200, &["Damage", "LifeSteal"], &[]),
            "3065": it("Spirit Visage", 2700, &["Health", "SpellBlock"], &[3067]),
            "3067": it("Kindlegem", 800, &["Health"], &[1028]),
            "3115": it("Nashor's Tooth", 2900, &["AttackSpeed", "SpellDamage"], &[]),
            "3003": it("Archangel's Staff", 2900, &["SpellDamage", "Mana"], &[3070]),
            "3070": it("Tear of the Goddess", 400, &["Mana"], &[]),
            "1028": it("Ruby Crystal", 400, &["Health"], &[]),
            "1036": it("Long Sword", 350, &["Damage"], &[]),
            "1029": it("Cloth Armor", 300, &["Armor"], &[]),
            "1033": it("Null-Magic Mantle", 400, &["SpellBlock"], &[]),
            "3009": it("Boots of Swiftness", 1000, &["Boots"], &[1001]),
            "3170": it("Swiftmarch", 1000, &["Boots"], &[3009]),
            "3173": it("Chainlaced Crushers", 1250, &["Boots", "SpellBlock"], &[3111]),
            "3190": it("Locket of the Iron Solari", 2200, &["Health", "SpellBlock", "Armor"], &[3067]),
            "3865": it("World Atlas", 400, &["Health", "GoldPer"], &[]),
            "3867": it("Bounty of Worlds", 400, &["GoldPer"], &[]),
            "3869": it("Celestial Opposition", 400, &["Health", "GoldPer"], &[3867]),
            "3876": it("Solstice Sleigh", 400, &["Health", "GoldPer"], &[3867]),
            "1001": it("Boots", 300, &["Boots"], &[]),
            "3047": it("Plated Steelcaps", 1200, &["Boots", "Armor"], &[1001, 1029]),
            "3111": it("Mercury's Treads", 1250, &["Boots", "SpellBlock"], &[1001, 1033]),
            "1055": it("Doran's Blade", 450, &["Damage"], &[]),
            "2003": it("Health Potion", 50, &[], &[]),
        })
    }
    /// Trundle: the most picked 5-item path starts with other items than the most picked core, as it does for one in nine real builds.
    fn build(visage_slot: &str) -> Value {
        let mut b = json!({
            "startItems": [1055, 2003], "boots": 3047,
            "core": {
                "3": [{ "itemIds": [3074, 3078, 3181], "pickrate": 20.0 }, { "itemIds": [3153, 3078, 3181], "pickrate": 9.0 }],
                "4": [{ "itemIds": [3074, 3078, 3181, 6333], "pickrate": 3.0 }],
                "5": [{ "itemIds": [3153, 3078, 3181, 6333, 3065], "pickrate": 2.0 }],
            },
            "options": { "items": { "4": [{ "id": 3748, "pickrate": 9.0 }, { "id": 3153, "pickrate": 8.0 }] }, "boots": [] },
        });
        b["options"]["items"][visage_slot] = json!([{ "id": 3065, "pickrate": 7.0 }]);
        b
    }
    fn pool() -> HashMap<i64, (f64, f64)> {
        [(3074, (40.0, 0.5)), (3748, (9.0, 0.5)), (3153, (8.0, 0.5)), (3065, (7.0, 0.5)), (3047, (47.0, 0.5)), (3111, (25.0, 0.5))].into()
    }
    fn enemy(key: &str, items: &[i64], opponent: bool) -> Enemy {
        Enemy { champion: key.to_string(), key: key.to_string(), items: items.to_vec(), opponent }
    }
    fn steps(p: &Value) -> Vec<i64> {
        arr(&p["steps"]).iter().map(|s| s["id"].as_i64().unwrap()).collect()
    }
    fn step(p: &Value, id: i64) -> Value {
        arr(&p["steps"]).iter().find(|s| s["id"] == id).cloned().unwrap_or(Value::Null)
    }
    fn run(mine: &[i64], foes: &[Enemy]) -> Value {
        plan("Trundle", "TOP", &build("2"), None, mine, foes, &pool(), &items())
    }

    #[test]
    fn the_standard_build_goes_on_from_the_most_picked_core_and_holds_no_two_items_of_one_group() {
        let p = run(&[], &[]);
        assert_eq!(steps(&p), [3074, 3047, 3078, 3181, 6333, 3153], "core, boots second, then the late items; no second hydra");
        assert_eq!((p["next"].as_i64(), p["start"].clone()), (Some(3074), json!([1055, 2003])));
        assert_eq!(step(&p, 3074)["parts"].as_array().unwrap().len(), 2);
        let s = arr(&p["situational"]);
        assert!(s.iter().all(|x| x["reason"].is_null()) && s.iter().any(|x| x["id"] == 3065 && x["purpose"] == "Against magic damage"), "{p}");
    }

    #[test]
    fn the_first_open_step_is_always_the_next_one_to_buy() {
        for mine in [&[][..], &[3077], &[3074], &[3074, 3047], &[3074, 3047, 3044], &[3074, 3047, 3078, 3181, 6333, 3153]] {
            let p = run(mine, &[enemy("Teemo", &[3115], true)]);
            let first = arr(&p["steps"]).iter().find(|s| s["have"] == false).and_then(|s| s["id"].as_i64());
            assert_eq!(p["next"].as_i64(), first, "{mine:?}");
            assert!(arr(&p["steps"]).len() <= 6, "{mine:?}");
        }
        assert!(run(&[3074, 3047, 3078, 3181, 6333, 3153], &[])["next"].is_null(), "full build: nothing left to buy");
    }

    #[test]
    fn an_urgent_answer_takes_a_place_in_the_build_and_stays_there_while_you_buy() {
        let foes = || [enemy("Teemo", &[3115], true)];
        // nothing bought: the first item stays first, Mercury's Treads come before it against Teemo
        let p = run(&[], &foes());
        assert_eq!(steps(&p)[..3], [3111, 3074, 3065]);
        let v = step(&p, 3065);
        assert!(v["role"] == "answer" && v["detail"].as_str().unwrap().contains("Nashor's Tooth") && v["reason"] == "The enemy team deals a lot of magic damage", "{v}");
        assert!(arr(&p["situational"]).iter().all(|x| x["id"] != 3065), "never in two places");
        assert_eq!(steps(&p).len(), 6);
        // first item and boots bought: the answer is next, and a finished answer counts as bought
        assert_eq!(run(&[3074, 3111], &foes())["next"], 3065);
        assert_eq!(run(&[3074, 3111, 3065], &foes())["next"], 3078);
        // players never buy it second: it waits until the core stands
        let p = plan("Trundle", "TOP", &build("5"), None, &[3074, 3111], &foes(), &pool(), &items());
        assert_eq!((p["next"].as_i64(), steps(&p)[4]), (Some(3078), 3065));
        // not urgent yet: no change to the build, but it leads the situational items with its reason
        let p = run(&[], &[enemy("Teemo", &[], true)]);
        assert!(!steps(&p).contains(&3065));
        assert_eq!((p["situational"][0]["id"].as_i64(), p["situational"][0]["detail"].as_str()), (Some(3065), Some("Teemo deals mostly magic damage")));
        assert_eq!(p["situational"][0]["reason"], "The enemy team deals a lot of magic damage");
    }

    #[test]
    fn what_you_own_shapes_the_build() {
        // a hydra of your own choice: the other one goes
        let p = run(&[3748], &[]);
        assert!(steps(&p)[0] == 3748 && !steps(&p).contains(&3074) && p["next"] == 3047, "{p}");
        // a started item comes first, a cheap part that fits many items decides nothing
        let p = run(&[3057], &[]);
        assert_eq!((p["next"].as_i64(), p["started"]["id"].as_i64()), (Some(3078), Some(3057)));
        assert_eq!(run(&[1028], &[])["next"], 3074);
        // plain Boots are a part: the pair is still to buy, with that part ticked off
        let p = run(&[3074, 1001], &[]);
        assert!(p["next"] == 3047 && step(&p, 3047)["have"] == false && step(&p, 3047)["parts"][0]["have"] == true, "{p}");
        // each owned part is ticked off once
        let p = run(&[3044], &[]);
        let ticks: usize = arr(&p["steps"]).iter().flat_map(|s| arr(&s["parts"])).filter(|x| x["id"] == 3044 && x["have"] == true).count();
        assert_eq!(ticks, 1);
        // Seraph's Embrace is Archangel's Staff once bought
        let b = json!({ "core": { "3": [{ "itemIds": [3040], "pickrate": 5.0 }] } });
        let p = plan("Ryze", "MIDDLE", &b, None, &[3040], &[], &HashMap::new(), &items());
        assert_eq!((steps(&p), p["next"].is_null()), (vec![3003], true));
    }

    #[test]
    fn boots_are_the_pair_you_can_buy_not_its_late_upgrade() {
        let mut b = build("2");
        b["boots"] = json!(3170);
        let p = plan("Trundle", "TOP", &b, None, &[3074], &[], &pool(), &items());
        assert_eq!((p["next"].as_i64(), step(&p, 3009)["purpose"].as_str()), (Some(3009), Some("To move faster")));
        // the lane asks for Mercury's Treads; the data knows only what they become
        let pool: HashMap<i64, (f64, f64)> = [(3173, (60.0, 0.5))].into();
        let p = plan("Trundle", "TOP", &b, None, &[], &[enemy("Teemo", &[], true)], &pool, &items());
        assert_eq!((p["next"].as_i64(), step(&p, 3111)["pick"].as_f64()), (Some(3111), Some(60.0)));
        // once upgraded, the pair you wear is the one shown
        let p = plan("Trundle", "TOP", &b, None, &[3074, 3170], &[], &pool, &items());
        assert!(step(&p, 3170)["have"] == true && step(&p, 3009).is_null());
    }

    #[test]
    fn a_support_starts_with_world_atlas_and_never_saves_gold_for_its_upgrade() {
        let b = json!({ "startItems": [2003, 2003], "boots": 3009, "core": { "3": [{ "itemIds": [3190, 3876, 3065], "pickrate": 9.0 }] } });
        let run = |mine: &[i64]| plan("Thresh", "UTILITY", &b, None, mine, &[], &HashMap::new(), &items());
        let p = run(&[]);
        assert_eq!((p["start"].clone(), steps(&p)), (json!([3865, 2003, 2003]), vec![3190, 3009, 3065, 3876]));
        assert!(step(&p, 3876)["role"] == "quest" && step(&p, 3190)["purpose"] == "To help your team", "{p}");
        let p = run(&[3190, 3009, 3065, 3867]);
        assert!(p["next"].is_null() && step(&p, 3876)["have"] == false, "only the quest is open: nothing to buy");
        // the upgrade you picked yourself is the one in the build
        assert_eq!(steps(&run(&[3190, 3869])), [3190, 3009, 3065, 3869]);
        assert!(plan("Thresh", "TOP", &b, None, &[], &[], &HashMap::new(), &items())["start"] == json!([2003, 2003]));
    }

    #[test]
    fn missing_data_gives_an_empty_build_and_a_known_start_replaces_the_usual_one() {
        let p = plan("Trundle", "TOP", &Value::Null, None, &[], &[], &HashMap::new(), &items());
        assert!(arr(&p["steps"]).is_empty() && p["next"].is_null() && arr(&p["start"]).is_empty());
        assert!(shop_blocks(&p).is_empty());
        let p = plan("Trundle", "TOP", &build("2"), Some(vec![1028, 2003]), &[], &[], &pool(), &items());
        assert_eq!(p["start"], json!([1028, 2003]));
    }

    #[test]
    fn the_shop_gets_the_same_build_in_four_groups() {
        let p = run(&[], &[]);
        let b = shop_blocks(&p);
        assert_eq!(b.iter().map(|x| x["type"].as_str().unwrap()).collect::<Vec<_>>(), ["Starting items", "Build order", "Finished build", "Situational items"]);
        let shop = |i: usize| arr(&b[i]["items"]).iter().map(|x| x["id"].as_str().unwrap().parse().unwrap()).collect::<Vec<i64>>();
        assert_eq!(shop(2), steps(&p));
        assert_eq!(shop(1)[..3], [3077, 3133, 3074], "the parts, then the item");
    }
}
