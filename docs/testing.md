# Testing and measurement

Everything here runs against a **built app on Windows**. Nothing in this document launches the app
for you: start it yourself, then run the tool. Scripts talk to the WebView2 page over CDP and never
print credentials, tokens or URL query strings.

## 0. Prerequisites

- Windows 10/11 with WebView2 runtime, Rust stable, Node 22+ (scripts use the global `fetch` and
  `WebSocket`).
- The app is logged in to TIDAL (session persists in the WebView2 profile).
- Only one rustidal instance: the single-instance mutex focuses the existing window instead of
  starting a second one, so close the app before relaunching with different environment variables.

## 1. Launch with remote debugging (CDP)

The tools connect to `http://127.0.0.1:9222`. `src/main.rs` only fills in WebView2 arguments when
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` is unset, so set it first:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222'
cargo run
# or: .\target\debug\rustidal.exe
```

Sanity check in another terminal:

```powershell
Invoke-WebRequest http://127.0.0.1:9222/json/list | Select-Object -ExpandProperty Content
```

Use the debug port only for local testing - never ship or run release builds with it exposed.

## 2. Rust unit tests

```powershell
cargo test
cargo test -- --nocapture   # with stdout
cargo clippy --all-targets  # static verification
```

Unit tests live inline in `src/*.rs` (`#[cfg(test)] mod tests`). Sectors add tests with their
deliverables (secrets roundtrip, plugin payloads, timers, signature vectors).

## 3. Acceptance matrix

```powershell
node tools/acceptance.mjs            # add --verbose to list non-app TIDAL log errors
```

Checks, one PASS/FAIL line each, non-zero exit on failure:

| Check | What it verifies |
| --- | --- |
| `rd-api` | `window.__RD` bridge with `invoke`/`sync`/`tick` |
| `session-url` | TIDAL host and a real session (not `/login` or `/auth`) |
| `toggles-default-off` | every plugin toggle is off (fresh/default settings) |
| `playback-advancing` | track is playing and position advances ≥1.5s over 4s |
| `footer-geometry` | `#footerPlayer` and its controls inside the viewport |
| `theme-switch` | theme CSS is injected when switching oled → mono (restored after) |
| `palette-ctrl-k` | Ctrl+K event opens a visible palette (plugin enabled then restored) |
| `hidden-effects-paused` | `rd-hidden` class, glow hidden, animations paused, `rd:visibility` event |
| `no-uncaught-errors` | no uncaught exceptions or app-originated error logs during the run |

Preconditions: logged in, a track loaded in the player, default settings. The theme and palette
checks temporarily flip settings and restore the original values in a `finally` block. Exit code 2
means CDP was unreachable (app not started with the debug port).

## 4. Player-bar geometry

```powershell
node tools/check-geometry.mjs
```

Emulates 800x560@100%, 1280x800@100%, 1536x864@125%, 1280x720@150%, 1280x720@200% and 640x400@200%
via `Emulation.setDeviceMetricsOverride`, then reports per case `doc-ok`/`DOC_OVERFLOW` and
`ALL_CONTROLS_VISIBLE` or the clipped controls. The override is cleared at the end.

## 5. Sidebar profile

```powershell
node tools/profile-sidebar.mjs
```

Opens/closes the sidebar six times while sampling rAF frame deltas and CDP `Performance` metrics
(RecalcStyle, Layout, Task). Use it to compare before/after CSS changes; record the numbers in
`TODO.md`. Related: `tools/profile-sidebar-causes.mjs` (isolates CSS rules) and
`tools/profile-sidebar-promo.mjs`.

## 6. Artwork audit

```powershell
node tools/audit-artwork.mjs
```

Prints JSON: number of `<img>`, radius distribution, TIDAL/DOM artwork classes, samples. Expected
after the design coverage work: cover art at 8px, artist avatars at 50%, 0 unstyled images. Run it
on Home, Search, Collection and an album page.

## 7. Theme screenshots

`tools/cdp.mjs` evaluates JS in the page and `tools/screenshot.mjs` captures the viewport.

```powershell
New-Item -ItemType Directory -Force shots | Out-Null
$themes = 'oled','mono','cover','transparent','transparent-accent'
foreach ($t in $themes) {
  node tools/cdp.mjs "await window.__RD.invoke('rd_set_toggle',{key:'theme_override',value:true}); await window.__RD.invoke('rd_set_setting',{key:'theme',value:'$t'}); await new Promise(r=>setTimeout(r,600)); document.getElementById('rd-theme').textContent.length"
  node tools/screenshot.mjs "shots/theme-$t.png"
}
# restore
node tools/cdp.mjs "await window.__RD.invoke('rd_set_toggle',{key:'theme_override',value:false}); 'restored'"
```

For the `custom` theme set `custom_css` first via
`rd_set_setting` with `{ key: 'custom_css', value: '<css>' }`. Check contrast and the solid-
background fallback (`@supports not (backdrop-filter ...)`) on each shot.

## 8. RAM / CPU measurement

Per-plugin deltas (toggles one plugin, samples processes, keeps playback running):

```powershell
node tools/verify.mjs command_palette true   # key from settings::TOGGLE_KEYS, true/false
```

Manual idle sample (Rust process + its WebView2 children):

```powershell
$ids = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
  Where-Object { $_.CommandLine -match 'rustidal' } | ForEach-Object ProcessId)
$procs = @(Get-Process -Name rustidal -ErrorAction SilentlyContinue) +
         @($ids | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
$cpu0 = ($procs | Measure-Object CPU -Sum).Sum
"RAM {0:N1} MB across {1} processes" -f (($procs | Measure-Object WorkingSet64 -Sum).Sum / 1MB), $procs.Count
Start-Sleep -Seconds 10
$procs2 = @(Get-Process -Name rustidal -ErrorAction SilentlyContinue) +
          @($ids | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
"CPU {0:N2}s over 10s ({1:N1}% of one core)" -f ((($procs2 | Measure-Object CPU -Sum).Sum) - $cpu0),
  (((($procs2 | Measure-Object CPU -Sum).Sum) - $cpu0) / 10 * 100)
```

Report idle RAM/CPU next to the official TIDAL app under the same conditions (same page, paused,
same 10s window) in `TODO.md`.

## 9. Generic CDP helper

```powershell
node tools/cdp.mjs "window.__RD.settings.theme"
node tools/cdp.mjs "@probe.js" --events          # evaluate a file, stream console/log/media events
node tools/cdp.mjs "location.pathname" --url listen.tidal
```

`--events` streams console messages, exceptions, log entries and `Media.*` player events;
`--url` picks a target when several pages are open. Use `tools/monitor.mjs [durationMs]` for a
longer DRM/playback health watch.

## 10. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `fetch failed` / ECONNREFUSED | App not running, or started without `--remote-debugging-port=9222` |
| `No matching page target` | Wrong `--url` filter, or only the login page is open |
| `EVAL_EXCEPTION` | The evaluated JS threw - the page context differs (not logged in / not on TIDAL) |
| `session-url` FAILs | Log in manually in the app window; don't automate TIDAL auth |
| `toggles-default-off` FAILs | `settings.json` has toggles enabled; back it up and start from defaults |
| Geometry changes after resize | Re-run `tools/check-geometry.mjs`; it restores the emulation override itself |

Never paste TIDAL tokens, cookies or passwords into CDP expressions or shell history.
