use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::protocol::{AgentErrorCode, AgentRequest, AgentRequestEvent, AgentResponse};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentDiscovery {
    pub port: u16,
    pub token: String,
    pub pid: u32,
}

#[must_use]
pub fn discovery_path() -> PathBuf {
    if let Ok(path) = std::env::var("OROUET_AGENT_DISCOVERY") {
        return PathBuf::from(path);
    }
    std::env::temp_dir().join("orouet-agent.json")
}

#[derive(Clone)]
pub struct AgentBridgeState {
    inner: Arc<BridgeInner>,
}

struct BridgeInner {
    pending: Mutex<HashMap<u32, mpsc::Sender<AgentResponse>>>,
    next_id: AtomicU32,
}

impl Default for AgentBridgeState {
    fn default() -> Self {
        Self {
            inner: Arc::new(BridgeInner {
                pending: Mutex::new(HashMap::new()),
                next_id: AtomicU32::new(1),
            }),
        }
    }
}

/// # Errors
/// Returns an error when the request id is unknown or state is poisoned.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn agent_respond(
    state: State<'_, AgentBridgeState>,
    id: u32,
    response: AgentResponse,
) -> Result<(), String> {
    let sender = state
        .inner.pending
        .lock()
        .map_err(|_| "agent bridge state poisoned".to_string())?
        .remove(&id)
        .ok_or_else(|| format!("no pending agent request {id}"))?;
    sender
        .send(response)
        .map_err(|_| "agent bridge receiver disconnected".to_string())
}

fn random_token() -> String {
    use std::fmt::Write;
    let mut bytes = [0u8; 24];
    if getrandom::fill(&mut bytes).is_err() {
        let seed = std::process::id().to_le_bytes();
        for (i, byte) in bytes.iter_mut().enumerate() {
            let offset = u8::try_from(i % 256).unwrap_or(0);
            *byte = seed[i % seed.len()].wrapping_add(offset);
        }
    }
    let mut token = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(&mut token, "{byte:02x}");
    }
    token
}

fn write_discovery(info: &AgentDiscovery) -> Result<(), String> {
    let path = discovery_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string(info).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .mode(0o600)
            .open(&path)
            .map_err(|e| e.to_string())?;
        file.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
    }
    #[cfg(not(unix))]
    {
        fs::write(&path, json).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn start(app: AppHandle) {
    let state = AgentBridgeState::default();
    app.manage(state.clone());
    let listener = match TcpListener::bind(("127.0.0.1", 0)) {
        Ok(listener) => listener,
        Err(error) => {
            log::warn!("failed to start agent bridge: {error}");
            return;
        }
    };
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(error) => {
            log::warn!("failed to inspect agent bridge address: {error}");
            return;
        }
    };
    let token = random_token();
    let discovery = AgentDiscovery {
        port,
        token: token.clone(),
        pid: std::process::id(),
    };
    if let Err(error) = write_discovery(&discovery) {
        log::warn!("failed to write agent discovery file: {error}");
        return;
    }

    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            let app = app.clone();
            let token = token.clone();
            let state = state.clone();
            thread::spawn(move || {
                if let Err(error) = handle_connection(&stream, &app, &token, &state) {
                    log::warn!("agent bridge connection failed: {error}");
                }
            });
        }
    });
}

fn write_http_response(stream: &mut TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(response.as_bytes())?;
    stream.flush()
}

fn handle_connection(
    stream: &TcpStream,
    app: &AppHandle,
    token: &str,
    state: &AgentBridgeState,
) -> Result<(), String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let mut request_line = String::new();
    reader.read_line(&mut request_line).map_err(|e| e.to_string())?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let path = parts.next().unwrap_or_default();
    if method != "POST" || path != "/rpc" {
        let mut stream = reader.into_inner();
        let _ = write_http_response(&mut stream, "404 Not Found",
            "{\"ok\":false,\"error\":{\"code\":\"invalid_request\",\"message\":\"not found\"}}");
        return Ok(());
    }

    let mut content_length = 0usize;
    let mut authorized = false;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).map_err(|e| e.to_string())?;
        if line == "\r\n" || line == "\n" || line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            let name = name.trim().to_ascii_lowercase();
            let value = value.trim();
            if name == "content-length" {
                content_length = value.parse::<usize>().unwrap_or(0);
            } else if name == "authorization" {
                authorized = value == format!("Bearer {token}");
            }
        }
    }
    if !authorized {
        let mut stream = reader.into_inner();
        let _ = write_http_response(&mut stream, "401 Unauthorized",
            "{\"ok\":false,\"error\":{\"code\":\"app_unavailable\",\"message\":\"unauthorized\"}}");
        return Ok(());
    }
    if content_length > 16 * 1024 * 1024 {
        return Err("agent request too large".into());
    }
    let mut body = vec![0u8; content_length];
    reader.read_exact(&mut body).map_err(|e| e.to_string())?;

    let request: AgentRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => {
            let response = AgentResponse::err(AgentErrorCode::InvalidRequest,
                format!("invalid request JSON: {error}"));
            let mut stream = reader.into_inner();
            let _ = write_http_response(&mut stream, "400 Bad Request",
                &serde_json::to_string(&response).unwrap_or_else(|_| "{}".into()));
            return Ok(());
        }
    };

    let id = state.inner.next_id.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::channel();
    state
        .inner.pending
        .lock()
        .map_err(|_| "agent bridge state poisoned".to_string())?
        .insert(id, tx);
    let event = AgentRequestEvent { id, request };
    let response = if let Err(error) = app.emit("agent-request", event) {
        let _ = state.inner.pending.lock().map(|mut map| map.remove(&id));
        AgentResponse::err(AgentErrorCode::Internal, format!("failed to emit request: {error}"))
    } else if let Ok(response) = rx.recv_timeout(REQUEST_TIMEOUT) {
        response
    } else {
        let _ = state.inner.pending.lock().map(|mut map| map.remove(&id));
        AgentResponse::err(AgentErrorCode::AppUnavailable,
            "frontend did not respond in time")
    };
    let body = serde_json::to_string(&response).unwrap_or_else(|_| "{}".into());
    let mut stream = reader.into_inner();
    let _ = write_http_response(&mut stream, "200 OK", &body);
    Ok(())
}
