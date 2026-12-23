# rustidal

Lightweight TIDAL desktop shell built with Tauri v2. Loads TIDAL's official web player
in the system WebView2 and reskins it with injected CSS/JS. No separate player, no stream
extraction, no DRM handling; login happens on TIDAL's own OAuth page and session state is
kept by WebView2 between restarts.

## Build & run

```powershell
cargo build
./target/debug/rustidal.exe
```

## Project-level skills (`.agents/skills/`)

- `find-skills` — discover agent skills
- `tauri-v2` — Tauri v2 reference (community skill)
- `performance` — measurement-first web performance reference
- `debug-tauri` — **documentation only, dev builds only**; do not add debug plugins to release builds
- `ui-ux-pro-max` — design reference/local catalog only; `inject/base.css` remains the source of truth

Reference: [Microsoft Pragmatic Rust Guidelines](https://microsoft.github.io/rust-guidelines/)
