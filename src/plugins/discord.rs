//! Discord Rich Presence (sector C).
//!
//! A single background worker thread owns the Discord IPC named pipe
//! (`\\.\pipe\discord-ipc-0` .. `-9`). UI hooks only send cheap commands over an
//! `mpsc` channel, so Tauri command handlers never block on Discord being
//! absent. The worker reconnects with capped exponential backoff and clears
//! the presence when the toggle is turned off.
//!
//! Protocol: 4-byte little-endian opcode, 4-byte little-endian payload length,
//! then a JSON payload. Opcodes used: 0 handshake, 1 frame, 2 close, 3 ping,
//! 4 pong.

use crate::settings::Settings;
use crate::state::NowPlaying;
use serde_json::{json, Value};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[cfg(windows)]
mod win {
use super::*;
use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::os::windows::io::AsRawHandle;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard};
use std::time::Instant;
use windows_sys::Win32::System::Pipes::PeekNamedPipe;
const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;
const OP_CLOSE: u32 = 2;
const OP_PING: u32 = 3;
const OP_PONG: u32 = 4;

/// Discord rejects activity strings longer than this.
const MAX_FIELD: usize = 128;
/// Button URLs are limited to 256 characters.
const MAX_URL: usize = 256;
/// Guard against bogus length headers from a misbehaving pipe.
const MAX_INCOMING_FRAME: usize = 1 << 20;

const PIPE_COUNT: u32 = 10;
const INITIAL_BACKOFF: Duration = Duration::from_secs(2);
const MAX_BACKOFF: Duration = Duration::from_secs(60);
const IDLE_POLL: Duration = Duration::from_secs(30);
const CONNECTED_POLL: Duration = Duration::from_millis(500);
/// Re-send timestamps when playback drifts this far from the last snapshot (seek).
const SEEK_TOLERANCE_SECS: f64 = 5.0;
/// Periodically refresh timestamps in case the progress ticks stop.
const REFRESH_AFTER_SECS: f64 = 60.0;

// ---------------------------------------------------------------------------
// Pure helpers (unit tested)
// ---------------------------------------------------------------------------

/// Encodes one IPC frame: opcode, payload length (both little-endian `u32`),
/// then the JSON body.
fn encode_frame(op: u32, payload: &Value) -> Vec<u8> {
    let body = serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec());
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend_from_slice(&op.to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(&body);
    frame
}

/// Trims and shortens a string to at most `max` characters, marking the cut
/// with an ellipsis. Multi-byte characters are kept intact.
fn truncate_field(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    if max == 0 {
        return String::new();
    }
    let mut out: String = text.chars().take(max - 1).collect();
    out.push('…');
    out
}

/// Returns the URL when it is a plain http(s) link, otherwise `None`.
/// Discord buttons must be web links; other schemes are dropped.
fn http_url(url: &str) -> Option<String> {
    let url = url.trim();
    if url.len() > MAX_URL {
        return None;
    }
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        Some(url.to_string())
    } else {
        None
    }
}

/// Builds the `activity` object for SET_ACTIVITY, or `None` when nothing is
/// playing (which clears the presence).
fn build_activity(np: &NowPlaying, now_epoch: i64) -> Option<Value> {
    if np.title.trim().is_empty() {
        return None;
    }
    let mut activity = serde_json::Map::new();
    activity.insert(
        "details".into(),
        json!(truncate_field(&np.title, MAX_FIELD)),
    );
    if !np.artist.trim().is_empty() {
        activity.insert(
            "state".into(),
            json!(truncate_field(&np.artist, MAX_FIELD)),
        );
    }
    let large_text = if !np.quality.trim().is_empty() {
        np.quality.as_str()
    } else {
        np.album.as_str()
    };
    if !large_text.trim().is_empty() {
        activity.insert(
            "assets".into(),
            json!({ "large_text": truncate_field(large_text, MAX_FIELD) }),
        );
    }
    if np.playing && np.duration.is_finite() && np.duration > 0.0 && now_epoch > 0 {
        let position = if np.position.is_finite() {
            np.position.clamp(0.0, np.duration)
        } else {
            0.0
        };
        let start = now_epoch - position.round() as i64;
        let end = start + np.duration.round().max(1.0) as i64;
        if end > start {
            activity.insert("timestamps".into(), json!({ "start": start, "end": end }));
        }
    }
    if let Some(url) = http_url(&np.track_url) {
        activity.insert(
            "buttons".into(),
            json!([{ "label": "Listen on TIDAL", "url": url }]),
        );
    }
    Some(Value::Object(activity))
}

fn handshake_payload(client_id: &str) -> Value {
    json!({ "v": 1, "client_id": client_id })
}

fn set_activity_payload(pid: u32, nonce: &str, activity: Option<&Value>) -> Value {
    let activity = match activity {
        Some(value) => value.clone(),
        None => Value::Null,
    };
    json!({
        "cmd": "SET_ACTIVITY",
        "args": { "pid": pid, "activity": activity },
        "nonce": nonce,
    })
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn nonce() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let count = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:x}-{count:x}")
}

// ---------------------------------------------------------------------------
// Worker thread
// ---------------------------------------------------------------------------

/// Commands sent from the Tauri hooks to the worker.
enum Cmd {
    /// Enable presence for this client id and show `activity` (None clears).
    Apply {
        client_id: String,
        activity: Option<Value>,
    },
    /// Toggle off: clear the presence and close the pipe.
    Disable,
}

/// What the worker learned from reading the pipe.
enum Poll {
    /// No complete frame available right now.
    Idle,
    /// The pipe is gone (closed by Discord, broken, or invalid frame).
    Closed,
}

/// One open Discord IPC connection.
struct Connection {
    file: std::fs::File,
}

impl Connection {
    /// Tries `discord-ipc-0` .. `discord-ipc-9` and performs the handshake on
    /// the first pipe that accepts a write.
    fn connect(client_id: &str) -> Option<Self> {
        for index in 0..PIPE_COUNT {
            let path = format!(r"\\.\pipe\discord-ipc-{index}");
            let file = match OpenOptions::new().read(true).write(true).open(&path) {
                Ok(file) => file,
                Err(_) => continue,
            };
            let mut conn = Self { file };
            if conn
                .write_frame(OP_HANDSHAKE, &handshake_payload(client_id))
                .is_ok()
            {
                return Some(conn);
            }
        }
        None
    }

    fn write_raw(&mut self, op: u32, payload: &[u8]) -> std::io::Result<()> {
        let mut frame = Vec::with_capacity(8 + payload.len());
        frame.extend_from_slice(&op.to_le_bytes());
        frame.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        frame.extend_from_slice(payload);
        self.file.write_all(&frame)?;
        self.file.flush()
    }

    fn write_frame(&mut self, op: u32, payload: &Value) -> std::io::Result<()> {
        let body = serde_json::to_vec(payload).map_err(std::io::Error::other)?;
        self.write_raw(op, &body)
    }

    /// Drains complete frames that Discord already sent. Answers pings so the
    /// connection stays healthy, and reports closure so the worker reconnects.
    fn poll(&mut self) -> Poll {
        loop {
            let mut header = [0u8; 8];
            let mut read: u32 = 0;
            let mut available: u32 = 0;
            // Peek first: never consume a header unless the whole frame is here,
            // otherwise read_exact could block the worker.
            let ok = unsafe {
                PeekNamedPipe(
                    self.file.as_raw_handle(),
                    header.as_mut_ptr().cast(),
                    header.len() as u32,
                    &mut read,
                    &mut available,
                    std::ptr::null_mut(),
                )
            };
            if ok == 0 {
                return Poll::Closed;
            }
            if read < header.len() as u32 {
                return Poll::Idle;
            }
            let op = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
            let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
            if len > MAX_INCOMING_FRAME {
                return Poll::Closed;
            }
            if (available as usize) < 8 + len {
                return Poll::Idle;
            }
            if self.file.read_exact(&mut header).is_err() {
                return Poll::Closed;
            }
            let mut payload = vec![0u8; len];
            if len > 0 && self.file.read_exact(&mut payload).is_err() {
                return Poll::Closed;
            }
            match op {
                OP_PING => {
                    if self.write_raw(OP_PONG, &payload).is_err() {
                        return Poll::Closed;
                    }
                }
                OP_CLOSE => return Poll::Closed,
                _ => {}
            }
        }
    }
}

struct Worker {
    client_id: String,
    enabled: bool,
    /// Activity that should be shown; None means "clear".
    desired: Option<Value>,
    /// Last value successfully written; None means "not known to Discord".
    sent: Option<Option<Value>>,
    conn: Option<Connection>,
    backoff: Duration,
    retry_at: Instant,
}

impl Worker {
    fn new() -> Self {
        Self {
            client_id: String::new(),
            enabled: false,
            desired: None,
            sent: None,
            conn: None,
            backoff: INITIAL_BACKOFF,
            retry_at: Instant::now(),
        }
    }

    fn run(mut self, rx: Receiver<Cmd>) {
        loop {
            match rx.recv_timeout(self.timeout()) {
                Ok(cmd) => self.handle(cmd),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => {
                    // The app is going away: best-effort clear so Discord does
                    // not keep showing a stale track.
                    self.clear_and_close();
                    return;
                }
            }
            self.service();
        }
    }

    fn timeout(&self) -> Duration {
        if !self.enabled {
            return IDLE_POLL;
        }
        if self.conn.is_some() {
            return CONNECTED_POLL;
        }
        if self.desired.is_some() && self.needs_send() {
            let now = Instant::now();
            if self.retry_at > now {
                self.retry_at - now
            } else {
                Duration::from_millis(10)
            }
        } else {
            IDLE_POLL
        }
    }

    fn needs_send(&self) -> bool {
        self.sent.as_ref() != Some(&self.desired)
    }

    fn handle(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::Apply {
                client_id,
                activity,
            } => {
                let id_changed = client_id != self.client_id;
                let was_enabled = self.enabled;
                self.client_id = client_id;
                self.enabled = true;
                self.desired = activity;
                if id_changed || !was_enabled {
                    // A new handshake is required; closing the old pipe also
                    // clears the presence registered under the previous id.
                    self.conn = None;
                    self.sent = None;
                    self.backoff = INITIAL_BACKOFF;
                    self.retry_at = Instant::now();
                }
            }
            Cmd::Disable => {
                self.clear_and_close();
                self.enabled = false;
                self.desired = None;
                self.sent = None;
            }
        }
    }

    fn service(&mut self) {
        if !self.enabled {
            return;
        }
        let closed = match self.conn.as_mut() {
            Some(conn) => matches!(conn.poll(), Poll::Closed),
            None => false,
        };
        if closed {
            self.conn = None;
            self.sent = None;
            self.schedule_retry();
        }
        if self.conn.is_none()
            && self.desired.is_some()
            && self.needs_send()
            && Instant::now() >= self.retry_at
        {
            match Connection::connect(&self.client_id) {
                Some(conn) => {
                    self.conn = Some(conn);
                    self.sent = None;
                    self.backoff = INITIAL_BACKOFF;
                }
                None => self.schedule_retry(),
            }
        }
        if self.conn.is_some() && self.needs_send() {
            let payload = set_activity_payload(std::process::id(), &nonce(), self.desired.as_ref());
            let result = self
                .conn
                .as_mut()
                .map(|conn| conn.write_frame(OP_FRAME, &payload));
            match result {
                Some(Ok(())) => {
                    self.sent = Some(self.desired.clone());
                    self.backoff = INITIAL_BACKOFF;
                }
                _ => {
                    self.conn = None;
                    self.sent = None;
                    self.schedule_retry();
                }
            }
        }
    }

    fn schedule_retry(&mut self) {
        self.retry_at = Instant::now() + self.backoff;
        self.backoff = (self.backoff * 2).min(MAX_BACKOFF);
    }

    /// Best-effort clear on the current connection, then drop it.
    fn clear_and_close(&mut self) {
        if self.conn.is_some() {
            let payload = set_activity_payload(std::process::id(), &nonce(), None);
            if let Some(conn) = self.conn.as_mut() {
                let _ = conn.write_frame(OP_FRAME, &payload);
            }
        }
        self.conn = None;
    }
}

// ---------------------------------------------------------------------------
// Hook-side state and entry points
// ---------------------------------------------------------------------------

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

static WORKER: Mutex<Option<Sender<Cmd>>> = Mutex::new(None);

struct HookState {
    track_key: String,
    playing: bool,
    position: f64,
    sent_at: Instant,
}

static HOOK_STATE: Mutex<Option<HookState>> = Mutex::new(None);

fn enabled(s: &Settings) -> bool {
    s.on("discord_rich_presence") && !s.discord_client_id.trim().is_empty()
}

/// Starts the worker lazily and forwards an activity update to it.
fn apply(s: &Settings, np: &NowPlaying) {
    let client_id = s.discord_client_id.trim().to_string();
    if client_id.is_empty() {
        disable();
        return;
    }
    let activity = build_activity(np, unix_now());
    let mut worker = lock(&WORKER);
    if worker.is_none() {
        match spawn_worker() {
            Some(tx) => *worker = Some(tx),
            None => return,
        }
    }
    if let Some(tx) = worker.as_ref() {
        let _ = tx.send(Cmd::Apply {
            client_id,
            activity,
        });
    }
}

/// Asks the worker to clear the presence and go idle.
fn disable() {
    if let Some(tx) = lock(&WORKER).as_ref() {
        let _ = tx.send(Cmd::Disable);
    }
    *lock(&HOOK_STATE) = None;
}

fn spawn_worker() -> Option<Sender<Cmd>> {
    let (tx, rx) = mpsc::channel();
    std::thread::Builder::new()
        .name("discord-rpc".into())
        .spawn(move || Worker::new().run(rx))
        .ok()?;
    Some(tx)
}

fn track_key(np: &NowPlaying) -> String {
    if !np.track_id.is_empty() {
        np.track_id.clone()
    } else {
        format!("{}\u{1f}{}", np.title, np.artist)
    }
}

fn remember(np: &NowPlaying) {
    *lock(&HOOK_STATE) = Some(HookState {
        track_key: track_key(np),
        playing: np.playing,
        position: np.position,
        sent_at: Instant::now(),
    });
}

/// True when a progress tick carries new information worth sending: a new
/// track, a play/pause flip, a seek, or a long-running refresh.
fn should_refresh(np: &NowPlaying) -> bool {
    let guard = lock(&HOOK_STATE);
    let Some(prev) = guard.as_ref() else {
        return true;
    };
    if prev.track_key != track_key(np) || prev.playing != np.playing {
        return true;
    }
    let elapsed = prev.sent_at.elapsed().as_secs_f64();
    let expected = if prev.playing {
        prev.position + elapsed
    } else {
        prev.position
    };
    if (np.position - expected).abs() > SEEK_TOLERANCE_SECS {
        return true;
    }
    prev.playing && elapsed > REFRESH_AFTER_SECS
}

// ---------------------------------------------------------------------------
// Plugin hooks (signatures fixed by the registry)
// ---------------------------------------------------------------------------

pub fn on_startup(_app: &tauri::AppHandle, s: &Settings) {
    if enabled(s) {
        apply(s, &NowPlaying::default());
    }
}

pub fn on_settings_changed(_app: &tauri::AppHandle, old: &Settings, new: &Settings, np: &NowPlaying) {
    let was = enabled(old);
    let is = enabled(new);
    if !is {
        if was {
            disable();
        }
        return;
    }
    if !was || old.discord_client_id.trim() != new.discord_client_id.trim() {
        apply(new, np);
        remember(np);
    }
}

pub fn on_now_playing(_app: &tauri::AppHandle, s: &Settings, np: &NowPlaying, _is_new: bool) {
    if !enabled(s) {
        return;
    }
    apply(s, np);
    remember(np);
}

pub fn on_tick(_app: &tauri::AppHandle, s: &Settings, np: &NowPlaying) {
    if !enabled(s) || !should_refresh(np) {
        return;
    }
    apply(s, np);
    remember(np);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------


}
#[cfg(windows)]
pub use win::{on_startup,on_settings_changed,on_now_playing,on_tick};

#[cfg(not(windows))]
pub fn on_startup(_app: &tauri::AppHandle, _s: &Settings) {}

#[cfg(not(windows))]
pub fn on_settings_changed(_app: &tauri::AppHandle, _old: &Settings, _new: &Settings, _np: &NowPlaying) {}

#[cfg(not(windows))]
pub fn on_now_playing(_app: &tauri::AppHandle, _s: &Settings, _np: &NowPlaying, _is_new: bool) {}

#[cfg(not(windows))]
pub fn on_tick(_app: &tauri::AppHandle, _s: &Settings, _np: &NowPlaying) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_header_is_little_endian_and_length_matches_body() {
        let payload = json!({ "cmd": "SET_ACTIVITY", "nonce": "é" });
        let frame = encode_frame(OP_FRAME, &payload);
        assert_eq!(&frame[0..4], &OP_FRAME.to_le_bytes());
        let len = u32::from_le_bytes([frame[4], frame[5], frame[6], frame[7]]) as usize;
        assert_eq!(len, frame.len() - 8);
        let decoded: Value = serde_json::from_slice(&frame[8..]).expect("payload is JSON");
        assert_eq!(decoded, payload);
    }

    #[test]
    fn truncation_respects_char_limit_and_marks_cut() {
        let long = "a".repeat(200);
        let out = truncate_field(&long, MAX_FIELD);
        assert_eq!(out.chars().count(), MAX_FIELD);
        assert!(out.ends_with('…'));

        let multibyte = "é".repeat(300);
        let out = truncate_field(&multibyte, MAX_FIELD);
        assert_eq!(out.chars().count(), MAX_FIELD);

        assert_eq!(truncate_field("short", MAX_FIELD), "short");
        assert_eq!(truncate_field("  padded  ", MAX_FIELD), "padded");
        assert_eq!(truncate_field("", MAX_FIELD), "");
        assert_eq!(truncate_field("abc", 0), "");
    }

    #[test]
    fn only_http_urls_become_buttons() {
        assert_eq!(http_url("https://tidal.com/track/1"), Some("https://tidal.com/track/1".into()));
        assert_eq!(http_url("HTTP://example.com"), Some("HTTP://example.com".into()));
        assert_eq!(http_url("javascript:alert(1)"), None);
        assert_eq!(http_url("tidal://track/1"), None);
        assert_eq!(http_url(""), None);
        assert_eq!(http_url(&format!("https://x/{}", "a".repeat(MAX_URL))), None);
    }

    fn playing_track() -> NowPlaying {
        NowPlaying {
            title: "Song".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            quality: "FLAC".into(),
            duration: 240.0,
            position: 60.0,
            playing: true,
            track_url: "https://tidal.com/track/1".into(),
            ..Default::default()
        }
    }

    #[test]
    fn playing_activity_has_timestamps_and_button() {
        let activity = build_activity(&playing_track(), 1_700_000_000).expect("activity");
        assert_eq!(activity["details"], "Song");
        assert_eq!(activity["state"], "Artist");
        assert_eq!(activity["assets"]["large_text"], "FLAC");
        assert_eq!(activity["timestamps"]["start"], 1_699_999_940i64);
        assert_eq!(activity["timestamps"]["end"], 1_700_000_180i64);
        assert_eq!(activity["buttons"][0]["url"], "https://tidal.com/track/1");
    }

    #[test]
    fn paused_activity_keeps_text_without_timestamps() {
        let mut np = playing_track();
        np.playing = false;
        let activity = build_activity(&np, 1_700_000_000).expect("activity");
        assert_eq!(activity["details"], "Song");
        assert!(activity.get("timestamps").is_none());
        assert!(activity.get("buttons").is_some());
    }

    #[test]
    fn stopped_track_clears() {
        assert!(build_activity(&NowPlaying::default(), 1_700_000_000).is_none());
        let mut np = playing_track();
        np.title = "   ".into();
        assert!(build_activity(&np, 1_700_000_000).is_none());
    }

    #[test]
    fn large_text_falls_back_to_album() {
        let mut np = playing_track();
        np.quality.clear();
        let activity = build_activity(&np, 0).expect("activity");
        assert_eq!(activity["assets"]["large_text"], "Album");

        np.quality.clear();
        np.album.clear();
        let activity = build_activity(&np, 0).expect("activity");
        assert!(activity.get("assets").is_none());
    }

    #[test]
    fn non_web_track_url_is_not_a_button() {
        let mut np = playing_track();
        np.track_url = "tidal://track/1".into();
        let activity = build_activity(&np, 0).expect("activity");
        assert!(activity.get("buttons").is_none());
    }

    #[test]
    fn unknown_duration_omits_timestamps() {
        let mut np = playing_track();
        np.duration = 0.0;
        let activity = build_activity(&np, 1_700_000_000).expect("activity");
        assert!(activity.get("timestamps").is_none());
    }

    #[test]
    fn set_activity_payload_shape() {
        let activity = json!({ "details": "Song" });
        let payload = set_activity_payload(42, "nonce-1", Some(&activity));
        assert_eq!(payload["cmd"], "SET_ACTIVITY");
        assert_eq!(payload["args"]["pid"], 42);
        assert_eq!(payload["args"]["activity"]["details"], "Song");
        assert_eq!(payload["nonce"], "nonce-1");

        let cleared = set_activity_payload(42, "nonce-2", None);
        assert!(cleared["args"]["activity"].is_null());
    }

    #[test]
    fn handshake_announces_protocol_version() {
        let payload = handshake_payload("1234567890");
        assert_eq!(payload["v"], 1);
        assert_eq!(payload["client_id"], "1234567890");
    }
}
