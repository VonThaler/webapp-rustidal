use serde::{Deserialize, Serialize};
use tauri::Manager;
use std::collections::BTreeMap;
use std::path::PathBuf;

pub const TOGGLE_KEYS: &[&str] = &[
    "discord_rich_presence",
    "scrobble_lastfm",
    "scrobble_listenbrainz",
    "theme_override",
    "mini_player",
    "focus_mode",
    "compact_list",
    "immersive_lyrics",
    "vinyl_disc",
    "audio_visualiser",
    "equaliser",
    "ui_click_sounds",
    "global_hotkeys",
    "media_keys",
    "tray_icon",
    "sleep_timer",
    "scroll_volume",
    "listening_stats",
    "local_now_playing_api",
    "command_palette",
    "shortcut_editor",
    "theme_picker",
    "copy_actions",
    "quality_badge",
    "listening_recap",
    "auto_pause_tracks",
    "stream_overlay",
    "hide_clutter",
    "performance_mode",
];

#[derive(Serialize, Deserialize, Clone)]
pub struct Settings {
    pub toggles: BTreeMap<String, bool>,
    pub theme: String,
    pub accent: String,
    pub custom_css: String,
    pub sleep_minutes: u32,
    pub auto_pause_tracks: u32,
    pub api_port: u16,
    pub api_token: String,
    pub lastfm_api_key: String,
    pub lastfm_api_secret: String,
    pub lastfm_session_key: String,
    pub listenbrainz_token: String,
    pub discord_client_id: String,
    pub shortcut_bindings: BTreeMap<String, String>,
    pub hidden_sidebar_items: Vec<String>,
    pub hidden_home_sections: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        let mut toggles = BTreeMap::new();
        for key in TOGGLE_KEYS {
            toggles.insert((*key).to_string(), false);
        }
        let mut shortcut_bindings = BTreeMap::new();
        shortcut_bindings.insert("commandPalette".into(), "Ctrl+K".into());
        shortcut_bindings.insert("toggleSidebar".into(), "Ctrl+B".into());
        shortcut_bindings.insert("playPause".into(), "MediaPlayPause".into());
        shortcut_bindings.insert("nextTrack".into(), "MediaNextTrack".into());
        shortcut_bindings.insert("previousTrack".into(), "MediaPrevTrack".into());
        shortcut_bindings.insert("focusMode".into(), "Ctrl+Shift+F".into());
        shortcut_bindings.insert("miniPlayer".into(), "Ctrl+Shift+M".into());
        Self {
            toggles,
            theme: "default".into(),
            accent: "#5CE1E6".into(),
            custom_css: String::new(),
            sleep_minutes: 30,
            auto_pause_tracks: 5,
            api_port: 17823,
            api_token: String::new(),
            lastfm_api_key: String::new(),
            lastfm_api_secret: String::new(),
            lastfm_session_key: String::new(),
            listenbrainz_token: String::new(),
            discord_client_id: String::new(),
            shortcut_bindings,
            hidden_sidebar_items: Vec::new(),
            hidden_home_sections: Vec::new(),
        }
    }
}

impl Settings {
    pub fn on(&self, key: &str) -> bool {
        self.toggles.get(key).copied().unwrap_or(false)
    }

    pub fn path(app: &tauri::AppHandle) -> PathBuf {
        app.path()
            .app_data_dir()
            .expect("app data dir")
            .join("settings.json")
    }

    pub fn load(app: &tauri::AppHandle) -> Self {
        let path = Self::path(app);
        let mut s = std::fs::read_to_string(&path)
            .ok()
            .and_then(|txt| serde_json::from_str::<Self>(&txt).ok())
            .unwrap_or_default();
        // Ensure every known toggle exists and is off unless explicitly saved true.
        for key in TOGGLE_KEYS {
            s.toggles
                .entry((*key).to_string())
                .or_insert(false);
        }
        s
    }

    pub fn save(&self, app: &tauri::AppHandle) {
        let path = Self::path(app);
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(txt) = serde_json::to_string_pretty(self) {
            let _ = std::fs::write(path, txt);
        }
    }
}
