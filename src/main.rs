#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod http;
mod instance;
mod plugins;
mod secret;
mod settings;
mod state;

use settings::Settings;
use state::{NowPlaying, Runtime, Shared};
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewWindowBuilder};

#[tauri::command]
fn rd_base_css() -> &'static str {
    include_str!("../inject/base.css")
}

#[tauri::command]
fn rd_state(rt: tauri::State<'_, Shared>) -> serde_json::Value {
    let r = state::lock(rt.inner());
    let needs_ticks = ["scrobble_lastfm", "scrobble_listenbrainz", "listening_stats",
        "local_now_playing_api", "stream_overlay", "auto_pause_tracks", "immersive_lyrics",
        "discord_rich_presence", "sleep_timer"]
        .iter().any(|k| r.settings.on(k));
    serde_json::json!({
        "settings": r.settings.redacted(),
        "secret_flags": r.settings.secret_flags(),
        "theme_css": plugins::theme_css(&r.settings),
        "needsProgressTicks": needs_ticks,
    })
}

#[tauri::command]
fn rd_plugin_js(name: String) -> Option<String> {
    plugins::plugin_js(&name).map(|s| s.to_string())
}

/// Evaluate a plugin's JS in the WebView via ExecuteScript (bypasses TIDAL's
/// CSP `script-src`, which forbids unsafe-eval). Returns true if JS was run.
#[tauri::command]
fn rd_load_plugin(app: tauri::AppHandle, name: String) -> Result<bool, String> {
    let Some(src) = plugins::plugin_js(&name) else {
        return Ok(false);
    };
    let Some(win) = app.get_webview_window("main") else {
        return Err("main window not found".into());
    };
    let name_json = serde_json::to_string(&name).map_err(|e| e.to_string())?;
    // Plugin sources come in two shapes: `return (function(RD){...})(RD);`
    // or `(function(RD){...})(RD);`. Strip leading comments first: a
    // multi-line comment between `return` and its expression triggers JS
    // automatic semicolon insertion and makes the factory return undefined.
    let body = skip_leading_comments(src);
    let normalized = if body.starts_with("return") {
        body.to_string()
    } else {
        format!("return {}", body)
    };
    // Keep real newlines: plugin sources contain // comments that would
    // swallow the rest of a single-line wrapper.
    let script = format!(
        "(function(){{\n\
         var RD=window.__RD; if(!RD){{return;}}\n\
         try{{\n\
           RD.__beginPlugin({name});\n\
           var api=(function(RD,window,document){{\n\
             {src}\n\
           }})(RD.__currentFacade,window,document);\n\
           RD.__endPlugin({name},api,null);\n\
         }}catch(e){{\n\
           RD.__endPlugin({name},null,String(e));\n\
         }}\n\
         }})();",
        name = name_json,
        src = normalized,
    );
    win.eval(script).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn rd_now_playing(app: tauri::AppHandle, rt: tauri::State<'_, Shared>, data: NowPlaying) {
    let is_new = {
        let mut r = state::lock(rt.inner());
        let is_new = r.last_track_id != data.track_id || !data.playing && r.now_playing.playing;
        r.last_track_id = data.track_id.clone();
        r.now_playing = data.clone();
        is_new
    };
    let s = state::lock(rt.inner()).settings.clone();
    plugins::on_now_playing(&app, &s, &data, is_new);
}

#[tauri::command]
fn rd_tick(app: tauri::AppHandle, rt: tauri::State<'_, Shared>, position: f64, playing: bool) {
    {
        let mut r = state::lock(rt.inner());
        r.now_playing.position = position;
        r.now_playing.playing = playing;
    }
    let snap = state::lock(rt.inner()).now_playing.clone();
    let s = state::lock(rt.inner()).settings.clone();
    if std::env::var("RUSTIDAL_STATS_DEBUG").is_ok() {
        eprintln!("[tick] pos={position:.1} playing={playing} title={:?} stats={}", snap.title, s.on("listening_stats"));
    }
    plugins::on_tick(&app, &s, &snap);
}

#[tauri::command]
fn rd_set_toggle(app: tauri::AppHandle, rt: tauri::State<'_, Shared>, key: String, value: bool) {
    let (old, new) = {
        let mut r = state::lock(rt.inner());
        let old = r.settings.clone();
        r.settings.toggles.insert(key, value);
        r.settings.save(&app);
        (old, r.settings.clone())
    };
    let np = state::lock(rt.inner()).now_playing.clone();
    plugins::on_settings_changed(&app, &old, &new, &np);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.eval("window.__RD && window.__RD.sync()");
    }
}

#[tauri::command]
fn rd_set_setting(
    app: tauri::AppHandle,
    rt: tauri::State<'_, Shared>,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    let (old, new) = {
        let mut r = state::lock(rt.inner());
        let old = r.settings.clone();
        macro_rules! set_field {
            ($field:ident) => {
                match serde_json::from_value(value.clone()) {
                    Ok(v) => r.settings.$field = v,
                    Err(e) => return Err(format!("invalid value for {key}: {e}")),
                }
            };
        }
        match key.as_str() {
            "theme" => {
                let t: String = serde_json::from_value(value.clone())
                    .map_err(|e| format!("invalid theme: {e}"))?;
                if !["default", "oled", "mono", "cover", "transparent", "transparent-accent", "custom"]
                    .contains(&t.as_str())
                {
                    return Err(format!("unknown theme: {t}"));
                }
                r.settings.theme = t;
            }
            "accent" => {
                let a: String = serde_json::from_value(value.clone())
                    .map_err(|e| format!("invalid accent: {e}"))?;
                if !settings::valid_accent(&a) {
                    return Err("accent must be a #RGB or #RRGGBB hex colour".into());
                }
                r.settings.accent = a;
            }
            "custom_css" => set_field!(custom_css),
            "sleep_minutes" => set_field!(sleep_minutes),
            "auto_pause_tracks" => set_field!(auto_pause_tracks),
            "api_port" => set_field!(api_port),
            "lastfm_api_key" => set_field!(lastfm_api_key),
            "discord_client_id" => set_field!(discord_client_id),
            "shortcut_bindings" => set_field!(shortcut_bindings),
            "hidden_sidebar_items" => set_field!(hidden_sidebar_items),
            "hidden_home_sections" => set_field!(hidden_home_sections),
            "api_token" | "lastfm_api_secret" | "lastfm_session_key" | "listenbrainz_token" => {
                let s: String = serde_json::from_value(value.clone())
                    .map_err(|e| format!("invalid secret: {e}"))?;
                let secrets = Settings::set_secret(&app, &key, s)?;
                secrets.apply_to(&mut r.settings);
            }
            _ => return Err(format!("unknown setting: {key}")),
        }
        r.settings.save(&app);
        (old, r.settings.clone())
    };
    let np = state::lock(rt.inner()).now_playing.clone();
    plugins::on_settings_changed(&app, &old, &new, &np);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.eval("window.__RD && window.__RD.sync()");
    }
    Ok(())
}

#[tauri::command]
fn rd_export_settings(rt: tauri::State<'_, Shared>) -> Result<String, String> {
    let settings = state::lock(rt.inner()).settings.redacted();
    serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())
}

#[tauri::command]
fn rd_import_settings(app: tauri::AppHandle, rt: tauri::State<'_, Shared>, json: String) -> Result<(), String> {
    let mut imported: Settings = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let (old, new) = {
        let mut r = state::lock(rt.inner());
        let old = r.settings.clone();
        imported.preserve_secrets_from(&old);
        r.settings = imported;
        for k in settings::TOGGLE_KEYS {
            r.settings.toggles.entry((*k).to_string()).or_insert(false);
        }
        r.settings.save(&app);
        (old, r.settings.clone())
    };
    let np = state::lock(rt.inner()).now_playing.clone();
    plugins::on_settings_changed(&app, &old, &new, &np);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.eval("window.__RD && window.__RD.sync()");
    }
    Ok(())
}

#[tauri::command]
fn rd_stats(rt: tauri::State<'_, Shared>) -> serde_json::Value {
    let r = state::lock(rt.inner());
    serde_json::json!({ "entries": &r.stats, "count": r.stats.len() })
}

#[tauri::command]
fn rd_recap(rt: tauri::State<'_, Shared>) -> serde_json::Value {
    plugins::stats::recap(&state::lock(rt.inner()), 10)
}

#[tauri::command]
fn rd_window_control(app: tauri::AppHandle, cmd: String) {
    if let Some(win) = app.get_webview_window("main") {
        match cmd.as_str() {
            "minimize" => {
                let _ = win.minimize();
            }
            "maximize" | "maximizeToggle" => {
                if win.is_maximized().unwrap_or(false) {
                    let _ = win.unmaximize();
                } else {
                    let _ = win.maximize();
                }
            }
            "close" => {
                let _ = win.close();
            }
            _ => {}
        }
    }
}

#[tauri::command]
fn rd_window_alpha(app: tauri::AppHandle, alpha: u8) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_background_color(Some(tauri::window::Color(10, 10, 10, alpha)));
    }
}

fn open_external(url: &str) {
    let lower = url.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") && !lower.starts_with("mailto:") {
        return;
    }
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            5,
        );
    }
}

/// Only HTTPS TIDAL origins stay in the app webview.
fn is_tidal(url: &tauri::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let host = url.host_str().unwrap_or("");
    host == "tidal.com" || host.ends_with(".tidal.com")
}

/// Only safe schemes are handed to the OS shell.
fn external_allowed(url: &tauri::Url) -> bool {
    matches!(url.scheme().to_ascii_lowercase().as_str(), "https" | "http" | "mailto")
}

fn skip_leading_comments(mut s: &str) -> &str {
    loop {
        s = s.trim_start();
        if let Some(rest) = s.strip_prefix("/*") {
            if let Some(end) = rest.find("*/") {
                s = &rest[end + 2..];
                continue;
            }
        }
        if let Some(rest) = s.strip_prefix("//") {
            if let Some(end) = rest.find('\n') {
                s = &rest[end + 1..];
                continue;
            }
        }
        return s;
    }
}

fn main() {
    if !instance::acquire() {
        return;
    }
    if std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_err() {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
    }
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let mut runtime = Runtime::default();
            runtime.settings = Settings::load(&handle);
            if runtime.settings.on("local_now_playing_api") || runtime.settings.on("stream_overlay") {
                if let Err(err) = runtime.settings.ensure_api_token(&handle) {
                    eprintln!("rustidal: could not generate local API token: {err}");
                }
            }
            state::load_stats(&handle, &mut runtime);
            let settings = runtime.settings.clone();
            app.manage(Arc::new(Mutex::new(runtime)));

            let win = WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External("https://listen.tidal.com".parse()?))
                .title("rustidal")
                .inner_size(1280.0, 800.0)
                .min_inner_size(800.0, 560.0)
                .decorations(false)
                .transparent(true)
                .background_color(tauri::window::Color(10, 10, 10, 255))
                .initialization_script(include_str!("../inject/core.js"))
                .on_navigation(|url| {
                    if is_tidal(url) {
                        true
                    } else {
                        if external_allowed(&url) {
                            // External links (e.g. Last.fm OAuth) open in the system browser.
                            open_external(url.as_str());
                        }
                        false
                    }
                })
                .on_new_window(|url, _features| {
                    // TIDAL's Last.fm Connect calls window.open(); WebView2 blocks popups
                    // by default, so hand safe external popups to the system browser.
                    if external_allowed(&url) {
                        open_external(url.as_str());
                    }
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;
            let win_eval = win.clone();
            win.on_window_event(move |event| {
                // tao reports Windows minimize as a 0x0 resize; restore as non-zero resize or focus.
                let hidden = match event {
                    tauri::WindowEvent::Resized(size) => Some(size.width == 0 || size.height == 0),
                    tauri::WindowEvent::Focused(true) => Some(false),
                    _ => None,
                };
                if let Some(h) = hidden {
                    let _ = win_eval.eval(if h {
                        "window.__RD && window.__RD.setVisibility(true)"
                    } else {
                        "window.__RD && window.__RD.setVisibility(document.hidden)"
                    });
                }
            });
            plugins::on_startup(&handle, &settings);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            rd_base_css,
            rd_state,
            rd_plugin_js,
            rd_load_plugin,
            rd_now_playing,
            rd_tick,
            rd_set_toggle,
            rd_set_setting,
            rd_export_settings,
            rd_import_settings,
            rd_stats,
            rd_recap,
            rd_window_alpha,
            rd_window_control,
        ])
        .run(tauri::generate_context!())
        .expect("error while running rustidal");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tidal_origin_requires_https() {
        assert!(is_tidal(&"https://listen.tidal.com/".parse().unwrap()));
        assert!(is_tidal(&"https://tidal.com/".parse().unwrap()));
        assert!(!is_tidal(&"http://listen.tidal.com/".parse().unwrap()));
        assert!(!is_tidal(&"https://evil-tidal.com/".parse().unwrap()));
        assert!(!is_tidal(&"https://tidal.com.evil.test/".parse().unwrap()));
    }

    #[test]
    fn external_schemes_allowlist() {
        assert!(external_allowed(&"https://www.last.fm/api/auth".parse().unwrap()));
        assert!(external_allowed(&"http://example.com/".parse().unwrap()));
        assert!(external_allowed(&"mailto:test@example.com".parse().unwrap()));
        assert!(!external_allowed(&"file:///C:/Windows/System32/cmd.exe".parse().unwrap()));
        assert!(!external_allowed(&"javascript:alert(1)".parse().unwrap()));
        assert!(!external_allowed(&"cmd://evil".parse().unwrap()));
    }
}
