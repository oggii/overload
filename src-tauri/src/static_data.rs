//! Static game data (Data Dragon + Community Dragon), cached on disk for 12 h.
//! Ids come from Riot's own files, never guessed (the policy of the older League apps).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::util::{now_ms, write_atomic};

const CDRAGON: &str = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default";
const TTL: Duration = Duration::from_secs(12 * 3600);

#[derive(Debug, Clone)]
pub struct Champ {
    pub id: i64,
    pub key: String,
    pub name: String,
}

#[derive(Debug, Clone)]
pub struct Style {
    pub id: i64,
    /// (slot type, perk ids)
    pub slots: Vec<(String, Vec<i64>)>,
}

/// One loaded data set: the JSON the UI gets, plus the lookups Rust needs.
#[derive(Debug)]
pub struct Data {
    pub json: Value,
    pub version: String,
    pub patch: String,
    pub champions: Vec<Champ>,
    pub perk_style: HashMap<i64, i64>,
    pub styles: Vec<Style>,
}

impl Data {
    pub fn from_json(json: Value) -> Option<Self> {
        let version = json["version"].as_str()?.to_string();
        let patch = json["patch"].as_str()?.to_string();
        let champions = json["champions"]
            .as_array()?
            .iter()
            .filter_map(|c| Some(Champ { id: c["id"].as_i64()?, key: c["key"].as_str()?.to_string(), name: c["name"].as_str()?.to_string() }))
            .collect();
        let perk_style = json["perkStyle"].as_object()?.iter().filter_map(|(k, v)| Some((k.parse().ok()?, v.as_i64()?))).collect();
        let styles = json["styles"]
            .as_array()?
            .iter()
            .filter_map(|s| {
                let slots = s["slots"]
                    .as_array()?
                    .iter()
                    .map(|sl| (sl["type"].as_str().unwrap_or("").to_string(), sl["perks"].as_array().map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default()))
                    .collect();
                Some(Style { id: s["id"].as_i64()?, slots })
            })
            .collect();
        Some(Self { json, version, patch, champions, perk_style, styles })
    }

    pub fn champ_by_id(&self, id: i64) -> Option<&Champ> {
        self.champions.iter().find(|c| c.id == id)
    }
    /// By key or display name, case-insensitive (Riot's match data says "FiddleSticks").
    pub fn champ_by_key(&self, key: &str) -> Option<&Champ> {
        let k = key.to_lowercase();
        self.champions.iter().find(|c| c.key.to_lowercase() == k || c.name.to_lowercase() == k)
    }
}

/// cdragon asset path "/lol-game-data/assets/v1/perk-images/..." → public URL (lowercased, as cdragon serves it).
pub fn cdragon_asset(p: &str) -> Value {
    if p.is_empty() {
        return Value::Null;
    }
    let lower = p.to_lowercase();
    let rest = lower.strip_prefix("/lol-game-data/assets/").unwrap_or(&lower);
    json!(format!("{CDRAGON}/{rest}"))
}

fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out
}

/// Raised when `build` adds fields, so an older cache file is replaced.
pub const SCHEMA: i64 = 3;

/// Build the UI data set from the five source files. Pure, so it is testable without the network.
pub fn build(version: &str, champs: &Value, items: &Value, perks: &Value, styles: &Value, spells: &Value) -> Value {
    let champions: Vec<Value> = champs["data"]
        .as_object()
        .map(|m| m.values().map(|c| json!({ "id": c["key"].as_str().and_then(|k| k.parse::<i64>().ok()).unwrap_or(0), "key": c["id"], "name": c["name"], "tags": c["tags"], "title": c["title"] })).collect())
        .unwrap_or_default();
    let mut item_map = Map::new();
    for (id, it) in items["data"].as_object().into_iter().flatten() {
        item_map.insert(
            id.clone(),
            json!({ "name": it["name"], "gold": it["gold"]["total"].as_i64().unwrap_or(0), "plain": it["plaintext"].as_str().unwrap_or(""),
                "from": it["from"].as_array().cloned().unwrap_or_default(), "into": it["into"].as_array().cloned().unwrap_or_default(),
                "tags": it["tags"].as_array().cloned().unwrap_or_default(), "maps11": it["maps"]["11"].as_bool().unwrap_or(true), "depth": it["depth"].as_i64().unwrap_or(1),
                // sold in the shop to everyone (no Ornn upgrade, no champion-only item)
                "store": it["inStore"] != false && it["gold"]["purchasable"] != false && it["requiredAlly"].is_null() && it["requiredChampion"].is_null() }),
        );
    }
    let mut perk_map = Map::new();
    for p in perks.as_array().into_iter().flatten() {
        if let Some(id) = p["id"].as_i64() {
            perk_map.insert(
                id.to_string(),
                json!({ "name": p["name"], "icon": cdragon_asset(p["iconPath"].as_str().unwrap_or("")), "short": strip_tags(p["shortDesc"].as_str().unwrap_or("")) }),
            );
        }
    }
    let mut perk_style = Map::new();
    let style_list: Vec<Value> = styles["styles"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|s| {
            let slots: Vec<Value> = s["slots"].as_array().into_iter().flatten().map(|sl| json!({ "type": sl["type"], "perks": sl["perks"] })).collect();
            for sl in s["slots"].as_array().into_iter().flatten() {
                if sl["type"] != "kStatMod" {
                    for id in sl["perks"].as_array().into_iter().flatten().filter_map(Value::as_i64) {
                        perk_style.insert(id.to_string(), s["id"].clone());
                    }
                }
            }
            json!({ "id": s["id"], "name": s["name"], "icon": cdragon_asset(s["iconPath"].as_str().unwrap_or("")), "slots": slots })
        })
        .collect();
    let mut spell_map = Map::new();
    for s in spells.as_array().into_iter().flatten() {
        if let Some(id) = s["id"].as_i64().filter(|id| *id != 0) {
            spell_map.insert(id.to_string(), json!({ "name": s["name"], "icon": cdragon_asset(s["iconPath"].as_str().unwrap_or("")), "cooldown": s["cooldown"] }));
        }
    }
    let patch = version.split('.').take(2).collect::<Vec<_>>().join(".");
    json!({ "schema": SCHEMA, "version": version, "patch": patch, "champions": champions, "items": item_map, "perks": perk_map, "styles": style_list, "perkStyle": perk_style, "spells": spell_map, "loadedAt": now_ms() })
}

/// The German names of the game, as the German client writes them: English text -> German text, for items (name and
/// the short line), runes (name and the short line), rune trees, summoner spells and champion titles. The interface
/// lays them over the English ones when it runs in German. Whatever is missing stays English.
pub fn german(built: &Value, champs: &Value, items: &Value, perks: &Value, styles: &Value, spells: &Value) -> Value {
    let mut out = serde_json::Map::new();
    let mut put = |en: Option<&str>, de: Option<&str>| {
        if let (Some(en), Some(de)) = (en, de) {
            let (en, de) = (en.trim(), de.trim());
            if !en.is_empty() && !de.is_empty() && en != de {
                out.entry(en.to_string()).or_insert_with(|| json!(de));
            }
        }
    };
    for (id, it) in built["items"].as_object().into_iter().flatten() {
        let de = &items["data"][id];
        put(it["name"].as_str(), de["name"].as_str());
        put(it["plain"].as_str(), de["plaintext"].as_str());
    }
    let by_id = |list: &Value| -> HashMap<String, Value> { list.as_array().into_iter().flatten().map(|x| (x["id"].to_string(), x.clone())).collect() };
    let perks_de = by_id(perks);
    for (id, p) in built["perks"].as_object().into_iter().flatten() {
        if let Some(de) = perks_de.get(id) {
            put(p["name"].as_str(), de["name"].as_str());
            put(p["short"].as_str(), de["shortDesc"].as_str().map(strip_tags).as_deref());
        }
    }
    let styles_de = by_id(&styles["styles"]);
    for s in built["styles"].as_array().into_iter().flatten() {
        put(s["name"].as_str(), styles_de.get(&s["id"].to_string()).and_then(|d| d["name"].as_str()));
    }
    let spells_de = by_id(spells);
    for (id, s) in built["spells"].as_object().into_iter().flatten() {
        put(s["name"].as_str(), spells_de.get(id).and_then(|d| d["name"].as_str()));
    }
    for c in built["champions"].as_array().into_iter().flatten() {
        let de = &champs["data"][c["key"].as_str().unwrap_or("")];
        put(c["name"].as_str(), de["name"].as_str());
        put(c["title"].as_str(), de["title"].as_str());
    }
    Value::Object(out)
}

pub struct StaticData {
    file: PathBuf,
    skins_file: PathBuf,
    data: RwLock<Option<Arc<Data>>>,
    http: reqwest::Client,
}

impl StaticData {
    pub fn new(cache_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&cache_dir);
        let http = reqwest::Client::builder().timeout(Duration::from_secs(25)).build().unwrap_or_default();
        Self { file: cache_dir.join("static.json"), skins_file: cache_dir.join("skins.json"), data: RwLock::new(None), http }
    }

    pub fn current(&self) -> Option<Arc<Data>> {
        self.data.read().unwrap().clone()
    }

    async fn get_json(&self, url: String) -> Result<Value, String> {
        let r = self.http.get(&url).send().await.map_err(|e| format!("{url}: {e}"))?;
        if !r.status().is_success() {
            return Err(format!("{} {url}", r.status().as_u16()));
        }
        r.json().await.map_err(|e| format!("{url}: {e}"))
    }

    fn fresh(file: &PathBuf, ttl: Duration) -> bool {
        std::fs::metadata(file).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map(|e| e < ttl).unwrap_or(false)
    }

    pub async fn load(&self) -> Result<Arc<Data>, String> {
        if let Some(d) = self.current() {
            return Ok(d);
        }
        // disk cache first; a stale one still serves if the network is down
        let cached = std::fs::read_to_string(&self.file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(Data::from_json).map(Arc::new);
        if let Some(d) = &cached {
            // a cache written by an older version lacks fields and is loaded again
            if Self::fresh(&self.file, TTL) && d.json["schema"] == SCHEMA {
                *self.data.write().unwrap() = Some(d.clone());
                return Ok(d.clone());
            }
        }
        match self.download().await {
            Ok(json) => {
                let _ = write_atomic(&self.file, &json.to_string());
                let d = Arc::new(Data::from_json(json).ok_or("static data came back in an unexpected shape")?);
                *self.data.write().unwrap() = Some(d.clone());
                Ok(d)
            }
            Err(e) => match cached {
                Some(d) => {
                    *self.data.write().unwrap() = Some(d.clone());
                    Ok(d)
                }
                None => Err(format!("could not load game data: {e}")),
            },
        }
    }

    async fn download(&self) -> Result<Value, String> {
        let versions = self.get_json("https://ddragon.leagueoflegends.com/api/versions.json".into()).await?;
        let version = versions[0].as_str().ok_or("no Data Dragon version")?.to_string();
        let (champs, items, perks, styles, spells) = tokio::try_join!(
            self.get_json(format!("https://ddragon.leagueoflegends.com/cdn/{version}/data/en_US/champion.json")),
            self.get_json(format!("https://ddragon.leagueoflegends.com/cdn/{version}/data/en_US/item.json")),
            self.get_json(format!("{CDRAGON}/v1/perks.json")),
            self.get_json(format!("{CDRAGON}/v1/perkstyles.json")),
            self.get_json(format!("{CDRAGON}/v1/summoner-spells.json")),
        )?;
        let mut built = build(&version, &champs, &items, &perks, &styles, &spells);
        // German names: nice to have. Without them the German interface shows the English names, as before.
        let de = CDRAGON.replace("/default", "/de_de");
        let got = tokio::try_join!(
            self.get_json(format!("https://ddragon.leagueoflegends.com/cdn/{version}/data/de_DE/champion.json")),
            self.get_json(format!("https://ddragon.leagueoflegends.com/cdn/{version}/data/de_DE/item.json")),
            self.get_json(format!("{de}/v1/perks.json")),
            self.get_json(format!("{de}/v1/perkstyles.json")),
            self.get_json(format!("{de}/v1/summoner-spells.json")),
        );
        match got {
            Ok((c, i, p, st, sp)) => built["de"] = german(&built, &c, &i, &p, &st, &sp),
            Err(e) => crate::util::log(format!("[static] german names not loaded: {e}")),
        }
        Ok(built)
    }

    /// Skins catalogue (6 MB at the source): loaded only for the Collection page, cached a week.
    pub async fn skins(&self) -> Result<Value, String> {
        if Self::fresh(&self.skins_file, Duration::from_secs(7 * 24 * 3600)) {
            if let Some(v) = std::fs::read_to_string(&self.skins_file).ok().and_then(|t| serde_json::from_str(&t).ok()) {
                return Ok(v);
            }
        }
        let raw = self.get_json(format!("{CDRAGON}/v1/skins.json")).await?;
        let mut out = Map::new();
        for s in raw.as_object().into_iter().flatten().map(|(_, v)| v) {
            let Some(id) = s["id"].as_i64() else { continue };
            out.insert(
                id.to_string(),
                json!({ "name": s["name"], "isBase": s["isBase"].as_bool().unwrap_or(false), "rarity": s["rarity"].as_str().unwrap_or("kNoRarity"),
                    "legacy": s["isLegacy"].as_bool().unwrap_or(false), "tile": cdragon_asset(s["tilePath"].as_str().unwrap_or("")), "champId": id / 1000, "line": s["skinLines"][0]["id"] }),
            );
        }
        let v = Value::Object(out);
        let _ = write_atomic(&self.skins_file, &v.to_string());
        Ok(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_the_ui_data_set_and_the_lookups() {
        let champs = json!({ "data": { "MonkeyKing": { "key": "62", "id": "MonkeyKing", "name": "Wukong", "tags": ["Fighter"], "title": "the Monkey King" } } });
        let items = json!({ "data": { "6657": { "name": "Rod of Ages", "gold": { "total": 2600 }, "from": ["1026"], "tags": ["Mana"], "maps": { "11": true } } } });
        let perks = json!([{ "id": 8229, "name": "Arcane Comet", "iconPath": "/lol-game-data/assets/v1/perk-images/Styles/Sorcery/ArcaneComet/ArcaneComet.png", "shortDesc": "Hits <b>hard</b>" }]);
        let styles = json!({ "styles": [{ "id": 8200, "name": "Sorcery", "iconPath": "/lol-game-data/assets/v1/perk-images/Styles/7202_Sorcery.png",
            "slots": [{ "type": "kKeyStone", "perks": [8229] }, { "type": "kStatMod", "perks": [5008] }] }] });
        let spells =
            json!([{ "id": 4, "name": "Flash", "iconPath": "/lol-game-data/assets/DATA/Spells/Icons2D/Summoner_flash.png", "cooldown": 300 }, { "id": 0, "name": "none" }]);
        let v = build("16.24.1", &champs, &items, &perks, &styles, &spells);
        assert_eq!(v["patch"], "16.24");
        assert_eq!(v["perks"]["8229"]["short"], "Hits hard");
        assert_eq!(v["perks"]["8229"]["icon"], format!("{CDRAGON}/v1/perk-images/styles/sorcery/arcanecomet/arcanecomet.png"));
        assert_eq!(v["perkStyle"]["8229"], 8200);
        assert!(v["perkStyle"].get("5008").is_none(), "stat shards belong to no tree");
        assert!(v["spells"].get("0").is_none());
        let de = german(
            &v,
            &json!({ "data": { "MonkeyKing": { "name": "Wukong", "title": "der König der Affen" } } }),
            &json!({ "data": { "6657": { "name": "Stab der Zeitalter" } } }),
            &json!([{ "id": 8229, "name": "Arkaner Komet", "shortDesc": "Trifft <b>hart</b>" }]),
            &json!({ "styles": [{ "id": 8200, "name": "Zauberei" }] }),
            &json!([{ "id": 4, "name": "Blitz" }]),
        );
        assert_eq!(de["Rod of Ages"], "Stab der Zeitalter");
        assert_eq!(de["Hits hard"], "Trifft hart");
        assert_eq!(de["Sorcery"], "Zauberei");
        assert_eq!(de["Flash"], "Blitz");
        assert_eq!(de["the Monkey King"], "der König der Affen");
        assert!(de.get("Wukong").is_none(), "a name that is the same in German needs no entry");
        let d = Data::from_json(v).unwrap();
        assert_eq!(d.champ_by_id(62).unwrap().key, "MonkeyKing");
        assert_eq!(d.champ_by_key("wukong").unwrap().id, 62);
        assert_eq!(d.champ_by_key("monkeyking").unwrap().id, 62);
        assert_eq!(d.perk_style[&8229], 8200);
        assert_eq!(d.styles[0].slots[0].1, vec![8229]);
    }
}
