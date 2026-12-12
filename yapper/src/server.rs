//! HTTPS server for the page plus a WebSocket hub at /ws.
//!
//! Only the app's own files are served (the list in assets.rs). They come
//! from the project folder when YAPPER runs from one, so page edits show up on
//! refresh, and from the copies built into the executable otherwise.
//! Messages to pages: {"type":"say","id":N,"text":"...","interrupt":false}
//! or {"type":"cancel"}. Pages report queued, started, ended, failed, removed,
//! and interrupted events with the corresponding message ID.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use axum_server::tls_rustls::RustlsConfig;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;

use crate::assets;
use crate::shared::Shared;
use crate::Places;

#[derive(Clone)]
struct AppState {
    shared: Arc<Shared>,
    /// Project folder to serve the page from, or None for the built-in copy.
    web: Option<Arc<PathBuf>>,
}

pub async fn run(shared: Arc<Shared>, places: Places, port: u16) {
    if let Err(error) = serve(shared.clone(), places, port).await {
        shared.set_server(format!("Server stopped: {error}"));
    }
}

async fn serve(shared: Arc<Shared>, places: Places, port: u16) -> Result<(), String> {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let (cert, key) = ensure_certificate(&places.data)?;
    let tls = RustlsConfig::from_pem_file(&cert, &key)
        .await
        .map_err(|e| format!("could not read the certificate in .lan: {e}"))?;

    let source = if places.web.is_some() { "page from the project folder" } else { "built-in page" };
    let state = AppState { shared: shared.clone(), web: places.web.map(Arc::new) };
    let app = Router::new()
        .route("/ws", get(socket))
        .fallback(get(asset))
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    // Bind first so a port already in use is reported, not just logged.
    let listener = std::net::TcpListener::bind(addr)
        .map_err(|e| format!("port {port} is busy ({e}). Is YAPPER already running?"))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    shared.set_server(format!("Serving https://localhost:{port} ({source})"));
    axum_server::from_tcp_rustls(listener, tls)
        .serve(app.into_make_service())
        .await
        .map_err(|e| e.to_string())
}

/// Reuse the certificate in .lan, or make one there on first run.
fn ensure_certificate(data: &Path) -> Result<(PathBuf, PathBuf), String> {
    let dir = data.join(".lan");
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

async fn asset(State(state): State<AppState>, uri: Uri) -> Response {
    let Some(asset) = assets::find(uri.path()) else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    let bytes = match &state.web {
        // Fall back to the built-in copy if the file can't be read.
        Some(root) => tokio::fs::read(root.join(asset.path)).await.unwrap_or_else(|_| asset.bytes.to_vec()),
        None => asset.bytes.to_vec(),
    };
    (
        [
            (header::CONTENT_TYPE, asset.kind),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response()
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
