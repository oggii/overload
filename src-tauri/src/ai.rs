//! AI texts, written by Claude through the Claude Code CLI installed on this PC (`claude -p`), with the account that
//! CLI is signed in to. No API key, nothing is sent anywhere else.
//!
//! The rule of this module: every number is computed by the app and handed over as a list of facts; the model only
//! writes sentences about them. It gets no tools, no project settings and no MCP servers, and one call is one answer.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;

static GATE: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
static CACHE: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

/// Where the CLI is: the path from the settings, the npm install, the native install, or anything on PATH.
pub fn find_cli(custom: &str) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "claude.exe" } else { "claude" };
    let mut tries: Vec<PathBuf> = Vec::new();
    if !custom.trim().is_empty() {
        tries.push(PathBuf::from(custom.trim()));
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        tries.push(Path::new(&appdata).join("npm").join("node_modules").join("@anthropic-ai").join("claude-code").join("bin").join(exe));
    }
    if let Ok(home) = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        tries.push(Path::new(&home).join(".local").join("bin").join(exe));
    }
    if let Some(path) = std::env::var_os("PATH") {
        tries.extend(std::env::split_paths(&path).map(|d| d.join(exe)));
    }
    tries.into_iter().find(|p| p.is_file())
}

/// The CLI's JSON answer → the text, or what went wrong in words a user can act on.
pub fn parse_reply(stdout: &str, stderr: &str) -> Result<String, String> {
    let Ok(j) = serde_json::from_str::<Value>(stdout.trim()) else {
        let said = if stderr.trim().is_empty() { stdout.trim() } else { stderr.trim() };
        let said: String = said.chars().take(300).collect();
        return Err(if said.is_empty() { "Claude gave no answer.".into() } else { format!("Claude did not answer: {said}") });
    };
    let text = s(&j["result"]).trim().to_string();
    if j["is_error"] == true || (j["subtype"].is_string() && j["subtype"] != "success") {
        let low = text.to_lowercase();
        return Err(if low.contains("login") || low.contains("log in") || low.contains("api key") || low.contains("authenticat") {
            "Claude Code is not signed in on this PC. Open a terminal, run \"claude\" once and sign in.".into()
        } else if text.is_empty() {
            format!("Claude stopped without an answer ({}).", s(&j["subtype"]))
        } else {
            format!("Claude answered with an error: {}", text.chars().take(300).collect::<String>())
        });
    }
    if text.is_empty() {
        return Err("Claude gave an empty answer.".into());
    }
    Ok(text)
}

/// One question, one answer. Calls run one after the other; a call that takes over 150 seconds is stopped.
pub async fn run(cli: &Path, system: &str, prompt: &str, model: &str) -> Result<(String, u128), String> {
    let _one = GATE.get_or_init(|| tokio::sync::Mutex::new(())).lock().await;
    let dir = std::env::temp_dir();
    let sys_file = dir.join(format!("og-overload-ai-{}.txt", std::process::id()));
    std::fs::write(&sys_file, system).map_err(|e| format!("Could not write the instructions for Claude: {e}"))?;
    let started = Instant::now();
    let mut cmd = tokio::process::Command::new(cli);
    cmd.args([
        "-p",
        "--model",
        model,
        "--output-format",
        "json",
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--no-session-persistence",
        "--disable-slash-commands",
        "--system-prompt-file",
    ])
    .arg(&sys_file)
    .current_dir(&dir)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // no console window
    let result = async {
        let mut child = cmd.spawn().map_err(|e| format!("Could not start Claude Code ({}): {e}", cli.display()))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(prompt.as_bytes()).await.map_err(|e| format!("Could not hand the facts to Claude: {e}"))?;
        }
        let out = tokio::time::timeout(Duration::from_secs(150), child.wait_with_output())
            .await
            .map_err(|_| "Claude took longer than 150 seconds. Try again, or pick a faster model in Settings.".to_string())?
            .map_err(|e| format!("Claude Code stopped: {e}"))?;
        parse_reply(&String::from_utf8_lossy(&out.stdout), &String::from_utf8_lossy(&out.stderr))
    }
    .await;
    let _ = std::fs::remove_file(&sys_file);
    result.map(|text| (text, started.elapsed().as_millis()))
}

/// An answer for `key`, written once and kept until the app closes. `fresh` asks again.
pub async fn cached(key: &str, fresh: bool, cli_path: &str, system: String, prompt: String, model: String) -> Result<Value, String> {
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if !fresh {
        if let Some(hit) = cache.lock().unwrap().get(key) {
            let mut hit = hit.clone();
            hit["cached"] = json!(true);
            return Ok(hit);
        }
    }
    let cli = find_cli(cli_path)
        .ok_or_else(|| "Claude Code is not installed on this PC. Install it (npm install -g @anthropic-ai/claude-code), run \"claude\" once and sign in.".to_string())?;
    let (text, ms) = run(&cli, &system, &prompt, &model).await?;
    let out = json!({ "text": text, "model": model, "ms": ms as u64, "cached": false });
    cache.lock().unwrap().insert(key.to_string(), out.clone());
    Ok(out)
}

/// Whether the CLI is there, and which version.
pub async fn status(cli_path: &str) -> Value {
    let Some(cli) = find_cli(cli_path) else { return json!({ "found": false }) };
    let mut cmd = tokio::process::Command::new(&cli);
    cmd.arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let version = match tokio::time::timeout(Duration::from_secs(15), cmd.output()).await {
        Ok(Ok(o)) => String::from_utf8_lossy(&o.stdout).trim().to_string(),
        _ => String::new(),
    };
    json!({ "found": true, "path": cli.display().to_string(), "version": version })
}

// ---------- what the model is told ----------

const RULES: &str = "Rules:\n\
- Use only the facts in the message. Every number you mention must appear there. Never invent or estimate a number.\n\
- If the facts do not answer something, say that the data does not show it.\n\
- Plain text only: no markdown, no headings, no bullet signs, no emojis. Short paragraphs separated by an empty line.\n\
- Address the player as \"you\". Champion and item names stay in English.";

fn tone_line(tone: &str) -> &'static str {
    match tone {
        "roast" => {
            "Tone: a merciless but good-natured roast. Tease the player about what the numbers show, never insult them as a person, and still end with the one thing to fix."
        }
        "praise" => "Tone: encouraging. Lead with what went well according to the numbers, then name one thing to improve, kindly.",
        _ => "Tone: objective and direct, like a coach reviewing a game. No flattery, no drama.",
    }
}

pub fn review_system(tone: &str, language: &str) -> String {
    format!("You are a League of Legends coach writing a short review of one game for the player who played it.\n{}\nWrite in {language}.\n{RULES}\nLength: 120 to 180 words. Structure: what decided the game for this player, what they did better than the average on their champion, what they did worse, and one concrete thing to do differently next game. When the facts tell the game minute by minute, use the times: name the deaths that mattered with their minute and place, and look for a pattern in them. When the facts list moments the player marked, end with one sentence per marked moment saying what the facts show happened around it; if they show nothing there, say so.", tone_line(tone))
}
pub fn analysis_system(tone: &str, language: &str) -> String {
    format!("You are a League of Legends coach summarising a player's recent ranked games.\n{}\nWrite in {language}.\n{RULES}\nLength: 150 to 220 words. Structure: the two clearest strengths, the two clearest weaknesses (compare with the champion average given), and a priority order of what to practise.", tone_line(tone))
}
pub fn ask_system(language: &str) -> String {
    format!("You are a League of Legends coach answering one question from a player about their own recent games.\nTone: objective and direct.\nWrite in {language}.\n{RULES}\nLength: at most 150 words. Answer the question first, then give the numbers that support it. If the question is not about League of Legends or these games, say you only answer questions about their games.")
}
pub fn briefing_system(language: &str) -> String {
    format!("You prepare a League of Legends player for the lane they are about to play.\nWrite in {language}.\n{RULES}\nWrite exactly three short lines, each one sentence: (1) how trades in this matchup usually go in the first levels, (2) the opponent's most dangerous moment (a level or an ability), (3) what the player's own record in this matchup and their note say, or that there is no history yet.\nLines 1 and 2 come from your general knowledge of the two champions, which may be older than the current patch: state them as general tendencies, without numbers.")
}

// ---------- facts ----------

fn n(v: &Value) -> Option<String> {
    let x = v.as_f64()?;
    Some(if x.fract() == 0.0 {
        format!("{x:.0}")
    } else if x.abs() >= 100.0 {
        format!("{x:.0}")
    } else {
        format!("{x:.2}").trim_end_matches('0').trim_end_matches('.').to_string()
    })
}
fn line(out: &mut Vec<String>, label: &str, mine: &Value, bench: Option<&Value>) {
    if let Some(m) = n(mine) {
        out.push(match bench.and_then(n) {
            Some(b) => format!("{label}: {m} (average on this champion: {b})"),
            None => format!("{label}: {m}"),
        });
    }
}

/// One game as a list of facts, from the post-game data of the app (`match_detail`).
pub fn review_facts(d: &Value) -> String {
    let me = &d["me"];
    let b = &d["benchmark"];
    let (st, df) = (&b["stats"], &b["diffs"]);
    let mins = d["duration"].as_f64().unwrap_or(0.0) / 60.0;
    let mut out = vec![
        format!(
            "Champion: {} ({}){}",
            s(&me["champion"]),
            s(&me["lane"]).to_lowercase(),
            if s(&me["opponent"]).is_empty() { String::new() } else { format!(", lane opponent: {}", s(&me["opponent"])) }
        ),
        format!("Result: {} after {mins:.0} minutes", if me["win"] == true { "won" } else { "lost" }),
        format!("Kills / deaths / assists: {} / {} / {}", me["kills"], me["deaths"], me["assists"]),
    ];
    line(&mut out, "Kills", &me["kills"], Some(&st["kills"]));
    line(&mut out, "Deaths", &me["deaths"], Some(&st["deaths"]));
    line(&mut out, "Assists", &me["assists"], Some(&st["assists"]));
    line(&mut out, "Kill participation in percent", &me["kp"], st["killParticipation"].as_f64().map(|x| json!((x * 100.0).round())).as_ref());
    line(&mut out, "CS per minute", &me["csm"], Some(&st["csPerMin"]));
    line(&mut out, "Damage to champions per minute", &me["dpm"], Some(&st["dmgPerMin"]));
    line(&mut out, "Gold per minute", &me["gpm"], Some(&st["goldPerMin"]));
    line(&mut out, "Vision score per minute", &me["vision"], Some(&st["visionPerMin"]));
    line(&mut out, "Control wards placed", &me["controlWards"], Some(&st["controlWards"]));
    line(&mut out, "Solo kills", &me["soloKills"], Some(&st["soloKills"]));
    line(&mut out, "CS difference to the lane opponent at 15:00", &me["cs15"], Some(&df["cs15"]));
    line(&mut out, "Gold difference to the lane opponent at 15:00", &me["gold15"], Some(&df["gold15"]));
    line(&mut out, "XP difference to the lane opponent at 15:00", &me["xp15"], Some(&df["xp15"]));
    line(&mut out, "Share of the team's damage in percent", &me["damageShare"], None);
    if let Some(sc) = n(&me["score"]) {
        out.push(format!("DPM score (0 to 100): {sc}{}", me["scoreRank"].as_i64().map(|r| format!(", rank {r} of the 10 players")).unwrap_or_default()));
    }
    for t in arr(&d["teams"]) {
        let mine = arr(&t["players"]).iter().any(|p| p["isMe"] == true);
        let o = &t["objectives"];
        out.push(format!(
            "{} team: {} kills, {} dragons, {} barons, {} towers. Players: {}",
            if mine { "Your" } else { "Enemy" },
            n(&t["totals"]["kills"]).unwrap_or_default(),
            n(&o["dragons"]).unwrap_or_else(|| "0".into()),
            n(&o["barons"]).unwrap_or_else(|| "0".into()),
            n(&o["towers"]).unwrap_or_else(|| "0".into()),
            arr(&t["players"])
                .iter()
                .map(|p| format!(
                    "{} {} {}/{}/{} score {}",
                    s(&p["champion"]),
                    s(&p["lane"]).to_lowercase(),
                    p["kills"],
                    p["deaths"],
                    p["assists"],
                    n(&p["score"]).unwrap_or_else(|| "?".into())
                ))
                .collect::<Vec<_>>()
                .join("; ")
        ));
    }
    out.join("\n")
}

/// The recent games as one line each (newest first), for questions about the history.
pub fn history_facts(rows: &[Value]) -> String {
    let mut out = vec![format!("The player's last {} games, newest first. Columns: result, queue, champion, lane, lane opponent, kills/deaths/assists, CS per minute, gold difference at 15:00, vision per minute, DPM score, minutes.", rows.len())];
    for r in rows.iter().filter(|r| r["remake"] != true) {
        let queue = match r["queue"].as_i64() {
            Some(420) => "solo",
            Some(440) => "flex",
            Some(450) => "ARAM",
            _ => "other",
        };
        out.push(format!(
            "{} | {queue} | {} | {} | vs {} | {}/{}/{} | cs {} | gold15 {} | vision {} | score {} | {:.0} min",
            if r["win"] == true { "won" } else { "lost" },
            s(&r["champion"]),
            s(&r["lane"]).to_lowercase(),
            if s(&r["opponent"]).is_empty() { "?" } else { s(&r["opponent"]) },
            r["kills"],
            r["deaths"],
            r["assists"],
            n(&r["csm"]).unwrap_or_else(|| "?".into()),
            n(&r["gold15"]).unwrap_or_else(|| "?".into()),
            n(&r["vision"]).unwrap_or_else(|| "?".into()),
            n(&r["score"]).unwrap_or_else(|| "?".into()),
            r["duration"].as_f64().unwrap_or(0.0) / 60.0
        ));
    }
    out.join("\n")
}

/// The Lens numbers (own average against the champion average) as facts, optionally for one lane.
pub fn lens_facts(lens: &Value, lane: Option<&str>) -> String {
    let mut out = vec![format!("Ranked games read: {}. Benchmark: the average player on the same champion and lane in the bracket {}.", lens["ranked"], s(&lens["tier"]))];
    for g in arr(&lens["groups"]).iter().filter(|g| lane.map(|l| s(&g["lane"]).eq_ignore_ascii_case(l)).unwrap_or(true)) {
        out.push(format!("\n{} {}: {} games, {} won.", s(&g["champion"]), s(&g["lane"]).to_lowercase(), g["games"], g["wins"]));
        for m in arr(&g["metrics"]) {
            if let (Some(mine), Some(bench)) = (n(&m["mine"]), n(&m["bench"])) {
                out.push(format!(
                    "- {}: you {mine}{u}, average {bench}{u} ({})",
                    s(&m["label"]),
                    if m["better"] == true { "better than average" } else { "worse than average" },
                    u = s(&m["unit"])
                ));
            }
        }
    }
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reply_becomes_text_or_a_reason() {
        assert_eq!(parse_reply(r#"{"subtype":"success","is_error":false,"result":" Good game. "}"#, ""), Ok("Good game.".to_string()));
        assert!(parse_reply(r#"{"subtype":"success","is_error":true,"result":"Invalid API key · Please run /login"}"#, "").unwrap_err().contains("not signed in"));
        assert!(parse_reply(r#"{"subtype":"error_max_turns","is_error":false,"result":""}"#, "").unwrap_err().contains("error_max_turns"));
        assert!(parse_reply("", "claude: command failed").unwrap_err().contains("command failed"));
        assert!(parse_reply(r#"{"subtype":"success","is_error":false,"result":""}"#, "").is_err());
    }

    #[test]
    fn a_game_becomes_facts_with_the_champion_average_next_to_each_number() {
        let d = json!({ "duration": 1834, "me": { "champion": "Ryze", "lane": "MIDDLE", "opponent": "Zed", "win": false, "kills": 5, "deaths": 7, "assists": 14, "kp": 61, "csm": 6.1, "gold15": -420, "score": 58.24, "scoreRank": 6, "isMe": true },
            "benchmark": { "stats": { "csPerMin": 6.93, "deaths": 5.2, "killParticipation": 0.55 }, "diffs": { "gold15": 35 } },
            "teams": [{ "players": [{ "isMe": true, "champion": "Ryze", "lane": "MIDDLE", "kills": 5, "deaths": 7, "assists": 14, "score": 58.24 }], "totals": { "kills": 31.0 }, "objectives": { "dragons": 2, "barons": 0, "towers": 4 } },
                      { "players": [{ "champion": "Zed", "lane": "MIDDLE", "kills": 11, "deaths": 3, "assists": 4, "score": 81 }], "totals": { "kills": 40.0 }, "objectives": { "dragons": 3, "barons": 1, "towers": 9 } }] });
        let f = review_facts(&d);
        for want in [
            "Champion: Ryze (middle), lane opponent: Zed",
            "Result: lost after 31 minutes",
            "CS per minute: 6.1 (average on this champion: 6.93)",
            "Deaths: 7 (average on this champion: 5.2)",
            "Kill participation in percent: 61 (average on this champion: 55)",
            "Gold difference to the lane opponent at 15:00: -420 (average on this champion: 35)",
            "DPM score (0 to 100): 58.24, rank 6 of the 10 players",
            "Your team: 31 kills, 2 dragons, 0 barons, 4 towers",
            "Enemy team: 40 kills, 3 dragons, 1 barons, 9 towers. Players: Zed middle 11/3/4 score 81",
        ] {
            assert!(f.contains(want), "missing: {want}\n{f}");
        }
        // a value the data does not have gets no line
        assert!(!f.contains("Vision score"));
    }

    #[test]
    fn history_and_lens_become_lines() {
        let rows = vec![
            json!({ "win": true, "queue": 420, "champion": "Ryze", "lane": "MIDDLE", "opponent": "Zed", "kills": 5, "deaths": 2, "assists": 9, "csm": 7.25, "gold15": 600, "vision": 0.9, "score": 71.0, "duration": 1500 }),
            json!({ "remake": true, "duration": 200 }),
        ];
        let h = history_facts(&rows);
        assert!(h.contains("won | solo | Ryze | middle | vs Zed | 5/2/9 | cs 7.25 | gold15 600 | vision 0.9 | score 71 | 25 min"), "{h}");
        assert_eq!(h.lines().count(), 2);
        let lens = json!({ "ranked": 40, "tier": "platinum_plus", "groups": [{ "champion": "Ryze", "lane": "MIDDLE", "games": 30, "wins": 17, "metrics": [{ "label": "Deaths", "mine": 6.4, "bench": 5.0, "better": false, "unit": "" }, { "label": "No bench", "mine": 1.0, "bench": null }] },
            { "champion": "MasterYi", "lane": "JUNGLE", "games": 10, "wins": 4, "metrics": [] }] });
        let l = lens_facts(&lens, Some("middle"));
        assert!(
            l.contains("Ryze middle: 30 games, 17 won.") && l.contains("- Deaths: you 6.4, average 5 (worse than average)") && !l.contains("MasterYi") && !l.contains("No bench"),
            "{l}"
        );
    }
}
