//! The page's files, built into the executable so a downloaded yapper.exe
//! works on its own. They are copied in at compile time from web/ in the
//! project folder, and cargo rebuilds when they change.
//!
//! This list is also the whitelist: nothing else is ever served.

pub struct Asset {
    /// URL path, and the file's path inside web/.
    pub path: &'static str,
    pub kind: &'static str,
    pub bytes: &'static [u8],
}

macro_rules! asset {
    ($path:literal, $kind:expr) => {
        Asset {
            path: $path,
            kind: $kind,
            bytes: include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../web/", $path)),
        }
    };
}

const HTML: &str = "text/html; charset=utf-8";
const CSS: &str = "text/css; charset=utf-8";
const JS: &str = "text/javascript; charset=utf-8";
const SVG: &str = "image/svg+xml";

pub static ASSETS: &[Asset] = &[
    asset!("index.html", HTML),
    asset!("styles.css", CSS),
    asset!("favicon.svg", SVG),
    asset!("js/main.js", JS),
    asset!("js/tracker.js", JS),
    asset!("js/track-worker.js", JS),
    asset!("js/figure.js", JS),
    asset!("js/frame.js", JS),
    asset!("js/expressions.js", JS),
];

/// The asset for a URL path such as "/" or "/js/main.js".
pub fn find(url_path: &str) -> Option<&'static Asset> {
    let path = url_path.trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    ASSETS.iter().find(|asset| asset.path == path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_page_and_nothing_else() {
        assert_eq!(find("/").unwrap().path, "index.html");
        assert_eq!(find("/index.html").unwrap().kind, HTML);
        assert_eq!(find("/styles.css").unwrap().kind, CSS);
        assert_eq!(find("/js/track-worker.js").unwrap().kind, JS);
        assert_eq!(find("/favicon.svg").unwrap().kind, SVG);
        assert!(find("/favicon.ico").is_none());
        assert!(find("/.lan/key.pem").is_none());
        assert!(find("/js/../index.html").is_none());
        assert!(find("/yapper/src/main.rs").is_none());
        assert!(ASSETS.iter().all(|asset| !asset.bytes.is_empty()));
    }
}
