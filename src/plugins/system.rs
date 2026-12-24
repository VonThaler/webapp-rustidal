//! System integration (sector F): tray icon, global hotkeys, sleep timer and
//! auto-pause after N tracks.
//!
//! Everything is driven from the shared plugin hooks in [`crate::plugins`]. The
//! hotkey message loop is the only Windows-specific part; it lives on its own
//! thread so `GetMessageW` never blocks the UI thread.

use crate::settings::Settings;
use crate::state::NowPlaying;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::Manager;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/// Tray icon id used by Tauri's resource table.
const TRAY_ID: &str = "rustidal-tray";

/// Evaluates a script in the main webview. Errors are ignored: the window may
/// not exist yet (startup) or the page may be navigating.
fn eval_js(app: &tauri::AppHandle, script: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.eval(script.to_string());
    }
}

/// Asks the injected core to run one of its player actions.
///
/// `cmd` is always one of our own literals (see [`binding_command`]), so
/// interpolating it into the script cannot inject code.
fn eval_action(app: &tauri::AppHandle, cmd: &str) {
    eval_js(app, &format!("window.__RD && window.__RD.action('{cmd}')"));
}

// ---------------------------------------------------------------------------
// Tray icon
// ---------------------------------------------------------------------------

/// Desired tray state. Writes happen on any thread, reads on the main thread,
/// so a rapid on/off/on sequence always reconciles to the latest value.
static TRAY_DESIRED: AtomicBool = AtomicBool::new(false);

/// Whether the (global) tray menu event listener was installed. Tauri keeps
/// menu listeners for the process lifetime, so it must only be added once or
/// every toggle cycle would run the handler again (turning Play/Pause into a
/// no-op, for example).
static TRAY_MENU_HANDLER: AtomicBool = AtomicBool::new(false);

/// Simple 32x32 accent circle with a play glyph, used when the app has no
/// window icon configured (a tray entry without an icon is invisible).
fn fallback_tray_icon() -> tauri::image::Image<'static> {
    const SIZE: u32 = 32;
    let accent = [0x5C_u8, 0xE1, 0xE6, 0xFF];
    let glyph = [10_u8, 10, 10, 0xFF];
    let mut rgba = vec![0u8; (SIZE * SIZE * 4) as usize];
    let centre = (SIZE as f32 - 1.0) / 2.0;
    let radius = SIZE as f32 / 2.0 - 1.0;
    for y in 0..SIZE {
        for x in 0..SIZE {
            let dx = x as f32 - centre;
            let dy = y as f32 - centre;
            if dx * dx + dy * dy > radius * radius {
                continue;
            }
            let inside_glyph = (9..=23).contains(&y)
                && x >= 12
                && (x as f32) <= 12.0 + (1.0 - (y as f32 - 16.0).abs() / 7.0) * 11.0;
            let colour = if inside_glyph { glyph } else { accent };
            let i = ((y * SIZE + x) * 4) as usize;
            rgba[i..i + 4].copy_from_slice(&colour);
        }
    }
    tauri::image::Image::new_owned(rgba, SIZE, SIZE)
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn tray_create(app: &tauri::AppHandle) {
    if app.tray_by_id(TRAY_ID).is_some() {
        return;
    }
    let menu = tauri::menu::MenuBuilder::new(app)
        .text("tray-show", "Show")
        .text("tray-playpause", "Play/Pause")
        .text("tray-next", "Next")
        .text("tray-previous", "Previous")
        .separator()
        .text("tray-quit", "Quit")
        .build();
    let Ok(menu) = menu else {
        return;
    };
    let icon = match app.default_window_icon() {
        Some(icon) => icon.clone(),
        None => fallback_tray_icon(),
    };
    let built = tauri::tray::TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("rustidal")
        .icon(icon)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        })
        .build(app)
        .is_ok();
    // Only install the global menu listener once per process, and only when a
    // tray actually exists to own the menu.
    if built && !TRAY_MENU_HANDLER.swap(true, Ordering::SeqCst) {
        app.on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_main(app),
            "tray-playpause" => eval_action(app, "playpause"),
            "tray-next" => eval_action(app, "next"),
            "tray-previous" => eval_action(app, "previous"),
            "tray-quit" => {
                hotkeys_stop();
                app.exit(0);
            }
            _ => {}
        });
    }
}

/// Brings the actual tray state in line with [`TRAY_DESIRED`]. Must run on the
/// main thread because menus are created there.
fn tray_reconcile(app: &tauri::AppHandle) {
    if TRAY_DESIRED.load(Ordering::SeqCst) {
        tray_create(app);
    } else if app.tray_by_id(TRAY_ID).is_some() {
        app.remove_tray_by_id(TRAY_ID);
    }
}

fn tray_set(app: &tauri::AppHandle, on: bool) {
    TRAY_DESIRED.store(on, Ordering::SeqCst);
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || tray_reconcile(&handle));
}

// ---------------------------------------------------------------------------
// Hotkey parsing (platform independent, unit tested)
// ---------------------------------------------------------------------------

// Modifier flags, mirroring the RegisterHotKey documentation.
const MOD_ALT: u32 = 0x0001;
const MOD_CONTROL: u32 = 0x0002;
const MOD_SHIFT: u32 = 0x0004;
const MOD_WIN: u32 = 0x0008;
const MOD_NOREPEAT: u32 = 0x4000;

/// A parsed global shortcut: modifier flags plus a virtual-key code.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Hotkey {
    modifiers: u32,
    vk: u32,
}

/// Parses a binding such as `Ctrl+Shift+F`, `Ctrl+K` or `MediaPlayPause`.
///
/// Modifiers may appear in any order before the key and are case-insensitive.
/// A modifier after the key, an empty token or an unknown key makes the whole
/// binding invalid (`None`) so it is simply skipped instead of registering a
/// surprise hotkey.
fn parse_hotkey(spec: &str) -> Option<Hotkey> {
    let mut modifiers = 0u32;
    let mut vk: Option<u32> = None;
    for token in spec.split('+') {
        let token = token.trim();
        if token.is_empty() {
            return None;
        }
        if vk.is_some() {
            // Nothing may follow the key (e.g. "Ctrl+K+L").
            return None;
        }
        match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => modifiers |= MOD_CONTROL,
            "shift" => modifiers |= MOD_SHIFT,
            "alt" => modifiers |= MOD_ALT,
            "win" | "meta" | "super" => modifiers |= MOD_WIN,
            _ => vk = Some(virtual_key(token)?),
        }
    }
    Some(Hotkey {
        modifiers,
        vk: vk?,
    })
}

/// Maps a key name to a Windows virtual-key code.
fn virtual_key(name: &str) -> Option<u32> {
    let lower = name.to_ascii_lowercase();
    if let Some(vk) = named_key(&lower) {
        return Some(vk);
    }
    let mut chars = name.chars();
    let c = chars.next()?;
    if chars.next().is_some() {
        return None;
    }
    match c {
        'a'..='z' | 'A'..='Z' => Some(c.to_ascii_uppercase() as u32),
        '0'..='9' => Some(c as u32),
        _ => punctuation_key(c),
    }
}

fn named_key(name: &str) -> Option<u32> {
    let vk = match name {
        "space" => 0x20,
        "enter" | "return" => 0x0D,
        "escape" | "esc" => 0x1B,
        "tab" => 0x09,
        "backspace" => 0x08,
        "delete" | "del" => 0x2E,
        "insert" | "ins" => 0x2D,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" | "prior" => 0x21,
        "pagedown" | "next" => 0x22,
        "up" | "arrowup" => 0x26,
        "down" | "arrowdown" => 0x28,
        "left" | "arrowleft" => 0x25,
        "right" | "arrowright" => 0x27,
        "mediaplaypause" | "playpause" => 0xB3,
        "medianexttrack" | "medianext" => 0xB0,
        "mediaprevtrack" | "mediaprev" | "mediaprevious" => 0xB1,
        "mediastop" => 0xB2,
        "volumemute" | "mute" => 0xAD,
        "volumedown" => 0xAE,
        "volumeup" => 0xAF,
        _ => {
            let function_key = name
                .strip_prefix('f')
                .and_then(|n| n.parse::<u32>().ok())
                .filter(|n| (1..=24).contains(n));
            return function_key.map(|n| 0x70 + n - 1);
        }
    };
    Some(vk)
}

fn punctuation_key(c: char) -> Option<u32> {
    let vk = match c {
        ';' => 0xBA,
        '=' => 0xBB,
        ',' => 0xBC,
        '-' => 0xBD,
        '.' => 0xBE,
        '/' => 0xBF,
        '`' => 0xC0,
        '[' => 0xDB,
        '\\' => 0xDC,
        ']' => 0xDD,
        '\'' => 0xDE,
        _ => return None,
    };
    Some(vk)
}

/// Maps a binding name from `settings.shortcut_bindings` to the action string
/// understood by `RD.action` in `inject/core.js`.
///
/// `commandPalette` intentionally becomes `palette`: core's `action` has no
/// palette case, so it emits an `rd:action` event that the palette plugin
/// listens for.
fn binding_command(name: &str) -> Option<&'static str> {
    match name {
        "commandPalette" => Some("palette"),
        "toggleSidebar" => Some("toggleSidebar"),
        "playPause" => Some("playpause"),
        "nextTrack" => Some("next"),
        "previousTrack" => Some("previous"),
        "focusMode" => Some("focusMode"),
        "miniPlayer" => Some("miniPlayer"),
        _ => None,
    }
}

/// Resolves the configured bindings to registrable hotkeys, skipping unknown
/// names, unparsable specs and duplicate combinations (Windows allows each
/// combination once per thread; the first binding in map order wins).
fn hotkey_bindings(
    bindings: &std::collections::BTreeMap<String, String>,
) -> Vec<(Hotkey, &'static str)> {
    let mut out: Vec<(Hotkey, &'static str)> = Vec::new();
    for (name, spec) in bindings {
        let Some(command) = binding_command(name) else {
            continue;
        };
        let Some(hotkey) = parse_hotkey(spec) else {
            continue;
        };
        if out.iter().any(|(existing, _)| *existing == hotkey) {
            continue;
        }
        out.push((hotkey, command));
    }
    out
}

// ---------------------------------------------------------------------------
// Hotkey registration thread (Windows)
// ---------------------------------------------------------------------------

#[cfg(windows)]
struct HotkeyThread {
    thread_id: u32,
    handle: std::thread::JoinHandle<()>,
}

#[cfg(windows)]
static HOTKEY_THREAD: Mutex<Option<HotkeyThread>> = Mutex::new(None);

#[cfg(windows)]
mod hotkey_ffi {
    // RegisterHotKey/UnregisterHotKey live in windows-sys's
    // Win32_UI_Input_KeyboardAndMouse module, which is not enabled in this
    // crate's windows-sys features (Cargo.toml is shared). Declaring the two
    // functions here keeps this file self-contained with std only.
    #[link(name = "user32")]
    extern "system" {
        pub fn RegisterHotKey(
            hwnd: *mut core::ffi::c_void,
            id: i32,
            fs_modifiers: u32,
            vk: u32,
        ) -> i32;
        pub fn UnregisterHotKey(hwnd: *mut core::ffi::c_void, id: i32) -> i32;
    }
}

/// Registers the bindings on a dedicated thread and dispatches `WM_HOTKEY`
/// messages until `WM_QUIT` is posted.
#[cfg(windows)]
fn hotkey_loop(
    app: tauri::AppHandle,
    bindings: Vec<(Hotkey, &'static str)>,
    ready: std::sync::mpsc::Sender<u32>,
) {
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY,
    };

    let mut msg: MSG = unsafe { std::mem::zeroed() };
    unsafe {
        // Force the thread message queue into existence before publishing the
        // thread id, so PostThreadMessageW(WM_QUIT) cannot race its creation.
        let _ = PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
        let thread_id = GetCurrentThreadId();
        let _ = ready.send(thread_id);

        let mut registered: Vec<i32> = Vec::new();
        let mut commands: Vec<(i32, &'static str)> = Vec::new();
        for (index, (hotkey, command)) in bindings.iter().enumerate() {
            let id = index as i32 + 1;
            let modifiers = hotkey.modifiers | MOD_NOREPEAT;
            if hotkey_ffi::RegisterHotKey(std::ptr::null_mut(), id, modifiers, hotkey.vk) != 0 {
                registered.push(id);
                commands.push((id, command));
            }
        }

        loop {
            let ret = GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
            if ret <= 0 {
                // 0 = WM_QUIT, -1 = error.
                break;
            }
            if msg.message == WM_HOTKEY {
                let id = msg.wParam as i32;
                if let Some((_, command)) = commands.iter().find(|(i, _)| *i == id) {
                    eval_action(&app, command);
                }
            }
        }
        for id in registered {
            hotkey_ffi::UnregisterHotKey(std::ptr::null_mut(), id);
        }
    }
}

#[cfg(windows)]
fn hotkeys_set(app: &tauri::AppHandle, s: &Settings) {
    hotkeys_stop();
    let bindings = hotkey_bindings(&s.shortcut_bindings);
    if bindings.is_empty() {
        return;
    }
    let app = app.clone();
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<u32>();
    let spawned = std::thread::Builder::new()
        .name("rustidal-hotkeys".into())
        .spawn(move || hotkey_loop(app, bindings, ready_tx));
    let Ok(handle) = spawned else {
        return;
    };
    // The thread publishes its id as soon as its message queue exists; the
    // wait is a few microseconds in practice.
    let thread_id = ready_rx
        .recv_timeout(std::time::Duration::from_secs(1))
        .unwrap_or(0);
    let mut slot = match HOTKEY_THREAD.lock() {
        Ok(slot) => slot,
        Err(poisoned) => poisoned.into_inner(),
    };
    *slot = Some(HotkeyThread { thread_id, handle });
}

#[cfg(windows)]
fn hotkeys_stop() {
    let taken = match HOTKEY_THREAD.lock() {
        Ok(mut slot) => slot.take(),
        Err(poisoned) => poisoned.into_inner().take(),
    };
    if let Some(thread) = taken {
        if thread.thread_id != 0 {
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                    thread.thread_id,
                    windows_sys::Win32::UI::WindowsAndMessaging::WM_QUIT,
                    0,
                    0,
                );
            }
        }
        // The loop exits on the first WM_QUIT and unregisters everything, so
        // joining is immediate. `eval_action` only posts to the main thread
        // (never waits on it), so this cannot deadlock.
        let _ = thread.handle.join();
    }
}

#[cfg(not(windows))]
fn hotkeys_set(_app: &tauri::AppHandle, _s: &Settings) {}

#[cfg(not(windows))]
fn hotkeys_stop() {}

// ---------------------------------------------------------------------------
// Sleep timer
// ---------------------------------------------------------------------------

/// Whole playing seconds accumulated since the timer was (re)started.
static SLEEP_SECONDS: AtomicU64 = AtomicU64::new(0);

/// `inject/core.js` never assigns `RD.needsProgressTicks` itself (the value in
/// `rd_state` is unused), so without this the `rd_tick` command - and with it
/// `on_tick` - never runs when only the sleep timer is enabled.
fn ensure_progress_ticks(app: &tauri::AppHandle, needed: bool) {
    if needed {
        eval_js(
            app,
            "window.__RD && (window.__RD.needsProgressTicks = true)",
        );
    } else {
        eval_js(
            app,
            "window.__RD && (window.__RD.needsProgressTicks = false)",
        );
    }
}

fn sleep_tick(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying) {
    if !np.playing {
        return;
    }
    let limit = u64::from(s.sleep_minutes).saturating_mul(60);
    if limit == 0 {
        // 0 minutes means "off" rather than "pause on the next tick".
        SLEEP_SECONDS.store(0, Ordering::Relaxed);
        return;
    }
    let seconds = SLEEP_SECONDS.fetch_add(1, Ordering::Relaxed) + 1;
    if seconds >= limit {
        SLEEP_SECONDS.store(0, Ordering::Relaxed);
        eval_action(app, "pause");
    }
}

// ---------------------------------------------------------------------------
// Auto-pause after N tracks
// ---------------------------------------------------------------------------

struct AutoPauseState {
    last_key: String,
    count: u32,
}

static AUTO_PAUSE: Mutex<AutoPauseState> = Mutex::new(AutoPauseState {
    last_key: String::new(),
    count: 0,
});

fn track_key(np: &NowPlaying) -> String {
    if !np.track_id.is_empty() {
        np.track_id.clone()
    } else if !np.track_url.is_empty() {
        np.track_url.clone()
    } else if !np.title.is_empty() {
        format!("{}\u{1f}{}", np.artist, np.title)
    } else {
        String::new()
    }
}

fn auto_pause_track(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying) {
    let limit = s.auto_pause_tracks;
    if limit == 0 || !np.playing {
        return;
    }
    let key = track_key(np);
    if key.is_empty() {
        return;
    }
    let mut state = match AUTO_PAUSE.lock() {
        Ok(state) => state,
        Err(poisoned) => poisoned.into_inner(),
    };
    if state.last_key == key {
        return;
    }
    state.last_key = key;
    state.count = state.count.saturating_add(1);
    if state.count >= limit {
        state.count = 0;
        drop(state);
        eval_action(app, "pause");
    }
}

fn auto_pause_reset() {
    match AUTO_PAUSE.lock() {
        Ok(mut state) => {
            state.last_key.clear();
            state.count = 0;
        }
        Err(poisoned) => {
            let mut state = poisoned.into_inner();
            state.last_key.clear();
            state.count = 0;
        }
    }
}

// ---------------------------------------------------------------------------
// Plugin hooks
// ---------------------------------------------------------------------------

pub fn on_startup(app: &tauri::AppHandle, s: &Settings) {
    tray_set(app, s.on("tray_icon"));
    if s.on("global_hotkeys") {
        hotkeys_set(app, s);
    }
    if s.on("sleep_timer") {
        ensure_progress_ticks(app, true);
    }
}

pub fn on_settings_changed(app: &tauri::AppHandle, old: &Settings, new: &Settings, _np: &NowPlaying) {
    if old.on("tray_icon") != new.on("tray_icon") {
        tray_set(app, new.on("tray_icon"));
    }

    let hotkeys_were = old.on("global_hotkeys");
    let hotkeys_now = new.on("global_hotkeys");
    if hotkeys_now != hotkeys_were
        || (hotkeys_now && old.shortcut_bindings != new.shortcut_bindings)
    {
        if hotkeys_now {
            hotkeys_set(app, new);
        } else {
            hotkeys_stop();
        }
    }

    let sleep_was = old.on("sleep_timer");
    let sleep_now = new.on("sleep_timer");
    if sleep_was != sleep_now {
        SLEEP_SECONDS.store(0, Ordering::Relaxed);
        ensure_progress_ticks(app, sleep_now);
    } else if sleep_now && old.sleep_minutes != new.sleep_minutes {
        SLEEP_SECONDS.store(0, Ordering::Relaxed);
    }

    if old.on("auto_pause_tracks") != new.on("auto_pause_tracks")
        || old.auto_pause_tracks != new.auto_pause_tracks
    {
        auto_pause_reset();
    }
}

pub fn on_now_playing(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying, is_new: bool) {
    if s.on("sleep_timer") {
        ensure_progress_ticks(app, true);
    }
    if is_new && s.on("auto_pause_tracks") {
        auto_pause_track(app, s, np);
    }
}

pub fn on_tick(app: &tauri::AppHandle, s: &Settings, np: &NowPlaying) {
    if s.on("sleep_timer") {
        sleep_tick(app, s, np);
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn hk(modifiers: u32, vk: u32) -> Hotkey {
        Hotkey { modifiers, vk }
    }

    #[test]
    fn parses_modifier_and_letter_bindings() {
        assert_eq!(parse_hotkey("Ctrl+K"), Some(hk(MOD_CONTROL, 0x4B)));
        assert_eq!(
            parse_hotkey("Ctrl+Shift+F"),
            Some(hk(MOD_CONTROL | MOD_SHIFT, 0x46))
        );
        assert_eq!(
            parse_hotkey("Ctrl+Shift+M"),
            Some(hk(MOD_CONTROL | MOD_SHIFT, 0x4D))
        );
        assert_eq!(
            parse_hotkey("Alt+Ctrl+Shift+Win+P"),
            Some(hk(MOD_ALT | MOD_CONTROL | MOD_SHIFT | MOD_WIN, 0x50))
        );
    }

    #[test]
    fn parsing_is_case_insensitive_and_tolerates_spaces() {
        assert_eq!(parse_hotkey("ctrl+k"), Some(hk(MOD_CONTROL, 0x4B)));
        assert_eq!(
            parse_hotkey("CTRL + Shift + f"),
            Some(hk(MOD_CONTROL | MOD_SHIFT, 0x46))
        );
        assert_eq!(
            parse_hotkey("control+alt+space"),
            Some(hk(MOD_CONTROL | MOD_ALT, 0x20))
        );
    }

    #[test]
    fn parses_media_keys_without_modifiers() {
        assert_eq!(parse_hotkey("MediaPlayPause"), Some(hk(0, 0xB3)));
        assert_eq!(parse_hotkey("MediaNextTrack"), Some(hk(0, 0xB0)));
        assert_eq!(parse_hotkey("MediaPrevTrack"), Some(hk(0, 0xB1)));
        assert_eq!(parse_hotkey("VolumeUp"), Some(hk(0, 0xAF)));
    }

    #[test]
    fn parses_function_digits_and_punctuation_keys() {
        assert_eq!(parse_hotkey("F1"), Some(hk(0, 0x70)));
        assert_eq!(parse_hotkey("F24"), Some(hk(0, 0x87)));
        assert_eq!(parse_hotkey("Ctrl+0"), Some(hk(MOD_CONTROL, 0x30)));
        assert_eq!(parse_hotkey("Ctrl+;"), Some(hk(MOD_CONTROL, 0xBA)));
        assert_eq!(parse_hotkey("Ctrl+]"), Some(hk(MOD_CONTROL, 0xDD)));
        assert_eq!(parse_hotkey("Ctrl+Left"), Some(hk(MOD_CONTROL, 0x25)));
        assert_eq!(parse_hotkey("Ctrl+PageDown"), Some(hk(MOD_CONTROL, 0x22)));
    }

    #[test]
    fn duplicate_modifiers_collapse_to_one_flag() {
        assert_eq!(
            parse_hotkey("Ctrl+Ctrl+K"),
            Some(hk(MOD_CONTROL, 0x4B))
        );
    }

    #[test]
    fn rejects_invalid_bindings() {
        assert_eq!(parse_hotkey(""), None);
        assert_eq!(parse_hotkey("Ctrl+"), None);
        assert_eq!(parse_hotkey("+K"), None);
        assert_eq!(parse_hotkey("Ctrl+K+L"), None);
        assert_eq!(parse_hotkey("Ctrl+K+Shift"), None);
        assert_eq!(parse_hotkey("Ctrl+NotAKey"), None);
        assert_eq!(parse_hotkey("Ctrl+Shift"), None);
        assert_eq!(parse_hotkey("F25"), None);
        assert_eq!(parse_hotkey("F0"), None);
    }

    #[test]
    fn maps_binding_names_to_core_actions() {
        assert_eq!(binding_command("commandPalette"), Some("palette"));
        assert_eq!(binding_command("playPause"), Some("playpause"));
        assert_eq!(binding_command("nextTrack"), Some("next"));
        assert_eq!(binding_command("previousTrack"), Some("previous"));
        assert_eq!(binding_command("toggleSidebar"), Some("toggleSidebar"));
        assert_eq!(binding_command("focusMode"), Some("focusMode"));
        assert_eq!(binding_command("miniPlayer"), Some("miniPlayer"));
        assert_eq!(binding_command("unknown"), None);
    }

    #[test]
    fn collects_valid_unique_bindings() {
        let mut bindings = BTreeMap::new();
        bindings.insert("commandPalette".to_string(), "Ctrl+K".to_string());
        bindings.insert("playPause".to_string(), "MediaPlayPause".to_string());
        // Duplicate combination: only the first (alphabetically earlier name)
        // may be registered.
        bindings.insert("focusMode".to_string(), "Ctrl+K".to_string());
        // Unknown name and invalid spec are skipped.
        bindings.insert("notABinding".to_string(), "Ctrl+J".to_string());
        bindings.insert("miniPlayer".to_string(), "Ctrl+".to_string());

        let resolved = hotkey_bindings(&bindings);
        assert_eq!(resolved.len(), 2);
        assert_eq!(resolved[0], (hk(MOD_CONTROL, 0x4B), "palette"));
        assert_eq!(resolved[1], (hk(0, 0xB3), "playpause"));
    }
}
