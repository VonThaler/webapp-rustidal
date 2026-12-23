//! Plugin registry. Each sector owns one module/JS file; this file is the
//! stable integration point written by the orchestrator, not by sector agents.

pub mod api;
pub mod discord;
pub mod scrobble;
pub mod system;

use crate::settings::Settings;
use crate::state::NowPlaying;

/// Lazily fetched JS for an enabled toggle. `None` means the plugin is
/// Rust-only or has no DOM layer.
pub fn plugin_js(name: &str) -> Option<&'static str> {
    match name {
        "audio_visualiser" | "equaliser" => Some(include_str!("../../inject/plugins/visualiser.js")),
        "mini_player" | "focus_mode" | "compact_list" | "immersive_lyrics" | "vinyl_disc" => {
            Some(include_str!("../../inject/plugins/views.js"))
        }
        "command_palette" | "shortcut_editor" | "theme_picker" | "copy_actions" | "quality_badge"
        | "hide_clutter" | "ui_click_sounds" | "scroll_volume" => {
            Some(include_str!("../../inject/plugins/ui.js"))
        }
        "media_keys" => Some(include_str!("../../inject/plugins/media_keys.js")),
        _ => None,
    }
}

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

pub fn on_startup(app: &tauri::AppHandle, s: &Settings) {
    discord::on_startup(app, s);
    scrobble::on_startup(app, s);
    api::on_startup(app, s);
    system::on_startup(app, s);
}

pub fn on_settings_changed(app: &tauri::AppHandle, old: &Settings, new: &Settings, np: &NowPlaying) {
    discord::on_settings_changed(app, old, new, np);
    scrobble::on_settings_changed(app, old, new, np);
    api::on_settings_changed(app, old, new, np);
    system::on_settings_changed(app, old, new, np);
}

pub fn on_now_playing(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying, is_new_track: bool) {
    discord::on_now_playing(app, s, np, is_new_track);
    scrobble::on_now_playing(app, s, np, is_new_track);
    api::on_now_playing(app, s, np, is_new_track);
    system::on_now_playing(app, s, np, is_new_track);
}

pub fn on_tick(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying) {
    discord::on_tick(app, s, np);
    scrobble::on_tick(app, s, np);
    api::on_tick(app, s, np);
    system::on_tick(app, s, np);
}
