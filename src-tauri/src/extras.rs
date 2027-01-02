//! Smaller helpers taken over from other companions: picking and banning for you in champ select, champion mastery
//! for the Scout cards, the champion playbook (combos, game plan), and the keys the overlay listens to.
//! Pure functions; the calls to the client and the web are in services.rs and app.rs.

use serde_json::{json, Value};

use crate::draft::norm_lane;
use crate::util::truthy;

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

/// What to do with the champ-select action that is yours right now.
#[derive(Debug, Clone, PartialEq)]
pub struct AutoAction {
    pub action_id: i64,
    pub champion_id: i64,
    pub ban: bool,
    /// true: ban or lock in. false: only show the champion as your intent.
    pub complete: bool,
}

/// The pick or ban to make for the player, or None: nothing is switched on, it is not their turn, the action already
/// shows the champion, or every champion on their list is gone.
///
/// Settings: `autoBan { enabled, champions: [key] }`, `autoPick { enabled, lock, lanes: { MIDDLE: [key] }, any: [key] }`.
/// A ban skips champions already banned and champions a teammate is showing. A pick skips banned and picked champions.
pub fn auto_action(session: &Value, auto_ban: &Value, auto_pick: &Value, id_of: &dyn Fn(&str) -> Option<i64>) -> Option<AutoAction> {
    let local = session["localPlayerCellId"].as_i64()?;
    let actions: Vec<&Value> = arr(&session["actions"]).iter().flat_map(arr).collect();
    let mine = actions.iter().find(|a| a["actorCellId"].as_i64() == Some(local) && a["isInProgress"] == true && a["completed"] != true)?;
    let action_id = mine["id"].as_i64()?;
    let ban = s(&mine["type"]).eq_ignore_ascii_case("ban");
    let me = arr(&session["myTeam"]).iter().find(|p| p["cellId"].as_i64() == Some(local));
    let done = |kind: &str| -> Vec<i64> {
        actions.iter().filter(|a| a["completed"] == true && s(&a["type"]).eq_ignore_ascii_case(kind)).filter_map(|a| a["championId"].as_i64()).filter(|c| *c > 0).collect()
    };
    let banned = done("ban");
    let wanted: Vec<i64> = if ban {
        if !truthy(&auto_ban["enabled"]) {
            return None;
        }
        // what teammates picked or are showing must not be banned away from them
        let allies: Vec<i64> = arr(&session["myTeam"]).iter().flat_map(|p| [p["championId"].as_i64(), p["championPickIntent"].as_i64()]).flatten().filter(|c| *c > 0).collect();
        arr(&auto_ban["champions"]).iter().filter_map(|c| id_of(s(c))).filter(|c| !banned.contains(c) && !allies.contains(c)).collect()
    } else if s(&mine["type"]).eq_ignore_ascii_case("pick") {
        if !truthy(&auto_pick["enabled"]) {
            return None;
        }
        let lane = me.and_then(|p| norm_lane(s(&p["assignedPosition"])));
        let list = lane.map(|l| arr(&auto_pick["lanes"][l])).filter(|l| !l.is_empty()).unwrap_or_else(|| arr(&auto_pick["any"]));
        let picked: Vec<i64> = done("pick").into_iter().chain(arr(&session["theirTeam"]).iter().filter_map(|p| p["championId"].as_i64())).filter(|c| *c > 0).collect();
        list.iter().filter_map(|c| id_of(s(c))).filter(|c| !banned.contains(c) && !picked.contains(c)).collect()
    } else {
        return None;
    };
    let champion_id = *wanted.first()?;
    let complete = ban || truthy(&auto_pick["lock"]);
    // showing only: once the player shows a champion (ours or their own choice), leave the client alone
    if !complete && mine["championId"].as_i64().unwrap_or(0) > 0 {
        return None;
    }
    Some(AutoAction { action_id, champion_id, ban, complete })
}

/// A player's mastery on one champion, from the client's list for that player.
pub fn mastery_of(list: &Value, champion_id: i64) -> Option<Value> {
    let m = arr(list).iter().find(|m| m["championId"].as_i64() == Some(champion_id))?;
    Some(json!({ "level": m["championLevel"], "points": m["championPoints"], "lastPlayed": m["lastPlayTime"] }))
}

/// The file names the playbook uses for a lane.
pub fn playbook_role(lane: &str) -> &'static str {
    match lane {
        "TOP" => "top",
        "JUNGLE" => "jungle",
        "BOTTOM" => "adc",
        "UTILITY" => "support",
        _ => "mid",
    }
}

/// Combos and guide (two TOML files of sorena-ai/awesome-league-of-legends) as what the app shows.
pub fn playbook(combos_toml: Option<&str>, guide_toml: Option<&str>, role: &str) -> Value {
    let parse = |t: Option<&str>| t.and_then(|t| toml::from_str::<toml::Value>(t).ok()).and_then(|v| serde_json::to_value(v).ok()).unwrap_or(Value::Null);
    let (c, g) = (parse(combos_toml), parse(guide_toml));
    let text = |v: &Value| Some(s(v).trim().to_string()).filter(|t| !t.is_empty());
    let combos: Vec<Value> = arr(&c["combos"]).iter().filter_map(|x| Some(json!({ "difficulty": x["difficulty"], "text": text(&x["description"])? }))).collect();
    let phase = |k: &str| json!({ "rating": text(&g["game_plan"][k]["rating"]), "plan": text(&g["game_plan"][k]["text"]), "spike": text(&g["power_spikes"][k]) });
    json!({
        "combos": combos, "role": role, "hasGuide": g.is_object(),
        "strengths": text(&g["overview"]["strengths"]), "weaknesses": text(&g["overview"]["weaknesses"]),
        "early": phase("early"), "mid": phase("mid"), "late": phase("late"),
    })
}

/// The virtual-key code of a key named "F1" to "F24", or None for "off" and anything else (settings before 0.17.1).
pub fn vk_of(key: &str) -> Option<i32> {
    let k = key.trim().to_uppercase();
    // a single letter or digit is its own code
    if k.len() == 1 && k.as_bytes()[0].is_ascii_alphanumeric() {
        return Some(k.as_bytes()[0] as i32);
    }
    let n: i32 = k.strip_prefix('F')?.parse().ok()?;
    (1..=24).contains(&n).then_some(0x70 + n - 1)
}

/// Modifier bits of a key combination: Ctrl, Alt, Shift.
pub const MOD_CTRL: u8 = 1;
pub const MOD_ALT: u8 = 2;
pub const MOD_SHIFT: u8 = 4;

/// The key combination the overlay listens to for `name`: the key as `key_vk` finds it, and the modifiers saved with
/// it (`<name>Mods`). Nothing saved at all: the default key with the default modifiers.
pub fn key_combo(overlay: &Value, name: &str, default: &str, default_mods: u8) -> Option<(i32, u8)> {
    let saved = overlay[format!("{name}Vk")].is_number() || overlay[format!("{name}Key")].is_string();
    let mods = if saved { overlay[format!("{name}Mods")].as_u64().unwrap_or(0) as u8 & 7 } else { default_mods };
    key_vk(overlay, name, default).map(|vk| (vk, mods))
}

/// The key the overlay listens to for `name` ("marker" or "panel"): the code saved when the player pressed the key in
/// Settings (`<name>Vk`, 0 = off), else the named key of older settings, else the default.
/// The left and right mouse buttons and codes outside one byte are never listened to.
pub fn key_vk(overlay: &Value, name: &str, default: &str) -> Option<i32> {
    match overlay[format!("{name}Vk")].as_i64() {
        Some(vk) => (3..=254).contains(&vk).then_some(vk as i32),
        None => vk_of(overlay[format!("{name}Key")].as_str().unwrap_or(default)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(key: &str) -> Option<i64> {
        match key {
            "Zed" => Some(238),
            "Yasuo" => Some(157),
            "Ryze" => Some(13),
            "Ahri" => Some(103),
            _ => None,
        }
    }
    fn session(mine: Value, others: Vec<Value>) -> Value {
        let mut first = vec![mine];
        first.extend(others);
        json!({ "localPlayerCellId": 2, "actions": [first],
            "myTeam": [{ "cellId": 2, "assignedPosition": "middle", "championId": 0, "championPickIntent": 0 }, { "cellId": 3, "assignedPosition": "top", "championId": 0, "championPickIntent": 157 }],
            "theirTeam": [{ "cellId": 7, "championId": 0 }] })
    }
    fn act(id: i64, cell: i64, kind: &str, champ: i64, done: bool, now: bool) -> Value {
        json!({ "id": id, "actorCellId": cell, "type": kind, "championId": champ, "completed": done, "isInProgress": now })
    }

    #[test]
    fn a_ban_takes_the_first_champion_that_is_free_and_no_teammate_wants() {
        let ban = json!({ "enabled": true, "champions": ["Zed", "Yasuo", "Ahri"] });
        let off = json!({});
        // Zed is banned already, a teammate shows Yasuo: Ahri
        let s1 = session(act(5, 2, "ban", 0, false, true), vec![act(1, 7, "ban", 238, true, false)]);
        assert_eq!(auto_action(&s1, &ban, &off, &ids), Some(AutoAction { action_id: 5, champion_id: 103, ban: true, complete: true }));
        // not my turn yet, switched off, or my action is done: nothing
        assert_eq!(auto_action(&session(act(5, 2, "ban", 0, false, false), vec![]), &ban, &off, &ids), None);
        assert_eq!(auto_action(&s1, &json!({ "enabled": false, "champions": ["Ahri"] }), &off, &ids), None);
        assert_eq!(auto_action(&session(act(5, 2, "ban", 103, true, false), vec![]), &ban, &off, &ids), None);
        // someone else's turn
        assert_eq!(auto_action(&session(act(5, 4, "ban", 0, false, true), vec![]), &ban, &off, &ids), None);
    }

    #[test]
    fn a_pick_follows_the_lane_list_and_only_locks_when_asked() {
        let off = json!({});
        let hover = json!({ "enabled": true, "lock": false, "lanes": { "MIDDLE": ["Zed", "Ryze"], "TOP": ["Yasuo"] }, "any": ["Ahri"] });
        // Zed is banned: Ryze, shown only
        let s1 = session(act(9, 2, "pick", 0, false, true), vec![act(1, 7, "ban", 238, true, false)]);
        assert_eq!(auto_action(&s1, &off, &hover, &ids), Some(AutoAction { action_id: 9, champion_id: 13, ban: false, complete: false }));
        // already showing Ryze: nothing more to do without locking
        assert_eq!(auto_action(&session(act(9, 2, "pick", 13, false, true), vec![act(1, 7, "ban", 238, true, false)]), &off, &hover, &ids), None);
        // with lock: finished, also when it is already shown
        let lock = json!({ "enabled": true, "lock": true, "lanes": { "MIDDLE": ["Ryze"] } });
        assert_eq!(
            auto_action(&session(act(9, 2, "pick", 13, false, true), vec![]), &off, &lock, &ids),
            Some(AutoAction { action_id: 9, champion_id: 13, ban: false, complete: true })
        );
        // the enemy picked Ryze: the list is used up, nothing is picked
        assert_eq!(auto_action(&session(act(9, 2, "pick", 0, false, true), vec![act(2, 7, "pick", 13, true, false)]), &off, &lock, &ids), None);
        // no list for the lane: the general list
        let any = json!({ "enabled": true, "lock": false, "lanes": {}, "any": ["Ahri"] });
        assert_eq!(auto_action(&session(act(9, 2, "pick", 0, false, true), vec![]), &off, &any, &ids).map(|a| a.champion_id), Some(103));
    }

    #[test]
    fn mastery_keys_and_playbook() {
        let list =
            json!([{ "championId": 111, "championLevel": 9, "championPoints": 84594, "lastPlayTime": 1 }, { "championId": 62, "championLevel": 7, "championPoints": 59926 }]);
        assert_eq!(mastery_of(&list, 62).unwrap()["level"], 7);
        assert!(mastery_of(&list, 1).is_none() && mastery_of(&Value::Null, 62).is_none());
        assert_eq!((vk_of("F9"), vk_of("f12"), vk_of("F5"), vk_of("off"), vk_of("")), (Some(0x78), Some(0x7B), Some(0x74), None, None));
        // a key set in Settings wins over the name; 0 is off; mouse buttons 1 and 2 are refused; nothing saved: the default
        let o = json!({ "markerVk": 192, "markerKey": "F9", "panelVk": 0, "panelKey": "F10", "xVk": 1, "oldKey": "F7" });
        assert_eq!(
            (
                key_combo(&o, "marker", "F9", 0),
                key_combo(&json!({}), "live", "X", MOD_ALT),
                key_combo(&json!({ "liveVk": 0 }), "live", "X", MOD_ALT),
                key_combo(&json!({ "liveVk": 76, "liveMods": 5 }), "live", "X", MOD_ALT)
            ),
            (Some((192, 0)), Some((0x58, 2)), None, Some((76, 5)))
        );
        assert_eq!(
            (key_vk(&o, "marker", "F9"), key_vk(&o, "panel", "F10"), key_vk(&o, "x", "F9"), key_vk(&o, "old", "F9"), key_vk(&json!({}), "marker", "F9")),
            (Some(192), None, None, Some(0x76), Some(0x78))
        );
        assert_eq!((playbook_role("BOTTOM"), playbook_role("UTILITY"), playbook_role("MIDDLE")), ("adc", "support", "mid"));
        let combos = "[meta]\nchampion = \"Ryze\"\n\n[[combos]]\ndifficulty = \"Easy\"\ndescription = \"\"\"For a fast trade, Q then instantly E Q.\"\"\"\n\n[[combos]]\ndifficulty = \"Hard\"\ndescription = \"\"\"  \"\"\"\n";
        let guide = "[overview]\nstrengths = \"\"\"Burst.\"\"\"\nweaknesses = \"\"\"Weak early.\"\"\"\n\n[game_plan.early]\nrating = \"Weak\"\ntext = \"\"\"Farm.\"\"\"\n\n[power_spikes]\nearly = \"\"\"Level six is small.\"\"\"\n";
        let p = playbook(Some(combos), Some(guide), "mid");
        assert_eq!(
            (
                p["combos"].as_array().unwrap().len(),
                p["combos"][0]["text"].as_str(),
                p["strengths"].as_str(),
                p["early"]["rating"].as_str(),
                p["early"]["spike"].as_str(),
                p["late"]["plan"].as_str()
            ),
            (1, Some("For a fast trade, Q then instantly E Q."), Some("Burst."), Some("Weak"), Some("Level six is small."), None)
        );
        let none = playbook(None, Some("not toml ["), "top");
        assert_eq!((none["combos"].as_array().unwrap().len(), none["hasGuide"].as_bool()), (0, Some(false)));
    }
}
