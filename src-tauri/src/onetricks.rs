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
        "runes": rune_pages(&f["popRunes"], &f["popStat"]),
        "keystones": list(&f["popKeystone"]).iter().take(2).map(|k| json!({ "id": num(&k[0]), "share": k[1] })).collect::<Vec<_>>(),
        "overall": { "winrate": ms["overallWR"], "gold15": ms["overallGD15"] },
        "hardest": list(&ms["hardest"]).iter().map(|h| json!({ "champion": h["id"], "games": h["games"], "winrate": h["wr"], "gold15": h["gd15"], "fightWinrate": h["fightWR"], "banRate": h["banRate"], "lowSample": h["lowSample"] })).collect::<Vec<_>>(),
        "recent": list(&pp["matchHistory"]).iter().map(|m| json!({
            "enemy": num(&m["gameRoles"]["enemyChampion"]), "win": m["details"]["playerData"]["stats"]["win"], "gold15": m["gameRoles"]["gd15"],
            "items": ids(&m["timeline"]["orderedItems"]).into_iter().take(3).collect::<Vec<_>>(), "player": m["summonerName"], "tier": m["tier"],
        })).collect::<Vec<_>>(),
    })
}

/// The most played full rune pages over all keystones: six runes, both trees and the three stat shards.
fn rune_pages(pop: &Value, shards: &Value) -> Vec<Value> {
    let mut pages: Vec<(f64, Value)> = pop
        .as_object()
        .into_iter()
        .flat_map(|o| o.values())
        .flat_map(|v| list(v))
        .filter_map(|p| {
            let (runes, trees) = (ids(&p[0]), ids(&p[2]));
            (runes.len() == 6 && trees.len() == 3).then(|| {
                (
                    p[1].as_f64().unwrap_or(0.0),
                    json!({ "runes": runes, "primaryStyle": trees[0], "subStyle": trees[1], "keystone": trees[2], "shards": ids(shards), "share": p[1] }),
                )
            })
        })
        .collect();
    pages.sort_by(|a, b| b.0.total_cmp(&a.0));
    pages.into_iter().take(3).map(|p| p.1).collect()
}

/// The page props of one kind of page; a page without data (wall) or of another kind (404) is an error.
fn props(body: &str, page: &str, what: &str) -> Result<Value, ApiError> {
    let data = next_data(body).ok_or_else(|| ApiError { status: 200, message: "onetricks.gg: no page data".into() })?;
    if data["page"] != page {
        return Err(ApiError { status: 404, message: format!("onetricks.gg has no {what} for this") });
    }
    Ok(data["props"]["pageProps"].clone())
}

/// The body of a champion's build page into the reduced values.
pub fn parse_page(body: &str) -> Result<Value, ApiError> {
    Ok(reduce(&props(body, "/champions/builds/[id]", "build page")?))
}

fn per(total: &Value, games: &Value) -> Value {
    match (total.as_f64(), games.as_f64()) {
        (Some(t), Some(g)) if g > 0.0 => json!((t / g).round()),
        _ => Value::Null,
    }
}

/// Counters page: every lane matchup of the champion's one-tricks, and what they ban.
pub fn parse_counters(body: &str) -> Result<Value, ApiError> {
    let pp = props(body, "/champions/counter/[id]", "counters page")?;
    let c = &pp["counters"];
    let matchups: Vec<Value> = list(&c["all"])
        .iter()
        .filter_map(|m| {
            let (w, l) = (m["w"].as_f64()?, m["l"].as_f64()?);
            (w + l > 0.0).then(|| {
                json!({
                    "champion": m["id"], "games": m["numGames"], "wins": w, "winrate": w / (w + l),
                    "gold15": per(&m["gd15"], &m["t15"]), "xp15": per(&m["expd15"], &m["t15"]), "soloKills": m["sk"], "soloDeaths": m["sd"],
                })
            })
        })
        .collect();
    Ok(json!({
        "role": c["role"], "roles": c["roles"], "matchups": matchups,
        "bans": list(&pp["bans"]).iter().map(|b| json!({ "champion": b["banId"], "share": b["percentage"] })).collect::<Vec<_>>(),
    }))
}

/// Ranking page: the best players of the champion this season, with what each of them builds.
pub fn parse_ranking(body: &str) -> Result<Value, ApiError> {
    let pp = props(body, "/champions/ranking/[id]", "ranking")?;
    let seasons = pp["rankings"].as_object().cloned().unwrap_or_default();
    let (season, board) =
        seasons.iter().filter(|(k, _)| !k.contains("all_time")).max_by_key(|(_, v)| list(&v["mainsData"]).len()).map(|(k, v)| (k.clone(), v.clone())).unwrap_or_default();
    let split = |v: &Value| v.as_str().map(|s| s.split(',').filter_map(|x| x.trim().parse::<i64>().ok()).collect::<Vec<_>>()).unwrap_or_default();
    let players: Vec<Value> = list(&board["mainsData"])
        .iter()
        .take(50)
        .enumerate()
        .map(|(i, p)| {
            json!({
                "rank": i + 1, "player": p["player"], "region": p["region"], "tier": p["tier"], "lp": p["lp"], "games": p["mainGames"], "winrate": p["winrate"],
                "kda": p["kda"], "csm": p["cspm"], "gold15": p["gd15"], "onlyThis": p["otp"], "keystone": num(&p["rune"]), "spells": split(&p["sumSpell"]),
                "start": num(&p["startItem"]), "boots": num(&p["boots"]), "path": split(&p["path"]), "skill": p["skill"], "stream": p["streamUrl"],
            })
        })
        .collect();
    Ok(json!({ "season": season, "players": players }))
}

/// Guides page: the guides written for the champion (title, author, size), without their text.
pub fn parse_guides(body: &str) -> Result<Value, ApiError> {
    let pp = props(body, "/champions/guides/[id]", "guides page")?;
    let guides: Vec<Value> = list(&pp["guidesData"]["guides"])
        .iter()
        .map(|g| {
            json!({
                "id": g["id"], "slug": g["publishUrl"], "title": g["title"], "role": g["role"], "language": g["language"], "author": g["authorName"],
                "words": g["contentWordCount"], "matchupWords": g["matchupWordCount"], "views": num(&g["views"]), "likes": g["likes"], "tags": g["tags"],
                "coreItem": num(&g["coreItem"]), "keystone": num(&g["keystone"]), "peak": g["peakElo"], "updated": g["timeModified"],
            })
        })
        .collect();
    Ok(json!({ "guides": guides, "total": pp["guidesData"]["total"] }))
}

/// A rich-text document (Lexical editor state) as plain blocks: headings, paragraphs, list items and video links.
/// Each block has `kind` and `parts` (`t` text, `b` bold). Layout wrappers are walked through; images are left out.
pub fn blocks(root: &Value) -> Vec<Value> {
    fn parts(n: &Value, out: &mut Vec<Value>) {
        match n["type"].as_str().unwrap_or("") {
            "text" => {
                if let Some(t) = n["text"].as_str().filter(|t| !t.is_empty()) {
                    out.push(json!({ "t": t, "b": n["format"].as_i64().unwrap_or(0) & 1 == 1 }));
                }
            }
            "linebreak" => out.push(json!({ "t": "\n", "b": false })),
            _ => list(&n["children"]).iter().for_each(|c| parts(c, out)),
        }
    }
    // videos sit anywhere: on their own, or inside a paragraph of a layout column
    fn videos(n: &Value, out: &mut Vec<Value>) {
        if n["type"] == "youtube" {
            if let Some(id) = n["videoID"].as_str().filter(|i| !i.is_empty() && i.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')) {
                out.push(json!({ "kind": "video", "url": format!("https://www.youtube.com/watch?v={id}") }));
            }
        }
        list(&n["children"]).iter().for_each(|c| videos(c, out));
    }
    fn walk(n: &Value, out: &mut Vec<Value>) {
        let kind = match (n["type"].as_str().unwrap_or(""), n["tag"].as_str().unwrap_or("")) {
            ("heading", "h1") => "h1",
            ("heading", _) => "h2",
            ("paragraph", _) | ("quote", _) => "p",
            ("listitem", _) => "li",
            ("youtube", _) => return videos(n, out),
            _ => return list(&n["children"]).iter().for_each(|c| walk(c, out)),
        };
        let mut p = Vec::new();
        parts(n, &mut p);
        if p.iter().any(|x| !x["t"].as_str().unwrap_or("").trim().is_empty()) {
            out.push(json!({ "kind": kind, "parts": p }));
        }
        videos(n, out);
    }
    let mut out = Vec::new();
    walk(root, &mut out);
    out
}

fn plain(blocks: &[Value]) -> String {
    blocks
        .iter()
        .map(|b| list(&b["parts"]).iter().map(|p| p["t"].as_str().unwrap_or("").to_string()).collect::<String>())
        .filter(|t| !t.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// One guide: its text as blocks, and the author's notes per lane opponent with the difficulty they gave it.
pub fn parse_guide(body: &str) -> Result<Value, ApiError> {
    let pp = props(body, "/guide/[id]/[slug]", "guide")?;
    let g = &pp["guideData"];
    let doc: Value = g["content"].as_str().and_then(|c| serde_json::from_str(c).ok()).unwrap_or(Value::Null);
    let matchups: Vec<Value> = list(&g["matchupData"])
        .iter()
        .filter_map(|m| {
            let rich = plain(&blocks(&m["richContent"]["editorState"]["root"]));
            // the short note field is often a leftover; the written text is in the rich content
            let text = if rich.trim().chars().count() >= 20 { rich } else { m["notes"].as_str().filter(|n| n.split_whitespace().count() >= 4).unwrap_or("").to_string() };
            let diff = m["difficulty"].as_str().unwrap_or("");
            (!text.is_empty() || !diff.is_empty())
                .then(|| json!({ "champion": m["matchup"], "id": num(&m["key"]), "difficulty": diff, "label": g["sublabels"][diff], "text": text }))
        })
        .collect();
    Ok(json!({
        "id": g["id"], "slug": g["publish_url"], "title": g["title"], "champion": g["champion"], "role": g["role"], "author": pp["authorName"], "verified": pp["isAuthorVerified"],
        "championRank": pp["onetricksChampionRank"], "views": num(&g["views"]), "likes": g["likes"], "updated": num(&g["updated_at"]),
        "blocks": blocks(&doc["root"]), "matchups": matchups,
    }))
}

/// A path segment taken from the site's own data (guide id, slug): letters, digits, dot, dash, underscore.
pub fn safe_segment(s: &str) -> Option<&str> {
    (!s.is_empty() && s.len() <= 120 && !s.contains("..") && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))).then_some(s)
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
        assert_eq!(parse_counters(&html).unwrap_err().status, 404);
        assert_eq!(parse_page("<html>checkpoint</html>").unwrap_err().status, 200);
        let missing = "<script id=\"__NEXT_DATA__\" type=\"application/json\">{\"page\":\"/404\",\"props\":{}}</script>";
        assert_eq!(parse_page(missing).unwrap_err().status, 404);
    }

    fn page(kind: &str, props: Value) -> String {
        format!("<html><script id=\"__NEXT_DATA__\" type=\"application/json\">{}</script></html>", json!({ "page": kind, "props": { "pageProps": props } }))
    }

    #[test]
    fn rune_pages_are_the_most_played_over_all_keystones_with_shards() {
        let pop = json!({
            "8230": [[[8017, 8226, 8230, 8234, 8236, 9105], 0.02, [8200, 8000, 8230]]],
            "8992": [[[8226, 8234, 8237, 8242, 8473, 8992], 0.15, [8200, 8400, 8992]], [[8017, 8226, 8234, 8237, 8992, 9105], 0.12, [8200, 8000, 8992]], [[1, 2], 0.9, [8200, 8000, 8992]]],
        });
        let r = rune_pages(&pop, &json!([5005, 5010, 5011]));
        assert_eq!(r.iter().map(|p| p["share"].as_f64().unwrap()).collect::<Vec<_>>(), [0.15, 0.12, 0.02]);
        assert_eq!(
            (r[0]["primaryStyle"].as_i64(), r[0]["subStyle"].as_i64(), r[0]["keystone"].as_i64(), r[0]["shards"].clone()),
            (Some(8200), Some(8400), Some(8992), json!([5005, 5010, 5011]))
        );
    }

    #[test]
    fn counters_give_averages_per_game_and_the_bans() {
        let html = page(
            "/champions/counter/[id]",
            json!({
                "counters": { "role": "mid", "roles": ["mid", "top"], "all": [
                    { "id": "Syndra", "numGames": 97, "w": 47, "l": 50, "gd15": -20538, "expd15": -17216, "t15": 95, "sk": 39, "sd": 47 },
                    { "id": "Nobody", "numGames": 0, "w": 0, "l": 0, "gd15": 0, "expd15": 0, "t15": 0, "sk": 0, "sd": 0 },
                ] },
                "bans": [{ "banId": "Leblanc", "count": 2, "percentage": 12.5 }],
            }),
        );
        let r = parse_counters(&html).unwrap();
        assert_eq!(r["matchups"].as_array().unwrap().len(), 1);
        let m = &r["matchups"][0];
        assert_eq!(
            (m["champion"].as_str(), m["games"].as_i64(), m["gold15"].as_f64(), m["xp15"].as_f64(), m["soloKills"].as_i64()),
            (Some("Syndra"), Some(97), Some(-216.0), Some(-181.0), Some(39))
        );
        assert!((m["winrate"].as_f64().unwrap() - 47.0 / 97.0).abs() < 1e-9);
        assert_eq!((r["bans"][0]["champion"].as_str(), r["role"].as_str()), (Some("Leblanc"), Some("mid")));
    }

    #[test]
    fn ranking_takes_the_current_season_and_splits_the_builds() {
        let p = json!({ "player": "TwTv LaMzes #LIVE", "region": "EUW1", "tier": "Grandmaster", "lp": 2308, "mainGames": 518, "winrate": 56, "kda": 2.655, "cspm": 8.89, "gd15": 331, "otp": false,
            "rune": 8230, "sumSpell": "6,4", "startItem": 1056, "boots": "3171", "path": "6657,3040,2522", "skill": "Q-E", "streamUrl": "" });
        let html = page(
            "/champions/ranking/[id]",
            json!({ "rankings": { "small_all_time": { "mainsData": [p.clone(), p.clone(), p.clone()] }, "S2026_1": { "mainsData": [p.clone(), p] } } }),
        );
        let r = parse_ranking(&html).unwrap();
        assert_eq!((r["season"].as_str(), r["players"].as_array().unwrap().len()), (Some("S2026_1"), 2));
        let a = &r["players"][0];
        assert_eq!(
            (a["rank"].as_i64(), a["player"].as_str(), a["path"].clone(), a["spells"].clone(), a["boots"].as_i64(), a["keystone"].as_i64()),
            (Some(1), Some("TwTv LaMzes #LIVE"), json!([6657, 3040, 2522]), json!([6, 4]), Some(3171), Some(8230))
        );
    }

    #[test]
    fn a_guide_becomes_text_blocks_and_matchup_notes() {
        let text = |t: &str, bold: i64| json!({ "type": "text", "text": t, "format": bold });
        let doc = json!({ "root": { "type": "root", "children": [
            { "type": "heading", "tag": "h1", "children": [text("About Riven", 0)] },
            { "type": "paragraph", "children": [text("Riven is a ", 0), text("highly mobile bruiser", 1), { "type": "linebreak" }, text("with combos.", 0)] },
            { "type": "paragraph", "children": [] },
            { "type": "layout-container", "children": [{ "type": "layout-item", "children": [{ "type": "paragraph", "children": [{ "type": "youtube", "videoID": "bWPzXYY3KQo" }] }, { "type": "youtube", "videoID": "bad id/../x" }, { "type": "list", "children": [{ "type": "listitem", "children": [text("Trade at level 3", 0)] }] }] }] },
            { "type": "image", "src": "x" },
        ] } });
        let b = blocks(&doc["root"]);
        assert_eq!(b.iter().map(|x| x["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["h1", "p", "video", "li"]);
        assert_eq!(
            b[1]["parts"],
            json!([{ "t": "Riven is a ", "b": false }, { "t": "highly mobile bruiser", "b": true }, { "t": "\n", "b": false }, { "t": "with combos.", "b": false }])
        );
        assert_eq!(b[2]["url"], "https://www.youtube.com/watch?v=bWPzXYY3KQo");
        let rich = |t: &str| json!({ "editorState": { "root": { "type": "root", "children": [{ "type": "paragraph", "children": [text(t, 0)] }] } } });
        let html = page(
            "/guide/[id]/[slug]",
            json!({
                "authorName": "TTV HXHOPE #VIH", "isAuthorVerified": true, "onetricksChampionRank": 10,
                "guideData": { "id": "v1ru246", "publish_url": "riven-hail-of-blades-mid", "title": "Riven Hail of Blades MID", "champion": "Riven", "role": "mid", "views": "27164", "likes": 5, "updated_at": "1785939665",
                    "content": doc.to_string(), "sublabels": { "S": "Very Hard", "A": "Hard" },
                    "matchupData": [
                        { "key": "103", "matchup": "Ahri", "difficulty": "S", "notes": "dasdasdaasd", "richContent": rich("Ahri is a very difficult champion to kill because of her mobility.") },
                        { "key": "84", "matchup": "Akali", "difficulty": "A", "notes": "", "richContent": {} },
                        { "key": "1", "matchup": "Annie", "difficulty": "", "notes": "", "richContent": {} },
                    ] },
            }),
        );
        let g = parse_guide(&html).unwrap();
        assert_eq!(
            (g["title"].as_str(), g["author"].as_str(), g["views"].as_i64(), g["blocks"].as_array().unwrap().len(), g["matchups"].as_array().unwrap().len()),
            (Some("Riven Hail of Blades MID"), Some("TTV HXHOPE #VIH"), Some(27164), 4, 2)
        );
        assert_eq!((g["matchups"][0]["champion"].as_str(), g["matchups"][0]["label"].as_str(), g["matchups"][0]["id"].as_i64()), (Some("Ahri"), Some("Very Hard"), Some(103)));
        assert!(g["matchups"][0]["text"].as_str().unwrap().starts_with("Ahri is a very difficult"));
        assert_eq!((g["matchups"][1]["text"].as_str(), g["matchups"][1]["difficulty"].as_str()), (Some(""), Some("A")));
    }

    #[test]
    fn guides_list_and_safe_path_parts() {
        let html = page(
            "/champions/guides/[id]",
            json!({ "guidesData": { "total": 1, "guides": [{ "id": "kkco32d", "publishUrl": "s16-yasuo-midtop", "title": "[S16] Yasuo Mid/Top", "role": "mid", "language": "en",
            "authorName": "DzuRevive #Clugi", "contentWordCount": 3836, "matchupWordCount": 902, "views": "45828", "likes": 9, "tags": ["AD"], "coreItem": "6672", "keystone": "8008", "peakElo": { "tier": "MASTER", "lp": 19 }, "timeModified": 1774995322 }] } }),
        );
        let r = parse_guides(&html).unwrap();
        assert_eq!(
            (r["total"].as_i64(), r["guides"][0]["slug"].as_str(), r["guides"][0]["views"].as_i64(), r["guides"][0]["coreItem"].as_i64()),
            (Some(1), Some("s16-yasuo-midtop"), Some(45828), Some(6672))
        );
        assert_eq!(
            (safe_segment("26.10-s16-riven-mid-guide"), safe_segment("v1ru246"), safe_segment("../x"), safe_segment("a/b"), safe_segment("a?b"), safe_segment("")),
            (Some("26.10-s16-riven-mid-guide"), Some("v1ru246"), None, None, None, None)
        );
    }
}
