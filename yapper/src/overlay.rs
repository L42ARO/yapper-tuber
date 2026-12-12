//! Small always-on-top window: type a line, press Enter, YAPPER says it.
//! Drag it by the title row. × quits the whole program, server included.

use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use eframe::egui::{self, Color32, CornerRadius, Frame, Key, Margin, RichText, Sense, Stroke, ViewportCommand};

use crate::chrome;
use crate::shared::Shared;

const BG: Color32 = Color32::from_rgb(28, 25, 20);
const LINE: Color32 = Color32::from_rgb(58, 52, 44);
const TEXT: Color32 = Color32::from_rgb(239, 230, 214);
const MUTED: Color32 = Color32::from_rgb(140, 129, 114);
const ACCENT: Color32 = Color32::from_rgb(226, 74, 42);
const OK: Color32 = Color32::from_rgb(120, 190, 120);

/// Same face as the favicon and the exe icon (made by media/make-icons.py).
fn window_icon() -> egui::IconData {
    egui::IconData { rgba: include_bytes!("../icons/window.rgba").to_vec(), width: 64, height: 64 }
}

pub fn run(shared: Arc<Shared>, data: PathBuf, port: u16) -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("YAPPER Controls")
            .with_inner_size([460.0, 132.0])
            .with_min_inner_size([360.0, 132.0])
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
            Ok(Box::new(Overlay { shared, data, port, text: String::new(), note: None }))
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
}

impl eframe::App for Overlay {
    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        BG.to_normalized_gamma_f32()
    }

    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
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
                let field = ui.add_sized(
                    [ui.available_width() - say_width - 8.0, 30.0],
                    egui::TextEdit::singleline(&mut self.text)
                        .hint_text("Type something to say, then Enter")
                        .margin(Margin::symmetric(8, 6)),
                );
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
            ui.label(RichText::new(line).small().color(MUTED));
        });
    }
}
