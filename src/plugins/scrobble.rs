//! Last.fm / ListenBrainz scrobbling (sector D).
//!
//! All network work happens on a single background worker thread fed by a
//! channel, so the UI thread only does state bookkeeping. Failed scrobbles are
//! persisted (track metadata only, never tokens) and retried after the next
//! successful submission or on startup. Tokens are read from settings at send
//! time and never logged.

use crate::http;
use crate::settings::Settings;
use crate::state::{NowPlaying, Shared};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

const LASTFM_URL: &str = "https://ws.audioscrobbler.com/2.0/";
const LISTENBRAINZ_URL: &str = "https://api.listenbrainz.org/1/submit-listens";
const QUEUE_FILE: &str = "scrobble-queue.json";
/// Oldest queued scrobbles are dropped beyond this many entries.
const QUEUE_LIMIT: usize = 500;
/// Queued scrobbles older than this are discarded instead of retried forever.
const QUEUE_MAX_AGE_SECS: u64 = 30 * 24 * 60 * 60;
const THRESHOLD_CAP_SECS: f64 = 240.0;
const THRESHOLD_FRACTION: f64 = 0.5;
const THRESHOLD_EPSILON: f64 = 0.001;
/// Position deltas above this are seeks, not listening, and are ignored.
const MAX_TICK_DELTA_SECS: f64 = 5.0;

fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Listen tracking (threshold + reset detection)
// ---------------------------------------------------------------------------

#[derive(Default)]
struct ListenState {
    key: String,
    duration: f64,
    last_position: f64,
    listened: f64,
    now_playing_sent: bool,
    scrobbled: bool,
    started_at: u64,
}

impl ListenState {
    fn new(key: String, np: &NowPlaying) -> Self {
        Self {
            key,
            duration: np.duration,
            last_position: np.position,
            started_at: unix_now(),
            ..Self::default()
        }
    }
}

fn listen_state() -> &'static Mutex<ListenState> {
    static STATE: OnceLock<Mutex<ListenState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(ListenState::default()))
}

fn lock_state() -> MutexGuard<'static, ListenState> {
    // A panic elsewhere must not disable scrobbling for the rest of the session.
    listen_state().lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn track_key(np: &NowPlaying) -> String {
    if !np.track_id.is_empty() {
        np.track_id.clone()
    } else {
        format!("{}\u{1f}{}\u{1f}{}", np.artist, np.title, np.album)
    }
}

/// Seconds of playback required before a scrobble: `min(240, 50% of duration)`.
/// Unknown durations fall back to the 240 s cap.
fn scrobble_threshold(duration_secs: f64) -> f64 {
    if duration_secs.is_finite() && duration_secs > 0.0 {
        (duration_secs * THRESHOLD_FRACTION).min(THRESHOLD_CAP_SECS)
    } else {
        THRESHOLD_CAP_SECS
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct TickResult {
    scrobbled: bool,
    /// The same track restarted from the beginning; counters were reset.
    restarted: bool,
}

/// Accounts one progress tick. Positions advance by small deltas while playing;
/// seeks (large or negative jumps) are ignored. Restarting a track from the top
/// resets the counters so a repeat listen can scrobble again.
fn advance(st: &mut ListenState, position: f64, duration: f64, playing: bool) -> TickResult {
    if duration.is_finite() && duration > 0.0 {
        st.duration = duration;
    }
    let mut result = TickResult::default();
    if playing && position.is_finite() && st.last_position.is_finite() {
        let delta = position - st.last_position;
        if delta < 0.0 && position < 1.0 && st.last_position > 10.0 {
            st.listened = 0.0;
            st.scrobbled = false;
            st.now_playing_sent = false;
            st.started_at = unix_now();
            result.restarted = true;
        } else if (0.0..=MAX_TICK_DELTA_SECS).contains(&delta) {
            st.listened += delta;
        }
    }
    if position.is_finite() {
        st.last_position = position;
    }
    if !st.scrobbled && st.listened + THRESHOLD_EPSILON >= scrobble_threshold(st.duration) {
        st.scrobbled = true;
        result.scrobbled = true;
    }
    result
}

// ---------------------------------------------------------------------------
// Track metadata shared by both services
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
struct ListenInfo {
    artist: String,
    title: String,
    album: String,
    duration: u64,
    /// Unix time the track started, used as the scrobble timestamp.
    listened_at: u64,
}

impl ListenInfo {
    fn from_now_playing(np: &NowPlaying, listened_at: u64) -> Self {
        Self {
            artist: np.artist.clone(),
            title: np.title.clone(),
            album: np.album.clone(),
            duration: if np.duration.is_finite() && np.duration > 0.0 {
                np.duration.round().min(u32::MAX as f64) as u64
            } else {
                0
            },
            listened_at,
        }
    }
}

// ---------------------------------------------------------------------------
// Last.fm
// ---------------------------------------------------------------------------

struct LastfmCreds {
    api_key: String,
    api_secret: String,
    session_key: String,
}

fn lastfm_creds(s: &Settings) -> Option<LastfmCreds> {
    let api_key = s.lastfm_api_key.trim();
    let api_secret = s.lastfm_api_secret.trim();
    let session_key = s.lastfm_session_key.trim();
    if api_key.is_empty() || api_secret.is_empty() || session_key.is_empty() {
        return None;
    }
    Some(LastfmCreds {
        api_key: api_key.to_string(),
        api_secret: api_secret.to_string(),
        session_key: session_key.to_string(),
    })
}

/// `md5(sorted "key=value" concatenation + secret)`, excluding `format` and
/// `api_sig` as required by Last.fm's signature scheme.
fn lastfm_canonical(params: &[(&str, String)], secret: &str) -> String {
    let mut sorted: Vec<(&str, &str)> = params
        .iter()
        .filter(|(key, _)| *key != "format" && *key != "api_sig")
        .map(|(key, value)| (*key, value.as_str()))
        .collect();
    sorted.sort_by(|a, b| a.0.cmp(b.0));
    let mut canonical = String::new();
    for (key, value) in sorted {
        canonical.push_str(key);
        canonical.push_str(value);
    }
    canonical.push_str(secret);
    canonical
}

fn lastfm_signature(params: &[(&str, String)], secret: &str) -> String {
    format!("{:x}", md5::compute(lastfm_canonical(params, secret).as_bytes()))
}

fn lastfm_response_ok(body: &str) -> bool {
    match serde_json::from_str::<serde_json::Value>(body) {
        Ok(value) => value.get("error").is_none(),
        Err(_) => false,
    }
}

fn lastfm_post(
    method: &str,
    creds: &LastfmCreds,
    info: &ListenInfo,
    timestamp: Option<u64>,
) -> Result<(), String> {
    let mut params: Vec<(&str, String)> = vec![
        ("method", method.to_string()),
        ("api_key", creds.api_key.clone()),
        ("sk", creds.session_key.clone()),
        ("artist", info.artist.clone()),
        ("track", info.title.clone()),
    ];
    if !info.album.is_empty() {
        params.push(("album", info.album.clone()));
    }
    if info.duration > 0 {
        params.push(("duration", info.duration.to_string()));
    }
    if let Some(timestamp) = timestamp {
        params.push(("timestamp", timestamp.to_string()));
    }
    let signature = lastfm_signature(&params, &creds.api_secret);
    params.push(("api_sig", signature));
    params.push(("format", "json".to_string()));

    let fields: Vec<(&str, &str)> = params.iter().map(|(key, value)| (*key, value.as_str())).collect();
    let (status, body) = http::post_form(LASTFM_URL, &[], &fields).map_err(|e| e.to_string())?;
    if status == 200 && lastfm_response_ok(&body) {
        Ok(())
    } else {
        Err(format!("last.fm HTTP {status}"))
    }
}

fn lastfm_now_playing(creds: &LastfmCreds, info: &ListenInfo) -> Result<(), String> {
    lastfm_post("track.updateNowPlaying", creds, info, None)
}

fn lastfm_scrobble(creds: &LastfmCreds, info: &ListenInfo) -> Result<(), String> {
    lastfm_post("track.scrobble", creds, info, Some(info.listened_at))
}

// ---------------------------------------------------------------------------
// ListenBrainz
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum ListenKind {
    PlayingNow,
    Single,
}

impl ListenKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::PlayingNow => "playing_now",
            Self::Single => "single",
        }
    }
}

fn listenbrainz_token(s: &Settings) -> Option<String> {
    let token = s.listenbrainz_token.trim();
    if token.is_empty() {
        None
    } else {
        Some(token.to_string())
    }
}

fn listenbrainz_payload(info: &ListenInfo, kind: ListenKind) -> serde_json::Value {
    serde_json::json!({
        "listen_type": kind.as_str(),
        "payload": [{
            "listened_at": info.listened_at,
            "track_metadata": {
                "artist_name": &info.artist,
                "track_name": &info.title,
                "release_name": &info.album,
            },
        }],
    })
}

fn listenbrainz_submit(token: &str, info: &ListenInfo, kind: ListenKind) -> Result<(), String> {
    let body = listenbrainz_payload(info, kind).to_string();
    let authorization = format!("Bearer {token}");
    let headers = [("Authorization", authorization.as_str())];
    let (status, _) = http::post_json(LISTENBRAINZ_URL, &headers, &body).map_err(|e| e.to_string())?;
    if (200..300).contains(&status) {
        Ok(())
    } else {
        Err(format!("listenbrainz HTTP {status}"))
    }
}

// ---------------------------------------------------------------------------
// Offline queue (metadata only; never credentials)
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
enum Service {
    #[serde(rename = "lastfm")]
    Lastfm,
    #[serde(rename = "listenbrainz")]
    ListenBrainz,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
struct QueuedScrobble {
    service: Service,
    artist: String,
    title: String,
    album: String,
    duration: u64,
    listened_at: u64,
}

impl QueuedScrobble {
    fn new(service: Service, info: &ListenInfo) -> Self {
        Self {
            service,
            artist: info.artist.clone(),
            title: info.title.clone(),
            album: info.album.clone(),
            duration: info.duration,
            listened_at: info.listened_at,
        }
    }

    fn info(&self) -> ListenInfo {
        ListenInfo {
            artist: self.artist.clone(),
            title: self.title.clone(),
            album: self.album.clone(),
            duration: self.duration,
            listened_at: self.listened_at,
        }
    }
}

fn queue_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join(QUEUE_FILE))
}

fn load_queue(path: &Path) -> Vec<QueuedScrobble> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_queue(path: &Path, queue: &[QueuedScrobble]) {
    if queue.is_empty() {
        let _ = std::fs::remove_file(path);
        return;
    }
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(queue) {
        let _ = std::fs::write(path, text);
    }
}

fn enqueue(app: &tauri::AppHandle, service: Service, info: &ListenInfo) {
    let Some(path) = queue_path(app) else { return };
    let mut queue = load_queue(&path);
    let item = QueuedScrobble::new(service, info);
    if queue.contains(&item) {
        return;
    }
    queue.push(item);
    if queue.len() > QUEUE_LIMIT {
        let excess = queue.len() - QUEUE_LIMIT;
        queue.drain(0..excess);
    }
    save_queue(&path, &queue);
}

/// Retries queued scrobbles for services that are enabled and configured.
/// Items for disabled/unconfigured services are kept for later.
fn flush_queue(app: &tauri::AppHandle, s: &Settings) {
    let Some(path) = queue_path(app) else { return };
    let queue = load_queue(&path);
    if queue.is_empty() {
        return;
    }
    let lastfm = lastfm_creds(s);
    let listenbrainz = listenbrainz_token(s);
    let now = unix_now();
    let mut remaining = Vec::with_capacity(queue.len());
    for item in queue {
        if now.saturating_sub(item.listened_at) > QUEUE_MAX_AGE_SECS {
            continue;
        }
        let info = item.info();
        let sent = match item.service {
            Service::Lastfm => match (&lastfm, s.on("scrobble_lastfm")) {
                (Some(creds), true) => lastfm_scrobble(creds, &info).is_ok(),
                _ => false,
            },
            Service::ListenBrainz => match (&listenbrainz, s.on("scrobble_listenbrainz")) {
                (Some(token), true) => listenbrainz_submit(token, &info, ListenKind::Single).is_ok(),
                _ => false,
            },
        };
        if !sent {
            remaining.push(item);
        }
    }
    save_queue(&path, &remaining);
}

// ---------------------------------------------------------------------------
// Background worker
// ---------------------------------------------------------------------------

enum Job {
    Flush,
    NowPlaying(ListenInfo),
    Scrobble(ListenInfo),
}

fn job_sender(app: &tauri::AppHandle) -> Sender<Job> {
    static TX: OnceLock<Sender<Job>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Job>();
        let app = app.clone();
        let _ = std::thread::Builder::new()
            .name("scrobble-net".into())
            .spawn(move || worker(app, rx));
        tx
    })
    .clone()
}

fn send(app: &tauri::AppHandle, job: Job) {
    // A closed channel only means the worker could not start; scrobbling
    // degrades quietly instead of blocking playback.
    let _ = job_sender(app).send(job);
}

fn snapshot_settings(app: &tauri::AppHandle) -> Settings {
    let shared = app.state::<Shared>();
    let guard = shared.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.settings.clone()
}

fn worker(app: tauri::AppHandle, rx: Receiver<Job>) {
    while let Ok(job) = rx.recv() {
        let settings = snapshot_settings(&app);
        match job {
            Job::Flush => flush_queue(&app, &settings),
            Job::NowPlaying(info) => {
                let mut delivered = false;
                if settings.on("scrobble_lastfm") {
                    if let Some(creds) = lastfm_creds(&settings) {
                        delivered |= lastfm_now_playing(&creds, &info).is_ok();
                    }
                }
                if settings.on("scrobble_listenbrainz") {
                    if let Some(token) = listenbrainz_token(&settings) {
                        delivered |= listenbrainz_submit(&token, &info, ListenKind::PlayingNow).is_ok();
                    }
                }
                if delivered {
                    flush_queue(&app, &settings);
                }
            }
            Job::Scrobble(info) => {
                let mut delivered = false;
                if settings.on("scrobble_lastfm") {
                    if let Some(creds) = lastfm_creds(&settings) {
                        if lastfm_scrobble(&creds, &info).is_ok() {
                            delivered = true;
                        } else {
                            enqueue(&app, Service::Lastfm, &info);
                        }
                    }
                }
                if settings.on("scrobble_listenbrainz") {
                    if let Some(token) = listenbrainz_token(&settings) {
                        if listenbrainz_submit(&token, &info, ListenKind::Single).is_ok() {
                            delivered = true;
                        } else {
                            enqueue(&app, Service::ListenBrainz, &info);
                        }
                    }
                }
                if delivered {
                    flush_queue(&app, &settings);
                }
            }
        }
    }
}

fn any_enabled(s: &Settings) -> bool {
    s.on("scrobble_lastfm") || s.on("scrobble_listenbrainz")
}

fn scrobbling_configured(s: &Settings) -> bool {
    lastfm_creds(s).is_some() || listenbrainz_token(s).is_some()
}

// ---------------------------------------------------------------------------
// Plugin hooks
// ---------------------------------------------------------------------------

pub fn on_startup(app: &tauri::AppHandle, s: &Settings) {
    if scrobbling_configured(s) {
        send(app, Job::Flush);
    }
}

pub fn on_settings_changed(app: &tauri::AppHandle, old: &Settings, new: &Settings, _np: &NowPlaying) {
    let creds_changed = old.lastfm_api_key != new.lastfm_api_key
        || old.lastfm_api_secret != new.lastfm_api_secret
        || old.lastfm_session_key != new.lastfm_session_key
        || old.listenbrainz_token != new.listenbrainz_token;
    let newly_enabled = (!old.on("scrobble_lastfm") && new.on("scrobble_lastfm"))
        || (!old.on("scrobble_listenbrainz") && new.on("scrobble_listenbrainz"));
    if creds_changed || newly_enabled {
        send(app, Job::Flush);
    }
}

pub fn on_now_playing(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying, _is_new: bool) {
    if np.artist.is_empty() || np.title.is_empty() {
        return;
    }
    let mut st = lock_state();
    let key = track_key(np);
    if st.key != key {
        *st = ListenState::new(key, np);
    } else if np.duration > 0.0 {
        st.duration = np.duration;
    }
    st.last_position = np.position;
    let announce = np.playing && !st.now_playing_sent && any_enabled(s);
    if announce {
        st.now_playing_sent = true;
    }
    let info = ListenInfo::from_now_playing(np, st.started_at);
    drop(st);
    if announce {
        send(app, Job::NowPlaying(info));
    }
}

pub fn on_tick(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying) {
    if np.artist.is_empty() || np.title.is_empty() {
        return;
    }
    let mut st = lock_state();
    let key = track_key(np);
    if st.key != key {
        *st = ListenState::new(key, np);
    }
    let result = advance(&mut st, np.position, np.duration, np.playing);
    let info = ListenInfo::from_now_playing(np, st.started_at);
    drop(st);
    if result.restarted && np.playing && any_enabled(s) {
        send(app, Job::NowPlaying(info.clone()));
    }
    if result.scrobbled && any_enabled(s) {
        send(app, Job::Scrobble(info));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info() -> ListenInfo {
        ListenInfo {
            artist: "Artist".into(),
            title: "Title".into(),
            album: "Album".into(),
            duration: 200,
            listened_at: 1_700_000_000,
        }
    }

    #[test]
    fn lastfm_signature_matches_hand_computed_vector() {
        let params = vec![
            ("track", "Yesterday".to_string()),
            ("api_key", "abc123".to_string()),
            ("method", "track.scrobble".to_string()),
            ("sk", "xyz".to_string()),
            ("artist", "Beatles".to_string()),
            ("timestamp", "1700000000".to_string()),
            ("album", "Help!".to_string()),
        ];
        // Independently computed: parameters sorted by key, concatenated, then
        // the secret appended. `format`/`api_sig` are excluded from signing.
        assert_eq!(
            lastfm_canonical(&params, "s3cr3t"),
            "albumHelp!api_keyabc123artistBeatlesmethodtrack.scrobbleskxyztimestamp1700000000trackYesterdays3cr3t"
        );
        assert_eq!(lastfm_signature(&params, "s3cr3t"), "d60d35b8b440c0f5929ab78999122a92");
    }

    #[test]
    fn lastfm_signature_ignores_format_and_api_sig() {
        let base = vec![("method", "track.scrobble".to_string()), ("artist", "A".to_string())];
        let mut extended = base.clone();
        extended.push(("format", "json".to_string()));
        extended.push(("api_sig", "deadbeef".to_string()));
        assert_eq!(lastfm_signature(&base, "secret"), lastfm_signature(&extended, "secret"));
    }

    #[test]
    fn lastfm_response_error_detection() {
        assert!(lastfm_response_ok(r##"{"nowplaying":{"artist":{"#text":"A"}}}"##));
        assert!(lastfm_response_ok(r#"{"scrobbles":{"@attr":{"accepted":1,"ignored":0}}}"#));
        assert!(!lastfm_response_ok(r#"{"error":9,"message":"Invalid session key"}"#));
        assert!(!lastfm_response_ok("not json"));
    }

    #[test]
    fn threshold_is_min_of_240s_and_half_duration() {
        assert_eq!(scrobble_threshold(0.0), 240.0);
        assert_eq!(scrobble_threshold(f64::NAN), 240.0);
        assert_eq!(scrobble_threshold(100.0), 50.0);
        assert_eq!(scrobble_threshold(300.0), 150.0);
        assert_eq!(scrobble_threshold(480.0), 240.0);
        assert_eq!(scrobble_threshold(600.0), 240.0);
    }

    #[test]
    fn advance_scrobbles_exactly_once_at_threshold() {
        let mut st = ListenState::default();
        let mut scrobbles = 0;
        for pos in 1..=80 {
            if advance(&mut st, pos as f64, 100.0, true).scrobbled {
                scrobbles += 1;
            }
        }
        // 50% of 100 s = 50 s.
        assert_eq!(scrobbles, 1);
        assert_eq!(st.listened, 80.0);
    }

    #[test]
    fn advance_ignores_seeks_and_pauses() {
        let mut st = ListenState::default();
        advance(&mut st, 0.0, 300.0, true);
        advance(&mut st, 200.0, 300.0, true); // forward seek
        assert_eq!(st.listened, 0.0);
        assert!(!st.scrobbled);
        advance(&mut st, 10.0, 300.0, false); // paused
        assert_eq!(st.listened, 0.0);
        advance(&mut st, 11.0, 300.0, true); // 1 s of real playback
        assert_eq!(st.listened, 1.0);
    }

    #[test]
    fn advance_resets_on_replay() {
        let mut st = ListenState::default();
        for pos in 1..=60 {
            advance(&mut st, pos as f64, 100.0, true);
        }
        assert!(st.scrobbled);
        let result = advance(&mut st, 0.0, 100.0, true);
        assert!(result.restarted);
        assert!(!st.scrobbled);
        assert_eq!(st.listened, 0.0);
    }

    #[test]
    fn listenbrainz_payload_shape() {
        let value = listenbrainz_payload(&info(), ListenKind::Single);
        assert_eq!(value["listen_type"], "single");
        assert_eq!(value["payload"][0]["listened_at"], 1_700_000_000u64);
        assert_eq!(value["payload"][0]["track_metadata"]["artist_name"], "Artist");
        assert_eq!(value["payload"][0]["track_metadata"]["track_name"], "Title");
        assert_eq!(value["payload"][0]["track_metadata"]["release_name"], "Album");
        assert_eq!(value["payload"].as_array().map(|a| a.len()), Some(1));

        let now = listenbrainz_payload(&info(), ListenKind::PlayingNow);
        assert_eq!(now["listen_type"], "playing_now");
    }

    #[test]
    fn queue_roundtrip() {
        let dir = std::env::temp_dir().join(format!("rustidal-scrobble-test-{}", std::process::id()));
        let path = dir.join(QUEUE_FILE);
        let items = vec![
            QueuedScrobble::new(Service::Lastfm, &info()),
            QueuedScrobble {
                service: Service::ListenBrainz,
                artist: "B".into(),
                title: "T2".into(),
                album: String::new(),
                duration: 0,
                listened_at: 42,
            },
        ];
        save_queue(&path, &items);
        assert_eq!(load_queue(&path), items);
        // The persisted form carries track metadata only, never credentials.
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"lastfm\"") && text.contains("\"listenbrainz\""));
        save_queue(&path, &[]);
        assert!(!path.exists());
        assert!(load_queue(&path).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
