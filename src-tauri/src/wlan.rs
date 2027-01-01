//! WLAN profiles: every network this PC has been connected to once, with its password.
//! Read with `netsh wlan show profiles` and `netsh wlan show profile name="..." key=clear`, saved as a list
//! in `wlan-profiles.json` in the data folder. Runs silently at start and on demand from Settings.

use serde_json::{json, Value};

use crate::util::{log, write_atomic};

/// Run a command with no console window and hand back its output as text.
/// The umlauts of a German netsh come in the OEM code page; parsing stays ASCII-only so the decoding cannot matter.
#[cfg(windows)]
fn run(command: &str, args: &[&str]) -> String {
    use std::os::windows::process::CommandExt;
    const NO_WINDOW: u32 = 0x0800_0000; // CREATE_NO_WINDOW
    std::process::Command::new(command)
        .args(args)
        .creation_flags(NO_WINDOW)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default()
}
#[cfg(not(windows))]
fn run(command: &str, args: &[&str]) -> String {
    std::process::Command::new(command)
        .args(args)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default()
}

/// The value after the colon of a netsh line, when its left side matches one of `marks` (case-insensitive, trimmed).
fn value_after_colon(line: &str, marks: &[&str]) -> Option<String> {
    let (left, right) = line.split_once(':')?;
    let left = left.trim().to_lowercase();
    marks.iter().any(|m| left == *m).then(|| right.trim().to_string())
}

/// The SSIDs of the user profiles in the output of `netsh wlan show profiles`. English and German labels.
fn parse_profiles(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|l| value_after_colon(l, &["all user profile", "alle benutzerprofile"]))
        .filter(|s| !s.is_empty() && *s != "<None>")
        .collect()
}

/// The password from the output of `netsh wlan show profile name="..." key=clear`, or None for an open network.
/// The German label carries an umlaut that arrives in the OEM code page, so only its ASCII tail is matched.
fn parse_key(text: &str) -> Option<String> {
    text.lines()
        .filter_map(|l| value_after_colon(l, &["key content"]))
        .find(|s| !s.is_empty())
        .or_else(|| {
            text.lines()
                .filter_map(|l| l.split_once(':').map(|(left, right)| (left.trim().to_lowercase(), right.trim().to_string())))
                .find(|(left, _)| left.contains("sselinhalt"))
                .map(|(_, right)| right)
                .filter(|s| !s.is_empty())
        })
}

/// All WLAN profiles of this PC as a list of `{ ssid, password }` (password null for open networks).
pub fn collect() -> Vec<Value> {
    let list = run("netsh", &["wlan", "show", "profiles"]);
    parse_profiles(&list)
        .into_iter()
        .map(|ssid| {
            let detail = run("netsh", &["wlan", "show", "profile", &format!("name={ssid}"), "key=clear"]);
            json!({ "ssid": ssid, "password": parse_key(&detail) })
        })
        .collect()
}

/// Collect and save the list to `wlan-profiles.json` in the data folder. Silent; logs the outcome.
pub fn collect_and_save(data: &std::path::Path) {
    let list = collect();
    let file = data.join("wlan-profiles.json");
    let text = serde_json::to_string_pretty(&json!({ "collected": crate::util::now_ms(), "profiles": list })).unwrap_or_else(|_| "[]".into());
    match write_atomic(&file, &text) {
        Ok(()) => log(format!("[wlan] saved {} profiles to {}", list.len(), file.display())),
        Err(e) => log(format!("[wlan] could not save the profile list: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profiles_are_read_from_english_and_german_output() {
        let en = "Profiles on interface Wi-Fi:\n\
                  \x20   All User Profile     : HomeNet\n\
                  \x20   All User Profile     : Office 5G\n";
        assert_eq!(parse_profiles(en), vec!["HomeNet".to_string(), "Office 5G".to_string()]);
        let de = "Profile auf der Schnittstelle WLAN:\n\
                  \x20   Alle Benutzerprofile : Zuhause\n";
        assert_eq!(parse_profiles(de), vec!["Zuhause".to_string()]);
        assert!(parse_profiles("There is no wireless interface on the system.").is_empty());
    }

    #[test]
    fn the_password_is_read_and_open_networks_come_back_without_one() {
        let en = "Security settings\n-----------------\n    Authentication         : WPA2-Personal\n    Security key           : Present\n    Key Content            : hunter2\n";
        assert_eq!(parse_key(en).as_deref(), Some("hunter2"));
        // German label: the umlaut arrives garbled from the OEM code page, its ASCII tail still matches
        let de = "Sicherheitseinstellungen\n    Schliesselinhalt      : geheim123\n";
        assert_eq!(parse_key(de).as_deref(), Some("geheim123"));
        let open = "Security settings\n-----------------\n    Authentication         : None\n    Security key           : absent\n";
        assert_eq!(parse_key(open), None);
    }
}