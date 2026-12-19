//! Coach: hand-written rules for the champions the user plays (Ryze, Master Yi), taken over from OGLeague Companion.
//! A rule looks at what the two teams are (champion profiles) and, during a game, at the items the enemies finished,
//! and then picks a build variant, a rune page, swaps one item for another or gives a tip. Every result names its reason.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde_json::{json, Value};

const RULES: &str = include_str!("../coach_rules.json");
const PROFILES: &str = include_str!("../profiles.json");
/// Items that cut healing.
const ANTIHEAL: [i64; 8] = [3123, 3033, 6609, 3916, 3165, 3011, 3076, 3075];
const EARLY: [&str; 27] = [
    "Draven",
    "Renekton",
    "LeeSin",
    "Elise",
    "Pantheon",
    "Nidalee",
    "Lucian",
    "Kalista",
    "Rengar",
    "Talon",
    "Olaf",
    "Darius",
    "XinZhao",
    "JarvanIV",
    "Rell",
    "Leona",
    "Blitzcrank",
    "Pyke",
    "Thresh",
    "TahmKench",
    "Kled",
    "Sylas",
    "Qiyana",
    "Zed",
    "Ekko",
    "Vi",
    "Udyr",
];
const LATE: [&str; 24] = [
    "Kassadin",
    "Kayle",
    "Vayne",
    "Veigar",
    "Nasus",
    "Smolder",
    "AurelionSol",
    "Jax",
    "KogMaw",
    "Jinx",
    "Azir",
    "Vladimir",
    "Cassiopeia",
    "Senna",
    "Viktor",
    "Twitch",
    "Aphelios",
    "Zeri",
    "Kindred",
    "Sion",
    "Chogath",
    "Gangplank",
    "Hwei",
    "Seraphine",
];

fn rules() -> &'static Vec<Value> {
    static R: OnceLock<Vec<Value>> = OnceLock::new();
    R.get_or_init(|| serde_json::from_str(RULES).expect("bundled coach_rules.json is valid"))
}
fn profiles() -> &'static HashMap<String, Value> {
    static P: OnceLock<HashMap<String, Value>> = OnceLock::new();
    P.get_or_init(|| {
        let list: Vec<Value> = serde_json::from_str(PROFILES).expect("bundled profiles.json is valid");
        list.into_iter().filter_map(|p| Some((p["key"].as_str()?.to_lowercase(), p))).collect()
    })
}
fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase()
}
/// The profile of a champion (damage split, tankiness, healing, ...) by Data Dragon id.
pub fn profile(key: &str) -> Option<&'static Value> {
    profiles().get(&key.to_lowercase())
}
pub fn has_rules(champion: &str) -> bool {
    rules().iter().any(|r| norm(r["champion"].as_str().unwrap_or("")) == norm(champion))
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Metric {
    pub value: f64,
    pub champions: Vec<String>,
}
pub type Metrics = HashMap<String, Metric>;

/// What a team of champions adds up to. `keys` are Data Dragon ids; unknown champions are skipped.
pub fn summarize(prefix: &str, keys: &[String], out: &mut Metrics) {
    let team: Vec<&Value> = keys.iter().filter_map(|k| profiles().get(&k.to_lowercase())).collect();
    let n = |p: &Value, k: &str| p[k].as_f64().unwrap_or(0.0);
    let b = |p: &Value, k: &str| p[k].as_bool().unwrap_or(false);
    let name = |p: &Value| p["name"].as_str().unwrap_or("").to_string();
    let key_of = |p: &Value| p["key"].as_str().unwrap_or("").to_string();
    let mut count = |id: &str, f: &dyn Fn(&Value) -> bool| {
        let champions: Vec<String> = team.iter().filter(|p| f(p)).map(|p| name(p)).collect();
        out.insert(format!("{prefix}.{id}"), Metric { value: champions.len() as f64, champions });
    };
    count("ad_threats", &|p| n(&p["damage"], "physical") >= 0.6 && n(p, "damage_rating") >= 2.0);
    count("ap_threats", &|p| n(&p["damage"], "magic") >= 0.6 && n(p, "damage_rating") >= 2.0);
    count("true_sources", &|p| n(&p["damage"], "true") >= 0.15);
    count("max_hp_sources", &|p| p["max_hp_damage"] != "none");
    count("tanks", &|p| n(p, "tankiness") >= 3.0);
    count("hard_engage", &|p| n(p, "engage") >= 2.0);
    count("hard_cc", &|p| n(p, "cc") >= 3.0);
    count("burst_threats", &|p| n(p, "burst") >= 2.0 && n(p, "damage_rating") >= 2.0);
    count("dive_threats", &|p| (b(p, "assassin") && !b(p, "ranged")) || (n(p, "engage") >= 2.0 && n(p, "burst") >= 2.0));
    count("splitpushers", &|p| n(p, "splitpush") >= 2.0);
    count("late_scalers", &|p| LATE.contains(&key_of(p).as_str()));
    count("early_champs", &|p| EARLY.contains(&key_of(p).as_str()));
    count("known", &|_| true);
    let mut sum = |id: &str, f: &dyn Fn(&Value) -> f64| {
        let champions = team.iter().filter(|p| f(p) > 0.0).map(|p| name(p)).collect();
        out.insert(format!("{prefix}.{id}"), Metric { value: team.iter().map(|p| f(p)).sum(), champions });
    };
    sum("cc_total", &|p| n(p, "cc"));
    sum("healing", &|p| n(p, "healing"));
    sum("peel", &|p| n(p, "peel"));
    sum("waveclear", &|p| n(p, "waveclear"));
    sum("frontline", &|p| if !b(p, "ranged") && n(p, "tankiness") >= 2.0 { n(p, "tankiness") } else { 0.0 });
    let weight = |p: &Value| n(p, "damage_rating").max(0.5);
    let total: f64 = team.iter().map(|p| weight(p)).sum();
    for (id, kind) in [("ad_share", "physical"), ("ap_share", "magic"), ("true_share", "true")] {
        let value = if total == 0.0 { 0.0 } else { team.iter().map(|p| weight(p) * n(&p["damage"], kind)).sum::<f64>() / total };
        out.insert(format!("{prefix}.{id}"), Metric { value, champions: vec![] });
    }
}

/// During a game: finished items in enemy inventories, by what they give. `enemy_items`: (champion name, item ids);
/// `items` is the item map of the static data.
pub fn live_metrics(enemy_items: &[(String, Vec<i64>)], items: &Value, out: &mut Metrics) {
    let finished = |id: i64| {
        let it = &items[id.to_string()];
        it.is_object() && it["into"].as_array().map_or(true, |a| a.is_empty()) && it["gold"].as_i64().unwrap_or(0) >= 2200
    };
    let tagged = |id: i64, tag: &str| items[id.to_string()]["tags"].as_array().is_some_and(|t| t.iter().any(|x| x == tag));
    let mut add = |name: &str, f: &dyn Fn(i64) -> bool| {
        let mut m = Metric::default();
        for (champ, inv) in enemy_items {
            let n = inv.iter().filter(|id| f(**id)).count();
            if n > 0 {
                m.value += n as f64;
                m.champions.push(champ.clone());
            }
        }
        out.insert(format!("enemy.live.{name}"), m);
    };
    add("ad_items", &|id| finished(id) && tagged(id, "Damage"));
    add("ap_items", &|id| finished(id) && tagged(id, "SpellDamage"));
    add("armor_items", &|id| finished(id) && tagged(id, "Armor"));
    add("mr_items", &|id| finished(id) && tagged(id, "SpellBlock"));
    add("hp_items", &|id| finished(id) && tagged(id, "Health"));
    add("antiheal_items", &|id| ANTIHEAL.contains(&id));
}

fn holds(cond: &Value, m: &Metrics) -> bool {
    // a metric that does not exist (live metrics before the game) never matches
    let Some(metric) = cond[0].as_str().and_then(|k| m.get(k)) else { return false };
    let (v, x) = (metric.value, cond[2].as_f64().unwrap_or(0.0));
    match cond[1].as_str().unwrap_or("") {
        ">=" => v >= x,
        ">" => v > x,
        "<=" => v <= x,
        "<" => v < x,
        "==" => (v - x).abs() < 1e-9,
        _ => false,
    }
}

/// "{enemy.hard_cc.champions}" becomes the names, "{enemy.hard_cc}" the number.
pub fn interpolate(template: &str, m: &Metrics) -> String {
    let mut out = String::new();
    let mut rest = template;
    while let Some(i) = rest.find('{') {
        out.push_str(&rest[..i]);
        let Some(j) = rest[i..].find('}') else { break };
        let key = &rest[i + 1..i + j];
        if let Some(k) = key.strip_suffix(".champions") {
            out.push_str(&m.get(k).map(|x| x.champions.join(", ")).unwrap_or_default());
        } else if let Some(x) = m.get(key) {
            out.push_str(&format!("{}", x.value.round() as i64));
        }
        rest = &rest[i + j + 1..];
    }
    out.push_str(rest);
    out
}

/// Advice for `champion`, or None when there are no rules for it. `variant` forces a build variant chosen by hand.
/// `perks` (id -> { name }) and `perk_style` (perk id -> tree id) come from the static data and turn the rune
/// names of a page into an importable page.
pub fn advise(champion: &str, m: &Metrics, variant: Option<&str>, items: &Value, perks: &Value, perk_style: &HashMap<i64, i64>, shards: &[i64]) -> Option<Value> {
    let file = rules().iter().find(|r| norm(r["champion"].as_str().unwrap_or("")) == norm(champion))?;
    static EMPTY: Vec<Value> = Vec::new();
    let list = |v: &'static Value| v.as_array().unwrap_or(&EMPTY);
    let mut matching: Vec<&Value> = list(&file["rules"]).iter().filter(|r| r["when"].as_array().is_some_and(|w| w.iter().all(|c| holds(c, m)))).collect();
    matching.sort_by_key(|r| -r["priority"].as_i64().unwrap_or(0));
    let reason = |r: &Value| interpolate(r["reason"].as_str().unwrap_or(""), m);

    // build variant: by hand, else the strongest matching rule, else the default
    let variants = list(&file["variants"]);
    let by_rule = matching.iter().find(|r| r["kind"] == "variant");
    let variant_id = variant
        .filter(|v| variants.iter().any(|x| x["id"] == *v))
        .map(String::from)
        .or_else(|| by_rule.and_then(|r| r["variant"].as_str().map(String::from)))
        .unwrap_or_else(|| file["defaultVariant"].as_str().unwrap_or("").to_string());
    let v = variants.iter().find(|x| x["id"] == variant_id.as_str()).or(variants.first())?;
    let applies = |r: &Value| r["variants"].as_array().map_or(true, |vs| vs.iter().any(|x| x == variant_id.as_str()));

    // items: boots first, then the build; a swap replaces an item that is still in the build
    let mut build: Vec<Value> = std::iter::once(&v["boots"]).chain(v["items"].as_array().into_iter().flatten()).filter_map(Value::as_i64).map(|id| json!({ "id": id })).collect();
    for r in matching.iter().filter(|r| r["kind"] == "swap" && applies(r)) {
        let (from, to) = (r["from"].as_i64().unwrap_or(0), r["to"].as_i64().unwrap_or(0));
        if build.iter().any(|b| b["id"] == to) {
            continue;
        }
        if let Some(slot) = build.iter_mut().find(|b| b["id"] == from && b["insteadOf"].is_null()) {
            *slot = json!({ "id": to, "insteadOf": from, "reason": reason(r) });
        }
    }
    let unknown: Vec<i64> = build.iter().filter_map(|b| b["id"].as_i64()).filter(|id| items.is_object() && !items[id.to_string()].is_object()).collect();

    // rune page
    let rune_rule = matching.iter().find(|r| r["kind"] == "runes" && applies(r));
    let page_id = rune_rule.and_then(|r| r["runes"].as_str()).unwrap_or(file["defaultRunes"].as_str().unwrap_or(""));
    let pages = list(&file["runePages"]);
    let page = pages.iter().find(|p| p["id"] == page_id).or(pages.first());
    let perk_id = |name: &Value| -> Option<i64> {
        let want = norm(name.as_str()?);
        perks.as_object()?.iter().find(|(_, p)| norm(p["name"].as_str().unwrap_or("")) == want).and_then(|(id, _)| id.parse().ok())
    };
    let runes = page.map(|p| {
        let primary: Vec<Option<i64>> = p["primary"].as_array().into_iter().flatten().map(&perk_id).collect();
        let secondary: Vec<Option<i64>> = p["secondary"].as_array().into_iter().flatten().map(&perk_id).collect();
        let missing: Vec<&Value> = p["primary"].as_array().into_iter().flatten().chain(p["secondary"].as_array().into_iter().flatten()).filter(|n| perk_id(n).is_none()).collect();
        let ids: Vec<i64> = primary.iter().chain(secondary.iter()).flatten().copied().chain(shards.iter().copied()).collect();
        let complete = missing.is_empty() && primary.len() == 4 && secondary.len() == 2 && shards.len() == 3;
        let importable = if complete { json!({ "primaryStyle": perk_style.get(&ids[0]), "subStyle": perk_style.get(&ids[4]), "perks": ids }) } else { Value::Null };
        json!({ "id": p["id"], "label": p["label"], "names": p["primary"].as_array().into_iter().flatten().chain(p["secondary"].as_array().into_iter().flatten()).collect::<Vec<_>>(),
            "reason": rune_rule.map(|r| reason(r)), "page": importable, "missing": missing })
    });

    let tips: Vec<Value> = matching.iter().filter(|r| r["kind"] == "tip" && applies(r)).map(|r| json!({ "text": r["text"], "reason": reason(r) })).collect();
    let chip = |key: &str, label: &str| m.get(key).filter(|x| x.value > 0.0).map(|x| json!({ "label": label, "value": x.value, "champions": x.champions }));
    let threats: Vec<Value> = [
        ("enemy.hard_cc", "Hard CC"),
        ("enemy.dive_threats", "Divers"),
        ("enemy.burst_threats", "Burst"),
        ("enemy.hard_engage", "Engage"),
        ("enemy.tanks", "Tanks"),
        ("enemy.late_scalers", "Late scalers"),
        ("enemy.true_sources", "True damage"),
    ]
    .iter()
    .filter_map(|(k, l)| chip(k, l))
    .collect();
    Some(json!({
        "champion": file["champion"], "source": file["source"],
        "variant": { "id": v["id"], "label": v["label"], "byHand": variant.is_some_and(|x| x == variant_id), "reason": by_rule.filter(|r| r["variant"] == v["id"]).map(|r| reason(r)) },
        "variants": variants.iter().map(|x| json!({ "id": x["id"], "label": x["label"] })).collect::<Vec<_>>(),
        "build": build, "unknownItems": unknown, "runes": runes, "tips": tips, "threats": threats,
        "damage": { "physical": m.get("enemy.ad_share").map(|x| x.value), "magic": m.get("enemy.ap_share").map(|x| x.value), "true": m.get("enemy.true_share").map(|x| x.value) },
        "live": m.contains_key("enemy.live.ad_items"),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn team(keys: &[&str]) -> Vec<String> {
        keys.iter().map(|k| k.to_string()).collect()
    }
    fn perks() -> (Value, HashMap<i64, i64>) {
        let names = ["Deathfire Touch", "Manaflow Band", "Celerity", "Scorch", "Gathering Storm", "Cash Back", "Cosmic Insight", "Demolish", "Overgrowth", "Unflinching"];
        let map: serde_json::Map<String, Value> = names.iter().enumerate().map(|(i, n)| ((9000 + i).to_string(), json!({ "name": n }))).collect();
        let style = (0..10).map(|i| (9000 + i as i64, if i < 5 { 8200 } else { 8300 })).collect();
        (Value::Object(map), style)
    }

    #[test]
    fn bundled_rules_and_profiles_load_and_every_rule_is_well_formed() {
        assert!(profiles().len() > 160);
        assert!(has_rules("Ryze") && has_rules("masteryi") && has_rules("Master Yi") && !has_rules("Garen"));
        for file in rules() {
            let variants: Vec<&str> = file["variants"].as_array().unwrap().iter().map(|v| v["id"].as_str().unwrap()).collect();
            let pages: Vec<&str> = file["runePages"].as_array().unwrap().iter().map(|v| v["id"].as_str().unwrap()).collect();
            assert!(variants.contains(&file["defaultVariant"].as_str().unwrap()) && pages.contains(&file["defaultRunes"].as_str().unwrap()));
            for r in file["rules"].as_array().unwrap() {
                let id = r["id"].as_str().unwrap();
                assert!(r["when"].as_array().is_some_and(|w| !w.is_empty()), "{id}");
                match r["kind"].as_str().unwrap() {
                    "variant" => assert!(variants.contains(&r["variant"].as_str().unwrap()), "{id}"),
                    "runes" => assert!(pages.contains(&r["runes"].as_str().unwrap()), "{id}"),
                    "swap" => assert!(r["from"].is_i64() && r["to"].is_i64(), "{id}"),
                    "tip" => assert!(r["text"].is_string(), "{id}"),
                    other => panic!("{id}: unknown kind {other}"),
                }
            }
        }
    }

    #[test]
    fn ryze_goes_tanky_against_divers_and_takes_mercs_against_cc() {
        let mut m = Metrics::new();
        summarize("enemy", &team(&["Zed", "Talon", "Leona", "Amumu", "Lissandra"]), &mut m);
        summarize("ally", &team(&["Ryze", "Garen", "Jinx", "Lulu", "LeeSin"]), &mut m);
        assert!(m["enemy.dive_threats"].value >= 2.0, "{:?}", m["enemy.dive_threats"]);
        let (p, style) = perks();
        let a = advise("Ryze", &m, None, &Value::Null, &p, &style, &[5008, 5008, 5011]).unwrap();
        assert_eq!(a["variant"]["id"], "tank");
        assert!(a["variant"]["reason"].as_str().unwrap().contains("jump on you"));
        if m["enemy.hard_cc"].value >= 3.0 {
            assert_eq!(a["build"][0], json!({ "id": 3111, "insteadOf": 3158, "reason": format!("A lot of CC: {}", m["enemy.hard_cc"].champions.join(", ")) }));
            assert_eq!(a["runes"]["id"], "vs-cc");
        }
        assert_eq!(a["runes"]["page"]["perks"].as_array().unwrap().len(), 9);
        assert_eq!((a["runes"]["page"]["primaryStyle"].as_i64(), a["runes"]["page"]["subStyle"].as_i64()), (Some(8200), Some(8300)));
        // chosen by hand wins over the rule
        let b = advise("Ryze", &m, Some("burst"), &Value::Null, &p, &style, &[]).unwrap();
        assert_eq!((b["variant"]["id"].as_str(), b["variant"]["byHand"].as_bool()), (Some("burst"), Some(true)));
        assert!(b["runes"]["page"].is_null(), "no shards, no importable page");
        assert!(advise("Garen", &m, None, &Value::Null, &p, &style, &[]).is_none());
    }

    #[test]
    fn live_rules_stay_silent_before_the_game_and_count_finished_items_in_it() {
        let mut m = Metrics::new();
        summarize("enemy", &team(&["Garen"]), &mut m);
        let (p, style) = perks();
        let before = advise("MasterYi", &m, None, &Value::Null, &p, &style, &[]).unwrap();
        assert_eq!(before["live"], false);
        assert!(before["build"].as_array().unwrap().iter().all(|b| b["insteadOf"].is_null()));
        let items = json!({ "3075": { "into": [], "gold": 2450, "tags": ["Armor", "Health"] }, "3143": { "into": [], "gold": 2700, "tags": ["Armor", "Health"] }, "6665": { "into": [], "gold": 3200, "tags": ["Armor", "SpellBlock"] }, "1029": { "into": [3075], "gold": 300, "tags": ["Armor"] } });
        live_metrics(&[("Garen".into(), vec![3075, 3143, 1029]), ("Ornn".into(), vec![6665])], &items, &mut m);
        assert_eq!((m["enemy.live.armor_items"].value, m["enemy.live.antiheal_items"].value), (3.0, 1.0));
        let a = advise("MasterYi", &m, None, &items, &p, &style, &[]).unwrap();
        let swapped: Vec<&Value> = a["build"].as_array().unwrap().iter().filter(|b| !b["insteadOf"].is_null()).collect();
        assert_eq!((swapped.len(), swapped[0]["id"].as_i64(), swapped[0]["reason"].as_str()), (1, Some(3036), Some("Garen, Ornn finished armour items")));
        assert_eq!(a["tips"][0]["text"], "Anti-heal in the game: keep fights short");
    }

    #[test]
    fn interpolation_fills_names_and_numbers() {
        let mut m = Metrics::new();
        m.insert("enemy.x".into(), Metric { value: 2.0, champions: vec!["Zed".into(), "Talon".into()] });
        assert_eq!(interpolate("{enemy.x} threats: {enemy.x.champions}!", &m), "2 threats: Zed, Talon!");
        assert_eq!(interpolate("plain", &m), "plain");
    }
}
