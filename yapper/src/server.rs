//! HTTPS server for the page plus a WebSocket hub at /ws.
//!
//! Only the app's own files are served, the same list serve-lan.mjs used.
//! Messages to pages: {"type":"say","id":N,"text":"..."}.
//! Messages from pages: {"type":"started"|"ended"|"failed","id":N}.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as UrlPath, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use axum_server::tls_rustls::RustlsConfig;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;

use crate::shared::Shared;

const JS_FILES: &[&str] = &["main", "tracker", "track-worker", "figure", "frame", "expressions"];

#[derive(Clone)]
struct AppState {
    shared: Arc<Shared>,
    root: Arc<PathBuf>,
}

pub async fn run(shared: Arc<Shared>, root: PathBuf, port: u16) {
    if let Err(error) = serve(shared.clone(), root, port).await {
        shared.set_server(format!("Server stopped: {error}"));
    }
}

async fn serve(shared: Arc<Shared>, root: PathBuf, port: u16) -> Result<(), String> {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let (cert, key) = ensure_certificate(&root)?;
    let tls = RustlsConfig::from_pem_file(&cert, &key)
        .await
        .map_err(|e| format!("could not read the certificate in .lan: {e}"))?;

    let state = AppState { shared: shared.clone(), root: Arc::new(root) };
    let app = Router::new()
        .route("/", get(index))
        .route("/index.html", get(index))
        .route("/styles.css", get(styles))
        .route("/js/{file}", get(script))
        .route("/ws", get(socket))
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    // Bind first so a port already in use is reported, not just logged.
    let listener = std::net::TcpListener::bind(addr)
        .map_err(|e| format!("port {port} is busy ({e}). Is serve-lan.mjs still running?"))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    shared.set_server(format!("Serving https://localhost:{port}"));
    axum_server::from_tcp_rustls(listener, tls)
        .serve(app.into_make_service())
        .await
        .map_err(|e| e.to_string())
}

/// Reuse the certificate start-lan.ps1 made, or make one the same way.
fn ensure_certificate(root: &Path) -> Result<(PathBuf, PathBuf), String> {
    let dir = root.join(".lan");
    let cert = dir.join("cert.pem");
    let key = dir.join("key.pem");
    if cert.exists() && key.exists() {
        return Ok((cert, key));
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut names = vec!["localhost".to_string(), "127.0.0.1".to_string()];
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        for interface in interfaces {
            if let std::net::IpAddr::V4(ip) = interface.ip() {
                if !ip.is_loopback() {
                    names.push(ip.to_string());
                }
            }
        }
    }
    let made = rcgen::generate_simple_self_signed(names)
        .map_err(|e| format!("could not make a certificate: {e}"))?;
    std::fs::write(&cert, made.cert.pem()).map_err(|e| e.to_string())?;
    std::fs::write(&key, made.key_pair.serialize_pem()).map_err(|e| e.to_string())?;
    Ok((cert, key))
}

async fn file(root: &Path, relative: &str, kind: &'static str) -> Response {
    match tokio::fs::read(root.join(relative)).await {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, kind),
                (header::CACHE_CONTROL, "no-store"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Not found").into_response(),
    }
}

async fn index(State(state): State<AppState>) -> Response {
    file(&state.root, "index.html", "text/html; charset=utf-8").await
}

async fn styles(State(state): State<AppState>) -> Response {
    file(&state.root, "styles.css", "text/css; charset=utf-8").await
}

async fn script(State(state): State<AppState>, UrlPath(name): UrlPath<String>) -> Response {
    let Some(stem) = name.strip_suffix(".js") else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    if !JS_FILES.contains(&stem) {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }
    file(&state.root, &format!("js/{stem}.js"), "text/javascript; charset=utf-8").await
}

async fn socket(ws: WebSocketUpgrade, State(state): State<AppState>) -> Response {
    ws.on_upgrade(move |socket| page(socket, state.shared))
}

#[derive(Deserialize)]
struct FromPage {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    id: u64,
}

async fn page(socket: WebSocket, shared: Arc<Shared>) {
    let mut outgoing = shared.to_pages.subscribe();
    let (mut sink, mut stream) = socket.split();
    shared.pages.fetch_add(1, Ordering::SeqCst);
    shared.repaint();

    loop {
        tokio::select! {
            message = outgoing.recv() => match message {
                Ok(text) => {
                    if sink.send(Message::Text(text.into())).await.is_err() {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            },
            incoming = stream.next() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    if let Ok(event) = serde_json::from_str::<FromPage>(&text) {
                        shared.page_event(&event.kind, event.id);
                    }
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {}
            },
        }
    }

    shared.pages.fetch_sub(1, Ordering::SeqCst);
    shared.repaint();
}
