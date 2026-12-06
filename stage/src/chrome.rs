//! Opens the stage in Chrome, only when a button asks for it.

use std::path::{Path, PathBuf};
use std::process::Command;

fn chrome_path() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Ok(base) = std::env::var(var) {
            candidates.push(PathBuf::from(base).join(r"Google\Chrome\Application\chrome.exe"));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

/// Its own window and profile with background throttling off, so the rig keeps
/// drawing when covered or minimized. Same flags as open-stage.ps1. The flags
/// only work in a fresh Chrome process, hence the separate profile folder.
pub fn open_stage(root: &Path, url: &str) -> Result<(), String> {
    let chrome = chrome_path().ok_or("Google Chrome was not found.")?;
    Command::new(chrome)
        .arg(format!("--user-data-dir={}", root.join(".chrome-stage").display()))
        .args([
            "--disable-backgrounding-occluded-windows",
            "--disable-renderer-backgrounding",
            "--disable-background-timer-throttling",
            "--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling",
            "--autoplay-policy=no-user-gesture-required",
            "--no-first-run",
            "--no-default-browser-check",
        ])
        .arg(format!("--app={url}"))
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not start Chrome: {e}"))
}

/// A normal tab in your everyday Chrome, for DevTools and quick checks.
pub fn open_tab(url: &str) -> Result<(), String> {
    let chrome = chrome_path().ok_or("Google Chrome was not found.")?;
    Command::new(chrome)
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not start Chrome: {e}"))
}
