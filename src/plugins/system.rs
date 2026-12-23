//! Tray, hotkeys, sleep timer, auto-pause (sector F). Implemented by the sector agent.

use crate::settings::Settings;
use crate::state::NowPlaying;

pub fn on_startup(_app: &tauri::AppHandle, _s: &Settings) {}
pub fn on_settings_changed(_app: &tauri::AppHandle, _old: &Settings, _new: &Settings, _np: &NowPlaying) {}
pub fn on_now_playing(_app: &tauri::AppHandle, _s: &Settings, _np: &NowPlaying, _is_new: bool) {}
pub fn on_tick(_app: &tauri::AppHandle, _s: &Settings, _np: &NowPlaying) {}
