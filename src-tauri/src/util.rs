//! Small shared helpers: logging to stderr + a log file, atomic JSON writes.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

static LOG_FILE: OnceLock<PathBuf> = OnceLock::new();

pub fn init_log(file: PathBuf) {
    // start a fresh log once it grows past 2 MB
    if std::fs::metadata(&file).map(|m| m.len() > 2_000_000).unwrap_or(false) {
        let _ = std::fs::rename(&file, file.with_extension("log.old"));
    }
    let _ = LOG_FILE.set(file);
}

fn clock() -> String {
    let s = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("{:02}:{:02}:{:02}", (s / 3600) % 24, (s / 60) % 60, s % 60)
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
