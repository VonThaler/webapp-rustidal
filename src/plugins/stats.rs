//! Listening stats and recap (Rust-owned).
//!
//! Accumulates real playback time from TIDAL's progress bar, ignoring seeks and
//! pauses, writes completed plays to `stats.jsonl`, and aggregates top
//! artists/albums for the recap. No credentials or track streams are touched.

use crate::settings::Settings;
use crate::state::{self, NowPlaying, Runtime, Shared, StatsEntry};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Manager};

#[derive(Default)]
struct Tracker {
    track_key: String,
    last_pos: f64,
    accumulated: f64,
    recorded: bool,
}

static TRACKER: Mutex<Tracker> = Mutex::new(Tracker {
    track_key: String::new(),
    last_pos: 0.0,
    accumulated: 0.0,
    recorded: false,
});

fn tracker() -> MutexGuard<'static, Tracker> {
    TRACKER.lock().unwrap_or_else(|e| e.into_inner())
}

fn key_of(np: &NowPlaying) -> String {
    if !np.track_id.is_empty() {
        format!("id:{}", np.track_id)
    } else {
        format!("{}|{}", np.artist, np.title)
    }
}

/// Count a play after roughly half a minute (or half of a short track),
/// deduped once per track; also finalized at track end.
fn threshold(np: &NowPlaying) -> f64 {
    if np.duration > 0.0 {
        (np.duration * 0.5).clamp(15.0, 30.0)
    } else {
        30.0
    }
}

fn record(app: &AppHandle, rt: &Shared, np: &NowPlaying, seconds: f64) -> bool {
    if seconds < 20.0 {
        return false;
    }
    let entry = StatsEntry {
        title: np.title.clone(),
        artist: np.artist.clone(),
        album: np.album.clone(),
        track_id: np.track_id.clone(),
        seconds: seconds.round() as u64,
        at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
    };
    state::append_stat(app, &mut state::lock(rt), entry);
    true
}

pub fn on_startup(_app: &AppHandle, _s: &Settings) {}

pub fn on_settings_changed(_app: &AppHandle, _old: &Settings, _new: &Settings, _np: &NowPlaying) {
    let mut t = tracker();
    t.track_key.clear();
    t.last_pos = 0.0;
    t.accumulated = 0.0;
    t.recorded = false;
}

pub fn on_now_playing(_app: &AppHandle, s: &Settings, np: &NowPlaying, _is_new_track: bool) {
    if !s.on("listening_stats") {
        return;
    }
    let mut t = tracker();
    let key = key_of(np);
    if key != t.track_key {
        t.track_key = key;
        t.last_pos = np.position;
        t.accumulated = 0.0;
        t.recorded = false;
    }
}

pub fn on_tick(app: &AppHandle, s: &Settings, np: &NowPlaying) {
    if !s.on("listening_stats") || !np.playing || np.title.is_empty() {
        return;
    }
    let rt = app.state::<Shared>();
    let mut t = tracker();
    let key = key_of(np);
    if key != t.track_key {
        t.track_key = key;
        t.last_pos = np.position;
        t.accumulated = 0.0;
        t.recorded = false;
        return;
    }
    let delta = np.position - t.last_pos;
    t.last_pos = np.position;
    // Ignore seeks backwards/forwards and pauses; accept only small real steps.
    if delta > 0.0 && delta < 10.0 {
        t.accumulated += delta;
    }
    if !t.recorded && t.accumulated >= threshold(np) {
        if record(app, &rt, np, t.accumulated) {
            t.recorded = true;
        }
    }
    // Also finalize a track that reached its end without hitting the threshold.
    if !t.recorded && np.duration > 0.0 && np.position >= np.duration - 2.0 {
        if record(app, &rt, np, t.accumulated) {
            t.recorded = true;
        }
    }
}

/// Aggregate top artists, albums and totals from the recorded plays.
pub fn recap(r: &Runtime, limit: usize) -> serde_json::Value {
    use std::collections::BTreeMap;
    #[derive(Default)]
    struct Agg {
        plays: u64,
        seconds: u64,
    }
    let mut artists: BTreeMap<String, Agg> = BTreeMap::new();
    let mut albums: BTreeMap<String, Agg> = BTreeMap::new();
    let mut total_seconds = 0u64;
    for e in &r.stats {
        total_seconds += e.seconds;
        if !e.artist.is_empty() {
            let a = artists.entry(e.artist.clone()).or_default();
            a.plays += 1;
            a.seconds += e.seconds;
        }
        if !e.album.is_empty() {
            let a = albums.entry(e.album.clone()).or_default();
            a.plays += 1;
            a.seconds += e.seconds;
        }
    }
    let top = |map: BTreeMap<String, Agg>| -> Vec<serde_json::Value> {
        let mut rows: Vec<_> = map.into_iter().collect();
        rows.sort_by(|a, b| b.1.plays.cmp(&a.1.plays).then(b.1.seconds.cmp(&a.1.seconds)));
        rows.into_iter()
            .take(limit)
            .map(|(name, a)| serde_json::json!({ "name": name, "plays": a.plays, "seconds": a.seconds }))
            .collect()
    };
    serde_json::json!({
        "plays": r.stats.len(),
        "seconds": total_seconds,
        "top_artists": top(artists),
        "top_albums": top(albums),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn threshold_is_half_or_four_minutes() {
        let mut np = NowPlaying::default();
        np.duration = 600.0;
        assert_eq!(threshold(&np), 30.0);
        np.duration = 40.0;
        assert_eq!(threshold(&np), 20.0);
        np.duration = 0.0;
        assert_eq!(threshold(&np), 30.0);
    }

    #[test]
    fn recap_aggregates_artists_and_albums() {
        let mut rt = Runtime::default();
        for (artist, album, secs) in [
            ("A", "X", 200),
            ("A", "X", 180),
            ("B", "Y", 240),
            ("", "", 100),
        ] {
            rt.stats.push(StatsEntry {
                title: "t".into(), artist: artist.into(), album: album.into(),
                track_id: String::new(), seconds: secs, at: 0,
            });
        }
        let v = recap(&rt, 5);
        assert_eq!(v["plays"], 4);
        assert_eq!(v["seconds"], 720);
        assert_eq!(v["top_artists"][0]["name"], "A");
        assert_eq!(v["top_artists"][0]["plays"], 2);
        assert_eq!(v["top_albums"][0]["name"], "X");
    }
}
