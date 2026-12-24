use crate::secret;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use std::collections::BTreeMap;
use std::path::PathBuf;
use zeroize::Zeroize;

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

/// Sensitive fields persisted separately in `secrets.bin` (DPAPI protected).
///
/// `Settings` keeps the same public fields in memory so plugins can use them,
/// but `settings.json` is always written with these fields blank.
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Secrets {
    #[serde(default)]
    pub api_token: String,
    #[serde(default)]
    pub lastfm_api_secret: String,
    #[serde(default)]
    pub lastfm_session_key: String,
    #[serde(default)]
    pub listenbrainz_token: String,
}

impl Secrets {
    fn from_settings(settings: &Settings) -> Self {
        Self {
            api_token: settings.api_token.clone(),
            lastfm_api_secret: settings.lastfm_api_secret.clone(),
            lastfm_session_key: settings.lastfm_session_key.clone(),
            listenbrainz_token: settings.listenbrainz_token.clone(),
        }
    }

    pub fn apply_to(&self, settings: &mut Settings) {
        settings.api_token = self.api_token.clone();
        settings.lastfm_api_secret = self.lastfm_api_secret.clone();
        settings.lastfm_session_key = self.lastfm_session_key.clone();
        settings.listenbrainz_token = self.listenbrainz_token.clone();
    }

    fn is_empty(&self) -> bool {
        self.api_token.is_empty()
            && self.lastfm_api_secret.is_empty()
            && self.lastfm_session_key.is_empty()
            && self.listenbrainz_token.is_empty()
    }

    /// Fill fields that are empty in `self` from `other`. Returns whether
    /// anything was filled.
    fn fill_empty_from(&mut self, other: &Secrets) -> bool {
        let mut filled = false;
        macro_rules! fill {
            ($field:ident) => {
                if self.$field.is_empty() && !other.$field.is_empty() {
                    self.$field = other.$field.clone();
                    filled = true;
                }
            };
        }
        fill!(api_token);
        fill!(lastfm_api_secret);
        fill!(lastfm_session_key);
        fill!(listenbrainz_token);
        filled
    }
}

impl std::fmt::Debug for Secrets {
    /// Redacted: only presence is shown, never values.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Secrets")
            .field("api_token", &!self.api_token.is_empty())
            .field("lastfm_api_secret", &!self.lastfm_api_secret.is_empty())
            .field("lastfm_session_key", &!self.lastfm_session_key.is_empty())
            .field("listenbrainz_token", &!self.listenbrainz_token.is_empty())
            .finish()
    }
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

/// Only #RGB / #RRGGBB hex colours are accepted; prevents CSS injection via
/// the accent setting (which is substituted into generated stylesheets).
pub fn valid_accent(value: &str) -> bool {
    let hex = value.strip_prefix('#').unwrap_or(value);
    (hex.len() == 3 || hex.len() == 6) && hex.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Settings {
    /// Fill empty secret fields from `other` so importing a redacted export
    /// cannot blank credentials that are already stored.
    pub fn preserve_secrets_from(&mut self, other: &Self) {
        macro_rules! keep {
            ($($field:ident),* $(,)?) => {
                $(if self.$field.is_empty() { self.$field = other.$field.clone(); })*
            };
        }
        keep!(api_token, lastfm_api_secret, lastfm_session_key, listenbrainz_token);
    }

    pub fn on(&self, key: &str) -> bool {
        self.toggles.get(key).copied().unwrap_or(false)
    }

    pub fn path(app: &tauri::AppHandle) -> PathBuf {
        app.path()
            .app_data_dir()
            .expect("app data dir")
            .join("settings.json")
    }

    /// DPAPI-protected file holding the sensitive fields.
    pub fn secrets_path(app: &tauri::AppHandle) -> PathBuf {
        app.path()
            .app_data_dir()
            .expect("app data dir")
            .join("secrets.bin")
    }

    /// Load settings from disk. Sensitive fields are read from `secrets.bin`;
    /// legacy plaintext values still present in `settings.json` are migrated
    /// there and then blanked on disk.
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

        let secrets_path = Self::secrets_path(app);
        // Missing or unreadable secrets file: start empty and let legacy
        // plaintext (if any) fill it.
        let mut secrets = secret::read_private::<Secrets>(&secrets_path).unwrap_or_default();
        let legacy = Secrets::from_settings(&s);
        let migrated = secrets.fill_empty_from(&legacy);
        secrets.apply_to(&mut s);

        // Rewrite both files when plaintext secrets were found on disk: this
        // stores them protected and clears settings.json.
        if migrated || !legacy.is_empty() {
            s.save(app);
        }
        s
    }

    pub fn save(&self, app: &tauri::AppHandle) {
        let path = Self::path(app);
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }

        // Secrets go to their own DPAPI file. Empty fields mean "unchanged" so
        // importing a redacted settings export cannot wipe stored credentials;
        // a non-empty value replaces the stored one.
        let secrets_path = Self::secrets_path(app);
        let mut secrets = Secrets::from_settings(self);
        if let Ok(stored) = secret::read_private::<Secrets>(&secrets_path) {
            secrets.fill_empty_from(&stored);
        }
        if let Err(err) = secret::write_private(&secrets_path, &secrets) {
            eprintln!("rustidal: could not write secrets file: {err}");
        }

        // settings.json never contains secret values.
        let mut disk = self.clone();
        disk.clear_secrets();
        if let Ok(txt) = serde_json::to_string_pretty(&disk) {
            let _ = std::fs::write(path, txt);
        }
    }

    /// Explicitly set or clear one secret in the DPAPI file and return the
    /// resulting secret set so the in-memory runtime stays in sync with disk.
    pub fn set_secret(app: &tauri::AppHandle, field: &str, value: String) -> Result<Secrets, String> {
        let path = Self::secrets_path(app);
        let mut secrets = secret::read_private::<Secrets>(&path).unwrap_or_default();
        match field {
            "api_token" => secrets.api_token = value,
            "lastfm_api_secret" => secrets.lastfm_api_secret = value,
            "lastfm_session_key" => secrets.lastfm_session_key = value,
            "listenbrainz_token" => secrets.listenbrainz_token = value,
            _ => return Err(format!("unknown secret field: {field}")),
        }
        secret::write_private(&path, &secrets).map_err(|e| e.to_string())?;
        Ok(secrets)
    }

    /// Generate a non-empty local API token if none is configured yet.
    pub fn ensure_api_token(&mut self, app: &tauri::AppHandle) -> Result<(), String> {
        if !self.api_token.is_empty() {
            return Ok(());
        }
        use std::hash::Hasher;
        use std::time::{SystemTime, UNIX_EPOCH};
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let mut h = std::collections::hash_map::DefaultHasher::new();
        h.write_u128(nanos);
        h.write_u32(std::process::id());
        let a = h.finish();
        h.write_u64(a ^ 0x9e37_79b9_7f4a_7c15);
        let b = h.finish();
        let token = format!("{a:016x}{b:016x}");
        let secrets = Self::set_secret(app, "api_token", token.clone())?;
        secrets.apply_to(self);
        Ok(())
    }

    /// Clone with every sensitive field blanked, safe for IPC and export.
    pub fn redacted(&self) -> Self {
        let mut s = self.clone();
        s.clear_secrets();
        s
    }

    /// Presence of each secret (never the value), e.g. for UI hints.
    pub fn secret_flags(&self) -> serde_json::Value {
        serde_json::json!({
            "api_token": !self.api_token.is_empty(),
            "lastfm_api_secret": !self.lastfm_api_secret.is_empty(),
            "lastfm_session_key": !self.lastfm_session_key.is_empty(),
            "listenbrainz_token": !self.listenbrainz_token.is_empty(),
        })
    }

    fn clear_secrets(&mut self) {
        self.api_token.zeroize();
        self.lastfm_api_secret.zeroize();
        self.lastfm_session_key.zeroize();
        self.listenbrainz_token.zeroize();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_secrets() -> Settings {
        let mut s = Settings::default();
        s.api_token = "s3kr3t-api".into();
        s.lastfm_api_secret = "s3kr3t-lfm-secret".into();
        s.lastfm_session_key = "s3kr3t-lfm-session".into();
        s.listenbrainz_token = "s3kr3t-lb".into();
        s.lastfm_api_key = "public-key".into();
        s
    }

    #[test]
    #[test]
    fn accent_validation_rejects_css_injection() {
        assert!(valid_accent("#5CE1E6"));
        assert!(valid_accent("#fff"));
        assert!(!valid_accent("red"));
        assert!(!valid_accent("#5CE1E6; } body { display: none; } /*"));
        assert!(!valid_accent("#12345"));
    }

    fn redacted_blanks_only_secrets() {
        let s = with_secrets();
        let r = s.redacted();
        assert!(r.api_token.is_empty());
        assert!(r.lastfm_api_secret.is_empty());
        assert!(r.lastfm_session_key.is_empty());
        assert!(r.listenbrainz_token.is_empty());
        assert_eq!(r.lastfm_api_key, "public-key");
        // The original is untouched.
        assert_eq!(s.api_token, "s3kr3t-api");
        assert_eq!(s.listenbrainz_token, "s3kr3t-lb");
    }

    #[test]
    fn secret_flags_report_presence_only() {
        let s = with_secrets();
        let flags = s.secret_flags();
        assert_eq!(flags["api_token"], true);
        assert_eq!(flags["lastfm_api_secret"], true);
        assert_eq!(flags["lastfm_session_key"], true);
        assert_eq!(flags["listenbrainz_token"], true);
        assert_eq!(Settings::default().secret_flags()["api_token"], false);

        let rendered = flags.to_string();
        assert!(!rendered.contains("s3kr3t"), "secret value leaked into flags: {rendered}");
    }

    #[test]
    fn fill_empty_from_keeps_existing_values() {
        let mut stored = Secrets { api_token: "stored".into(), ..Default::default() };
        let legacy = Secrets {
            api_token: "legacy".into(),
            lastfm_session_key: "legacy-session".into(),
            ..Default::default()
        };
        assert!(stored.fill_empty_from(&legacy));
        assert_eq!(stored.api_token, "stored");
        assert_eq!(stored.lastfm_session_key, "legacy-session");
        assert!(!stored.fill_empty_from(&legacy));
    }
}
