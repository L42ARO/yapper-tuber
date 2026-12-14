//! State shared between the overlay (main thread) and the server (tokio).

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};

use tokio::sync::broadcast;

/// Work for the overlay from the system-wide keyboard hook (keys.rs).
pub enum KeyAction {
    /// Typed in another app while dictation is on: add it to the text box.
    Text(String),
    Backspace,
    /// Ctrl+Backspace: delete the last word.
    DeleteWord,
    /// Alt+1: send the text box, like Enter.
    Send,
    /// Alt+2: bring the overlay forward, cursor in the text box.
    Focus,
    /// Alt+3: empty the text box.
    Clear,
}

pub struct Shared {
    /// JSON messages sent to every connected page.
    pub to_pages: broadcast::Sender<String>,
    /// Pages with an open WebSocket.
    pub pages: AtomicUsize,
    next_id: AtomicU64,
    server: Mutex<String>,
    voice: Mutex<String>,
    ctx: OnceLock<eframe::egui::Context>,
    /// Keyboard dictation: copy what is typed in other apps into the text box.
    dictating: AtomicBool,
    keys: Mutex<Vec<KeyAction>>,
    /// Said before the selection Alt+Q reads (settings.json).
    read_prefix: Mutex<String>,
}

impl Shared {
    pub fn new(settings: crate::settings::Settings) -> Self {
        Self {
            to_pages: broadcast::channel(32).0,
            pages: AtomicUsize::new(0),
            next_id: AtomicU64::new(1),
            server: Mutex::new("Starting the server…".into()),
            voice: Mutex::new(String::new()),
            ctx: OnceLock::new(),
            dictating: AtomicBool::new(false),
            keys: Mutex::new(Vec::new()),
            read_prefix: Mutex::new(settings.read_prefix),
        }
    }

    pub fn attach(&self, ctx: eframe::egui::Context) {
        let _ = self.ctx.set(ctx);
    }

    pub fn repaint(&self) {
        if let Some(ctx) = self.ctx.get() {
            ctx.request_repaint();
        }
    }

    pub fn dictating(&self) -> bool {
        self.dictating.load(Ordering::SeqCst)
    }

    pub fn set_dictating(&self, on: bool) {
        self.dictating.store(on, Ordering::SeqCst);
        self.repaint();
    }

    pub fn push_key(&self, action: KeyAction) {
        self.keys.lock().unwrap().push(action);
        self.repaint();
    }

    pub fn take_keys(&self) -> Vec<KeyAction> {
        std::mem::take(&mut *self.keys.lock().unwrap())
    }

    pub fn read_prefix(&self) -> String {
        self.read_prefix.lock().unwrap().clone()
    }

    pub fn set_read_prefix(&self, prefix: String) {
        *self.read_prefix.lock().unwrap() = prefix;
    }

    pub fn server(&self) -> String {
        self.server.lock().unwrap().clone()
    }

    pub fn set_server(&self, text: String) {
        *self.server.lock().unwrap() = text;
        self.repaint();
    }

    pub fn voice(&self) -> String {
        self.voice.lock().unwrap().clone()
    }

    pub fn set_voice(&self, text: &str) {
        *self.voice.lock().unwrap() = text.to_string();
        self.repaint();
    }

    /// Sends text for the pages to speak. Returns false if no page is open.
    pub fn say(&self, text: &str, interrupt: bool) -> bool {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let message = serde_json::json!({ "type": "say", "id": id, "text": text, "interrupt": interrupt }).to_string();
        let sent = self.to_pages.send(message).is_ok();
        self.set_voice(if sent { "Sent." } else { "No YAPPER page is open." });
        sent
    }

    pub fn cancel(&self) {
        let _ = self.to_pages.send(serde_json::json!({ "type": "cancel" }).to_string());
    }

    pub fn page_event(&self, kind: &str, _id: u64) {
        match kind {
            "started" => self.set_voice("Speaking…"),
            "queued" => self.set_voice("Queued."),
            "removed" => self.set_voice("Removed the last queued message."),
            "interrupted" => self.set_voice("Stopped speaking."),
            "ended" => self.set_voice("Done."),
            "failed" => self.set_voice("The page could not speak. Click once in the YAPPER page, then try again."),
            _ => {}
        }
    }
}
