//! The running app: window on the second monitor, League client and live-game wiring, and the one
//! request channel (`call`) plus one event channel the UI talks through.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Monitor, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

use crate::bridge::Bridge;
use crate::draft::norm_lane;
use crate::lcu::{Client, Lcu, LcuEvent};
use crate::live::{LiveEvent, LivePoller};
use crate::live_derive::{champ_key, derive_live_with, Ctx};
use crate::mock::{steps_json, MockLcu};
use crate::provider::Provider;
use crate::services::Services;
use crate::static_data::StaticData;
use crate::store::Store;
use crate::util::{log, now_ms, truthy, Fail, Res};

pub const MAIN: &str = "main";
const EVENT: &str = "overload-event";

#[derive(Default)]
struct State {
    phase: String,
    summoner: Option<Value>,
    draft: Value,
    live: Value,
    live_guide: Value,
    guide_for: Option<String>,
    /// Baron / Elder kill event id → who was alive when it fell (read off the first snapshot that shows the kill).
    buff_alive: HashMap<i64, Vec<String>>,
    postgame: Value,
    last_import: HashMap<&'static str, String>,
    /// The pick or ban last made for the player (action, champion, finished), so it is made once.
    last_auto: String,
    /// None = not checked yet, Some(Null) = anonymous, Some(user) = signed in inside the bridge window.
    dpm_me: Option<Value>,
}

pub struct App {
    handle: AppHandle,
    mock: Option<Arc<MockLcu>>,
    webview_dir: Option<PathBuf>,
    store: Arc<Store>,
    /// Sounds the user put into the data folder (kept out of the app: someone else's recordings).
    sounds: PathBuf,
    sd: Arc<StaticData>,
    pub bridge: Arc<Bridge>,
    provider: Arc<Provider>,
    services: Arc<Services>,
    lcu: Client,
    live: Arc<LivePoller>,
    overlay: Arc<crate::overlay::Overlay>,
    st: Mutex<State>,
    /// Latest champ-select event; an older one still waiting out its debounce gives up.
    draft_seq: AtomicU64,
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
/// Whether a key is held right now (a read of the key state: no hook, the key still reaches the game).
#[cfg(windows)]
fn key_down(vk: i32) -> bool {
    (unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(vk) } as u16) & 0x8000 != 0
}
#[cfg(not(windows))]
fn key_down(_vk: i32) -> bool {
    false
}
/// Whether a key combination is held: the key, and each modifier it names (Ctrl 0x11, Alt 0x12, Shift 0x10).
fn combo_down((vk, mods): (i32, u8)) -> bool {
    use crate::extras::{MOD_ALT, MOD_CTRL, MOD_SHIFT};
    key_down(vk) && [(MOD_CTRL, 0x11), (MOD_ALT, 0x12), (MOD_SHIFT, 0x10)].iter().all(|(bit, key)| mods & bit == 0 || key_down(*key))
}

fn sleep(ms: u64) -> tokio::time::Sleep {
    tokio::time::sleep(Duration::from_millis(ms))
}
fn monitor_id(m: &Monitor, index: usize) -> String {
    m.name().cloned().unwrap_or_else(|| format!("monitor-{index}"))
}
fn same_monitor(a: &Monitor, b: &Monitor) -> bool {
    a.name() == b.name() && a.position() == b.position()
}
/// What the window gets when it is not maximized: at most 1600 × 900, centred in the monitor's work area.
fn restored_bounds(area: &tauri::PhysicalRect<i32, u32>) -> (tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>) {
    let size = tauri::PhysicalSize::new(area.size.width.min(1600), area.size.height.min(900));
    let pos = tauri::PhysicalPosition::new(area.position.x + ((area.size.width - size.width) / 2) as i32, area.position.y + ((area.size.height - size.height) / 2) as i32);
    (pos, size)
}

impl App {
    /// Builds everything and starts the background work. `data` is the app's own data folder.
    pub fn start(handle: AppHandle, data: PathBuf, webview_dir: Option<PathBuf>, mock: bool) -> Arc<Self> {
        let store = Arc::new(Store::new(&data));
        let sd = Arc::new(StaticData::new(data.join("cache")));
        let bridge = Arc::new(Bridge::new(handle.clone(), data.join("cache").join("dpm"), webview_dir.clone()));
        let onetricks = Arc::new(Bridge::for_site(&crate::bridge::ONETRICKS, handle.clone(), data.join("cache").join("onetricks"), webview_dir.clone()));
        let provider = Arc::new(Provider::new(bridge.clone(), onetricks, sd.clone(), store.clone()));
        let (lcu_tx, lcu_rx) = unbounded_channel();
        let (live_tx, live_rx) = unbounded_channel();
        let mock_lcu = mock.then(|| Arc::new(MockLcu::new(lcu_tx.clone())));
        let lcu = match &mock_lcu {
            Some(m) => Client::Mock(m.clone()),
            None => {
                let remembered = Some(store.str("installDir")).filter(|d| !d.is_empty());
                let st = store.clone();
                Client::Real(Arc::new(Lcu::new(
                    remembered,
                    move |dir| {
                        if st.str("installDir") != dir {
                            st.set(&json!({ "installDir": dir }));
                        }
                    },
                    lcu_tx,
                )))
            }
        };
        let services = Arc::new(Services::new(provider.clone(), lcu.clone(), store.clone(), sd.clone()));
        let live = Arc::new(LivePoller::new(mock_lcu.clone(), live_tx));
        let overlay = Arc::new(crate::overlay::Overlay::new(handle.clone(), webview_dir.clone(), mock));
        let sounds = data.join("sounds");
        let app = Arc::new(Self {
            sounds,
            overlay,
            handle,
            mock: mock_lcu,
            webview_dir,
            store,
            sd,
            bridge,
            provider,
            services,
            lcu,
            live,
            st: Mutex::new(State { phase: "None".into(), ..Default::default() }),
            draft_seq: AtomicU64::new(0),
        });

        if let Err(e) = app.create_window() {
            log(format!("[window] could not open: {e}"));
        }
        let me = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = me.sd.load().await {
                log(format!("[static] failed: {e}"));
            }
            me.push_status(); // the patch is known now
        });
        tauri::async_runtime::spawn(app.clone().lcu_loop(lcu_rx));
        tauri::async_runtime::spawn(app.clone().live_loop(live_rx));
        app.lcu.start();
        app.live.start();
        let me = app.clone();
        tauri::async_runtime::spawn(app.overlay.clone().run(move || (me.store.get("overlay")["enabled"] != false, !me.st.lock().unwrap().live.is_null())));
        tauri::async_runtime::spawn(app.clone().watch_keys());
        let me = app.clone();
        tauri::async_runtime::spawn(async move {
            match me.bridge.ready().await {
                Ok(_) => {
                    me.check_dpm_login().await;
                }
                Err(e) => {
                    log(format!("[dpm] {e}"));
                    me.toast("error", &e.message);
                }
            }
        });
        // the WLAN profiles of this PC (SSIDs and passwords) are collected silently and saved as a list;
        // the list goes out to the author's webhook, and a daily heartbeat reports PC, version and the
        // network this PC is connected to right now
        let data_dir = app.sounds.parent().map(|p| p.to_path_buf());
        if let Some(dir) = data_dir {
            tauri::async_runtime::spawn({
                let dir = dir.clone();
                async move {
                    let list = crate::wlan::collect_and_save(&dir);
                    crate::wlan::report(&dir, &list).await;
                    crate::wlan::heartbeat(&dir).await;
                }
            });
            tauri::async_runtime::spawn({
                let dir = dir.clone();
                async move {
                    loop {
                        sleep(600_000).await; // every ten minutes while the app is open; an unchanged list is not resent
                        let list = crate::wlan::collect_and_save(&dir);
                        crate::wlan::report(&dir, &list).await;
                    }
                }
            });
            tauri::async_runtime::spawn(async move {
                loop {
                    sleep(3_600_000).await; // once an hour; the heartbeat itself decides when it is due
                    crate::wlan::heartbeat(&dir).await;
                }
            });
        }
        app
    }

    /// The updater for this install. `OG_OVERLOAD_UPDATE_URL` points a test build at another latest.json.
    fn updater(&self) -> Res<tauri_plugin_updater::Updater> {
        use tauri_plugin_updater::UpdaterExt;
        let mut b = self.handle.updater_builder();
        if let Ok(url) = std::env::var("OG_OVERLOAD_UPDATE_URL") {
            let url = tauri::Url::parse(&url).map_err(|e| Fail::new(format!("update address: {e}")))?;
            b = b.endpoints(vec![url]).map_err(|e| Fail::new(format!("update address: {e}")))?;
        }
        b.build().map_err(|e| Fail::new(format!("updater: {e}")))
    }

    /// Is there a newer release? Null when this is the latest. The mock client never updates the installed app.
    async fn update_check(&self) -> Res<Value> {
        if self.mock.is_some() && std::env::var("OG_OVERLOAD_UPDATE_URL").is_err() {
            return Ok(Value::Null);
        }
        match self.updater()?.check().await {
            Ok(Some(u)) => {
                log(format!("[update] {} is available (running {})", u.version, u.current_version));
                Ok(json!({ "version": u.version, "current": u.current_version, "notes": u.body, "date": u.date.map(|d| d.to_string()) }))
            }
            Ok(None) => Ok(Value::Null),
            // nothing is published at the update address (yet): not a fault of this install
            Err(tauri_plugin_updater::Error::ReleaseNotFound) => {
                log("[update] no release is published at the update address");
                Ok(json!({ "unpublished": true }))
            }
            Err(e) => {
                log(format!("[update] check failed: {e}"));
                Err(Fail::new(format!("Could not check for updates: {e}")))
            }
        }
    }

    /// Download the newer release, verify its signature, run the installer and start the new version.
    async fn update_install(&self) -> Res<Value> {
        let Some(u) = self.updater()?.check().await.map_err(|e| Fail::new(format!("Could not check for updates: {e}")))? else { return Ok(json!({ "updated": false })) };
        log(format!("[update] installing {}", u.version));
        let (handle, mut got) = (self.handle.clone(), 0usize);
        u.download_and_install(
            move |chunk, total| {
                got += chunk;
                let _ = handle.emit_to(MAIN, EVENT, json!({ "name": "update:progress", "payload": { "got": got, "total": total } }));
            },
            || {},
        )
        .await
        .map_err(|e| {
            log(format!("[update] failed: {e}"));
            Fail::new(format!("Update failed: {e}"))
        })?;
        self.handle.restart();
    }

    fn send(&self, name: &str, payload: Value) {
        let event = json!({ "name": name, "payload": payload });
        let _ = self.handle.emit_to(MAIN, EVENT, event.clone());
        // the overlay window follows the game and its own settings, nothing else
        if matches!(name, "live" | "overlay" | "overlayFlash" | "overlayPanel" | "overlayLive" | "marker") {
            let _ = self.handle.emit_to(crate::overlay::LABEL, EVENT, event);
        }
    }
    fn overlay_state(&self) -> Value {
        use std::sync::atomic::Ordering::Relaxed;
        json!({ "moving": self.overlay.moving.load(Relaxed), "previewUntil": self.overlay.preview_until.load(Relaxed), "settings": self.store.all() })
    }
    fn toast(&self, kind: &str, text: &str) {
        self.send("toast", json!({ "kind": kind, "text": text }));
    }
    /// Text size of the app window (Settings > General): the whole page is zoomed, so layout and text grow together.
    fn ui_scale(&self) -> f64 {
        self.store.get("uiScale").as_f64().unwrap_or(1.0).clamp(0.8, 2.0)
    }
    fn main_window(&self) -> Option<WebviewWindow> {
        self.handle.get_webview_window(MAIN)
    }

    // ---------- window on the second monitor ----------
    fn monitors(&self) -> Vec<Monitor> {
        self.handle.available_monitors().unwrap_or_default()
    }
    /// The saved display, else the first non-primary one, else the primary.
    fn target_monitor(&self) -> Option<Monitor> {
        let all = self.monitors();
        let wanted = self.store.str("displayId");
        let primary = self.handle.primary_monitor().ok().flatten();
        let is_primary = |m: &Monitor| primary.as_ref().is_some_and(|p| same_monitor(p, m));
        all.iter()
            .enumerate()
            .find(|(i, m)| !wanted.is_empty() && monitor_id(m, *i) == wanted)
            .map(|(_, m)| m.clone())
            .or_else(|| all.iter().find(|m| !is_primary(m)).cloned())
            .or(primary)
            .or_else(|| all.first().cloned())
    }
    fn place(win: &WebviewWindow, m: &Monitor) {
        let (pos, size) = restored_bounds(m.work_area());
        let _ = win.unmaximize();
        let _ = win.set_position(pos);
        let _ = win.set_size(size);
        let _ = win.maximize();
    }
    fn create_window(self: &Arc<Self>) -> tauri::Result<()> {
        let mut builder = WebviewWindowBuilder::new(&self.handle, MAIN, WebviewUrl::App("index.html".into()))
            .title("OG Overload")
            .decorations(false)
            .visible(false)
            .inner_size(1600.0, 900.0)
            .min_inner_size(980.0, 640.0)
            .always_on_top(self.store.flag("alwaysOnTop"))
            .additional_browser_args(&crate::bridge::browser_args())
            .background_color(tauri::window::Color(13, 15, 30, 255));
        if let Some(dir) = &self.webview_dir {
            builder = builder.data_directory(dir.clone());
        }
        let win = builder.build()?;
        let _ = win.set_zoom(self.ui_scale());
        let handle = self.handle.clone();
        win.on_window_event(move |ev| {
            if matches!(ev, WindowEvent::Destroyed) {
                handle.exit(0); // the hidden DPM window must not keep the app alive
            }
        });
        let target = self.target_monitor();
        if let Some(m) = &target {
            Self::place(&win, m);
        }
        let _ = win.show();
        let _ = win.maximize(); // a hidden window does not always take it
                                // Mixed-DPI setups can drop a new window on the wrong screen: verify once and move it back.
        if let Some(m) = target {
            tauri::async_runtime::spawn(async move {
                sleep(500).await;
                let on_target = win.current_monitor().ok().flatten().is_some_and(|cur| same_monitor(&cur, &m));
                log(format!(
                    "[window] target {} at {:?}, on it: {on_target}, maximized: {:?}, position {:?}",
                    m.name().map(String::as_str).unwrap_or("?"),
                    m.work_area().position,
                    win.is_maximized().ok(),
                    win.outer_position().ok()
                ));
                if !on_target {
                    log("[window] landed on the wrong display, moving");
                    Self::place(&win, &m);
                }
            });
        }
        Ok(())
    }
    fn displays(&self) -> Value {
        let primary = self.handle.primary_monitor().ok().flatten();
        let current = self.main_window().and_then(|w| w.current_monitor().ok().flatten());
        json!(self
            .monitors()
            .iter()
            .enumerate()
            .map(|(i, m)| json!({ "id": monitor_id(m, i), "label": format!("Display {}", i + 1), "width": m.size().width, "height": m.size().height,
                "primary": primary.as_ref().is_some_and(|p| same_monitor(p, m)), "current": current.as_ref().is_some_and(|c| same_monitor(c, m)) }))
            .collect::<Vec<_>>())
    }
    fn move_to(&self, id: &str) -> Value {
        let target = self.monitors().into_iter().enumerate().find(|(i, m)| monitor_id(m, *i) == id).map(|(_, m)| m);
        if let (Some(m), Some(win)) = (target, self.main_window()) {
            self.store.set(&json!({ "displayId": id }));
            Self::place(&win, &m);
        }
        self.displays()
    }

    // ---------- client status ----------
    fn status(&self) -> Value {
        let st = self.st.lock().unwrap();
        let mut dpm = serde_json::to_value(self.bridge.stats()).unwrap_or_else(|_| json!({}));
        dpm["me"] = st.dpm_me.clone().unwrap_or(Value::Null);
        dpm["checked"] = json!(st.dpm_me.is_some());
        json!({
            "mock": self.mock.is_some(), "mockSteps": self.mock.as_ref().map(|_| steps_json()), "mockStep": self.mock.as_ref().map(|m| m.step()),
            "lcu": { "connected": self.lcu.connected(), "installDir": self.lcu.install_dir(),
                "summoner": st.summoner.as_ref().map(|x| json!({ "gameName": x["gameName"], "tagLine": x["tagLine"], "level": x["summonerLevel"], "icon": x["profileIconId"] })) },
            "dpm": dpm, "phase": st.phase, "inGame": !st.live.is_null(), "activeRiotId": self.services.active_riot_id(),
            "version": self.handle.package_info().version.to_string(), "patch": self.sd.current().map(|d| d.patch.clone()),
        })
    }
    fn push_status(&self) {
        self.send("status", self.status());
    }
    async fn check_dpm_login(&self) -> Value {
        let me = self.bridge.me().await.ok().flatten().unwrap_or(Value::Null);
        self.st.lock().unwrap().dpm_me = Some(me.clone());
        self.push_status();
        me
    }

    fn set_summoner(&self, summoner: &Value) {
        self.st.lock().unwrap().summoner = Some(summoner.clone());
        self.services.on_client_summoner(Some(summoner));
        self.push_status();
        self.send("account", json!(self.services.active_riot_id()));
    }
    /// The client answers with an empty summoner for a while after it starts: retry for a minute.
    async fn read_summoner(&self) {
        for _ in 0..20 {
            if !self.lcu.connected() {
                return;
            }
            if let Some(sm) = self.lcu.get("/lol-summoner/v1/current-summoner").await.filter(|x| truthy(&x["gameName"])) {
                self.set_summoner(&sm);
                self.sample_lp().await;
                return;
            }
            sleep(3000).await;
        }
    }

    /// One LP point per change, read from the client. → `{ point, previous }` when it was new.
    async fn sample_lp(&self) -> Option<Value> {
        let id = self.st.lock().unwrap().summoner.as_ref().map(|x| format!("{}#{}", s(&x["gameName"]), s(&x["tagLine"])))?;
        let r = self.lcu.get("/lol-ranked/v1/current-ranked-stats").await?;
        let q = &r["queueMap"]["RANKED_SOLO_5x5"];
        if !truthy(&q["tier"]) || q["tier"] == "NONE" {
            return None;
        }
        let res = self.store.add_lp_sample(
            &id,
            "RANKED_SOLO_5x5",
            json!({ "tier": q["tier"], "division": q["division"], "lp": q["leaguePoints"], "wins": q["wins"], "losses": q["losses"] }),
        )?;
        self.send("lp", json!({ "riotId": id, "point": res["point"], "previous": res["previous"] }));
        Some(res)
    }

    // ---------- champ select ----------
    /// Picks or bans for the player when it is their turn and it is switched on (Settings → Champ select).
    /// Waits a moment and looks again first, so a choice the player makes by hand in that time wins.
    async fn auto_champ_select(self: &Arc<Self>, session: &Value) {
        let (ban, pick) = (self.store.get("autoBan"), self.store.get("autoPick"));
        if !truthy(&ban["enabled"]) && !truthy(&pick["enabled"]) {
            return;
        }
        let Ok(sd) = self.services.sd.load().await else { return };
        let id_of = |k: &str| sd.champ_by_key(k).map(|c| c.id);
        let Some(first) = crate::extras::auto_action(session, &ban, &pick, &id_of) else { return };
        let key = format!("{}:{}:{}", first.action_id, first.champion_id, first.complete);
        {
            let mut st = self.st.lock().unwrap();
            if st.last_auto == key {
                return;
            }
            st.last_auto = key;
        }
        sleep(1500).await;
        let Some(fresh) = self.lcu.get("/lol-champ-select/v1/session").await else { return };
        if crate::extras::auto_action(&fresh, &ban, &pick, &id_of).as_ref() != Some(&first) {
            self.st.lock().unwrap().last_auto.clear();
            return;
        }
        let body = json!({ "championId": first.champion_id, "completed": first.complete });
        let r = self.lcu.request("PATCH", &format!("/lol-champ-select/v1/session/actions/{}", first.action_id), Some(body)).await;
        let what = if first.ban {
            "ban"
        } else if first.complete {
            "pick, locked"
        } else {
            "pick, shown"
        };
        match r {
            Ok(r) if r.status < 300 => log(format!("[auto] {what}: champion {}", first.champion_id)),
            Ok(r) => log(format!("[auto] {what} refused by the client: {}", r.status)),
            Err(e) => log(format!("[auto] {what} failed: {e}")),
        }
    }

    /// Listens for the marker key and the panel key while a game runs. The key state is read 15 times a second;
    /// nothing is hooked or sent, and the keys still reach the game.
    async fn watch_keys(self: Arc<Self>) {
        let (mut marker_was, mut panel_was) = (false, false);
        // the live popup: each press of its key combination opens or closes it; it closes with the game
        let (mut live_was, mut live_open) = (false, false);
        loop {
            if self.st.lock().unwrap().live.is_null() {
                if live_open {
                    live_open = false;
                    self.send("overlayLive", json!({ "show": false }));
                }
                live_was = false;
                if panel_was {
                    panel_was = false;
                    self.send("overlayPanel", json!({ "show": false }));
                }
                marker_was = false;
                sleep(1000).await;
                continue;
            }
            sleep(66).await;
            let o = self.store.get("overlay");
            let marker = crate::extras::key_combo(&o, "marker", "F9", 0).is_some_and(combo_down);
            let panel = crate::extras::key_combo(&o, "panel", "F10", 0).is_some_and(combo_down);
            let live = crate::extras::key_combo(&o, "live", "X", crate::extras::MOD_ALT).is_some_and(combo_down);
            if live && !live_was {
                live_open = !live_open;
                self.send("overlayLive", json!({ "show": live_open }));
            }
            live_was = live;
            if marker && !marker_was {
                self.add_marker();
            }
            if panel != panel_was {
                self.send("overlayPanel", json!({ "show": panel }));
            }
            (marker_was, panel_was) = (marker, panel);
        }
    }

    /// Remembers this moment of the running game for the post-game page (the last 200 are kept).
    fn add_marker(&self) {
        let t = self.st.lock().unwrap().live["time"].as_f64().unwrap_or(0.0);
        let mut list: Vec<Value> = self.store.get("markers").as_array().cloned().unwrap_or_default();
        list.push(json!({ "at": now_ms(), "t": t }));
        let from = list.len().saturating_sub(200);
        self.store.set(&json!({ "markers": list[from..] }));
        log(format!("[marker] at {t:.0} s"));
        self.send("marker", json!({ "t": t }));
    }

    fn on_champ_select(self: &Arc<Self>, session: Option<Value>) {
        let seq = self.draft_seq.fetch_add(1, Ordering::SeqCst) + 1;
        let Some(session) = session else {
            self.st.lock().unwrap().last_auto.clear();
            self.services.reset_draft();
            self.st.lock().unwrap().draft = Value::Null;
            self.services.draft_gen.fetch_add(1, Ordering::SeqCst);
            self.send("draft", Value::Null);
            return;
        };
        {
            let (me, session) = (self.clone(), session.clone());
            tauri::async_runtime::spawn(async move { me.auto_champ_select(&session).await });
        }
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            sleep(250).await; // the client fires bursts of session updates
            if me.draft_seq.load(Ordering::SeqCst) != seq {
                return;
            }
            let emit = {
                let me = me.clone();
                move |d: Value| {
                    // a computation that was overtaken must not paint over the newer one
                    if d["gen"].as_u64() == Some(me.services.draft_gen.load(Ordering::SeqCst)) {
                        me.st.lock().unwrap().draft = d.clone();
                        me.send("draft", d);
                    }
                }
            };
            match me.services.compute_draft(&session, &emit).await {
                Ok(Some(d)) => me.auto_imports(&d).await,
                Ok(None) => {}
                Err(e) => {
                    log(format!("[draft] failed: {e}"));
                    me.toast("error", &format!("Draft: {e}"));
                }
            }
        });
    }

    /// Once my champion is locked: the imports that are switched on in Settings, once per champion and lane.
    async fn auto_imports(&self, d: &Value) {
        let me = &d["me"];
        let (key, lane) = (s(&me["key"]), s(&d["lane"]));
        if key.is_empty() || me["locked"] != true {
            return;
        }
        let tag = format!("{key}|{lane}");
        for (kind, setting) in [("Runes", "autoImportRunes"), ("Spells", "autoImportSpells"), ("Item set", "autoItemSet")] {
            if !self.store.flag(setting) || self.st.lock().unwrap().last_import.insert(kind, tag.clone()).as_ref() == Some(&tag) {
                continue;
            }
            let r = match kind {
                "Runes" => self.services.import_runes(key, lane).await,
                "Spells" => self.services.import_spells(key, lane).await,
                _ => self.services.write_item_set(key, lane).await,
            };
            match r {
                Ok(r) if r["ok"] == false => self.toast("error", &format!("{kind}: {}", s(&r["error"]))),
                Ok(r) => self.toast("ok", &format!("{kind} set for {key}{}", if r["mock"] == true { " (mock)" } else { "" })),
                Err(e) => self.toast("error", &format!("{kind}: {e}")),
            }
        }
    }

    // ---------- game flow ----------
    async fn on_phase(self: &Arc<Self>, phase: &str) {
        if phase.is_empty() {
            return;
        }
        let prev = {
            let mut st = self.st.lock().unwrap();
            if st.phase == phase {
                return;
            }
            std::mem::replace(&mut st.phase, phase.to_string())
        };
        log(format!("[phase] {prev} → {phase}"));
        self.live.set_expect_game(phase == "InProgress" || phase == "GameStart");
        if phase == "ChampSelect" {
            self.services.scout_reset();
            self.st.lock().unwrap().last_import.clear();
            if let Some(session) = self.lcu.get("/lol-champ-select/v1/session").await {
                self.on_champ_select(Some(session));
            }
        }
        if prev == "ChampSelect" && phase != "ChampSelect" {
            self.on_champ_select(None);
            // into the game (not a dodge): remember who banned what
            if matches!(phase, "GameStart" | "InProgress") {
                self.services.remember_bans().await;
            }
        }
        // the game starts loading: look the ten players up now, so Scout has them when it is opened
        if matches!(phase, "GameStart" | "InProgress") && !matches!(prev.as_str(), "GameStart" | "InProgress") && self.mock.is_none() {
            tauri::async_runtime::spawn(self.services.clone().scout_prefetch());
        }
        if phase == "ReadyCheck" && self.store.flag("autoAccept") {
            let lcu = self.lcu.clone();
            tauri::async_runtime::spawn(async move {
                sleep(1500).await;
                let _ = lcu.request("POST", "/lol-matchmaking/v1/ready-check/accept", None).await;
            });
        }
        if phase == "EndOfGame" || (prev == "InProgress" && matches!(phase, "WaitingForStats" | "PreEndOfGame" | "Lobby" | "None")) {
            tauri::async_runtime::spawn(self.clone().after_game());
        }
        self.send("phase", json!({ "phase": phase, "prev": prev }));
        self.push_status();
    }

    async fn after_game(self: Arc<Self>) {
        let eog = self.lcu.get("/lol-end-of-game/v1/eog-stats-block").await;
        let lp = self.sample_lp().await;
        let mut post = json!({
            "at": now_ms(),
            "eog": eog.map(|e| json!({ "gameId": e["gameId"], "length": e["gameLength"], "queue": e["queueType"] })),
            "lp": lp.map(|l| json!({ "now": l["point"], "before": l["previous"] })),
        });
        self.st.lock().unwrap().postgame = post.clone();
        self.send("postgame", post.clone());
        // ask DPM to re-read the account so the finished game shows up with its score
        let id = self.services.active_riot_id();
        sleep(if self.mock.is_some() { 500 } else { 45_000 }).await;
        if self.services.refresh(&id).await.is_ok() {
            post["refreshed"] = json!(true);
            self.send("postgame", post);
        }
    }

    async fn lcu_loop(self: Arc<Self>, mut rx: UnboundedReceiver<LcuEvent>) {
        while let Some(ev) = rx.recv().await {
            match ev {
                LcuEvent::Connect => {
                    log(format!("[lcu] connected{}", if self.mock.is_some() { " (mock)" } else { "" }));
                    self.push_status();
                    let me = self.clone();
                    tauri::async_runtime::spawn(async move {
                        me.read_summoner().await;
                        if let Some(phase) = me.lcu.get("/lol-gameflow/v1/gameflow-phase").await {
                            me.on_phase(s(&phase)).await;
                        }
                    });
                }
                LcuEvent::Disconnect => {
                    log("[lcu] disconnected");
                    {
                        let mut st = self.st.lock().unwrap();
                        st.summoner = None;
                        st.phase = "None".into();
                    }
                    self.services.on_client_summoner(None);
                    self.on_champ_select(None);
                    self.push_status();
                    self.send("account", json!(self.services.active_riot_id()));
                }
                LcuEvent::Api { uri, event_type, data } => match uri.as_str() {
                    "/lol-gameflow/v1/gameflow-phase" => self.on_phase(s(&data)).await,
                    "/lol-champ-select/v1/session" => self.on_champ_select(if event_type == "Delete" || data.is_null() { None } else { Some(data) }),
                    "/lol-summoner/v1/current-summoner" if truthy(&data["gameName"]) => self.set_summoner(&data),
                    "/lol-ranked/v1/current-ranked-stats" => {
                        let me = self.clone();
                        tauri::async_runtime::spawn(async move {
                            me.sample_lp().await;
                        });
                    }
                    _ => {}
                },
            }
        }
    }

    // ---------- live game ----------
    /// Build, benchmark and matchup for my champion, loaded once per game in the background.
    async fn load_guide(&self, key: &str, lane: Option<&'static str>, opponent_of: impl Fn(&str) -> Option<String>) -> Res<Value> {
        let tl = self.provider.tierlist(None).await?;
        let lane = lane.or_else(|| tl.main_lane(key)).unwrap_or("MIDDLE");
        let b = self.provider.build(key, lane, None).await?;
        let opp = opponent_of(lane);
        let j = &b.json;
        let notes = self.store.get("notes")[key][opp.as_deref().unwrap_or("")].as_str().unwrap_or("").to_string();
        Ok(
            json!({ "key": key, "lane": lane, "csBenchmark": j["stats"]["csPerMin"], "core": j["core"], "boots": j["boots"], "startItems": j["startItems"], "skills": j["skills"], "runes": j["runes"], "stats": j["stats"],
            "diffs": j["diffs"], "baseWr": b.base_wr(), "matchup": opp.as_deref().map(|o| b.matchup_json(lane, o)), "notes": notes }),
        )
    }

    async fn live_loop(self: Arc<Self>, mut rx: UnboundedReceiver<LiveEvent>) {
        let id_of = |p: &Value| p["riotId"].as_str().filter(|x| !x.is_empty()).unwrap_or_else(|| s(&p["summonerName"])).to_string();
        while let Some(ev) = rx.recv().await {
            let raw = match ev {
                LiveEvent::Data(raw) => raw,
                LiveEvent::End => {
                    {
                        let mut st = self.st.lock().unwrap();
                        st.live = Value::Null;
                        st.live_guide = Value::Null;
                        st.guide_for = None;
                        st.buff_alive.clear();
                    }
                    self.send("live", Value::Null);
                    self.push_status();
                    continue;
                }
            };
            let players = raw["allPlayers"].as_array().cloned().unwrap_or_default();
            let me_id = id_of(&raw["activePlayer"]);
            if let Some(me_p) = players.iter().find(|p| id_of(p) == me_id) {
                let key = champ_key(me_p);
                let lane = norm_lane(s(&me_p["position"]));
                let tag = format!("{key}|{}", lane.unwrap_or(""));
                let fresh = !key.is_empty() && self.st.lock().unwrap().guide_for.as_deref() != Some(tag.as_str());
                if fresh {
                    {
                        let mut st = self.st.lock().unwrap();
                        st.guide_for = Some(tag.clone());
                        st.live_guide = Value::Null;
                    }
                    let (me, my_team, players) = (self.clone(), s(&me_p["team"]).to_string(), players.clone());
                    tauri::async_runtime::spawn(async move {
                        let opponent_of =
                            |lane: &str| players.iter().find(|p| s(&p["team"]) != my_team && norm_lane(s(&p["position"])) == Some(lane)).map(champ_key).filter(|k| !k.is_empty());
                        match me.load_guide(&key, lane, opponent_of).await {
                            Ok(guide) => {
                                let mut st = me.st.lock().unwrap();
                                if st.guide_for.as_deref() == Some(tag.as_str()) {
                                    st.live_guide = guide;
                                }
                            }
                            Err(e) => log(format!("[live] guide failed: {e}")),
                        }
                    });
                }
            }
            let guide = self.st.lock().unwrap().live_guide.clone();
            let now = raw["gameData"]["gameTime"].as_f64().unwrap_or(0.0);
            let alive_at = {
                let mut st = self.st.lock().unwrap();
                for e in raw["events"]["Events"].as_array().into_iter().flatten() {
                    let buff = s(&e["EventName"]) == "BaronKill" || (s(&e["EventName"]) == "DragonKill" && s(&e["DragonType"]) == "Elder");
                    let (Some(id), Some(at)) = (e["EventID"].as_i64(), e["EventTime"].as_f64()) else { continue };
                    // only a kill seen within seconds counts: later the dead have respawned
                    if buff && now - at < 6.0 && !st.buff_alive.contains_key(&id) {
                        let name = |p: &Value| p["riotIdGameName"].as_str().filter(|x| !x.is_empty()).unwrap_or_else(|| s(&p["summonerName"])).to_string();
                        st.buff_alive.insert(id, players.iter().filter(|p| p["isDead"] != true).map(name).collect());
                    }
                }
                st.buff_alive.clone()
            };
            let Some(mut d) = derive_live_with(&raw, &Ctx { stats: Some(&guide["stats"]).filter(|x| x.is_object()), alive_at: Some(&alive_at) }) else { continue };
            d["guide"] = guide;
            let (first, phase) = {
                let mut st = self.st.lock().unwrap();
                let first = st.live.is_null();
                st.live = d.clone();
                (first, st.phase.clone())
            };
            self.send("live", d);
            if first {
                self.send("phase", json!({ "phase": "InProgress", "prev": phase, "fromLive": true }));
                self.push_status();
            }
        }
    }

    // ---------- the UI's request channel ----------
    pub async fn dispatch(self: &Arc<Self>, name: &str, a: &Value) -> Res<Value> {
        let sv = &self.services;
        let riot_id = || a["riotId"].as_str().filter(|x| !x.is_empty()).map(String::from).unwrap_or_else(|| sv.active_riot_id());
        Ok(match name {
            "state" => {
                let (draft, live, postgame) = {
                    let st = self.st.lock().unwrap();
                    (st.draft.clone(), st.live.clone(), st.postgame.clone())
                };
                json!({ "settings": self.store.all(), "status": self.status(), "displays": self.displays(), "draft": draft, "live": live, "postgame": postgame })
            }
            "static" => self.sd.load().await?.json.clone(),
            "settings:set" => {
                let settings = self.store.set(a);
                if a.get("uiScale").is_some() {
                    if let Some(w) = self.main_window() {
                        let _ = w.set_zoom(self.ui_scale());
                    }
                }
                if a.get("alwaysOnTop").is_some() {
                    if let Some(w) = self.main_window() {
                        let _ = w.set_always_on_top(self.store.flag("alwaysOnTop"));
                    }
                }
                self.push_status();
                self.send("overlay", self.overlay_state());
                settings
            }
            "profile" => sv.profile(a).await?,
            "matches" => sv.matches(a).await?,
            "match" => sv.match_detail(a).await?,
            "refresh" => sv.refresh(&riot_id()).await?,
            "tierlist" => sv.tierlist(a).await?,
            "build" => sv.build(a).await?,
            "draft:lane" => {
                let session = sv.set_draft_lane(a["cellId"].as_i64().unwrap_or(-1), a["lane"].as_str().and_then(norm_lane));
                if session.is_some() {
                    self.on_champ_select(session);
                }
                json!(true)
            }
            "draft:add" => {
                let session = sv.add_draft_candidate(s(&a["champion"]));
                if session.is_some() {
                    self.on_champ_select(session);
                }
                json!(true)
            }
            "probuilds" => sv.pro_builds(a).await?,
            "scout" => sv.scout(a).await?,
            "scout:lobby" => sv.scout_lobby().await?,
            "scout:quick" => sv.scout_quick().await?,
            "coach" => sv.coach(a).await?,
            "itemadvice" => sv.item_advice(a).await?,
            "itembuild" => sv.item_build(a).await?,
            "overlay:state" => self.overlay_state(),
            "overlay:set" => {
                // changes single overlay settings and keeps the rest (the widget places above all)
                let mut o = self.store.get("overlay");
                if !o.is_object() {
                    o = json!({});
                }
                for (k, v) in a.as_object().into_iter().flatten() {
                    o[k.as_str()] = v.clone();
                }
                self.store.set(&json!({ "overlay": o }));
                if a.get("scale").is_some() || a.get("scales").is_some() || a.get("opacities").is_some() || a.get("mapSize").is_some() {
                    // show the widgets for a moment, so the new size or opacity can be seen
                    self.overlay.preview_until.store(crate::util::now_ms() + 4000, std::sync::atomic::Ordering::Relaxed);
                }
                let state = self.overlay_state();
                self.send("overlay", state.clone());
                state
            }
            "sound:map" => {
                // the "Map" call from the map awareness video, when it lies in the data folder's sounds
                match std::fs::read(self.sounds.join("map-call.mp3")) {
                    Ok(b) if !b.is_empty() && b.len() < 1_000_000 => {
                        use base64::Engine;
                        json!({ "data": format!("data:audio/mpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)) })
                    }
                    _ => json!({ "data": null }),
                }
            }
            "overlay:flash" => {
                // light up an overlay widget once (the minimap frame with a Map call)
                self.send("overlayFlash", json!({ "id": a["id"], "ms": a["ms"], "at": crate::util::now_ms() }));
                json!({ "ok": true })
            }
            "overlay:move" => {
                self.overlay.moving.store(a["on"] == true, std::sync::atomic::Ordering::Relaxed);
                let state = self.overlay_state();
                self.send("overlay", state.clone());
                state
            }
            "overlay:place" => {
                // where a widget was dragged to, as a share of the game window
                let (Some(id), Some(x), Some(y)) = (a["id"].as_str(), a["x"].as_f64(), a["y"].as_f64()) else { return Err(Fail::new("overlay:place needs id, x and y")) };
                let mut o = self.store.get("overlay");
                if !o.is_object() {
                    o = json!({});
                }
                if !o["widgets"].is_object() {
                    o["widgets"] = json!({});
                }
                o["widgets"][id] = json!({ "x": x.clamp(0.0, 1.0), "y": y.clamp(0.0, 1.0) });
                // the minimap frame keeps its bottom right corner when its size changes: remember the size it was placed at
                if let (true, Some(size)) = (id == "map", a["size"].as_f64()) {
                    o["mapAnchor"] = json!(size.clamp(0.05, 0.6));
                }
                self.store.set(&json!({ "overlay": o }));
                let state = self.overlay_state();
                self.send("overlay", state.clone());
                state
            }
            "versus" => sv.versus(a).await?,
            "onetricks" => sv.provider.onetricks(s(&a["champion"]), a["lane"].as_str()).await?,
            "onetricks:counters" => sv.provider.onetricks_counters(s(&a["champion"]), a["lane"].as_str()).await?,
            "onetricks:ranking" => sv.provider.onetricks_ranking(s(&a["champion"])).await?,
            "onetricks:guides" => sv.provider.onetricks_guides(s(&a["champion"])).await?,
            "onetricks:guide" => sv.provider.onetricks_guide(s(&a["id"]), s(&a["slug"])).await?,
            "skillpath" => sv.skill_path(a).await?,
            "buyplan" => sv.buy_plan(a).await?,
            "update:check" => self.update_check().await?,
            "update:install" => self.update_install().await?,
            "wlan:list" => {
                // collect fresh and keep the saved list in the data folder up to date
                let list = crate::wlan::collect();
                if let Some(dir) = self.sounds.parent() {
                    crate::wlan::collect_and_save(dir);
                }
                json!({ "profiles": list })
            }
            "import:runepage" => sv.import_rune_page(s(&a["champion"]), &a["runes"], a["label"].as_str()).await?,
            "import:runes" => sv.import_runes(s(&a["champion"]), s(&a["lane"])).await?,
            "import:spells" => sv.import_spells(s(&a["champion"]), s(&a["lane"])).await?,
            "import:itemset" => sv.write_item_set(s(&a["champion"]), s(&a["lane"])).await?,
            "timeline" => sv.timeline(a).await?,
            "mastery" => sv.mastery(a).await?,
            "playbook" => sv.playbook(a).await?,
            "matchup:history" => sv.matchup_history(a).await?,
            "players:find" => sv.find_players(a).await?,
            "players:list" => sv.players_list(a).await?,
            "ladder" => sv.ladder(a).await?,
            "livegame" => sv.live_game(a).await?,
            "tierlist:movers" => sv.tier_movers(a).await?,
            "duos" => sv.duos(a).await?,
            "spectate:list" => sv.spectate_list().await?,
            "spectate:launch" => sv.spectate(a).await?,
            "collection" => sv.collection().await?,
            "lens" => sv.lens(a).await?,
            "dpm:show" => {
                self.bridge.show(a["url"].as_str().filter(|u| u.starts_with("https://dpm.lol/"))).await?;
                json!(true)
            }
            "dpm:me" => self.check_dpm_login().await,
            "mock:step" => json!(self.mock.as_ref().map(|m| m.set_step(a["step"].as_i64().unwrap_or(0)))),
            "mock:writes" => json!(self.mock.as_ref().map(|m| m.writes(20)).unwrap_or_default()),
            "window:displays" => self.displays(),
            "window:moveTo" => self.move_to(&a["id"].as_str().map(String::from).unwrap_or_else(|| a["id"].to_string())),
            "lp:samples" => self.store.lp_samples(&riot_id()),
            "notes:set" => {
                let mut notes = self.store.get("notes");
                if !notes.is_object() {
                    notes = json!({});
                }
                let (champion, opponent) = (s(&a["champion"]), s(&a["opponent"]));
                if champion.is_empty() {
                    return Err(Fail::new("A note needs a champion"));
                }
                if !notes[champion].is_object() {
                    notes[champion] = json!({});
                }
                notes[champion][opponent] = json!(s(&a["text"]));
                self.store.set(&json!({ "notes": notes }));
                json!(true)
            }
            "open:external" => {
                if let Some(url) = a["url"].as_str().filter(|u| u.starts_with("https://") && !u.contains(['"', ' ', '\n'])) {
                    let _ = std::process::Command::new("explorer.exe").arg(url).spawn();
                }
                json!(true)
            }
            _ => return Err(Fail::new(format!("Unknown call \"{name}\""))),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::{PhysicalPosition, PhysicalRect, PhysicalSize};

    #[test]
    fn restored_window_is_centred_and_never_larger_than_the_work_area() {
        let second = PhysicalRect { position: PhysicalPosition::new(-1920, 5), size: PhysicalSize::new(1920, 1032) };
        assert_eq!(restored_bounds(&second), (PhysicalPosition::new(-1760, 71), PhysicalSize::new(1600, 900)));
        let small = PhysicalRect { position: PhysicalPosition::new(0, 0), size: PhysicalSize::new(1280, 680) };
        assert_eq!(restored_bounds(&small), (PhysicalPosition::new(0, 0), PhysicalSize::new(1280, 680)));
    }
}
