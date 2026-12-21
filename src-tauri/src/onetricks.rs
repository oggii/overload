//! onetricks.gg: each champion page carries its data as Next.js page props (`__NEXT_DATA__`). The page is fetched
//! same-origin in its own hidden window (bridge.rs, like DPM) and reduced here to what the app shows: start items,
//! core and full paths, component order, boots, skill order, spells, keystone, hardest matchups and recent games.
//! All of it from Masters+ one-tricks of the champion.

use serde_json::{json, Value};

use crate::bridge::ApiError;

/// The site's role name for a lane (`mid`, `bot`, `supp`, ...).
pub fn role(lane: &str) -> Option<&'static str> {
    Some(match lane.to_ascii_uppercase().as_str() {
        "TOP" => "top",
        "JUNGLE" => "jungle",
        "MIDDLE" | "MID" => "mid",
        "BOTTOM" | "BOT" | "ADC" => "bot",
        "UTILITY" | "SUPPORT" => "supp",
        _ => return None,
    })
}

/// The page props in an HTML page, or None.
pub fn next_data(html: &str) -> Option<Value> {
    let start = html.find("id=\"__NEXT_DATA__\"")?;
    let open = start + html[start..].find('>')? + 1;
    let close = open + html[open..].find("</script>")?;
    serde_json::from_str(&html[open..close]).ok()
}

fn num(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok()))
}
fn ids(v: &Value) -> Vec<i64> {
    v.as_array().map(|a| a.iter().filter_map(num).collect()).unwrap_or_default()
}
fn list(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}
/// `[[ids], share]` pairs, the first `n`, trinkets left out of item sets.
fn sets(v: &Value, n: usize) -> Vec<Value> {
    list(v).iter().take(n).map(|p| json!({ "ids": ids(&p[0]).into_iter().filter(|id| !matches!(id, 3340 | 3363 | 3364)).collect::<Vec<_>>(), "share": p[1] })).collect()
}
fn skill(slot: &Value) -> &'static str {
    match num(slot) {
        Some(1) => "Q",
        Some(2) => "W",
        Some(3) => "E",
        Some(4) => "R",
        _ => "",
    }
}

/// The values shown in the app, from a page's props.
pub fn reduce(pp: &Value) -> Value {
    let stats = &pp["firstItemStats"];
    let block = if stats["all"].is_object() { &stats["all"] } else { stats.as_object().and_then(|o| o.values().next()).unwrap_or(&Value::Null) };
    let f = if block["all"].is_object() { &block["all"] } else { &Value::Null };
    let max = &list(&f["maxSkillOrders"]).into_iter().next().unwrap_or(Value::Null);
    let early: Vec<&str> = f["earlySkillPaths"][0][0].as_array().map(|a| a.iter().map(|s| skill(&s[0]["skillSlot"])).collect()).unwrap_or_default();
    let ms = &pp["matchupSummary"];
    json!({
        "role": pp["filters"]["role"], "games": pp["patchStats"]["all"],
        "start": sets(&f["startingItems"], 3),
        "core": sets(&f["popCore"], 3),
        "path": sets(&f["popClassicPath"][0], 3),
        "components": sets(&f["componentBuildPaths"], 3),
        "boots": list(&f["boots"]).iter().take(4).map(|b| json!({ "id": num(&b[0]), "share": b[1] })).collect::<Vec<_>>(),
        "skills": { "max": max["order"].as_array().map(|o| o.iter().map(|x| ["Q", "W", "E"].get(x.as_u64().unwrap_or(9) as usize).copied().unwrap_or("")).collect::<Vec<_>>()), "share": max["playrate"], "first": early },
        "spells": sets(&f["sSpells"], 2),
        "keystones": list(&f["popKeystone"]).iter().take(2).map(|k| json!({ "id": num(&k[0]), "share": k[1] })).collect::<Vec<_>>(),
        "overall": { "winrate": ms["overallWR"], "gold15": ms["overallGD15"] },
        "hardest": list(&ms["hardest"]).iter().map(|h| json!({ "champion": h["id"], "games": h["games"], "winrate": h["wr"], "gold15": h["gd15"], "fightWinrate": h["fightWR"], "banRate": h["banRate"], "lowSample": h["lowSample"] })).collect::<Vec<_>>(),
        "recent": list(&pp["matchHistory"]).iter().map(|m| json!({
            "enemy": num(&m["gameRoles"]["enemyChampion"]), "win": m["details"]["playerData"]["stats"]["win"], "gold15": m["gameRoles"]["gd15"],
            "items": ids(&m["timeline"]["orderedItems"]).into_iter().take(3).collect::<Vec<_>>(), "player": m["summonerName"], "tier": m["tier"],
        })).collect::<Vec<_>>(),
    })
}

/// The body of a champion page into the reduced values; a page without data (404, wall) is an error.
pub fn parse_page(body: &str) -> Result<Value, ApiError> {
    let data = next_data(body).ok_or_else(|| ApiError { status: 200, message: "onetricks.gg: no page data".into() })?;
    if data["page"] != "/champions/builds/[id]" {
        return Err(ApiError { status: 404, message: "onetricks.gg has no page for this champion".into() });
    }
    Ok(reduce(&data["props"]["pageProps"]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_follow_the_site_names() {
        assert_eq!((role("MIDDLE"), role("BOTTOM"), role("UTILITY"), role("jungle"), role("ARAM")), (Some("mid"), Some("bot"), Some("supp"), Some("jungle"), None));
    }

    #[test]
    fn a_page_is_reduced_to_starts_paths_skills_and_matchups() {
        let pp = json!({
            "filters": { "role": "mid" }, "patchStats": { "all": 500 },
            "firstItemStats": { "all": { "all": {
                "startingItems": [[["1056", "2003", "2003", "3340"], 0.93]],
                "popCore": [[[6657, 3040], 0.95]],
                "popClassicPath": [[[[6657, 3040, 2522, 3089], 0.13]]],
                "componentBuildPaths": [[["3070", "3803", "1026"], 0.25]],
                "boots": [["3173", 0.24]],
                "maxSkillOrders": [{ "order": [0, 2, 1], "playrate": 1 }],
                "earlySkillPaths": [[[[{ "skillSlot": "3" }], [{ "skillSlot": "1" }], [{ "skillSlot": "2" }]], 0.65]],
                "sSpells": [[["6", "4"], 0.83]], "popKeystone": [["8992", 0.8]],
            } } },
            "matchupSummary": { "overallWR": 0.49, "overallGD15": -209, "hardest": [{ "id": "Katarina", "games": 55, "wr": 0.36, "gd15": -451, "fightWR": 0.34, "banRate": 0, "lowSample": false }] },
            "matchHistory": [{ "summonerName": "a", "tier": "Master", "details": { "playerData": { "stats": { "win": true } } }, "timeline": { "orderedItems": [1056, 6657, 3174, 3040] }, "gameRoles": { "enemyChampion": 126, "gd15": -18 } }],
        });
        let r = reduce(&pp);
        assert_eq!(r["start"][0]["ids"], json!([1056, 2003, 2003]));
        assert_eq!(r["core"][0]["ids"], json!([6657, 3040]));
        assert_eq!(r["path"][0]["ids"], json!([6657, 3040, 2522, 3089]));
        assert_eq!(r["components"][0]["ids"], json!([3070, 3803, 1026]));
        assert_eq!((r["boots"][0]["id"].as_i64(), r["skills"]["max"].clone(), r["skills"]["first"].clone()), (Some(3173), json!(["Q", "E", "W"]), json!(["E", "Q", "W"])));
        assert_eq!((r["spells"][0]["ids"].clone(), r["keystones"][0]["id"].as_i64()), (json!([6, 4]), Some(8992)));
        assert_eq!(
            (r["hardest"][0]["champion"].as_str(), r["recent"][0]["enemy"].as_i64(), r["recent"][0]["items"].clone()),
            (Some("Katarina"), Some(126), json!([1056, 6657, 3174]))
        );
        let html =
            format!("<html><script id=\"__NEXT_DATA__\" type=\"application/json\">{}</script></html>", json!({ "page": "/champions/builds/[id]", "props": { "pageProps": pp } }));
        assert_eq!(parse_page(&html).unwrap()["games"], 500);
        assert_eq!(parse_page("<html>checkpoint</html>").unwrap_err().status, 200);
        let missing = "<script id=\"__NEXT_DATA__\" type=\"application/json\">{\"page\":\"/404\",\"props\":{}}</script>";
        assert_eq!(parse_page(missing).unwrap_err().status, 404);
    }
}
