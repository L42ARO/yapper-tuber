// Release builds run without a console window; debug builds keep one for logs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod chrome;
mod overlay;
mod server;
mod shared;

use std::path::{Path, PathBuf};
use std::sync::Arc;

const PORT: u16 = 8765;

/// YAPPER_PORT overrides the port, for testing next to a running server.
fn port() -> u16 {
    std::env::var("YAPPER_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(PORT)
}

/// The folder with index.html and js/main.js: the working folder or any
/// folder above the executable (yapper/target/release/yapper.exe lives inside).
fn find_root() -> Option<PathBuf> {
    let is_root = |dir: &Path| dir.join("index.html").is_file() && dir.join("js").join("main.js").is_file();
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
    let shared = Arc::new(Shared::new());
    let root = find_root();

    match root.clone() {
        Some(root) => {
            let server_shared = shared.clone();
            std::thread::spawn(move || {
                let runtime = tokio::runtime::Builder::new_multi_thread()
                    .enable_all()
                    .build()
                    .expect("tokio runtime");
                runtime.block_on(server::run(server_shared, root, port()));
            });
        }
        None => shared.set_server("Can't find index.html. Run yapper.exe from the project folder.".into()),
    }

    overlay::run(shared, root, port())
}

use shared::Shared;
