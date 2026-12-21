//! DPM bridge: a hidden WebView2 window parked on dpm.lol. Every `/v1` call runs as a same-origin `fetch`
//! inside that page, so it carries the page's own cookies (bot-wall clearance, and oggi's own login once
//! he signed in by hand in this window). Nothing is replayed from outside the page, and no credentials are
//! read or stored by us.
//!
//! The script result comes back through WebView2's DevTools call (`Runtime.evaluate` with `awaitPromise`),
//! not through Tauri's IPC. The app's `call` command refuses every window but its own (lib.rs), so the
//! dpm.lol page cannot reach the app.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::sync::Mutex;

use crate::util::{log, now_ms};

pub const LABEL: &str = "dpm";

/// A site read through its own hidden window. DPM is the main one; onetricks.gg adds one-trick builds.
pub struct Site {
    pub label: &'static str,
    pub name: &'static str,
    pub host: &'static str,
    pub origin: &'static str,
    /// Plain text on the same origin: no site scripts and no ads run in the hidden window.
    pub park: &'static str,
    pub accept: &'static str,
    /// Close the hidden window after this many seconds without a call (0 = keep it for as long as the app runs).
    /// A window that is only asked now and then gives its memory back in between.
    pub idle_close: u64,
}
pub static DPM: Site =
    Site { label: LABEL, name: "DPM", host: "dpm.lol", origin: "https://dpm.lol", park: "https://dpm.lol/robots.txt", accept: "application/json", idle_close: 0 };
pub static ONETRICKS: Site = Site {
    label: "onetricks",
    name: "onetricks.gg",
    host: "www.onetricks.gg",
    origin: "https://www.onetricks.gg",
    park: "https://www.onetricks.gg/robots.txt",
    accept: "text/html",
    idle_close: 120,
};

/// Browser arguments for every window of the app (they share one WebView2 environment, so they must be identical).
/// Tauri's own defaults, plus: alerts may play sound without a click first.
pub fn browser_args() -> String {
    let base = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
    match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        Ok(extra) if !extra.trim().is_empty() => format!("{base} {extra}"),
        _ => base.to_string(),
    }
}
const GAP: Duration = Duration::from_millis(180);

#[derive(Debug, Clone)]
pub struct ApiError {
    /// HTTP status; 0 = the call never reached the site.
    pub status: u16,
    pub message: String,
}
impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl ApiError {
    fn local(message: impl Into<String>) -> Self {
        Self { status: 0, message: message.into() }
    }
    /// 4xx answers are answers, not outages.
    pub fn is_client(&self) -> bool {
        (400..500).contains(&self.status)
    }
}

#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub calls: u64,
    pub cache_hits: u64,
    pub errors: u64,
    pub last_error: Option<String>,
    pub last_ok: Option<u64>,
}

#[derive(Debug, Clone, Copy)]
pub struct Opts {
    /// Cache lifetime in seconds; 0 = never cached.
    pub ttl: u64,
    /// Serve the last known answer when the site cannot be reached.
    pub stale: bool,
    /// Expected failures (401 on premium paths) that must not show up as "last error".
    pub quiet: bool,
}
impl Opts {
    pub const fn ttl(ttl: u64) -> Self {
        Self { ttl, stale: true, quiet: false }
    }
    pub const fn live() -> Self {
        Self { ttl: 0, stale: false, quiet: false }
    }
    pub const fn quiet(mut self) -> Self {
        self.quiet = true;
        self
    }
}

pub struct Bridge {
    site: &'static Site,
    app: AppHandle,
    cache_dir: PathBuf,
    /// Own browser profile folder (mock client); None = the app's default one.
    data_dir: Option<PathBuf>,
    mem: StdMutex<HashMap<String, (SystemTime, Value)>>,
    /// One call at a time (polite, and keeps ordering simple); holds the time of the last call.
    gate: Mutex<Instant>,
    ready: Mutex<bool>,
    /// Set when the page was navigated outside `ready()`: the next call re-checks it.
    moved: Arc<AtomicBool>,
    /// Time of the last call, for sites whose window closes when idle.
    last_use: Arc<AtomicU64>,
    stats: StdMutex<Stats>,
}

/// How a path is spelled in a cache file name.
fn file_name(key: &str) -> String {
    key.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect()
}

/// Delete the cache files whose path contains `needle`.
fn forget_files(dir: &std::path::Path, needle: &str) {
    let needle = file_name(needle);
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().contains(&needle) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

impl Bridge {
    pub fn new(app: AppHandle, cache_dir: PathBuf, data_dir: Option<PathBuf>) -> Self {
        Self::for_site(&DPM, app, cache_dir, data_dir)
    }

    pub fn for_site(site: &'static Site, app: AppHandle, cache_dir: PathBuf, data_dir: Option<PathBuf>) -> Self {
        let _ = std::fs::create_dir_all(&cache_dir);
        Self {
            site,
            app,
            cache_dir,
            data_dir,
            mem: StdMutex::new(HashMap::new()),
            gate: Mutex::new(Instant::now() - GAP),
            ready: Mutex::new(false),
            moved: Arc::new(AtomicBool::new(false)),
            last_use: Arc::new(AtomicU64::new(0)),
            stats: StdMutex::new(Stats::default()),
        }
    }

    pub fn stats(&self) -> Stats {
        self.stats.lock().unwrap().clone()
    }

    /// Forget cached answers whose path contains `needle` (after an account update).
    /// Both the copies in memory and the files on disk: a fresh file would otherwise be served right after.
    pub fn forget(&self, needle: &str) {
        self.mem.lock().unwrap().retain(|k, _| !k.contains(needle));
        forget_files(&self.cache_dir, needle);
    }

    /// The plain text of an answer that is not JSON (the account update streams "waiting", then "completed").
    /// Never cached. Returns once the site has finished answering.
    pub async fn get_text(&self, path: &str) -> Result<String, ApiError> {
        let r = self.fetch_body(path).await;
        let mut s = self.stats.lock().unwrap();
        match &r {
            Ok(_) => s.last_ok = Some(now_ms()),
            Err(e) => {
                s.errors += 1;
                s.last_error = Some(e.message.clone());
            }
        }
        r
    }

    fn window(&self) -> Result<WebviewWindow, ApiError> {
        let site = self.site;
        if let Some(w) = self.app.get_webview_window(site.label) {
            return Ok(w);
        }
        let url = WebviewUrl::External(site.park.parse().expect("static url"));
        let mut builder = WebviewWindowBuilder::new(&self.app, site.label, url)
            .title(format!("{} (bridge)", site.name))
            .inner_size(1280.0, 860.0)
            .visible(false)
            .additional_browser_args(&browser_args());
        if let Some(dir) = &self.data_dir {
            builder = builder.data_directory(dir.clone());
        }
        let w = builder.build().map_err(|e| ApiError::local(format!("could not open the {} window: {e}", site.name)))?;
        // Closing it only hides it (the app needs the page for as long as it runs) and sends it back to the
        // parking page, so the full site does not keep running out of sight.
        let handle = w.clone();
        let moved = self.moved.clone();
        w.on_window_event(move |ev| {
            if let WindowEvent::CloseRequested { api, .. } = ev {
                api.prevent_close();
                let _ = handle.hide();
                let _ = handle.navigate(site.park.parse().expect("static url"));
                moved.store(true, Ordering::SeqCst);
            }
        });
        Ok(w)
    }

    /// Evaluate a script in the page and await its (promise) result, returned by value.
    async fn eval(&self, win: &WebviewWindow, expression: &str) -> Result<Value, ApiError> {
        let params = json!({ "expression": expression, "awaitPromise": true, "returnByValue": true }).to_string();
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
        win.with_webview(move |wv| imp::call_devtools(&wv, "Runtime.evaluate", &params, tx)).map_err(|e| ApiError::local(format!("{} window is gone: {e}", self.site.name)))?;
        let raw = tokio::time::timeout(Duration::from_secs(60), rx)
            .await
            .map_err(|_| ApiError::local(format!("the {} page did not answer within 60 s", self.site.name)))?
            .map_err(|_| ApiError::local(format!("the {} page dropped the call", self.site.name)))?
            .map_err(ApiError::local)?;
        let v: Value = serde_json::from_str(&raw).map_err(|e| ApiError::local(format!("unreadable script result: {e}")))?;
        if let Some(ex) = v.get("exceptionDetails") {
            let text = ex.pointer("/exception/description").or_else(|| ex.get("text")).and_then(Value::as_str).unwrap_or("script error");
            return Err(ApiError::local(format!("script failed in the {} page: {text}", self.site.name)));
        }
        Ok(v.pointer("/result/value").cloned().unwrap_or(Value::Null))
    }

    async fn page_ok(&self, win: &WebviewWindow) -> bool {
        match self.eval(win, "({ host: location.host, title: document.title, ready: document.readyState })").await {
            Ok(s) => {
                let title = s["title"].as_str().unwrap_or("").to_lowercase();
                s["host"] == self.site.host
                    && s["ready"] != "loading"
                    && !title.contains("just a moment")
                    && !title.contains("attention required")
                    && !title.contains("security checkpoint")
            }
            Err(_) => false,
        }
    }

    /// Resolves once the window sits on dpm.lol past any bot-wall interstitial.
    pub async fn ready(&self) -> Result<WebviewWindow, ApiError> {
        let win = self.window()?;
        let mut ready = self.ready.lock().await;
        if self.moved.swap(false, Ordering::SeqCst) {
            *ready = false; // the window was closed by hand and sent back to the parking page
        }
        if *ready {
            return Ok(win);
        }
        let on_site = win.url().map(|u| u.as_str().starts_with(self.site.origin)).unwrap_or(false);
        if !on_site {
            // Open and on another site: oggi is in the middle of a sign-in. Never pull the page away from him.
            if win.is_visible().unwrap_or(false) {
                return Err(ApiError::local(format!("The {} window is open on another site (a sign-in?). Finish there or close the window, then try again.", self.site.name)));
            }
            let _ = win.navigate(self.site.park.parse().expect("static url"));
        }
        let deadline = Instant::now() + Duration::from_secs(45);
        while Instant::now() < deadline {
            if self.page_ok(&win).await {
                *ready = true;
                return Ok(win);
            }
            tokio::time::sleep(Duration::from_millis(700)).await;
        }
        Err(ApiError::local(format!("{} did not get past the bot wall in 45 s.", self.site.host)))
    }

    /// Show the window so oggi can log in or solve a challenge by hand.
    pub async fn show(&self, url: Option<&str>) -> Result<(), ApiError> {
        let win = self.window()?;
        let target = url.unwrap_or("https://dpm.lol/");
        if let Ok(u) = target.parse() {
            let _ = win.navigate(u);
        }
        *self.ready.lock().await = false; // the page moved: re-check before the next call
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        Ok(())
    }

    fn cache_file(&self, key: &str) -> PathBuf {
        let mut name = file_name(key);
        name.truncate(180);
        self.cache_dir.join(format!("{name}.json"))
    }

    fn fresh(t: SystemTime, ttl: u64) -> bool {
        t.elapsed().map(|e| e.as_secs() < ttl).unwrap_or(false)
    }

    /// GET a dpm.lol API path, as parsed JSON. 401 means "login / premium needed".
    pub async fn get(&self, path: &str, opts: Opts) -> Result<Value, ApiError> {
        let name = self.site.name;
        self.get_parsed(path, opts, move |body| {
            let short = path.split('?').next().unwrap_or(path);
            serde_json::from_str(body).map_err(|e| ApiError { status: 200, message: format!("{name} {short}: unreadable answer ({e})") })
        })
        .await
    }

    /// GET a path and turn the body into the cached value with `parse` (a page's embedded data, for example).
    pub async fn get_parsed(&self, path: &str, opts: Opts, parse: impl Fn(&str) -> Result<Value, ApiError>) -> Result<Value, ApiError> {
        let mut known: Option<Value> = None;
        if let Some((t, v)) = self.mem.lock().unwrap().get(path) {
            if Self::fresh(*t, opts.ttl) {
                self.stats.lock().unwrap().cache_hits += 1;
                return Ok(v.clone());
            }
            known = Some(v.clone());
        }
        let file = self.cache_file(path);
        if opts.ttl > 0 && known.is_none() {
            if let (Ok(meta), Ok(text)) = (std::fs::metadata(&file), std::fs::read_to_string(&file)) {
                if let (Ok(t), Ok(v)) = (meta.modified(), serde_json::from_str::<Value>(&text)) {
                    self.mem.lock().unwrap().insert(path.to_string(), (t, v.clone()));
                    if Self::fresh(t, opts.ttl) {
                        self.stats.lock().unwrap().cache_hits += 1;
                        return Ok(v);
                    }
                    known = Some(v);
                }
            }
        }
        match self.fetch_body(path).await.and_then(|b| parse(&b)) {
            Ok(v) => {
                self.mem.lock().unwrap().insert(path.to_string(), (SystemTime::now(), v.clone()));
                if opts.ttl > 0 {
                    let _ = std::fs::write(&file, v.to_string());
                }
                self.stats.lock().unwrap().last_ok = Some(now_ms());
                Ok(v)
            }
            Err(err) => {
                if !opts.quiet {
                    let mut s = self.stats.lock().unwrap();
                    s.errors += 1;
                    s.last_error = Some(err.message.clone());
                }
                match known {
                    Some(v) if opts.stale && !err.is_client() => {
                        log(format!("[{}] serving stale {path}", self.site.label));
                        Ok(v)
                    }
                    _ => Err(err),
                }
            }
        }
    }

    /// One call through the hidden window: the body of a 2xx answer, or the error.
    /// Marks the window as used; on a site with `idle_close` the window is closed once nothing has used it for
    /// that long. The next call opens it again (about two seconds).
    fn touch(&self) {
        let site = self.site;
        if site.idle_close == 0 {
            return;
        }
        let stamp = now_ms();
        self.last_use.store(stamp, Ordering::SeqCst);
        let (app, last, moved) = (self.app.clone(), self.last_use.clone(), self.moved.clone());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(site.idle_close)).await;
            if last.load(Ordering::SeqCst) != stamp {
                return; // used again since
            }
            if let Some(w) = app.get_webview_window(site.label) {
                if !w.is_visible().unwrap_or(false) {
                    moved.store(true, Ordering::SeqCst);
                    let _ = w.destroy();
                    log(format!("[{}] idle, window closed", site.label));
                }
            }
        });
    }

    async fn fetch_body(&self, path: &str) -> Result<String, ApiError> {
        self.touch();
        let r = self.fetch_page(path).await;
        self.touch();
        r
    }

    async fn fetch_page(&self, path: &str) -> Result<String, ApiError> {
        let mut last = self.gate.lock().await;
        let win = self.ready().await?;
        let since = last.elapsed();
        if since < GAP {
            tokio::time::sleep(GAP - since).await;
        }
        *last = Instant::now();
        self.stats.lock().unwrap().calls += 1;
        let js = format!(
            "fetch({}, {{ credentials: 'include', headers: {{ accept: {} }} }}).then(async (r) => ({{ status: r.status, body: await r.text() }})).catch((e) => ({{ status: 0, body: String(e) }}))",
            serde_json::to_string(path).unwrap_or_default(),
            serde_json::to_string(self.site.accept).unwrap_or_default()
        );
        let mut res = self.eval(&win, &js).await?;
        // Cloudflare answers 403 "just a moment", Vercel 429 "security checkpoint"
        let challenged = |r: &Value| {
            let b = r["body"].as_str().unwrap_or("").to_lowercase();
            (r["status"] == 403 && (b.contains("just a moment") || b.contains("challenge"))) || (r["status"] == 429 && b.contains("security checkpoint"))
        };
        if challenged(&res) {
            // clearance expired: reload the parked page once and retry
            *self.ready.lock().await = false;
            let _ = win.navigate(self.site.park.parse().expect("static url"));
            tokio::time::sleep(Duration::from_millis(1200)).await;
            let win = self.ready().await?;
            res = self.eval(&win, &js).await?;
        }
        let status = res["status"].as_u64().unwrap_or(0) as u16;
        let body = res["body"].as_str().unwrap_or("");
        let short = path.split('?').next().unwrap_or(path);
        if !(200..300).contains(&status) {
            let mut message: String = body.chars().take(200).collect();
            if let Ok(j) = serde_json::from_str::<Value>(body) {
                match &j["message"] {
                    Value::Array(a) => message = a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("; "),
                    Value::String(s) => message = s.clone(),
                    _ => {}
                }
            }
            return Err(ApiError { status, message: format!("{} {status} {short}: {message}", self.site.name) });
        }
        Ok(body.to_string())
    }

    /// Who is logged in inside the bridge window (None = anonymous).
    pub async fn me(&self) -> Result<Option<Value>, ApiError> {
        match self.get("/v1/auth/me", Opts::live().quiet()).await {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.status == 401 => Ok(None),
            Err(e) => Err(e),
        }
    }
}

#[cfg(windows)]
mod imp {
    use std::sync::{Arc, Mutex};

    use tokio::sync::oneshot::Sender;
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::HSTRING;

    pub fn call_devtools(webview: &tauri::webview::PlatformWebview, method: &str, params: &str, done: Sender<Result<String, String>>) {
        let done = Arc::new(Mutex::new(Some(done)));
        let send = {
            let done = done.clone();
            move |result: Result<String, String>| {
                if let Some(tx) = done.lock().unwrap_or_else(|p| p.into_inner()).take() {
                    let _ = tx.send(result);
                }
            }
        };
        let handler_send = send.clone();
        let start = || -> windows::core::Result<()> {
            unsafe {
                let core = webview.controller().CoreWebView2()?;
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                    handler_send(match result {
                        Ok(()) => Ok(json),
                        Err(e) => Err(e.message().to_string()),
                    });
                    Ok(())
                }));
                core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler)
            }
        };
        if let Err(e) = start() {
            send(Err(e.message().to_string()));
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use tokio::sync::oneshot::Sender;

    pub fn call_devtools(_webview: &tauri::webview::PlatformWebview, _method: &str, _params: &str, done: Sender<Result<String, String>>) {
        let _ = done.send(Err("the DPM bridge is built for Windows (WebView2)".to_string()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forgetting_an_account_removes_its_cache_files_and_leaves_the_rest() {
        let dir = std::env::temp_dir().join(format!("overload-forget-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let write = |path: &str| std::fs::write(dir.join(format!("{}.json", file_name(path))), "{}").unwrap();
        write("/v1/players/abc-DEF_1/match-history?page=1");
        write("/v1/players/abc-DEF_1/champions");
        write("/v1/players/other/champions");
        write("/v1/players/search?gameName=A&tagLine=B");
        write("/v1/tierlist?tier=gold");
        forget_files(&dir, "abc-DEF_1");
        forget_files(&dir, "/players/search");
        let mut left: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        left.sort();
        assert_eq!(left, ["_v1_players_other_champions.json", "_v1_tierlist_tier_gold.json"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
