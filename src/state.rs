use crate::settings::Settings;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{Manager, AppHandle};

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
pub struct NowPlaying {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub art_url: String,
    pub track_url: String,
    pub track_id: String,
    pub duration: f64,
    pub position: f64,
    pub playing: bool,
    pub quality: String,
}

#[derive(Default)]
pub struct Runtime {
    pub settings: Settings,
    pub now_playing: NowPlaying,
    pub stats: Vec<StatsEntry>,
    pub scrobbled: String,
    pub counted_tracks: u32,
    pub last_track_id: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct StatsEntry {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub track_id: String,
    pub seconds: u64,
    pub at: u64,
}

pub type Shared = Arc<Mutex<Runtime>>;

/// Lock the runtime mutex, recovering instead of panicking if another thread
/// panicked while holding it (poisoned mutex). Command paths must not unwind
/// just because a previous command failed.
pub fn lock(rt: &Shared) -> MutexGuard<'_, Runtime> {
    rt.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub fn stats_path(app: &AppHandle) -> std::path::PathBuf {
    app.path()
        .app_data_dir()
        .expect("app data dir")
        .join("stats.jsonl")
}

pub fn load_stats(app: &AppHandle, rt: &mut Runtime) {
    if let Ok(txt) = std::fs::read_to_string(stats_path(app)) {
        for line in txt.lines().rev().take(5000) {
            if let Ok(e) = serde_json::from_str::<StatsEntry>(line) {
                rt.stats.push(e);
            }
        }
        rt.stats.reverse();
    }
}

pub fn append_stat(app: &AppHandle, rt: &mut Runtime, entry: StatsEntry) {
    rt.stats.push(entry.clone());
    if rt.stats.len() > 10000 {
        rt.stats.drain(0..1000);
    }
    if let Ok(line) = serde_json::to_string(&entry) {
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(stats_path(app))
        {
            use std::io::Write;
            let _ = writeln!(f, "{}", line);
        }
    }
}
