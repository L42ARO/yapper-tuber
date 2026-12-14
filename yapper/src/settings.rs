//! Settings kept between runs, in settings.json in YAPPER's data folder (the
//! project folder, or %LOCALAPPDATA%\YAPPER for a downloaded exe).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Said before the text Alt+Q reads out; empty reads the text alone.
    pub read_prefix: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self { read_prefix: "it says:".into() }
    }
}

fn path(data: &Path) -> PathBuf {
    data.join("settings.json")
}

impl Settings {
    /// The saved settings, or the defaults when there are none or they don't parse.
    pub fn load(data: &Path) -> Self {
        std::fs::read_to_string(path(data))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, data: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(data)?;
        std::fs::write(path(data), serde_json::to_string_pretty(self).expect("settings serialize"))
    }
}
