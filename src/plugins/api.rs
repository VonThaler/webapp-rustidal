//! Local now-playing API + OBS overlay (sector E).
//!
//! A deliberately tiny HTTP/1.1 server built on [`std::net`]. It listens only
//! on `127.0.0.1:<api_port>` while `local_now_playing_api` or `stream_overlay`
//! is enabled and exposes:
//!
//! - `GET /now-playing` — JSON snapshot of the current [`NowPlaying`] state
//! - `GET /health`      — `{"ok":true}`
//! - `GET /overlay`     — the self-contained OBS widget (`inject/overlay.html`)
//! - `GET /favicon.ico` — `204 No Content`
//!
//! When `api_token` is configured, every route except `/favicon.ico` requires
//! `Authorization: Bearer <token>` or `?token=<token>`. The token is never
//! logged or echoed.

use crate::settings::Settings;
use crate::state::{NowPlaying, Shared};
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;

/// OBS widget served on `GET /overlay`.
const OVERLAY_HTML: &str = include_str!("../../inject/overlay.html");

/// Upper bound for a request head (request line + headers). Bodies are not read.
const MAX_REQUEST_HEAD: usize = 16 * 1024;

/// How long a client may take to send its request head.
const READ_TIMEOUT: Duration = Duration::from_secs(5);

/// Bumped whenever the server is started or stopped. A worker thread only
/// serves requests while its own generation is still the current one, so a
/// lingering thread from a stopped server can never answer for a new one.
static GENERATION: AtomicU64 = AtomicU64::new(0);

/// The currently running server, if any.
static SERVER: OnceLock<Mutex<Option<Running>>> = OnceLock::new();

struct Running {
    port: u16,
    stop: Arc<AtomicBool>,
    /// Kept so a server thread that already exited (for example after a bind
    /// failure) can be detected and restarted on the next settings change.
    handle: std::thread::JoinHandle<()>,
}

fn server_slot() -> &'static Mutex<Option<Running>> {
    SERVER.get_or_init(|| Mutex::new(None))
}

fn lock_slot() -> std::sync::MutexGuard<'static, Option<Running>> {
    server_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Runs `f` with the shared runtime, recovering from a poisoned lock.
fn with_runtime<T>(shared: &Shared, f: impl FnOnce(&crate::state::Runtime) -> T) -> T {
    let guard = shared
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    f(&guard)
}

fn enabled(s: &Settings) -> bool {
    s.on("local_now_playing_api") || s.on("stream_overlay")
}

pub fn on_startup(app: &tauri::AppHandle, s: &Settings) {
    sync(app, s);
}

pub fn on_settings_changed(app: &tauri::AppHandle, _old: &Settings, new: &Settings, _np: &NowPlaying) {
    sync(app, new);
}

pub fn on_now_playing(_app: &tauri::AppHandle, _s: &Settings, _np: &NowPlaying, _is_new: bool) {
    // The server reads the shared runtime on every request; nothing to push.
}

pub fn on_tick(_app: &tauri::AppHandle, _s: &Settings, _np: &NowPlaying) {}

/// Starts, restarts or stops the server so it matches `s`.
fn sync(app: &tauri::AppHandle, s: &Settings) {
    let Some(state) = app.try_state::<Shared>() else {
        return;
    };
    let shared = state.inner().clone();
    let desired = enabled(s);
    let port = s.api_port;

    let mut slot = lock_slot();
    if !desired {
        if let Some(running) = slot.take() {
            running.stop.store(true, Ordering::SeqCst);
            GENERATION.fetch_add(1, Ordering::SeqCst);
        }
        return;
    }
    if slot
        .as_ref()
        .is_some_and(|running| running.port == port && !running.handle.is_finished())
    {
        return;
    }
    // Restart: invalidate the old thread before spawning the new one.
    if let Some(old) = slot.take() {
        old.stop.store(true, Ordering::SeqCst);
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = Arc::clone(&stop);
    let spawned = std::thread::Builder::new()
        .name("rd-local-api".into())
        .spawn(move || serve(port, shared, generation, thread_stop));
    match spawned {
        Ok(handle) => *slot = Some(Running { port, stop, handle }),
        Err(err) => eprintln!("rustidal: local API could not start: {err}"),
    }
}

/// Accept loop. Exits when its generation is superseded or it is told to stop.
fn serve(port: u16, shared: Shared, generation: u64, stop: Arc<AtomicBool>) {
    let Some(listener) = bind_with_retry(port, &stop, generation) else {
        return;
    };
    if listener.set_nonblocking(true).is_err() {
        return;
    }
    while !stop.load(Ordering::SeqCst) && GENERATION.load(Ordering::SeqCst) == generation {
        match listener.accept() {
            Ok((stream, _peer)) => {
                let shared = Arc::clone(&shared);
                let _ = std::thread::Builder::new()
                    .name("rd-local-api-conn".into())
                    .spawn(move || handle_connection(stream, &shared, generation));
            }
            Err(err) if err.kind() == ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(err) if err.kind() == ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
}

/// Binds to loopback only. A restart on the same port may race with the old
/// listener closing, so retry briefly while this thread is still current.
fn bind_with_retry(port: u16, stop: &AtomicBool, generation: u64) -> Option<TcpListener> {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut last_err = None;
    for _ in 0..40 {
        if stop.load(Ordering::SeqCst) || GENERATION.load(Ordering::SeqCst) != generation {
            return None;
        }
        match TcpListener::bind(addr) {
            Ok(listener) => return Some(listener),
            Err(err) => {
                last_err = Some(err);
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
    if let Some(err) = last_err {
        eprintln!("rustidal: local API could not bind {addr}: {err}");
    }
    None
}

fn handle_connection(mut stream: TcpStream, shared: &Shared, generation: u64) {
    // Accepted sockets may inherit the listener's non-blocking mode.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(READ_TIMEOUT));

    let Some(head) = read_head(&mut stream) else {
        return;
    };
    if GENERATION.load(Ordering::SeqCst) != generation {
        return; // A newer server generation owns the port now.
    }
    let headers = head.split_once('\n').map(|(_, rest)| rest).unwrap_or("");
    let Some(request) = head.lines().next().and_then(parse_request_line) else {
        write_response(
            &mut stream,
            &text_response(
                "400 Bad Request",
                "application/json; charset=utf-8",
                "{\"error\":\"bad request\"}",
                false,
            ),
        );
        return;
    };
    if request.method != "GET" {
        write_response(
            &mut stream,
            &text_response(
                "404 Not Found",
                "application/json; charset=utf-8",
                "{\"error\":\"not found\"}",
                false,
            ),
        );
        return;
    }
    if request.path == "/favicon.ico" {
        write_response(&mut stream, &empty_response("204 No Content", true));
        return;
    }
    let token = with_runtime(shared, |rt| rt.settings.api_token.clone());
    if !authorized(&token, headers, &request.query) {
        write_response(
            &mut stream,
            &text_response(
                "401 Unauthorized",
                "application/json; charset=utf-8",
                "{\"error\":\"unauthorized\"}",
                true,
            ),
        );
        return;
    }
    let response = match request.path.as_str() {
        "/now-playing" => text_response(
            "200 OK",
            "application/json; charset=utf-8",
            &with_runtime(shared, |rt| snapshot_json(&rt.now_playing)),
            true,
        ),
        "/health" => text_response(
            "200 OK",
            "application/json; charset=utf-8",
            "{\"ok\":true}",
            true,
        ),
        "/overlay" => text_response("200 OK", "text/html; charset=utf-8", OVERLAY_HTML, true),
        _ => text_response(
            "404 Not Found",
            "application/json; charset=utf-8",
            "{\"error\":\"not found\"}",
            true,
        ),
    };
    write_response(&mut stream, &response);
}

/// Reads the request head (up to [`MAX_REQUEST_HEAD`] bytes) with a timeout.
fn read_head(stream: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        if buf.len() >= MAX_REQUEST_HEAD {
            return None;
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                let take = n.min(MAX_REQUEST_HEAD - buf.len());
                buf.extend_from_slice(&chunk[..take]);
                let complete = buf.windows(4).any(|w| w == b"\r\n\r\n")
                    || buf.windows(2).any(|w| w == b"\n\n");
                if complete {
                    break;
                }
            }
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(_) => return None,
        }
    }
    if buf.is_empty() {
        return None;
    }
    String::from_utf8(buf).ok()
}

fn write_response(stream: &mut TcpStream, bytes: &[u8]) {
    let _ = stream.write_all(bytes);
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Write);
}

fn text_response(status: &str, content_type: &str, body: &str, _cors: bool) -> Vec<u8> {
    let mut head = format!("HTTP/1.1 {status}\r\n");
    // No wildcard CORS: only the same-origin OBS widget on loopback fetches
    // /now-playing; arbitrary websites cannot read listening metadata.
    head.push_str("Cache-Control: no-store\r\n");
    head.push_str(&format!(
        "Content-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    ));
    let mut out = head.into_bytes();
    out.extend_from_slice(body.as_bytes());
    out
}

fn empty_response(status: &str, _cors: bool) -> Vec<u8> {
    let mut head = format!("HTTP/1.1 {status}\r\n");
    head.push_str("Connection: close\r\n\r\n");
    head.into_bytes()
}

#[derive(Debug, PartialEq, Eq)]
struct RequestLine {
    method: String,
    path: String,
    query: String,
}

/// Parses `METHOD target HTTP/x.y` into method, path and raw query string.
fn parse_request_line(line: &str) -> Option<RequestLine> {
    let mut parts = line.split_whitespace();
    let method = parts.next()?;
    let target = parts.next()?;
    let version = parts.next()?;
    if parts.next().is_some() || !version.starts_with("HTTP/") {
        return None;
    }
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (path, query),
        None => (target, ""),
    };
    if !path.starts_with('/') {
        return None;
    }
    Some(RequestLine {
        method: method.to_string(),
        path: path.to_string(),
        query: query.to_string(),
    })
}

/// Case-insensitive lookup of a header value inside the raw header block.
fn header_value<'a>(headers: &'a str, name: &str) -> Option<&'a str> {
    headers.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        if key.trim().eq_ignore_ascii_case(name) {
            Some(value.trim())
        } else {
            None
        }
    })
}

/// First value of `name` in a raw `a=1&b=2` query string, percent-decoded.
fn query_param(query: &str, name: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        if key == name {
            Some(percent_decode(value))
        } else {
            None
        }
    })
}

/// Decodes `%XX` escapes; invalid escapes and `+` are kept verbatim.
fn percent_decode(input: &str) -> String {
    fn hex(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(hi * 16 + lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A non-empty bearer token is always required; an empty configured token
/// never opens the API to arbitrary local origins.
fn authorized(expected: &str, headers: &str, query: &str) -> bool {
    if expected.is_empty() {
        return false;
    }
    if let Some(value) = header_value(headers, "authorization") {
        if let Some((scheme, token)) = value.split_once(' ') {
            if scheme.eq_ignore_ascii_case("bearer") && token.trim() == expected {
                return true;
            }
        }
    }
    matches!(query_param(query, "token"), Some(token) if token == expected)
}

/// Serialises a [`NowPlaying`] snapshot, clamping non-finite numbers so the
/// JSON is always valid.
fn snapshot_json(np: &NowPlaying) -> String {
    let mut clean = np.clone();
    if !clean.duration.is_finite() || clean.duration < 0.0 {
        clean.duration = 0.0;
    }
    if !clean.position.is_finite() || clean.position < 0.0 {
        clean.position = 0.0;
    }
    serde_json::to_string(&clean).unwrap_or_else(|_| "{}".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::Runtime;

    fn sample_now_playing() -> NowPlaying {
        NowPlaying {
            title: "Windowlicker".into(),
            artist: "Aphex Twin".into(),
            album: "Windowlicker".into(),
            art_url: "https://example.invalid/art.jpg".into(),
            track_url: "https://tidal.com/track/1".into(),
            track_id: "1".into(),
            duration: 360.0,
            position: 90.0,
            playing: true,
            quality: "LOSSLESS".into(),
        }
    }

    #[test]
    fn parses_request_line_with_query() {
        let request = parse_request_line("GET /now-playing?token=abc HTTP/1.1").expect("parsed");
        assert_eq!(
            request,
            RequestLine {
                method: "GET".into(),
                path: "/now-playing".into(),
                query: "token=abc".into(),
            }
        );
    }

    #[test]
    fn parses_request_line_without_query() {
        let request = parse_request_line("GET /health HTTP/1.0").expect("parsed");
        assert_eq!(request.method, "GET");
        assert_eq!(request.path, "/health");
        assert!(request.query.is_empty());
    }

    #[test]
    fn rejects_malformed_request_lines() {
        for line in [
            "",
            "GET",
            "GET /health",
            "GET /health FTP/1.1",
            "GET  HTTP/1.1",
            "GET health HTTP/1.1",
        ] {
            assert!(parse_request_line(line).is_none(), "should reject {line:?}");
        }
    }

    #[test]
    fn decodes_percent_encoded_query_values() {
        assert_eq!(percent_decode("a%20b"), "a b");
        assert_eq!(percent_decode("%E2%9C%93"), "\u{2713}");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("a+b"), "a+b");
    }

    #[test]
    fn reads_query_parameters() {
        assert_eq!(
            query_param("compact=1&token=abc", "token"),
            Some("abc".to_string())
        );
        assert_eq!(query_param("token=", "token"), Some(String::new()));
        assert_eq!(query_param("other=1", "token"), None);
    }

    #[test]
    fn auth_never_opens_without_token() {
        assert!(!authorized("", "", ""));
        assert!(!authorized("", "Authorization: Basic abc", "token=nope"));
    }

    #[test]
    fn auth_accepts_bearer_header_and_query_token() {
        assert!(authorized("s3cret", "Authorization: Bearer s3cret", ""));
        assert!(authorized("s3cret", "authorization: bearer s3cret", ""));
        assert!(authorized("s3cret", "", "token=s3cret"));
        assert!(authorized("s3cret", "", "compact=1&token=s3cret"));
    }

    #[test]
    fn auth_rejects_missing_or_wrong_credentials() {
        assert!(!authorized("s3cret", "", ""));
        assert!(!authorized("s3cret", "Authorization: Bearer nope", ""));
        assert!(!authorized("s3cret", "Authorization: Basic s3cret", ""));
        assert!(!authorized("s3cret", "Authorization: Bearer", ""));
        assert!(!authorized("s3cret", "", "token=nope"));
    }

    #[test]
    fn snapshot_is_valid_json_with_all_fields() {
        let json = snapshot_json(&sample_now_playing());
        let value: serde_json::Value = serde_json::from_str(&json).expect("valid json");
        assert_eq!(value["title"], "Windowlicker");
        assert_eq!(value["artist"], "Aphex Twin");
        assert_eq!(value["album"], "Windowlicker");
        assert_eq!(value["art_url"], "https://example.invalid/art.jpg");
        assert_eq!(value["track_url"], "https://tidal.com/track/1");
        assert_eq!(value["track_id"], "1");
        assert_eq!(value["duration"], 360.0);
        assert_eq!(value["position"], 90.0);
        assert_eq!(value["playing"], true);
        assert_eq!(value["quality"], "LOSSLESS");
    }

    #[test]
    fn snapshot_clamps_non_finite_numbers() {
        let mut np = sample_now_playing();
        np.duration = f64::NAN;
        np.position = f64::INFINITY;
        let value: serde_json::Value =
            serde_json::from_str(&snapshot_json(&np)).expect("valid json");
        assert_eq!(value["duration"], 0.0);
        assert_eq!(value["position"], 0.0);
    }

    #[test]
    fn get_responses_carry_cors_header() {
        let response =
            String::from_utf8(text_response("200 OK", "application/json", "{\"ok\":true}", true))
                .expect("utf8");
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(!response.contains("Access-Control-Allow-Origin"));
        assert!(response.ends_with("{\"ok\":true}"));
        let empty =
            String::from_utf8(empty_response("204 No Content", true)).expect("utf8");
        assert!(empty.starts_with("HTTP/1.1 204 No Content\r\n"));
        assert!(!empty.contains("Content-Length"));
    }

    /// Starts a throwaway server on an ephemeral loopback port for HTTP tests.
    fn spawn_test_server(shared: Shared) -> (u16, Arc<AtomicBool>, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind test server");
        let port = listener.local_addr().expect("addr").port();
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop);
        let handle = std::thread::spawn(move || {
            listener
                .set_nonblocking(true)
                .expect("non-blocking test server");
            while !thread_stop.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let generation = GENERATION.load(Ordering::SeqCst);
                        handle_connection(stream, &shared, generation);
                    }
                    Err(err) if err.kind() == ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });
        (port, stop, handle)
    }

    fn http_get(port: u16, target: &str, authorization: Option<&str>) -> String {
        let mut stream =
            TcpStream::connect((Ipv4Addr::LOCALHOST, port)).expect("connect test server");
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut request = format!(
            "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n"
        );
        if let Some(value) = authorization {
            request.push_str(&format!("Authorization: {value}\r\n"));
        }
        request.push_str("\r\n");
        stream.write_all(request.as_bytes()).expect("write request");
        let mut response = String::new();
        let _ = stream.read_to_string(&mut response);
        response
    }

    #[test]
    fn serves_routes_over_http() {
        let shared: Shared = Arc::new(Mutex::new(Runtime::default()));
        shared.lock().expect("runtime lock").settings.api_token = "s3cret".into();
        let (port, stop, handle) = spawn_test_server(Arc::clone(&shared));

        let health = http_get(port, "/health?token=s3cret", None);
        assert!(health.starts_with("HTTP/1.1 200 OK"), "{health}");
        assert!(!health.contains("Access-Control-Allow-Origin"));
        assert!(health.ends_with("{\"ok\":true}"));

        shared
            .lock()
            .expect("runtime lock")
            .now_playing
            .title = "Test Track".into();
        let now_playing = http_get(port, "/now-playing?token=s3cret", None);
        assert!(now_playing.starts_with("HTTP/1.1 200 OK"));
        assert!(now_playing.contains("\"title\":\"Test Track\""));

        let overlay = http_get(port, "/overlay?token=s3cret", None);
        assert!(overlay.starts_with("HTTP/1.1 200 OK"));
        assert!(overlay.contains("Content-Type: text/html"));
        assert!(overlay.contains("id=\"now\""));

        let favicon = http_get(port, "/favicon.ico", None);
        assert!(favicon.starts_with("HTTP/1.1 204 No Content"));

        let missing = http_get(port, "/nope?token=s3cret", None);
        assert!(missing.starts_with("HTTP/1.1 404 Not Found"));

        stop.store(true, Ordering::SeqCst);
        handle.join().expect("join test server");
    }

    #[test]
    fn requires_token_when_configured() {
        let shared: Shared = Arc::new(Mutex::new(Runtime::default()));
        shared
            .lock()
            .expect("runtime lock")
            .settings
            .api_token = "s3cret".into();
        let (port, stop, handle) = spawn_test_server(Arc::clone(&shared));

        let anonymous = http_get(port, "/now-playing", None);
        assert!(anonymous.starts_with("HTTP/1.1 401 Unauthorized"), "{anonymous}");
        assert!(!anonymous.contains("Access-Control-Allow-Origin"));

        let wrong = http_get(port, "/now-playing", Some("Bearer nope"));
        assert!(wrong.starts_with("HTTP/1.1 401 Unauthorized"));

        let bearer = http_get(port, "/now-playing", Some("Bearer s3cret"));
        assert!(bearer.starts_with("HTTP/1.1 200 OK"));

        let query = http_get(port, "/now-playing?token=s3cret", None);
        assert!(query.starts_with("HTTP/1.1 200 OK"));

        let overlay = http_get(port, "/overlay", Some("Bearer s3cret"));
        assert!(overlay.starts_with("HTTP/1.1 200 OK"));

        stop.store(true, Ordering::SeqCst);
        handle.join().expect("join test server");
    }
}
