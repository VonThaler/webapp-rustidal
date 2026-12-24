//! Plugin registry and lifecycle fan-out.
//!
//! Every plugin has a settings toggle. Rust-backed plugins live in their own
//! module under this directory; DOM-only plugins are injected as JS files from
//! `inject/plugins/`. This module is the single integration point: [`plugin_js`]
//! resolves the optional JS layer, [`theme_css`] renders the active theme, and
//! the `on_*` hooks forward each lifecycle event to every plugin module.
//!
//! To add a plugin: add one [`PluginEntry`] row to [`REGISTRY`] and, for
//! Rust-backed plugins, a module line plus a hook call in each `on_*` function.

pub mod api;
pub mod discord;
pub mod scrobble;
pub mod stats;
pub mod system;

use crate::settings::Settings;
use crate::state::NowPlaying;

// Injected JS shared by several toggles, read once at compile time.
const VIEWS_JS: &str = include_str!("../../inject/plugins/views.js");
const VISUALISER_JS: &str = include_str!("../../inject/plugins/visualiser.js");
const UI_JS: &str = include_str!("../../inject/plugins/ui.js");
const MEDIA_KEYS_JS: &str = include_str!("../../inject/plugins/media_keys.js");

/// One registry row: a settings toggle and its optional injected JS layer.
struct PluginEntry {
    /// Toggle key in `Settings::toggles`.
    name: &'static str,
    /// Script evaluated in the page as `factory(RD, window, document)`, or
    /// `None` when the plugin is Rust-only or has no DOM layer.
    js: Option<&'static str>,
}

/// Registry table, grouped by backing module. Add rows here to wire a toggle.
const REGISTRY: &[PluginEntry] = &[
    // Rust-only plugins: lifecycle hooks live in their own module.
    PluginEntry { name: "discord_rich_presence", js: None },
    PluginEntry { name: "scrobble_lastfm", js: None },
    PluginEntry { name: "scrobble_listenbrainz", js: None },
    PluginEntry { name: "listening_stats", js: None },
    PluginEntry { name: "listening_recap", js: None },
    PluginEntry { name: "local_now_playing_api", js: None },
    PluginEntry { name: "stream_overlay", js: None },
    PluginEntry { name: "global_hotkeys", js: None },
    PluginEntry { name: "tray_icon", js: None },
    PluginEntry { name: "sleep_timer", js: None },
    PluginEntry { name: "auto_pause_tracks", js: None },
    // Injected DOM layers.
    PluginEntry { name: "audio_visualiser", js: Some(VISUALISER_JS) },
    PluginEntry { name: "equaliser", js: Some(VISUALISER_JS) },
    PluginEntry { name: "mini_player", js: Some(VIEWS_JS) },
    PluginEntry { name: "focus_mode", js: Some(VIEWS_JS) },
    PluginEntry { name: "compact_list", js: Some(VIEWS_JS) },
    PluginEntry { name: "immersive_lyrics", js: Some(VIEWS_JS) },
    PluginEntry { name: "vinyl_disc", js: Some(VIEWS_JS) },
    PluginEntry { name: "command_palette", js: Some(UI_JS) },
    PluginEntry { name: "shortcut_editor", js: Some(UI_JS) },
    PluginEntry { name: "theme_picker", js: Some(UI_JS) },
    PluginEntry { name: "copy_actions", js: Some(UI_JS) },
    PluginEntry { name: "quality_badge", js: Some(UI_JS) },
    PluginEntry { name: "hide_clutter", js: Some(UI_JS) },
    PluginEntry { name: "ui_click_sounds", js: Some(UI_JS) },
    PluginEntry { name: "scroll_volume", js: Some(UI_JS) },
    PluginEntry { name: "media_keys", js: Some(MEDIA_KEYS_JS) },
];

/// Lazily fetched JS for an enabled toggle.
///
/// `None` means the plugin is Rust-only or unknown; the JS loader treats both
/// as loaded, so a toggle never retries a missing script on every sync.
pub fn plugin_js(name: &str) -> Option<&'static str> {
    REGISTRY
        .iter()
        .find(|entry| entry.name == name)
        .and_then(|entry| entry.js)
}

/// CSS for the active theme, or an empty string when no theme override is on.
pub fn theme_css(s: &Settings) -> String {
    if !s.on("theme_override") {
        return String::new();
    }
    match s.theme.as_str() {
        "oled" => include_str!("../../inject/themes/oled.css").to_string(),
        "mono" => include_str!("../../inject/themes/mono.css").to_string(),
        "cover" => include_str!("../../inject/themes/cover.css").to_string(),
        "transparent" => include_str!("../../inject/themes/transparent.css").to_string(),
        "transparent-accent" => {
            let base = include_str!("../../inject/themes/transparent-accent.css");
            base.replace("__ACCENT__", &s.accent)
        }
        "custom" => s.custom_css.clone(),
        _ => String::new(),
    }
}

/// Start every plugin once the app window exists.
pub fn on_startup(app: &tauri::AppHandle, s: &Settings) {
    discord::on_startup(app, s);
    scrobble::on_startup(app, s);
    api::on_startup(app, s);
    system::on_startup(app, s);
}

/// Notify every plugin after settings changed, with the previous snapshot.
pub fn on_settings_changed(app: &tauri::AppHandle, old: &Settings, new: &Settings, np: &NowPlaying) {
    discord::on_settings_changed(app, old, new, np);
    scrobble::on_settings_changed(app, old, new, np);
    api::on_settings_changed(app, old, new, np);
    system::on_settings_changed(app, old, new, np);
}

/// Notify every plugin of the current track; `is_new_track` marks transitions.
pub fn on_now_playing(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying, is_new_track: bool) {
    discord::on_now_playing(app, s, np, is_new_track);
    scrobble::on_now_playing(app, s, np, is_new_track);
    api::on_now_playing(app, s, np, is_new_track);
    system::on_now_playing(app, s, np, is_new_track);
    stats::on_now_playing(app, s, np, is_new_track);
}

/// Notify every plugin of playback progress (position/playing).
pub fn on_tick(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying) {
    discord::on_tick(app, s, np);
    scrobble::on_tick(app, s, np);
    api::on_tick(app, s, np);
    system::on_tick(app, s, np);
    stats::on_tick(app, s, np);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::TOGGLE_KEYS;

    #[test]
    fn registry_names_are_unique() {
        let mut names: Vec<&str> = REGISTRY.iter().map(|entry| entry.name).collect();
        let total = names.len();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), total, "duplicate plugin registry entry");
    }

    #[test]
    fn registry_only_uses_known_toggles() {
        for entry in REGISTRY {
            assert!(
                TOGGLE_KEYS.contains(&entry.name),
                "plugin `{}` has no matching settings toggle",
                entry.name
            );
        }
    }
}
