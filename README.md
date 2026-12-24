# rustidal

Lightweight TIDAL desktop shell built with Tauri v2 and WebView2. It hosts TIDAL's official web
player and reskins it with injected CSS/JS; app logic, state, storage, network and OS integration
live in Rust. There is no separate player, no stream extraction and no DRM handling.

## What it is

- One Tauri v2 window (`main`) pointing at `https://listen.tidal.com` in the system WebView2.
- Login happens on TIDAL's own OAuth page; the session lives in WebView2's profile between restarts.
- Rust owns settings, secrets (DPAPI), now-playing state, plugin lifecycle (Discord RPC, scrobbling,
  local now-playing API/OBS overlay, tray/hotkeys/sleep timer/auto-pause) and window controls.
- Injected JS (`inject/core.js` + `inject/plugins/*.js`) is a thin DOM layer: read the player DOM,
  apply CSS, render our overlays. It never receives TIDAL tokens or passwords.

## Constraints

- **Official TIDAL player only.** No stream extraction, no decryption, no playback pipeline:
  playback stays in TIDAL's web player under WebView2/Widevine and TIDAL's OAuth.
- **No credential logging.** TIDAL passwords/tokens are never read, stored or logged. Our own
  integration secrets (Last.fm, ListenBrainz, local API token) are DPAPI-protected and redacted in
  IPC and settings export.
- **Rust-first.** JS only where the DOM or Web Audio API requires it.
- **Small binary.** No frontend framework, no bundler, no heavy dependencies. Current crates:
  `tauri`, `serde`, `serde_json`, `md5`, `zeroize`, `windows-sys`.
- **One visual system.** One accent (`#5CE1E6` default), 3 type sizes (12/14/24), 2 weights,
  8px grid, 16/10/8px radii, translucent panels, reduced motion respected.
- **Least privilege IPC.** Tauri capabilities are scoped to `tidal.com`/`listen.tidal.com`
  origins only (`capabilities/default.json`).

## Architecture

```
TIDAL web player (official OAuth + DRM, WebView2)
        │  injected core.js / base.css (DOM + CSS only)
        │  invoke over Tauri IPC (capability-scoped to tidal.com)
Rust core (src/)
  ├─ main.rs       window, IPC commands, external-link policy
  ├─ settings.rs   typed settings, toggles, redaction
  ├─ secret.rs     DPAPI secret envelope (zeroized)
  ├─ state.rs      now-playing snapshot, stats ring/log
  ├─ http.rs       WinHTTP client
  ├─ instance.rs   single-instance mutex + focus existing window
  └─ plugins/      registry + discord / scrobble / api / system
```

- `inject/` - `base.css` design tokens, `core.js` bridge, plugin JS, `themes/*.css`, `overlay.html`.
- `src/` - Rust core. `plugins/mod.rs` is the lifecycle hub: `on_startup`,
  `on_settings_changed`, `on_now_playing`, `on_tick`, `plugin_js`.
- Full module table, sector ownership and the acceptance matrix: [docs/plan.md](docs/plan.md).

## Build & run (from source)

Requirements: Rust (stable) and the Tauri v2 system prerequisites for your platform.

- **Windows 10/11:** WebView2 (preinstalled on current Windows), Microsoft C++ Build Tools.
- **Linux (Debian/Ubuntu):** `sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libxss-dev libayatana-appindicator3-dev`
- **macOS:** Xcode Command Line Tools (`xcode-select --install`).

```bash
git clone https://github.com/VonThaler/webapp-rustidal.git
cd webapp-rustidal
cargo build --release
```

Run the built binary:

- Windows: `.\target\release\rustidal.exe`
- Linux/macOS: `./target/release/rustidal`

First launch opens TIDAL's login page. A second launch focuses the existing window (single
instance). Remote debugging for the tooling is opt-in - see [docs/testing.md](docs/testing.md).

## Install / release packages

Tagged releases (`v*`) are built by GitHub Actions (`.github/workflows/release.yml`) for Windows,
Linux, and macOS using the Tauri bundler.

- **Windows:** NSIS installer (`.exe`) / MSI. The installer registers rustidal in the Windows Start
  Menu (current-user install by default).
- **Linux:** `.deb` and `.AppImage` bundles.
- **macOS:** `.dmg` / `.app` bundle.

To build the same install packages locally, install the Tauri CLI and run:

```bash
cargo install tauri-cli --version "^2"
cargo tauri build
```

Artifacts are written under `target/release/bundle/`.

## Testing

- Rust unit tests: `cargo test`
- Acceptance matrix against the running app over CDP: `node tools/acceptance.mjs`
- Geometry, sidebar profile, artwork audit, theme screenshots, RAM/CPU measurement:
  [docs/testing.md](docs/testing.md)

## Project-level skills (`.agents/skills/`)

- `find-skills` - discover agent skills
- `tauri-v2` - Tauri v2 reference (community skill)
- `performance` - measurement-first web performance reference
- `debug-tauri` - **documentation only, dev builds only**; do not add debug plugins to release builds
- `ui-ux-pro-max` - design reference/local catalog only; `inject/base.css` remains the source of truth

## Documentation

- [docs/plan.md](docs/plan.md) - build plan, sectors, acceptance matrix
- [docs/testing.md](docs/testing.md) - every test and measurement procedure
- [docs/rust-guidelines-audit.md](docs/rust-guidelines-audit.md) - static audit against the
  [Microsoft Pragmatic Rust Guidelines](https://microsoft.github.io/rust-guidelines/)
- [docs/rustify-inspiration.md](docs/rustify-inspiration.md) - what we adopt from Rustify
- `TODO.md` - agent progress log; `ISSUES.md` - reviewer/user-owned issue list

## Rustify inspiration

[Rustify](https://github.com/Davidonchik/rustify) (MIT) is a native Spotify client with its own
playback engine. We borrow patterns, not code: single-instance focus, DPAPI-protected secrets with
zeroized buffers and redacted debug output, media integration driven by the service's own player,
and layered translucent surfaces with one restrained accent. We deliberately do not adopt its
streaming/decryption pipeline or its login implementation - TIDAL's official player and DRM stay
untouched. Details: [docs/rustify-inspiration.md](docs/rustify-inspiration.md) and
[docs/plan.md](docs/plan.md).
