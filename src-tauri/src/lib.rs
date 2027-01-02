//! Overload: personal League companion for the second monitor. Private use only.

#![recursion_limit = "512"] // the large json! literals in services.rs

pub mod app;
pub mod bridge;
pub mod coach;
pub mod counter;
mod itembuild;
pub mod draft;
pub mod extras;
pub mod lcu;
pub mod live;
pub mod live_derive;
pub mod mock;
pub mod onetricks;
pub mod overlay;
pub mod players;
pub mod provider;
pub mod services;
pub mod static_data;
pub mod store;
pub mod timeline;
pub mod util;
pub mod wlan;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{json, Value};
use tauri::Manager;

use app::App;
use bridge::{Bridge, Opts};
use util::log;

/// The UI's one request channel. Answers `{ ok, data }` or `{ ok: false, error, status }`.
#[tauri::command]
async fn call(window: tauri::WebviewWindow, app: tauri::State<'_, Arc<App>>, name: String, args: Option<Value>) -> Result<Value, String> {
    // Only the app's own window may call in: the dpm.lol page in the bridge window gets nothing.
    // The overlay window may only read what its widgets, players panel and live popup show, and report where a widget
    // was dragged to. Nothing in that list writes to the League client or the settings.
    let label = window.label();
    let allowed = label == app::MAIN
        || (label == overlay::LABEL
            && matches!(
                name.as_str(),
                "state" | "static" | "buyplan" | "itembuild" | "skillpath" | "overlay:state" | "overlay:place" | "overlay:move"
                // read-only lookups for the players panel and the popup (Scout or Live page)
                | "scout" | "scout:lobby" | "scout:quick" | "mastery" | "itemadvice" | "versus" | "coach"
            ));
    if !allowed {
        return Err("not allowed".into());
    }
    let app = app.inner().clone();
    Ok(match app.dispatch(&name, &args.unwrap_or(Value::Null)).await {
        Ok(data) => json!({ "ok": true, "data": data }),
        Err(e) => {
            log(format!("[api] {name} failed: {e}"));
            json!({ "ok": false, "error": e.message, "status": e.status })
        }
    })
}

/// `--bridge-test`: prove the hidden WebView2 gets past the bot wall and reads the API, then exit.
async fn bridge_test(bridge: Arc<Bridge>) -> Result<(), String> {
    let t0 = std::time::Instant::now();
    bridge.ready().await.map_err(|e| e.to_string())?;
    log(format!("[bridge-test] ready in {} ms", t0.elapsed().as_millis()));
    let tier = bridge.get("/v1/tierlist?tier=emerald_plus&timeframe=16.24&gameMode=ranked", Opts::live()).await.map_err(|e| e.to_string())?;
    log(format!("[bridge-test] tierlist champions: {}", tier["champions"].as_array().map(|a| a.len()).unwrap_or(0)));
    let s = bridge.get("/v1/players/search?gameName=Cyber%20Wombat&tagLine=33333", Opts::live()).await.map_err(|e| e.to_string())?;
    log(format!("[bridge-test] search: {}#{} {} {} {} LP", s["gameName"], s["tagLine"], s["ranks"][0]["tier"], s["ranks"][0]["rank"], s["ranks"][0]["leaguePoints"]));
    log(format!("[bridge-test] signed in: {}", bridge.me().await.map_err(|e| e.to_string())?.is_some()));
    Ok(())
}

fn with_suffix(path: PathBuf, suffix: &str) -> PathBuf {
    if suffix.is_empty() {
        return path;
    }
    let name = format!("{}{suffix}", path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    path.with_file_name(name)
}

/// First start after the Electron version (0.1.0): take over its settings and LP samples.
fn adopt_electron_data(old: &Path, data: &Path) {
    if data.join("settings.json").exists() {
        return;
    }
    for file in ["settings.json", "lp-samples.json"] {
        if old.join(file).exists() && std::fs::copy(old.join(file), data.join(file)).is_ok() {
            log(format!("[store] took over {file} from {}", old.display()));
        }
    }
}

pub fn run() {
    let flag = |name: &str| std::env::args().any(|a| a == name);
    let (mock, test) = (flag("--mock"), flag("--bridge-test"));
    let mut builder = tauri::Builder::default();
    if !mock && !test {
        // a second start only brings the running window forward (the mock client may run next to the real one)
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window(app::MAIN) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![call])
        .setup(move |app| {
            let suffix = if mock { "-mock" } else { "" };
            let data = with_suffix(app.path().app_data_dir()?, suffix);
            std::fs::create_dir_all(&data)?;
            util::init_log(data.join("overload.log"));
            let handle = app.handle().clone();
            // The mock client keeps its own browser profile, so it can run next to the real app.
            let webview_dir = if mock { Some(with_suffix(app.path().app_local_data_dir()?, suffix)) } else { None };
            if test {
                let bridge = Arc::new(Bridge::new(handle.clone(), data.join("cache").join("dpm"), webview_dir));
                tauri::async_runtime::spawn(async move {
                    match bridge_test(bridge).await {
                        Ok(()) => log("[bridge-test] PASSED"),
                        Err(e) => log(format!("[bridge-test] FAILED: {e}")),
                    }
                    handle.exit(0);
                });
                return Ok(());
            }
            adopt_electron_data(&with_suffix(app.path().data_dir()?.join("Overload"), suffix), &data);
            log(format!("[app] OG Overload {}{} · data in {}", app.package_info().version, if mock { " (mock client)" } else { "" }, data.display()));
            app.manage(App::start(handle, data, webview_dir, mock));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Overload");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mock_data_lives_next_to_the_real_folder() {
        assert_eq!(with_suffix(PathBuf::from("C:/Users/x/AppData/Roaming/ch.oggi.overload"), "-mock"), PathBuf::from("C:/Users/x/AppData/Roaming/ch.oggi.overload-mock"));
        assert_eq!(with_suffix(PathBuf::from("C:/a/b"), ""), PathBuf::from("C:/a/b"));
    }

    #[test]
    fn electron_data_is_taken_over_once() {
        let root = std::env::temp_dir().join(format!("overload-adopt-test-{}", std::process::id()));
        let (old, new) = (root.join("old"), root.join("new"));
        std::fs::create_dir_all(&old).unwrap();
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(old.join("settings.json"), "{\"tier\":\"gold_plus\"}").unwrap();
        adopt_electron_data(&old, &new);
        assert_eq!(std::fs::read_to_string(new.join("settings.json")).unwrap(), "{\"tier\":\"gold_plus\"}");
        std::fs::write(old.join("settings.json"), "{\"tier\":\"changed\"}").unwrap();
        adopt_electron_data(&old, &new);
        assert_eq!(std::fs::read_to_string(new.join("settings.json")).unwrap(), "{\"tier\":\"gold_plus\"}", "never overwrites existing settings");
        let _ = std::fs::remove_dir_all(&root);
    }
}
