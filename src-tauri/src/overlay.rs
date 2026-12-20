//! In-game overlay: a transparent window laid exactly over the League game window.
//! It is a separate window of this app. Nothing is injected into the game and nothing of the game is read here.
//! It never takes focus and never receives a click: mouse input falls through to the game. The one exception is
//! move mode, which the user switches on to drag widgets and which says so on screen.
//! League has to run in Borderless or Windowed mode; exclusive fullscreen hides every other window.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, Ordering::Relaxed};
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, GetClientRect, GetForegroundWindow, GetWindowLongPtrW, IsIconic, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST, SWP_HIDEWINDOW,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
};

use crate::util::log;

pub const LABEL: &str = "overlay";
const GAME_TITLE: PCWSTR = w!("League of Legends (TM) Client");
const GAME_CLASS: PCWSTR = w!("RiotWindowClass");

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

// Window handles travel as plain numbers, so they can cross await points.
fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut core::ffi::c_void)
}

/// The window of a running game (not the client), if there is one.
fn find_game() -> Option<isize> {
    let found = |h: windows::core::Result<HWND>| h.ok().map(|h| h.0 as isize).filter(|raw| *raw != 0);
    unsafe { found(FindWindowW(GAME_CLASS, GAME_TITLE)).or_else(|| found(FindWindowW(PCWSTR::null(), GAME_TITLE))) }
}

/// Where the game draws, in screen pixels. None while it is minimized.
fn client_rect(raw: isize) -> Option<Rect> {
    let game = hwnd(raw);
    unsafe {
        if IsIconic(game).as_bool() {
            return None;
        }
        let mut r = RECT::default();
        GetClientRect(game, &mut r).ok()?;
        let mut p = POINT { x: 0, y: 0 };
        if !ClientToScreen(game, &mut p).as_bool() {
            return None;
        }
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        (w > 200 && h > 200).then_some(Rect { x: p.x, y: p.y, w, h })
    }
}

fn foreground() -> isize {
    unsafe { GetForegroundWindow() }.0 as isize
}

/// What the window really does with a click right now, read from the window itself.
fn is_click_through(raw: isize) -> bool {
    unsafe { GetWindowLongPtrW(hwnd(raw), GWL_EXSTYLE) & WS_EX_TRANSPARENT.0 as isize != 0 }
}

/// Never activated by a click, and not in the Alt+Tab list.
fn keep_passive(raw: isize) {
    let want = (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize;
    unsafe {
        let ex = GetWindowLongPtrW(hwnd(raw), GWL_EXSTYLE);
        if ex & want != want {
            SetWindowLongPtrW(hwnd(raw), GWL_EXSTYLE, ex | want);
        }
    }
}

pub struct Overlay {
    app: AppHandle,
    webview_dir: Option<PathBuf>,
    /// The mock client has no game window: show over the main screen instead, so the overlay can be looked at.
    preview: bool,
    /// Move mode: the overlay takes the mouse so widgets can be dragged.
    pub moving: AtomicBool,
    /// Until when (clock time in ms) the widgets are shown as samples, so a changed size can be seen. Stays click-through.
    pub preview_until: AtomicU64,
    own: AtomicIsize,
    interactive: AtomicBool,
    visible: AtomicBool,
    focus_warned: AtomicBool,
    unsafe_warned: AtomicBool,
    stuck: AtomicU32,
}

impl Overlay {
    pub fn new(app: AppHandle, webview_dir: Option<PathBuf>, preview: bool) -> Self {
        Self {
            app,
            webview_dir,
            preview,
            moving: AtomicBool::new(false),
            preview_until: AtomicU64::new(0),
            own: AtomicIsize::new(0),
            // a new window takes the mouse; the first round switches it to click-through
            interactive: AtomicBool::new(true),
            visible: AtomicBool::new(false),
            focus_warned: AtomicBool::new(false),
            unsafe_warned: AtomicBool::new(false),
            stuck: AtomicU32::new(0),
        }
    }

    fn window(&self) -> Option<WebviewWindow> {
        if let Some(w) = self.app.get_webview_window(LABEL) {
            return Some(w);
        }
        let mut b = WebviewWindowBuilder::new(&self.app, LABEL, WebviewUrl::App("index.html#overlay".into()))
            .title("OG Overload overlay")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            // stays out of sight until it is click-through and placed on the game
            .visible(false)
            .inner_size(8.0, 8.0)
            .additional_browser_args(&crate::bridge::browser_args());
        if let Some(dir) = &self.webview_dir {
            b = b.data_directory(dir.clone());
        }
        match b.build() {
            Ok(w) => {
                log("[overlay] window created");
                Some(w)
            }
            Err(e) => {
                log(format!("[overlay] could not open: {e}"));
                None
            }
        }
    }

    /// Mouse input: through to the game (normal), or to the overlay (move mode).
    /// The window library applies this a moment later and only when it thinks something changed, so the result is
    /// read back from the window every round; if the window disagrees twice in a row, it is switched off and on again.
    fn set_interactive(&self, w: &WebviewWindow, raw: isize, interactive: bool) {
        if self.interactive.swap(interactive, Relaxed) != interactive {
            log(format!("[overlay] {}", if interactive { "move mode: takes the mouse" } else { "click-through" }));
            let _ = w.set_ignore_cursor_events(!interactive);
            self.stuck.store(0, Relaxed);
        } else if is_click_through(raw) == interactive {
            if self.stuck.fetch_add(1, Relaxed) >= 1 {
                self.stuck.store(0, Relaxed);
                log("[overlay] the window did not follow: setting the mouse mode again");
                let _ = w.set_ignore_cursor_events(interactive);
                let _ = w.set_ignore_cursor_events(!interactive);
            }
        } else {
            self.stuck.store(0, Relaxed);
        }
    }

    fn place(&self, r: Rect, moving: bool) {
        let Some(w) = self.window() else { return };
        if self.own.load(Relaxed) == 0 {
            if let Ok(h) = w.hwnd() {
                self.own.store(h.0 as isize, Relaxed);
            }
        }
        let raw = self.own.load(Relaxed);
        if raw == 0 {
            return;
        }
        self.set_interactive(&w, raw, moving);
        // every round: the click-through switch above rewrites the window's style.
        // On the window's own thread, so the two never write the style at the same time and lose one change.
        let _ = self.app.run_on_main_thread(move || keep_passive(raw));
        if foreground() == raw {
            if !self.focus_warned.swap(true, Relaxed) {
                log("[overlay] the overlay window was in front: handing the keyboard back to the game");
            }
            if let (false, Some(game)) = (moving, find_game()) {
                unsafe {
                    let _ = SetForegroundWindow(hwnd(game));
                }
            }
        }
        if !moving && !is_click_through(raw) {
            // never on screen while it could take a click; the next round looks again
            if !self.unsafe_warned.swap(true, Relaxed) {
                log("[overlay] not shown yet: the window is not click-through");
            }
            return;
        }
        unsafe {
            let _ = SetWindowPos(hwnd(raw), Some(HWND_TOPMOST), r.x, r.y, r.w, r.h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        if !self.visible.swap(true, Relaxed) {
            log(format!("[overlay] shown at {},{} {}x{}", r.x, r.y, r.w, r.h));
        }
    }

    fn hide(&self) {
        let raw = self.own.load(Relaxed);
        if raw == 0 {
            // just created and not placed yet: keep it out of sight
            if let Some(w) = self.app.get_webview_window(LABEL) {
                if let Ok(h) = w.hwnd() {
                    self.own.store(h.0 as isize, Relaxed);
                    self.visible.store(true, Relaxed);
                }
            }
        }
        // leaving move mode with nothing to show: back to click-through right away, not at the next showing
        let raw = self.own.load(Relaxed);
        if raw != 0 && (self.interactive.load(Relaxed) || !is_click_through(raw)) {
            if let Some(w) = self.app.get_webview_window(LABEL) {
                self.set_interactive(&w, raw, false);
                let _ = self.app.run_on_main_thread(move || keep_passive(raw));
            }
        }
        if !self.visible.swap(false, Relaxed) {
            return;
        }
        if raw != 0 {
            unsafe {
                let _ = SetWindowPos(hwnd(raw), None, 0, 0, 0, 0, SWP_HIDEWINDOW | SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER);
            }
            log("[overlay] hidden");
        }
    }

    /// Where the overlay belongs right now, if anywhere.
    fn target(&self, samples: bool, in_game: bool) -> Option<Rect> {
        match find_game() {
            Some(game) => {
                let front = foreground();
                // over the game while it is the window in front; with samples also when the app's own window is
                (samples || front == game || front == self.own.load(Relaxed)).then(|| client_rect(game)).flatten()
            }
            None if samples || (self.preview && in_game) => {
                let m = self.app.primary_monitor().ok().flatten()?;
                // one pixel short of the screen, so Windows does not treat it as a fullscreen app
                Some(Rect { x: m.position().x, y: m.position().y, w: m.size().width as i32, h: m.size().height as i32 - 1 })
            }
            None => None,
        }
    }

    /// Keeps the overlay on the game for as long as the app runs. `state` answers (enabled, a game is running).
    pub async fn run(self: Arc<Self>, state: impl Fn() -> (bool, bool) + Send + 'static) {
        loop {
            tokio::time::sleep(Duration::from_millis(400)).await;
            let (enabled, in_game) = state();
            let moving = self.moving.load(Relaxed);
            // samples are on screen: move mode, or a size that was just changed
            let samples = moving || crate::util::now_ms() < self.preview_until.load(Relaxed);
            let rect = if samples || (enabled && in_game) { self.target(samples, in_game) } else { None };
            match rect {
                Some(r) => self.place(r, moving),
                None => self.hide(),
            }
        }
    }
}
