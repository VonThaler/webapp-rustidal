//! Plugins are compiled in but initialised only when their toggle is on.
//! JS sources are embedded at compile time and evaluated lazily on enable.

use crate::settings::Settings;

pub fn plugin_js(name: &str) -> Option<&'static str> {
    match name {
        _ => None,
    }
}

pub fn theme_css(s: &Settings) -> String {
    if !s.on("theme_override") {
        return String::new();
    }
    let mut css = String::new();
    match s.theme.as_str() {
        "oled" => css.push_str(
            ":root{--rd-bg:#000000;--rd-panel:rgba(255,255,255,0.06);--rd-panel-solid:#0A0A0A;}\n\
             html,body,#root{background:#000000 !important;}",
        ),
        "mono" => css.push_str(
            ":root{--rd-accent:#E8E8E8;}\n\
             #rd-glow .rd-glow-layer{filter:blur(48px) grayscale(1) brightness(.6) !important;}\n\
             #rd-backdrop .rd-backdrop-layer{filter:blur(72px) grayscale(1) brightness(.5) !important;}",
        ),
        "cover" => css.push_str(
            "#rd-backdrop .rd-backdrop-layer.show{opacity:.42 !important;}\n\
             #rd-glow .rd-glow-layer.show{opacity:.48 !important;}\n\
             #rd-glow .rd-glow-layer{filter:blur(48px) saturate(1.9) brightness(.85) !important;}",
        ),
        "transparent" => css.push_str(
            "html,body,#root{background:transparent !important;}\n\
             :root{--rd-panel:rgba(255,255,255,0.06);}",
        ),
        "transparent-accent" => css.push_str(
            "html,body,#root{background:transparent !important;}\n\
             :root{--rd-panel:rgba(255,255,255,0.06);}\n\
             #rd-glow::after{background:linear-gradient(to top, color-mix(in srgb, var(--rd-accent) 14%, transparent), transparent 75%) !important;}",
        ),
        "custom" => css.push_str(&s.custom_css),
        _ => {}
    }
    css
}

pub fn on_startup(_app: &tauri::AppHandle, _s: &Settings) {}
pub fn on_settings_changed(
    _app: &tauri::AppHandle,
    _old: &Settings,
    _new: &Settings,
    _np: &crate::state::NowPlaying,
) {
}
pub fn on_now_playing(
    _app: &tauri::AppHandle,
    _s: &Settings,
    _np: &crate::state::NowPlaying,
    _is_new_track: bool,
) {
}
pub fn on_tick(_app: &tauri::AppHandle, _s: &Settings, _np: &crate::state::NowPlaying) {}
