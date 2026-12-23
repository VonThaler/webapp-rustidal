# rustidal build plan (Rust-first)

Status: active. Inspiration: [Davidonchik/rustify](https://github.com/Davidonchik/rustify) (MIT) for
architecture, behaviour, secure local storage and media integration. rustidal keeps TIDAL's official web
player, OAuth and WebView2/Widevine DRM; it never extracts streams, touches DRM, or logs credentials.

## 1. Product shape

One Tauri v2 window hosting TIDAL's web player in WebView2, reskinned with injected CSS/JS.
**Rust owns all app logic, state, storage, network, OS integration and plugin lifecycle.**
JavaScript is a thin DOM/interaction layer only: it reads TIDAL's player DOM, applies CSS, and renders
our overlays (palette, lyrics, visualiser). JS never receives secrets or TIDAL tokens.

```
TIDAL web player (remote, official OAuth + DRM)
        │ injected core.js / base.css (DOM + CSS only)
        │ invoke over Tauri IPC (capability-scoped to tidal.com only)
Rust core (Tauri)
  ├─ settings + secrets (DPAPI)      ├─ plugin registry/lifecycle
  ├─ now-playing state + stats      ├─ Discord RPC (named pipe)
  ├─ HTTP client (WinHTTP)          ├─ Last.fm / ListenBrainz scrobbling
  ├─ local API + OBS overlay        ├─ tray, hotkeys, sleep timer, auto-pause
  └─ window/instance controls       └─ theme CSS generation
```

## 2. Engineering constraints

- **Rust-first**: every feature that can live in Rust does. JS only where the DOM/Web Audio API requires it.
- **No login/playback changes**: TIDAL's own OAuth page and web player remain untouched. Session persistence
  stays with WebView2's profile. We never read, store or log TIDAL passwords/tokens.
- **Small binary**: no frontend framework, no bundler. Prefer std + existing `windows-sys` (WinHTTP, named
  pipes, tray, hotkeys) over heavy crates. Current deps: `tauri`, `serde`, `serde_json`, `md5`, `zeroize`,
  `windows-sys`.
- **One accent** (#5CE1E6 default), 3 type sizes (12/14/24), 2 weights, 8px grid, 16/10/8px radii,
  panels white 6% + 24px blur, 1px borders at 8% white, 160–190ms ease-out, reduced-motion respected.
- **Guideline traceability**: [TODO.md](../TODO.md) is the agent's log; [ISSUES.md](../ISSUES.md) belongs
  to the user/reviewer agents only. Every sector records decisions + test evidence in TODO.md.

## 3. Rust modules (single binary, no extra services)

| Module | Files | Responsibility |
| --- | --- | --- |
| Core | `src/main.rs`, `src/instance.rs` | window, IPC registration, single instance |
| State | `src/state.rs` | now-playing snapshot, stats ring/log, runtime mutex |
| Settings | `src/settings.rs` | typed settings, toggles, redaction, import/export |
| Secrets | `src/secret.rs` | DPAPI protect/unprotect, hex file envelope, zeroize |
| HTTP | `src/http.rs` | WinHTTP GET/POST (TLS in-box), timeouts, no redirects to non-TLS |
| Plugins | `src/plugins/mod.rs` + one file per plugin | registry, lifecycle hooks, theme CSS |
| JS bridge | `inject/core.js` | DOM read/apply, plugin lazy loader (`rd_plugin_js`) |

Shared plugin hooks: `on_startup`, `on_settings_changed`, `on_now_playing`, `on_tick`, `plugin_js(name)`.

## 4. Sectors and ownership (10 parallel agents)

Each agent owns **only** its files, runs `cargo build` + its test gate, and reports evidence. The
orchestrator pre-creates stubs and registry entries so no agent edits shared files. The orchestrator commits
each finished sector (parallel agents do not race on the git index).

| # | Sector | Owned files | Deliverable | Test gate |
| --- | --- | --- | --- | --- |
| A | Secure foundation | `src/secret.rs`, `src/settings.rs`, `src/state.rs` | DPAPI secrets file, redacted `rd_state`/export, legacy migration, poison-safe mutex helper | unit tests: protect→unprotect, file has no plaintext; restart roundtrip |
| B | Plugin runtime | `src/plugins/mod.rs` | registry, lifecycle, per-plugin Rust module wiring, theme CSS | `cargo build`; toggles off by default |
| C | Discord RPC | `src/plugins/discord.rs` | named-pipe client, handshake, SET_ACTIVITY on track/pause/stop, reconnect/backoff, clear on exit | graceful when Discord absent; activity JSON unit test |
| D | Scrobbling | `src/plugins/scrobble.rs` | Last.fm sign+now-playing+scrobble, ListenBrainz, 50%/240s threshold, offline queue | signature vector unit test; payload test |
| E | Local API + overlay | `src/plugins/api.rs`, `inject/overlay.html` | 127.0.0.1 HTTP (`/now-playing`, `/overlay`, `/health`), optional bearer token, OBS widget | curl-equivalent via Invoke-WebRequest; CORS for OBS |
| F | System integration | `src/plugins/system.rs` | tray icon, RegisterHotKey, sleep timer, auto-pause after N tracks, media-key bridge | hotkey register test; timer unit test |
| G | Themes + visual system | `inject/base.css`, `inject/themes/*.css` | OLED, mono, cover-colour, transparent, transparent+accent, custom CSS; contrast + solid fallback | screenshot each theme; contrast check |
| H | Player views | `inject/plugins/views.js`, `inject/plugins/visualiser.js` | mini player, focus mode, compact list, vinyl disc, immersive lyrics highlight, visualiser/EQ (pause when hidden) | CDP screenshots; analyser pausing verified |
| I | UI toolkit | `inject/plugins/ui.js` | command palette (Ctrl+K), shortcut editor, theme picker import/export, copy actions, quality badge, hide-clutter, click sounds | CDP interaction test; no console errors |
| J | QA and docs | `docs/`, `tools/`, `README.md`, `TODO.md` | test matrix, performance profile, README, Rust-guideline audit | full regression run |

Dependencies: A→B; C–F depend on B's stubs; G–I are JS-side and run in parallel with C–F; J runs last.

## 5. Orchestration protocol

1. Orchestrator writes stubs (`src/plugins/*.rs`, `inject/plugins/*.js`) and registers modules/commands.
2. Launch sector agents in parallel with the ownership table and the shared rules (no ISSUES.md edits, no
   TIDAL auth/playback changes, no token logging, no new heavy dependencies without approval).
3. Agents never edit `main.rs`, `build.rs`, `capabilities/default.json` or another agent's files; they request
   integration changes in their report instead.
4. Orchestrator verifies each report (`cargo build`, test gate), commits that sector, updates TODO.md.
5. Judge agent reviews the app against design/efficiency/security guidelines, runs the feature matrix, writes
   failures to ISSUES.md, and the loop continues from step 2.

## 6. Feature acceptance matrix (judge)

Login persists across restart · full-length DRM playback · player bar geometry at 100–200% scaling ·
every plugin toggle off by default and on/off cleanly · themes readable + solid fallback · palette/shortcuts
work · scrobbles only on threshold · Discord shows/clears correctly · OBS overlay serves on localhost ·
tray/hotkeys/sleep timer/auto-pause · no secret or TIDAL token in logs, settings export or page globals ·
idle RAM/CPU reported against the official TIDAL app.

## 7. Risks

- TIDAL DOM/class names change → selectors centralised in `inject/core.js`, degrade gracefully.
- Parallel agents touching shared files → prevented by the ownership matrix + pre-created stubs.
- Secrets leakage → DPAPI file, redacted IPC/export, unit test asserting no plaintext, no token logging.
- Scope creep in Rust plugins → each sector has one deliverable and a test gate.
- Subagent capacity limits → sectors are resumable from TODO.md; orchestrator can implement a sector itself.
