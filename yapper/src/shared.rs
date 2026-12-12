//! State shared between the overlay (main thread) and the server (tokio).

use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};

use tokio::sync::broadcast;

pub struct Shared {
    /// JSON messages sent to every connected page.
    pub to_pages: broadcast::Sender<String>,
    /// Pages with an open WebSocket.
    pub pages: AtomicUsize,
    next_id: AtomicU64,
    server: Mutex<String>,
    voice: Mutex<String>,
    ctx: OnceLock<eframe::egui::Context>,
}

impl Shared {
    pub fn new() -> Self {
        Self {
            to_pages: broadcast::channel(32).0,
            pages: AtomicUsize::new(0),
            next_id: AtomicU64::new(1),
            server: Mutex::new("Starting the server…".into()),
            voice: Mutex::new(String::new()),
            ctx: OnceLock::new(),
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

    fn set_voice(&self, text: &str) {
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
