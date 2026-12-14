//! Small always-on-top window: type a line, press Enter, YAPPER says it.
//! Drag it by the title row. × quits the whole program, server included.

use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use eframe::egui::{self, Color32, CornerRadius, Frame, Key, Margin, RichText, Sense, Stroke, ViewportCommand};

use crate::chrome;
use crate::settings::Settings;
use crate::shared::{KeyAction, Shared};

/// The window title; keys.rs finds the overlay by it.
pub const TITLE: &str = "YAPPER Controls";

const BG: Color32 = Color32::from_rgb(28, 25, 20);
const LINE: Color32 = Color32::from_rgb(58, 52, 44);
const TEXT: Color32 = Color32::from_rgb(239, 230, 214);
const MUTED: Color32 = Color32::from_rgb(140, 129, 114);
const ACCENT: Color32 = Color32::from_rgb(226, 74, 42);
/// The text box's egui id, so Alt+2 can place its cursor.
const FIELD: &str = "say-field";
/// Window height, and the extra room the settings panel takes.
const HEIGHT: f32 = 140.0;
const SETTINGS_HEIGHT: f32 = 40.0;
const OK: Color32 = Color32::from_rgb(120, 190, 120);

/// Same face as the favicon and the exe icon (made by media/make-icons.py).
fn window_icon() -> egui::IconData {
    egui::IconData { rgba: include_bytes!("../icons/window.rgba").to_vec(), width: 64, height: 64 }
}

pub fn run(shared: Arc<Shared>, data: PathBuf, port: u16) -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title(TITLE)
            .with_inner_size([460.0, HEIGHT])
            .with_min_inner_size([360.0, HEIGHT])
            .with_icon(window_icon())
            .with_always_on_top()
            .with_decorations(false)
            .with_resizable(true),
        ..Default::default()
    };
    eframe::run_native(
        "YAPPER",
        options,
        Box::new(move |cc| {
            shared.attach(cc.egui_ctx.clone());
            let mut visuals = egui::Visuals::dark();
            visuals.extreme_bg_color = Color32::from_rgb(20, 18, 14);
            visuals.widgets.inactive.corner_radius = CornerRadius::same(8);
            visuals.widgets.hovered.corner_radius = CornerRadius::same(8);
            visuals.widgets.active.corner_radius = CornerRadius::same(8);
            cc.egui_ctx.set_visuals(visuals);
            let prefix = shared.read_prefix();
            Ok(Box::new(Overlay {
                shared,
                data,
                port,
                text: String::new(),
                note: None,
                focus_field: false,
                settings_open: false,
                prefix,
            }))
        }),
    )
}

struct Overlay {
    shared: Arc<Shared>,
    /// Folder for the Chrome profile (see main.rs Places).
    data: PathBuf,
    port: u16,
    text: String,
    /// A local message (Chrome launch errors) shown over the voice status.
    note: Option<String>,
    /// Alt+2 asked for the text box: focus it, cursor at the end.
    focus_field: bool,
    settings_open: bool,
    /// The Alt+Q prefix being edited in the settings panel.
    prefix: String,
}

impl Overlay {
    fn url(&self) -> String {
        format!("https://localhost:{}", self.port)
    }

    fn send(&mut self, interrupt: bool) {
        let line = self.text.trim().to_string();
        if line.is_empty() {
            return;
        }
        self.note = None;
        if self.shared.say(&line, interrupt) {
            self.text.clear();
        }
    }

    /// The system-wide shortcuts, pressed while the overlay is in front: the
    /// keyboard hook leaves those to the window. Removes the key presses and
    /// the character they would type, so the text box never sees them.
    fn take_shortcut(&mut self, ctx: &egui::Context) {
        let shortcut = ctx.input_mut(|input| {
            let mut found = None;
            input.events.retain(|event| {
                let egui::Event::Key { key, physical_key, pressed, repeat, modifiers } = event else { return true };
                if !modifiers.alt || modifiers.ctrl || modifiers.shift {
                    return true;
                }
                let key = physical_key.unwrap_or(*key);
                if !matches!(key, Key::Backtick | Key::Num1 | Key::Num2 | Key::Num3 | Key::Q) {
                    return true;
                }
                if *pressed && !*repeat {
                    found = Some(key);
                }
                false
            });
            if found.is_some() {
                input.events.retain(|event| !matches!(event, egui::Event::Text(_)));
            }
            found
        });
        match shortcut {
            Some(Key::Backtick) => self.shared.set_dictating(!self.shared.dictating()),
            Some(Key::Num1) => self.send(false),
            Some(Key::Num2) => self.focus_field = true,
            Some(Key::Num3) => self.text.clear(),
            Some(_) => self.shared.set_voice("Alt+Q reads text selected in other apps."),
            None => {}
        }
    }

    /// Applies what the keyboard hook (keys.rs) collected since the last frame.
    fn apply_keys(&mut self, ctx: &egui::Context) {
        for action in self.shared.take_keys() {
            match action {
                KeyAction::Text(text) => self.text.push_str(&text),
                KeyAction::Backspace => {
                    self.text.pop();
                }
                KeyAction::DeleteWord => {
                    let kept = self.text.trim_end().len();
                    self.text.truncate(kept);
                    let start = self.text.rfind(char::is_whitespace).map_or(0, |i| i + 1);
                    self.text.truncate(start);
                }
                KeyAction::Send => self.send(false),
                KeyAction::Clear => self.text.clear(),
                KeyAction::Focus => {
                    // keys.rs already brought the window forward; this is a
                    // fallback, and does nothing when the window is in front.
                    ctx.send_viewport_cmd(ViewportCommand::Focus);
                    self.focus_field = true;
                }
            }
        }
    }
}

impl eframe::App for Overlay {
    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        BG.to_normalized_gamma_f32()
    }

    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.apply_keys(ctx);
        self.take_shortcut(ctx);
        let dictating = self.shared.dictating();
        let panel = Frame::new()
            .fill(BG)
            .stroke(Stroke::new(1.0_f32, LINE))
            .inner_margin(Margin::symmetric(12, 10));

        egui::CentralPanel::default().frame(panel).show(ctx, |ui| {
            // Title row: drag handle, connection light, Chrome buttons, close.
            ui.horizontal(|ui| {
                let pages = self.shared.pages.load(Ordering::SeqCst);
                let (light, label) = match pages {
                    0 => (MUTED, "YAPPER not open".to_string()),
                    1 => (OK, "1 YAPPER connected".to_string()),
                    n => (OK, format!("{n} YAPPERs connected")),
                };
                let title = ui.add(
                    egui::Label::new(RichText::new("YAPPER").strong().color(TEXT)).sense(Sense::click_and_drag()),
                );
                if title.drag_started() {
                    ctx.send_viewport_cmd(ViewportCommand::StartDrag);
                }
                ui.label(RichText::new("●").color(light));
                let status = ui.add(egui::Label::new(RichText::new(label).small().color(MUTED)).sense(Sense::drag()));
                if status.drag_started() {
                    ctx.send_viewport_cmd(ViewportCommand::StartDrag);
                }

                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    let close = ui.add(
                        egui::Button::new(RichText::new("×").size(16.0).color(TEXT)).frame(false),
                    );
                    if close.on_hover_text("Quit YAPPER (also stops the server)").clicked() {
                        ctx.send_viewport_cmd(ViewportCommand::Close);
                    }
                    let gear = ui.add(
                        egui::Button::new(RichText::new("⚙").size(14.0).color(if self.settings_open { TEXT } else { MUTED }))
                            .frame(false),
                    );
                    if gear.on_hover_text("Settings").clicked() {
                        self.settings_open = !self.settings_open;
                        let width = ctx.input(|input| input.viewport().inner_rect.map_or(460.0, |rect| rect.width()));
                        let height = if self.settings_open { HEIGHT + SETTINGS_HEIGHT } else { HEIGHT };
                        ctx.send_viewport_cmd(ViewportCommand::InnerSize(egui::vec2(width, height)));
                    }
                    if ui
                        .button(RichText::new("Chrome tab").small())
                        .on_hover_text("Open YAPPER in a normal Chrome tab (DevTools, quick checks)")
                        .clicked()
                    {
                        self.note = chrome::open_tab(&self.url()).err();
                    }
                    if ui
                        .add(egui::Button::new(RichText::new("Open YAPPER").small().color(TEXT)).fill(ACCENT))
                        .on_hover_text("Open the YAPPER window that keeps running in the background")
                        .clicked()
                    {
                        self.note = chrome::open_stage(&self.data, &self.url()).err();
                    }
                    // Fill the rest of the row with a drag area.
                    let rest = ui.allocate_response(ui.available_size(), Sense::drag());
                    if rest.drag_started() {
                        ctx.send_viewport_cmd(ViewportCommand::StartDrag);
                    }
                });
            });

            ui.add_space(6.0);

            let escape = ui.input_mut(|input| {
                let pressed = input.events.iter().any(|event| matches!(
                    event,
                    egui::Event::Key { key: Key::Escape, pressed: true, repeat: false, .. }
                ));
                input.consume_key(egui::Modifiers::NONE, Key::Escape) && pressed
            });
            if escape {
                self.note = None;
                self.shared.cancel();
            }

            // Input row.
            ui.horizontal(|ui| {
                let say_width = 56.0;
                let hint = if dictating {
                    "Dictating: type anywhere, Alt+1 sends"
                } else {
                    "Type something to say, then Enter"
                };
                let field = ui.add_sized(
                    [ui.available_width() - say_width - 8.0, 30.0],
                    egui::TextEdit::singleline(&mut self.text)
                        .id(egui::Id::new(FIELD))
                        .hint_text(hint)
                        .margin(Margin::symmetric(8, 6)),
                );
                if std::mem::take(&mut self.focus_field) {
                    field.request_focus();
                    if let Some(mut state) = egui::TextEdit::load_state(ctx, field.id) {
                        let end = egui::text::CCursor::new(self.text.chars().count());
                        state.cursor.set_char_range(Some(egui::text::CCursorRange::one(end)));
                        state.store(ctx, field.id);
                    }
                }
                let enter = ui.input(|input| {
                    input.events.iter().find_map(|event| match event {
                        egui::Event::Key { key: Key::Enter, pressed: true, repeat: false, modifiers, .. } => {
                            Some(modifiers.ctrl)
                        }
                        _ => None,
                    })
                });
                let submitted = enter.filter(|interrupt| {
                    field.lost_focus() || (*interrupt && field.has_focus())
                });
                let clicked = ui
                    .add_sized([say_width, 30.0], egui::Button::new(RichText::new("Say").strong()).fill(ACCENT))
                    .clicked();
                let send = submitted.is_some() || clicked;
                if send {
                    self.send(submitted.unwrap_or(false));
                }
                if send || escape {
                    field.request_focus();
                }
            });

            ui.add_space(4.0);
            let line = self.note.clone().unwrap_or_else(|| {
                let voice = self.shared.voice();
                if voice.is_empty() { self.shared.server() } else { format!("{voice}  ·  {}", self.shared.server()) }
            });
            // Status line, with the dictation switch on the right.
            ui.horizontal(|ui| {
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    let (label, color, fill) = if dictating {
                        ("● Dictating", TEXT, ACCENT)
                    } else {
                        ("Dictate", MUTED, Color32::TRANSPARENT)
                    };
                    let toggle = ui
                        .add(egui::Button::new(RichText::new(label).small().color(color)).fill(fill))
                        .on_hover_text(
                            "Alt+`: copy what you type in other apps into this box.\n\
                             Alt+1 sends it from anywhere, Alt+2 jumps here, Alt+3 clears it.",
                        );
                    if toggle.clicked() {
                        self.shared.set_dictating(!dictating);
                    }
                    ui.with_layout(egui::Layout::left_to_right(egui::Align::Center), |ui| {
                        ui.add(egui::Label::new(RichText::new(line).small().color(MUTED)).truncate());
                    });
                });
            });

            if self.settings_open {
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.label(RichText::new("Alt+Q says first:").small().color(TEXT)).on_hover_text(
                        "Select text in any app and press Alt+Q: YAPPER says this, then the text. Leave it empty to read the text alone.",
                    );
                    let edit = ui.add_sized(
                        [ui.available_width(), 24.0],
                        egui::TextEdit::singleline(&mut self.prefix).hint_text("nothing: read the text alone"),
                    );
                    if edit.changed() {
                        self.shared.set_read_prefix(self.prefix.clone());
                        let settings = Settings { read_prefix: self.prefix.clone() };
                        self.note = settings.save(&self.data).err().map(|e| format!("Could not save settings: {e}"));
                    }
                });
            }
        });
    }
}
