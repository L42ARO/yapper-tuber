// Release builds run without a console window; debug builds keep one for logs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod chrome;
#[cfg(windows)]
mod keys;
#[cfg(windows)]
mod selection;
mod overlay;
mod server;
mod settings;
mod shared;

use std::path::{Path, PathBuf};
use std::sync::Arc;

const PORT: u16 = 8765;

/// YAPPER_PORT overrides the port, for testing next to a running server.
fn port() -> u16 {
    std::env::var("YAPPER_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(PORT)
}

/// Where YAPPER reads the page from and keeps its own files.
#[derive(Clone)]
pub struct Places {
    /// The project's web/ folder, when running from the project: the page is
    /// served from disk so edits show on refresh. None means the built-in page.
    pub web: Option<PathBuf>,
    /// Where the HTTPS certificate (.lan) and Chrome profile (.chrome-yapper)
    /// live: the project folder, or %LOCALAPPDATA%\YAPPER for a downloaded exe.
    pub data: PathBuf,
}

impl Places {
    fn find() -> Self {
        match find_root() {
            Some(root) => Self { web: Some(root.join("web")), data: root },
            None => Self { web: None, data: app_data_dir() },
        }
    }
}

fn app_data_dir() -> PathBuf {
    if let Some(base) = std::env::var_os("LOCALAPPDATA") {
        return PathBuf::from(base).join("YAPPER");
    }
    // No LOCALAPPDATA (unusual): keep files next to the executable.
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("YAPPER data")))
        .unwrap_or_else(|| PathBuf::from("YAPPER data"))
}

/// The project folder (the one holding web/index.html and web/js/main.js): the
/// working folder or any folder above the executable
/// (yapper/target/release/yapper.exe lives inside).
fn find_root() -> Option<PathBuf> {
    let is_root = |dir: &Path| {
        let web = dir.join("web");
        web.join("index.html").is_file() && web.join("js").join("main.js").is_file()
    };
    let mut starts = Vec::new();
    if let Ok(dir) = std::env::current_dir() {
        starts.push(dir);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            starts.push(dir.to_path_buf());
        }
    }
    for start in starts {
        for dir in start.ancestors() {
            if is_root(dir) {
                return Some(dir.to_path_buf());
            }
        }
    }
    None
}

fn main() -> eframe::Result {
    let places = Places::find();
    let shared = Arc::new(Shared::new(settings::Settings::load(&places.data)));

    let server_shared = shared.clone();
    let server_places = places.clone();
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime");
        runtime.block_on(server::run(server_shared, server_places, port()));
    });

    #[cfg(windows)]
    keys::start(shared.clone());

    overlay::run(shared, places.data, port())
}

use shared::Shared;
