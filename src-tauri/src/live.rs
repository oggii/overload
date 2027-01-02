//! Poller for the game's own Live Client Data API (https://127.0.0.1:2999). Only answers while a game is running.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::mpsc::UnboundedSender;

use crate::mock::{mock_live, MockLcu};
use crate::util::now_ms;

pub enum LiveEvent {
    Data(Value),
    End,
}

pub struct LivePoller {
    mock: Option<Arc<MockLcu>>,
    expect: AtomicBool,
    http: reqwest::Client,
    tx: UnboundedSender<LiveEvent>,
}

impl LivePoller {
    pub fn new(mock: Option<Arc<MockLcu>>, tx: UnboundedSender<LiveEvent>) -> Self {
        // Loopback only: the game serves a self-signed certificate.
        let http = reqwest::Client::builder().danger_accept_invalid_certs(true).timeout(Duration::from_millis(1500)).build().unwrap_or_default();
        Self { mock, expect: AtomicBool::new(false), http, tx }
    }

    /// A game is known to be running: poll every second. Otherwise probe every 5 s.
    pub fn set_expect_game(&self, v: bool) {
        self.expect.store(v, Ordering::SeqCst);
    }

    async fn fetch(&self) -> Option<Value> {
        if let Some(m) = &self.mock {
            return (m.step_key() == "ingame").then(|| mock_live(now_ms().saturating_sub(m.game_start()) as f64 / 1000.0));
        }
        let res = self.http.get("https://127.0.0.1:2999/liveclientdata/allgamedata").send().await.ok()?;
        if res.status().as_u16() != 200 {
            return None;
        }
        res.json().await.ok()
    }

    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut active = false;
            let mut tick = 0u64;
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                tick += 1;
                if !me.expect.load(Ordering::SeqCst) && !active && tick % 5 != 0 {
                    continue;
                }
                match me.fetch().await.filter(|raw| raw["allPlayers"].as_array().is_some_and(|a| !a.is_empty())) {
                    Some(raw) => {
                        active = true;
                        let _ = me.tx.send(LiveEvent::Data(raw));
                    }
                    None if active => {
                        active = false;
                        let _ = me.tx.send(LiveEvent::End);
                    }
                    None => {}
                }
            }
        });
    }
}
