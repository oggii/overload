//! League client (LCU) connector: finds the running client, talks to its local HTTPS API and event socket.
//! Read-mostly. The only writes are the ones oggi triggers: rune page, summoner spells, item set,
//! ready-check accept, spectate launch.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

use crate::mock::MockLcu;
use crate::util::log;

#[derive(Debug, Clone)]
pub struct Creds {
    pub port: u16,
    pub password: String,
    pub install_dir: Option<String>,
}

#[derive(Debug)]
pub enum LcuEvent {
    Connect,
    Disconnect,
    Api { uri: String, event_type: String, data: Value },
}

#[derive(Debug, Clone)]
pub struct LcuResponse {
    pub status: u16,
    pub data: Value,
}

fn program_data() -> PathBuf {
    PathBuf::from(std::env::var("PROGRAMDATA").unwrap_or_else(|_| "C:\\ProgramData".into()))
}

/// `product_install_full_path: "C:/Riot Games/League of Legends"` out of Riot's product settings file.
pub fn install_path_from_yaml(yaml: &str) -> Option<String> {
    let line = yaml.lines().find(|l| l.trim_start().starts_with("product_install_full_path:"))?;
    let value = line.split_once(':')?.1.trim().trim_matches('"').trim();
    (!value.is_empty()).then(|| value.replace('/', "\\"))
}

/// Install dir candidates, in the order the DPM app uses: remembered, product settings, then drive letters.
pub fn find_install_dirs(remembered: Option<&str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(r) = remembered {
        out.push(r.replace('/', "\\"));
    }
    let yaml = program_data().join("Riot Games").join("Metadata").join("league_of_legends.live").join("league_of_legends.live.product_settings.yaml");
    if let Some(p) = std::fs::read_to_string(yaml).ok().as_deref().and_then(install_path_from_yaml) {
        out.push(p);
    }
    for d in "CDEFGHIJ".chars() {
        out.push(format!("{d}:\\Riot Games\\League of Legends"));
    }
    let mut seen = Vec::new();
    out.into_iter()
        .filter(|p| Path::new(p).exists())
        .filter(|p| {
            if seen.contains(p) {
                false
            } else {
                seen.push(p.clone());
                true
            }
        })
        .collect()
}

/// Lockfile: `LeagueClient:<pid>:<port>:<password>:<protocol>`.
pub fn parse_lockfile(text: &str, install_dir: &str) -> Option<Creds> {
    let mut parts = text.trim().split(':');
    let (_name, _pid, port, password) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    if password.is_empty() {
        return None;
    }
    Some(Creds { port: port.parse().ok()?, password: password.to_string(), install_dir: Some(install_dir.to_string()) })
}

fn after<'a>(text: &'a str, flag: &str) -> Option<&'a str> {
    text.find(flag).map(|i| &text[i + flag.len()..])
}

/// Port, token and install folder out of the client's own command line.
pub fn creds_from_command_line(cmd: &str) -> Option<Creds> {
    let port: String = after(cmd, "--app-port=")?.chars().take_while(char::is_ascii_digit).collect();
    let password: String = after(cmd, "--remoting-auth-token=")?.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    if password.is_empty() {
        return None;
    }
    let install_dir = after(cmd, "--install-directory=").map(|rest| {
        let end = rest.find('"').into_iter().chain(rest.find(" --")).min().unwrap_or(rest.len());
        rest[..end].trim().replace('/', "\\")
    });
    Some(Creds { port: port.parse().ok()?, password, install_dir: install_dir.filter(|d| !d.is_empty()) })
}

/// Fallback when no lockfile is found: read the client's own command line.
async fn creds_from_process() -> Option<Creds> {
    #[cfg(windows)]
    {
        let mut cmd = tokio::process::Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-Command", "(Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\").CommandLine"]);
        cmd.creation_flags(0x0800_0000); // no console window
        let out = tokio::time::timeout(Duration::from_secs(8), cmd.output()).await.ok()?.ok()?;
        creds_from_command_line(&String::from_utf8_lossy(&out.stdout))
    }
    #[cfg(not(windows))]
    None
}

pub struct Lcu {
    creds: RwLock<Option<Creds>>,
    connected: AtomicBool,
    remembered: Mutex<Option<String>>,
    on_install_dir: Box<dyn Fn(&str) + Send + Sync>,
    tick: AtomicU64,
    http: reqwest::Client,
    tx: UnboundedSender<LcuEvent>,
}

impl Lcu {
    pub fn new(remembered: Option<String>, on_install_dir: impl Fn(&str) + Send + Sync + 'static, tx: UnboundedSender<LcuEvent>) -> Self {
        // Loopback only: the client serves a self-signed certificate.
        let http = reqwest::Client::builder().danger_accept_invalid_certs(true).timeout(Duration::from_secs(10)).build().unwrap_or_default();
        Self {
            creds: RwLock::new(None),
            connected: AtomicBool::new(false),
            remembered: Mutex::new(remembered),
            on_install_dir: Box::new(on_install_dir),
            tick: AtomicU64::new(0),
            http,
            tx,
        }
    }

    pub fn connected(&self) -> bool {
        self.connected.load(Ordering::SeqCst)
    }
    pub fn creds(&self) -> Option<Creds> {
        self.creds.read().unwrap().clone()
    }
    pub fn install_dir(&self) -> Option<String> {
        self.creds().and_then(|c| c.install_dir).or_else(|| self.remembered.lock().unwrap().clone())
    }

    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                if !me.connected() {
                    me.poll().await;
                }
                tokio::time::sleep(Duration::from_millis(2500)).await;
            }
        });
    }

    async fn poll(self: &Arc<Self>) {
        let remembered = self.remembered.lock().unwrap().clone();
        let dirs = find_install_dirs(remembered.as_deref());
        let mut creds = dirs.iter().find_map(|dir| std::fs::read_to_string(Path::new(dir).join("lockfile")).ok().and_then(|t| parse_lockfile(&t, dir)));
        // Only when no install folder is known at all: ask the running process, at most every 30 s.
        if creds.is_none() && dirs.is_empty() && self.tick.fetch_add(1, Ordering::SeqCst) % 12 == 0 {
            creds = creds_from_process().await;
        }
        let Some(creds) = creds else { return };
        *self.creds.write().unwrap() = Some(creds.clone());
        match self.request("GET", "/riotclient/region-locale", None).await {
            Ok(r) if r.status < 500 => {}
            _ => {
                *self.creds.write().unwrap() = None; // a stale lockfile, or the client is still starting
                return;
            }
        }
        if let Some(dir) = &creds.install_dir {
            *self.remembered.lock().unwrap() = Some(dir.clone());
            (self.on_install_dir)(dir);
        }
        self.connected.store(true, Ordering::SeqCst);
        let _ = self.tx.send(LcuEvent::Connect);
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = me.socket(&creds).await {
                log(format!("[lcu] socket: {e}"));
            }
            me.connected.store(false, Ordering::SeqCst);
            *me.creds.write().unwrap() = None;
            let _ = me.tx.send(LcuEvent::Disconnect);
        });
    }

    /// Runs until the client closes the event socket.
    async fn socket(&self, creds: &Creds) -> Result<(), String> {
        use base64::Engine;
        let mut req = format!("wss://127.0.0.1:{}", creds.port).into_client_request().map_err(|e| e.to_string())?;
        let auth = base64::engine::general_purpose::STANDARD.encode(format!("riot:{}", creds.password));
        req.headers_mut().insert("Authorization", format!("Basic {auth}").parse().map_err(|_| "bad auth header".to_string())?);
        let tls = native_tls::TlsConnector::builder().danger_accept_invalid_certs(true).build().map_err(|e| e.to_string())?;
        let (mut ws, _) =
            tokio_tungstenite::connect_async_tls_with_config(req, None, false, Some(tokio_tungstenite::Connector::NativeTls(tls))).await.map_err(|e| e.to_string())?;
        ws.send(Message::text(json!([5, "OnJsonApiEvent"]).to_string())).await.map_err(|e| e.to_string())?;
        while let Some(msg) = ws.next().await {
            match msg {
                Ok(Message::Text(text)) => {
                    let Ok(m) = serde_json::from_str::<Value>(text.as_str()) else { continue };
                    if m[0] == 8 {
                        if let Some(uri) = m[2]["uri"].as_str() {
                            let _ =
                                self.tx.send(LcuEvent::Api { uri: uri.to_string(), event_type: m[2]["eventType"].as_str().unwrap_or("").to_string(), data: m[2]["data"].clone() });
                        }
                    }
                }
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
        Ok(())
    }

    /// → status + parsed body. HTTP errors are answers; Err only when the client is gone.
    pub async fn request(&self, method: &str, url_path: &str, body: Option<Value>) -> Result<LcuResponse, String> {
        let creds = self.creds().ok_or("League client is not running")?;
        let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
        let mut req =
            self.http.request(method, format!("https://127.0.0.1:{}{url_path}", creds.port)).basic_auth("riot", Some(&creds.password)).header("Accept", "application/json");
        if let Some(b) = body {
            req = req.json(&b);
        }
        let res = req.send().await.map_err(|e| format!("League client did not answer: {e}"))?;
        let status = res.status().as_u16();
        let text = res.text().await.unwrap_or_default();
        let data = if text.is_empty() { Value::Null } else { serde_json::from_str(&text).unwrap_or(Value::String(text)) };
        Ok(LcuResponse { status, data })
    }
}

/// The real client or the mock one, behind the same calls.
#[derive(Clone)]
pub enum Client {
    Real(Arc<Lcu>),
    Mock(Arc<MockLcu>),
}

impl Client {
    pub fn start(&self) {
        match self {
            Client::Real(l) => l.start(),
            Client::Mock(m) => m.start(),
        }
    }
    pub fn is_mock(&self) -> bool {
        matches!(self, Client::Mock(_))
    }
    pub fn connected(&self) -> bool {
        match self {
            Client::Real(l) => l.connected(),
            Client::Mock(m) => m.connected(),
        }
    }
    pub fn install_dir(&self) -> Option<String> {
        match self {
            Client::Real(l) => l.install_dir(),
            Client::Mock(_) => None,
        }
    }
    pub fn creds(&self) -> Option<Creds> {
        match self {
            Client::Real(l) => l.creds(),
            Client::Mock(_) => None,
        }
    }
    pub async fn request(&self, method: &str, url_path: &str, body: Option<Value>) -> Result<LcuResponse, String> {
        match self {
            Client::Real(l) => l.request(method, url_path, body).await,
            Client::Mock(m) => Ok(m.request(method, url_path, body)),
        }
    }
    /// Body of a successful GET, None on any error.
    pub async fn get(&self, url_path: &str) -> Option<Value> {
        self.request("GET", url_path, None).await.ok().filter(|r| (200..300).contains(&r.status)).map(|r| r.data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_lockfile() {
        let c = parse_lockfile("LeagueClient:12345:53211:abcDEF-123_x:https\n", "D:\\Riot Games\\League of Legends").unwrap();
        assert_eq!((c.port, c.password.as_str()), (53211, "abcDEF-123_x"));
        assert_eq!(c.install_dir.as_deref(), Some("D:\\Riot Games\\League of Legends"));
        assert!(parse_lockfile("", "x").is_none());
        assert!(parse_lockfile("LeagueClient:1:notaport:pw:https", "x").is_none());
    }

    #[test]
    fn reads_the_install_path_from_riots_product_settings() {
        let yaml = "locale_data:\n    default_locale: en_GB\nproduct_install_full_path: \"D:/Riot Games/League of Legends\"\nproduct_install_root: \"D:/Riot Games\"\n";
        assert_eq!(install_path_from_yaml(yaml).as_deref(), Some("D:\\Riot Games\\League of Legends"));
        assert_eq!(install_path_from_yaml("nothing: here"), None);
    }

    #[test]
    fn reads_credentials_from_the_client_command_line() {
        let cmd = r#""D:/Riot Games/League of Legends/LeagueClientUx.exe" "--riotclient-auth-token=zzz" "--remoting-auth-token=Tok-en_9" "--app-port=61234" "--install-directory=D:\Riot Games\League of Legends" "--app-name=LeagueClient""#;
        let c = creds_from_command_line(cmd).unwrap();
        assert_eq!((c.port, c.password.as_str()), (61234, "Tok-en_9"));
        assert_eq!(c.install_dir.as_deref(), Some("D:\\Riot Games\\League of Legends"));
        assert!(creds_from_command_line("").is_none());
    }
}
