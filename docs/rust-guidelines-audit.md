# Rust guidelines audit

Static audit of `src/*.rs` against the [Microsoft Pragmatic Rust Guidelines](https://microsoft.github.io/rust-guidelines/)
(version 2026.6). Method: full read of every Rust file, mapped to guideline IDs by hand. No code was
edited - this is a list for the orchestrator and sector owners to fix.

Scope note: several files are placeholders being implemented in parallel (`src/secret.rs`,
`src/http.rs`, `src/plugins/{discord,scrobble,api,system}.rs`), so findings only cover code that
exists today. Re-audit after the sector wave merges.

## Summary

| Severity | Count | Main themes |
| --- | --- | --- |
| High | 7 | mutex `unwrap` in command paths, URL trust boundary, CSS injection, silent settings/stats data loss, path panics |
| Medium | 12 | swallowed errors, I/O under lock, per-tick cloning, missing `Debug`/redaction, magic values, untyped settings, duplicated toggle lists |
| Low | 6 | missing `SAFETY` comments, module docs, allocation nits, no unit tests, untested Win32 boundary |
| **Total** | **25** | |

## High

### F-01 - Mutex poisoning panics every command
`src/main.rs:22,41,47,54,58,59,65,72,82,113,128,129,138,148` - all Tauri commands do
`rt.lock().unwrap()`. A panic in any command or plugin while holding the lock poisons it, and every
later command panics too. With `panic = "abort"` in release (Cargo.toml) this kills the app.
Guideline: **M-PANIC-IS-STOP**, **M-PANIC-CONTINUATION**. Fix: poison-safe helper (recover with
`into_inner`, or return `Result`), as planned for sector A.

### F-02 - URL trust boundary: arbitrary schemes reach ShellExecuteW, `http` allowed in-webview
`src/main.rs:181-200` - `open_external` hands any non-TIDAL URL from navigation/popups to
`ShellExecuteW` without a scheme allowlist (`file:`, `javascript:`, custom protocol handlers), and
`is_tidal` checks the host but not the scheme, so `http://tidal.com` stays inside the webview.
Fix: allow only `https` in-webview; only `https`/`http`/`mailto` externally; reject everything else.
Guideline: **M-UNSAFE** (justify/validate input at the unsafe boundary), correctness.

### F-03 - Unvalidated accent string is interpolated into CSS
`src/plugins/mod.rs:40` - `base.replace("__ACCENT__", &s.accent)` where `accent` comes from
settings/import. A value like `red; } body { display: none }` injects arbitrary CSS.
Fix: validate `#RRGGBB` (or `#RGB`) at the settings boundary, ideally an `Accent` newtype.
Guideline: **M-STRONG-TYPES**, validation at construction.

### F-04 - Settings save is non-atomic and swallows errors
`src/settings.rs:120-128` - writes directly to `settings.json` (a crash mid-write truncates the
user's settings) and discards both `create_dir_all` and `write` errors. Fix: write to a temp file,
flush, rename; propagate/log errors. Guideline: **M-APP-ERROR**, resilience.

### F-05 - Corrupt or legacy settings silently reset everything
`src/settings.rs:105-110` - any parse error silently falls back to `Default`, losing toggles and
secrets; there is no `#[serde(default)]`, so a single unknown/missing field discards the whole file.
Fix: `#[serde(default)]` on `Settings` (and per field), back up the unparsable file, surface the
failure. Guideline: **C-SERDE**, **M-APP-ERROR**.

### F-06 - Stats persistence is unbuffered, per-entry and silent
`src/state.rs:60-74` - opens the file for every appended entry, writes one unbuffered line, and
ignores the result (`let _ = writeln!` at line 72). Listening history is lost without a trace and
each track costs an open/close. Fix: keep a buffered writer or batch, and propagate the error.
Guideline: **M-IO-BUFFERED**, **M-APP-ERROR**.

### F-07 - Path resolution panics
`src/state.rs:42-47` (`stats_path`, line 45) and `src/settings.rs:98-103` (`path`, line 101) -
`.expect("app data dir")` panics if the OS cannot resolve the app-data directory. These run at
startup and on every stat write. Fix: return `Result`/`Option` and degrade or report.
Guideline: **M-PANIC-IS-STOP**.

## Medium

### F-08 - Invalid setting input is silently ignored
`src/main.rs:84-91` (macro `set_field!` -> `return`) and `src/main.rs:108` (`_ => return`) - the
command returns `Ok(())` even when the key is unknown or the value fails to deserialize. Fix: return
`Result<(), String>` and tell the caller. Guideline: **M-APP-ERROR**, **C-GOOD-ERR**.

### F-09 - Export hides serialization failure
`src/main.rs:121-123` - `serde_json::to_string_pretty(...).unwrap_or_default()` turns an error into
an empty export. Return `Result<String, String>`. Guideline: **M-APP-ERROR**.

### F-10 - File I/O while holding the runtime mutex
`src/main.rs:69`, `:110`, `:135` - `settings.save(&app)` runs inside the `Shared` lock, blocking
`rd_tick`/`rd_now_playing`/`rd_state` for the duration of the write. Clone the settings, drop the
guard, then save. Guideline: **M-THROUGHPUT**.

### F-11 - `rd_tick` locks three times and clones all settings every second
`src/main.rs:52-61` - three separate `lock()` calls plus clones of `NowPlaying` and the full
`Settings` (including secret strings) on every 1s tick. Take one lock, update, clone once, and pass
references to plugins. Guideline: **M-HOTPATH**, **M-MEM-REUSE**.

### F-12 - `rd_now_playing`: two locks and an ambiguous condition
`src/main.rs:39-49` - locks at lines 41 and 47; line 42 mixes `||` and `&&`
(`a != b || !data.playing && r.now_playing.playing`). Add parentheses and read the state once.
Guideline: readability / correctness.

### F-13 - `StatsEntry` lacks `Debug`
`src/state.rs:30` - public type derives `Serialize, Deserialize, Clone` only. Guideline:
**M-PUBLIC-DEBUG**. (`NowPlaying` at line 6 does derive `Debug` - good.)

### F-14 - `Settings`/`Runtime` have no (redacted) `Debug`
`src/settings.rs:38`, `src/state.rs:20-28` - both are public types holding secrets
(`lastfm_api_secret`, `lastfm_session_key`, `listenbrainz_token`, `api_token`). A derived `Debug`
would leak them, so implement `Debug` manually with redaction. Guideline: **M-PUBLIC-DEBUG**,
**C-DEBUG**.

### F-15 - Secrets are plain `String`s that clone freely
`src/settings.rs:46-52` - secrets are `String` fields on a `Clone` struct, never zeroized on drop or
replacement. `zeroize` is already a dependency. Fix: `Zeroizing<String>`/`SecretString`-style
wrapper with redacted `Debug` and `Serialize` that only writes through the DPAPI envelope.
Security + **C-DEBUG**.

### F-16 - `theme`/`accent` are untyped strings
`src/settings.rs:39-40` - any string is accepted; `theme_css` (plugins/mod.rs:33-44) then matches raw
strings. Fix: `enum Theme` with serde rename + validated `Accent`. Guideline: **M-STRONG-TYPES**.

### F-17 - Undocumented magic values
`src/state.rs:51` (`5000` lines loaded), `:62-63` (`10000` cap, `drain(0..1000)`),
`src/settings.rs:79` (`api_port: 17823`), `src/main.rs:177`/`:224` (`Color(10, 10, 10, ...)`
duplicated). Name them as documented constants. Guideline: **M-DOCUMENTED-MAGIC**.

### F-18 - Plugin hooks cannot report failure
`src/plugins/mod.rs:47-73` - every `on_*` hook returns `()`, so a failed Discord connect, scrobble
or API bind is invisible; there is no structured logging anywhere in `src/`. Guideline:
**M-LOG-STRUCTURED**, **M-LOG-NOT-PRINT** (currently no telemetry at all). Fix: return
`Result`/log through `tracing` or `eprintln` at minimum.

### F-19 - Toggle keys are duplicated in three places
`src/settings.rs:6-36` (`TOGGLE_KEYS`), `src/main.rs:23-24` (`needs_ticks` list) and
`src/plugins/mod.rs:15-24` (match arms). Adding a toggle requires edits in all three, and they can
drift. Fix: one enum/const table with attributes (needs ticks, JS file). Guideline: single source of
truth (**M-SINGLE-ITEM-PATH** spirit).

## Low

### F-20 - Missing `SAFETY` comments on `unsafe`
`src/main.rs:185` (`ShellExecuteW`) and `src/instance.rs:28` (`CreateMutexW` et al.) - no
justification. `instance.rs` at least documents intent at module level. Guideline: **M-UNSAFE**.

### F-21 - Missing module documentation
`src/main.rs:1`, `src/state.rs:1`, `src/settings.rs:1` - no `//!` docs (secret/http/plugins have
them). One line pointing at the responsibility (and README) is enough. Guideline:
**M-MODULE-DOCS**, **M-FIRST-DOC-SENTENCE**.

### F-22 - Stats vector grows without reserve
`src/state.rs:49-58` - up to 5000 entries pushed without `Vec::with_capacity`. Guideline:
**M-INITIAL-CAPACITY** (minor).

### F-23 - `drain(0..1000)` shifts the whole vector
`src/state.rs:63` - O(n) move every 1000 appended entries. A `VecDeque` or ring buffer avoids it.
Guideline: **M-THROUGHPUT**.

### F-24 - No unit tests in `src/`
No `#[cfg(test)]` module exists in any file. Priorities: secret protect/unprotect + file has no
plaintext, settings roundtrip/migration, stats cap, Discord activity JSON, scrobble signature
vector. Guideline: **T-UNIT-TEST**.

### F-25 - Win32 boundary is not mockable or tested
`src/instance.rs:26-63` - mutex/window calls are inline; single-instance and focus behavior can't
be exercised in tests. Extract a small trait or `cfg(test)` fake. Guideline:
**M-MOCKABLE-SYSCALLS**.

## Project-level notes (outside `src/`; orchestrator decides)

- `Cargo.toml:5` uses edition 2021; the guidelines prefer the latest edition (**M-LATEST-EDITION**),
  but the 2024 edition makes `std::env::set_var` unsafe (`src/main.rs:206-208` would need a
  `SAFETY` comment). Not changed here.
- No `clippy.toml`/`rustfmt.toml`/CI lint gate (**M-STATIC-VERIFICATION**); `cargo clippy
  --all-targets` is the minimum.
- No `tests/` directory (**M-INTEGRATION-TESTS**); unit tests inside modules are the current model.
- `panic = "abort"` in the release profile is deliberate for the small binary, but it makes F-01 and
  F-07 fatal rather than recoverable.
- `M-MIMALLOC-APPS` and `M-TARGET-CPU` are intentionally not applied: the project constraint is no
  new dependencies and portable release builds.

## Already good

- Rust-first split: DOM/CSS only in `inject/`, all state and integration in Rust.
- Tauri capabilities scoped to TIDAL origins (`capabilities/default.json`), no global Tauri.
- No `println!` of credentials anywhere in `src/`; monitor tooling redacts URLs and token-like text.
- `instance.rs` documents its mutex lifetime and the `mem::forget` intent.
- `plugins/mod.rs` is a clean, documented integration point; each plugin gets one module.
- Errors at the app entry point (`main.rs:276`) use `expect` with a message - acceptable per
  **M-PANIC-IS-STOP** at startup.
