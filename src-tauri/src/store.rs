//! Settings and LP samples as JSON files in the app's data folder.
//! Settings stay a JSON object so the UI can add fields without a Rust change; typed getters cover what Rust reads.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::util::{now_ms, write_atomic};

pub fn defaults() -> Value {
    json!({
        // filled on its own from the League client, or by hand in Settings
        "accounts": [],
        "activeAccount": "",
        "autoDetectAccount": true,      // follow whoever is logged into the League client
        "tier": "platinum_plus",        // stats bracket for builds / tier list / draft
        "displayId": null,              // null = first non-primary display
        "language": "en",               // "en" or "de"; the UI lays German over its English text
        "uiScale": 1.0,                 // text size of the app window, 1.0 to 1.6
        "alwaysOnTop": false,
        "followGameflow": true,         // jump to Draft / Live / Post-game on its own
        "autoImportRunes": false,
        "autoImportSpells": false,
        "autoItemSet": true,
        "flashKey": "D",
        "autoAccept": false,
        "mains": ["Ryze", "MasterYi"],
        // sound and banner before an objective spawns ("lead" seconds ahead) and when it is there
        "alerts": { "enabled": true, "sound": true, "voice": true, "volume": 0.6, "lead": 60,
            "kinds": { "dragon": true, "grubs": true, "herald": true, "baron": true, "scuttle": true, "buff": true, "inhib": true } },
        // in-game overlay: a click-through window over the game; widget places are shares of the game window
        "overlay": { "enabled": true, "alerts": true, "buy": true, "skill": true, "scale": 1.0, "widgets": { "alerts": { "x": 0.5, "y": 0.14 }, "buy": { "x": 0.2, "y": 0.62 }, "skill": { "x": 0.5, "y": 0.74 } } },
        "chfPer1000Rp": 7.5,            // rough, editable: used only for the skin collection value
        "notes": {}                     // matchup notes: { "Ryze": { "Zed": "text" } }
    })
}

fn read_json(file: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(file).ok()?;
    // tolerate a UTF-8 BOM (files touched by PowerShell 5)
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

pub struct Store {
    file: PathBuf,
    lp_file: PathBuf,
    settings: Mutex<Map<String, Value>>,
    lp: Mutex<HashMap<String, Vec<Value>>>,
    /// Who banned what, from champ select, for the games played with the app open (newest last).
    bans_file: PathBuf,
    bans: Mutex<Vec<Value>>,
}

impl Store {
    pub fn new(dir: &Path) -> Self {
        let _ = std::fs::create_dir_all(dir);
        let file = dir.join("settings.json");
        let lp_file = dir.join("lp-samples.json");
        let mut settings = defaults().as_object().cloned().unwrap_or_default();
        if let Some(Value::Object(saved)) = read_json(&file) {
            for (k, v) in saved {
                settings.insert(k, v);
            }
        } else {
            // A first start: simple mode is on. Someone who had the app before has no such key and is asked once.
            settings.insert("simpleMode".into(), json!(true));
            let _ = write_atomic(&file, &serde_json::to_string_pretty(&Value::Object(settings.clone())).unwrap_or_default());
        }
        let lp = read_json(&lp_file).and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
        let bans_file = dir.join("ban-records.json");
        let bans = read_json(&bans_file).and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
        Self { file, lp_file, settings: Mutex::new(settings), lp: Mutex::new(lp), bans_file, bans: Mutex::new(bans) }
    }

    pub fn all(&self) -> Value {
        Value::Object(self.settings.lock().unwrap().clone())
    }
    pub fn get(&self, key: &str) -> Value {
        self.settings.lock().unwrap().get(key).cloned().unwrap_or(Value::Null)
    }
    pub fn str(&self, key: &str) -> String {
        self.get(key).as_str().unwrap_or("").to_string()
    }
    pub fn flag(&self, key: &str) -> bool {
        self.get(key).as_bool().unwrap_or(false)
    }
    pub fn tier(&self) -> String {
        let t = self.str("tier");
        if t.is_empty() {
            "platinum_plus".into()
        } else {
            t
        }
    }
    pub fn mains(&self) -> Vec<String> {
        self.get("mains").as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
    }

    /// Merge a patch object into the settings and save. Returns the new settings.
    pub fn set(&self, patch: &Value) -> Value {
        let mut s = self.settings.lock().unwrap();
        if let Some(p) = patch.as_object() {
            for (k, v) in p {
                s.insert(k.clone(), v.clone());
            }
        }
        let all = Value::Object(s.clone());
        let _ = write_atomic(&self.file, &serde_json::to_string_pretty(&all).unwrap_or_default());
        all
    }

    /// LP sample from the client: one point per change, per Riot ID + queue.
    /// Returns `{ point, previous }` when it was new, None when nothing changed.
    pub fn add_lp_sample(&self, riot_id: &str, queue: &str, sample: Value) -> Option<Value> {
        let key = format!("{riot_id}|{queue}");
        let mut lp = self.lp.lock().unwrap();
        let list = lp.entry(key).or_default();
        let last = list.last().cloned();
        if let Some(l) = &last {
            if ["tier", "division", "lp", "wins", "losses"].iter().all(|k| l[*k] == sample[*k]) {
                return None;
            }
        }
        let mut point = sample;
        point["t"] = json!(now_ms());
        list.push(point.clone());
        if list.len() > 5000 {
            let cut = list.len() - 5000;
            list.drain(0..cut);
        }
        let _ = write_atomic(&self.lp_file, &serde_json::to_string(&*lp).unwrap_or_default());
        Some(json!({ "point": point, "previous": last }))
    }

    /// Keeps the last 200 champ selects; the same draft twice (the phase can come back) is stored once.
    pub fn add_ban_record(&self, mut record: Value) {
        let mut list = self.bans.lock().unwrap();
        if list.last().is_some_and(|l| l["picks"] == record["picks"] && l["bans"] == record["bans"]) {
            return;
        }
        record["t"] = json!(now_ms());
        list.push(record);
        if list.len() > 200 {
            let cut = list.len() - 200;
            list.drain(0..cut);
        }
        let _ = write_atomic(&self.bans_file, &serde_json::to_string(&*list).unwrap_or_default());
    }
    pub fn ban_records(&self) -> Vec<Value> {
        self.bans.lock().unwrap().clone()
    }
    pub fn lp_samples(&self, riot_id: &str) -> Value {
        json!(self.lp.lock().unwrap().get(&format!("{riot_id}|RANKED_SOLO_5x5")).cloned().unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("overload-store-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn settings_merge_defaults_and_survive_reload() {
        let dir = tmp("settings");
        let s = Store::new(&dir);
        assert_eq!(s.tier(), "platinum_plus");
        assert!(s.flag("simpleMode"), "a first start is in simple mode");
        s.set(&json!({ "tier": "emerald_plus", "newField": 3, "simpleMode": false }));
        assert!(!Store::new(&dir).flag("simpleMode"), "and stays as the player set it");
        let again = Store::new(&dir);
        assert_eq!(again.tier(), "emerald_plus");
        assert_eq!(again.get("newField"), json!(3));
        assert_eq!(again.mains(), vec!["Ryze", "MasterYi"], "defaults stay for keys never saved");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn lp_samples_skip_repeats_and_report_the_previous_point() {
        let dir = tmp("lp");
        let s = Store::new(&dir);
        let a = json!({ "tier": "PLATINUM", "division": "IV", "lp": 60, "wins": 20, "losses": 24 });
        assert!(s.add_lp_sample("A#1", "RANKED_SOLO_5x5", a.clone()).is_some());
        assert!(s.add_lp_sample("A#1", "RANKED_SOLO_5x5", a).is_none(), "same values: no new point");
        let r = s.add_lp_sample("A#1", "RANKED_SOLO_5x5", json!({ "tier": "PLATINUM", "division": "IV", "lp": 81, "wins": 21, "losses": 24 })).unwrap();
        assert_eq!(r["previous"]["lp"], json!(60));
        assert_eq!(r["point"]["lp"], json!(81));
        assert_eq!(Store::new(&dir).lp_samples("A#1").as_array().unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn settings_file_with_bom_is_still_read() {
        let dir = tmp("bom");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("settings.json"), "\u{feff}{\"tier\":\"diamond_plus\"}").unwrap();
        assert_eq!(Store::new(&dir).tier(), "diamond_plus");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
