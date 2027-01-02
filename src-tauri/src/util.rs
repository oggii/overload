//! Small shared helpers: logging to stderr + a log file, atomic JSON writes, the error type of the app's calls.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

static LOG_FILE: OnceLock<PathBuf> = OnceLock::new();

pub fn init_log(file: PathBuf) {
    // start a fresh log once it grows past 2 MB
    if std::fs::metadata(&file).map(|m| m.len() > 2_000_000).unwrap_or(false) {
        let _ = std::fs::rename(&file, file.with_extension("log.old"));
    }
    let _ = LOG_FILE.set(file);
}

/// UTC wall clock, for log lines.
fn clock() -> String {
    let s = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("{:02}:{:02}:{:02}Z", (s / 3600) % 24, (s / 60) % 60, s % 60)
}

pub fn log(msg: impl AsRef<str>) {
    let line = format!("{} {}", clock(), msg.as_ref());
    eprintln!("{line}");
    if let Some(f) = LOG_FILE.get() {
        if let Ok(mut out) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
            let _ = writeln!(out, "{line}");
        }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Write through a temp file + rename, so a kill mid-write never leaves broken JSON.
pub fn write_atomic(file: &Path, text: &str) -> std::io::Result<()> {
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, file)
}

/// JavaScript truthiness of a JSON value (the stats API mixes null, 0, "" and missing).
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
/// The value when it is truthy, else null.
pub fn or_null(v: &Value) -> Value {
    if truthy(v) {
        v.clone()
    } else {
        Value::Null
    }
}

/// Why a call failed: a sentence for the user, plus the HTTP status when the stats site answered with one.
#[derive(Debug, Clone)]
pub struct Fail {
    pub message: String,
    pub status: Option<u16>,
}
impl Fail {
    pub fn new(message: impl Into<String>) -> Self {
        Self { message: message.into(), status: None }
    }
}
impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl From<String> for Fail {
    fn from(message: String) -> Self {
        Self::new(message)
    }
}
impl From<&str> for Fail {
    fn from(message: &str) -> Self {
        Self::new(message)
    }
}
impl From<crate::bridge::ApiError> for Fail {
    fn from(e: crate::bridge::ApiError) -> Self {
        Self { message: e.message, status: (e.status != 0).then_some(e.status) }
    }
}
pub type Res<T> = Result<T, Fail>;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn truthiness_follows_javascript() {
        for v in [json!(null), json!(false), json!(0), json!(0.0), json!("")] {
            assert!(!truthy(&v), "{v}");
        }
        for v in [json!(true), json!(1), json!(-0.5), json!("0"), json!([]), json!({})] {
            assert!(truthy(&v), "{v}");
        }
        assert_eq!(or_null(&json!(0)), Value::Null);
        assert_eq!(or_null(&json!([1])), json!([1]));
    }
}
