//! Overload: personal League companion for the second monitor. Private use only.

pub mod bridge;
pub mod util;

use std::sync::Arc;

use tauri::Manager;

use bridge::{Bridge, Opts};
use util::log;

/// `--bridge-test`: prove the hidden WebView2 gets past the bot wall and reads the API, then exit.
async fn bridge_test(bridge: Arc<Bridge>) -> Result<(), String> {
    let t0 = std::time::Instant::now();
    bridge.ready().await.map_err(|e| e.to_string())?;
    log(format!("[bridge-test] ready in {} ms", t0.elapsed().as_millis()));
    let tier = bridge.get("/v1/tierlist?tier=emerald_plus&timeframe=16.24&gameMode=ranked", Opts::live()).await.map_err(|e| e.to_string())?;
    let champs = tier["champions"].as_array().map(|a| a.len()).unwrap_or(0);
    log(format!("[bridge-test] tierlist champions: {champs}, first: {}", tier["champions"][0]["championName"]));
    let s = bridge.get("/v1/players/search?gameName=Cyber%20Wombat&tagLine=33333", Opts::live()).await.map_err(|e| e.to_string())?;
    log(format!("[bridge-test] search: {}#{} {} {} {} LP", s["gameName"], s["tagLine"], s["ranks"][0]["tier"], s["ranks"][0]["rank"], s["ranks"][0]["leaguePoints"]));
    log(format!("[bridge-test] me: {:?}", bridge.me().await.map_err(|e| e.to_string())?));
    log(format!("[bridge-test] stats: {}", serde_json::to_string(&bridge.stats()).unwrap_or_default()));
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            util::init_log(data.join("overload.log"));
            let bridge = Arc::new(Bridge::new(app.handle().clone(), data.join("cache").join("dpm")));
            if std::env::args().any(|a| a == "--bridge-test") {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    match bridge_test(bridge).await {
                        Ok(()) => log("[bridge-test] PASSED"),
                        Err(e) => log(format!("[bridge-test] FAILED: {e}")),
                    }
                    handle.exit(0);
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Overload");
}
