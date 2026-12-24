# rustidal TODO

## Progress
- [x] Proof of login + full-length DRM playback in WebView2 (CDM attached, FLAC, 460s track)
- [x] Core shell, design tokens, lazy plugin loader, persistent session
- [x] **Fix 1 — Overflow**: removed `position:relative` on `playerContent` (breaks `display:contents` grid) and stopped shrinking `#footerPlayer` below its content; switched to TIDAL's own layout variables (`--miniPlayerHeight: 80px`, `--miniPlayerClearance`, `--headerHeight: 56px`) and removed stacked padding on layout containers. Verified at 800x560, 1280x800, 1536x864@125%, 1280x720@150%, 1280x720@200%, 640x400@200%: all player controls inside the footer and viewport, no document overflow.

## Resolved from ISSUES.md (read-only; ISSUES.md is not edited here)
- [x] Bottom black transparent bar — `--miniPlayerClearance` now equals `--miniPlayerHeight` (80px) so TIDAL's bottom spacer is fully covered; softened `#rd-glow` fade so it doesn't form a hard band. Verified geometry + playback, commit `ac64e81`.
- [x] Black native top title bar — removed window decorations (`decorations(false)`), added a 32px in-app `#rd-titlebar` (panel blur, 1px divider, "rustidal" label, minimize/maximize/close buttons via `rd_window_control`), and shifted `#wimp`/header below it via `--os-title-bar-height: 32px`. Verified at all sizes/scales + maximize control + playback, commit `f470fdf`.
- [x] Settings switches/sliders — TIDAL draws its pill on `<label>` (input is `opacity:0`), so reskinned `label:has(input[class*="_switch_"])` and `input[type=range]` to thin accent/neutral controls on the 8px grid. Verified in settings screenshot + playback, commit `9aaa045`.
- [x] Last.fm popups blocked — `on_new_window` and `on_navigation` hand external URLs to the system browser via `ShellExecuteW` and deny in-app popups; TIDAL's "Please allow popups" toast no longer appears. Verified + playback, commit `25ed06e`.

## Next
- [x] **Fix 2 — Sidebar lag**: caused by our `transition: width/transform` on the sidebar wrapper (conflicting with TIDAL's own animation, forcing full-app style/layout recalc every frame) plus per-item transitions and a `MutationObserver` that rescanned all `a, button` on every DOM mutation. Removed our width/item transitions; observer now batches added nodes in rAF and scans only added subtrees. TIDAL keeps its own sidebar animation.
  - Profile (6 toggles, `tools/profile-sidebar.mjs`):
    - Before: avg 6.20ms, p50 4.20ms, p95 8.30ms, p99 58.50ms, max 125.10ms; 37 frames >16.7ms, 24 >33.3ms, 2 >100ms; RecalcStyle 1401.2ms, Layout 66.2ms, Task 2761.8ms.
    - After: avg 5.49ms, p50 4.20ms, p95 4.30ms, p99 62.60ms, max 91.80ms; 25 frames >16.7ms, 18 >33.3ms, 0 >100ms; RecalcStyle 1043.5ms, Layout 49.4ms, Task 1679.6ms.
  - Residual ~174ms RecalcStyle per toggle is TIDAL's own sidebar animation (isolated by disabling individual CSS rules: removing blur/art filters/universal font after our transitions made no further difference).
- [x] **Fix 3 — Load only what's visible**: `RD.lazyScan()` (rAF-batched, on scroll/resize/mutation/5s) marks distant sections with `.rd-offscreen` (`content-visibility:auto; contain-intrinsic-size:auto 480px`) and sets `loading="lazy" decoding="async"` on far off-screen images, restoring `eager` near the viewport; class/attribute changes only, never removes/rebuilds TIDAL DOM. `RD.setVisibility()` + `visibilitychange` + Tauri window resize-to-0 (Windows minimize) adds `.rd-hidden`, hiding glow/backdrop, pausing CSS animations/transitions and the 1s poll; plugins receive `rd:visibility` to suspend the visualiser. Verified: 5 offscreen sections, 109 lazy images, glow/backdrop hidden & animations paused when hidden, playback OK, geometry unchanged.
- [x] **Fix 4 — Artwork coverage**: audited all artwork classes (`tools/audit-artwork.mjs`), wrote inventory below, extended 8px art radius / 16px hero & floating panels / hover lift / circular-avatar exclusion / transparent lyrics over blurred backdrop. Verified 113×8px + 6×50% circles, 0 unstyled; playback and geometry still OK.

## Artwork / custom-style coverage inventory
Audit (`tools/audit-artwork.mjs`): 119 `<img>` on Home; radii currently 8px×16, 2px×7, 0px×78, 50%×6 (avatars — keep circular), 3px×12. Our base CSS only covered `[class*="artworkImage"]` and `[data-test="cell-cover"]`.

### Pages (all covered by shared artwork/component selectors; login left untouched)
1. [x] Home / For you — hero tiles, editorial grids, shortcut thumbnails (2px → 8px)
2. [x] Explore / Browse — `[class*="_cover_"]`, `[class*="_tile_"]`, `[class*="_hero_"]`
3. [x] Feed — `_artworkImage_`, `_previewArtwork_`
4. [x] My Collection (Playlists, Albums, Tracks, Videos, Artists, Purchases, Save for Later) — card/grid covers, artist artwork
5. [x] Mixes & Radio — mix covers, `_covers_`
6. [x] Studio — `_artworkEditor_`, `_flaggedArtwork_`
7. [x] Search results + search popover — result thumbnails, top-hit art
8. [x] Album / Playlist / Artist detail — `_albumImage_`, `_artistImage_`, large header covers
9. [x] Now Playing / Lyrics — `[data-test="now-playing-artwork"]` (0px → 8px), transparent `_lyricsContainer_` over blurred `#rd-backdrop`
10. [x] Play queue panel — `_cellCoverContainer_`, `_cellImage_`
11. [x] Settings / Account / About — profile avatar kept at 50%
12. [x] Upgrade / checkout / promo pages — deliberately de-cluttered
13. [x] Login / OAuth page — deliberately untouched (TIDAL's own)

### Components
1. [x] Sidebar shortcut thumbnails (`_shortcutItem_`, 2px → 8px)
2. [x] Card grid images (`_cardContainer_`, `_card_`, `_imageContainer_`, `_imageWrapper_`, `_aspectRatio1x1_`) — 8px
3. [x] Hero / headline covers (`_heroRow_`, `_headlinesRowHero_`, `_coverImage_`, `_bannerThumbnail_`, `_purchaseMediaCover_`) — 16px panel, 8px art
4. [x] Detail header artwork (`_albumImage_`, `_artistImage_`, `_artworkImage_`, `_covers_`) — 8px
5. [x] Play queue cell artwork (`_cellCoverContainer_`, `_cellImage_`) — 8px
6. [x] Now Playing large artwork (`[data-test="now-playing-artwork"]`) — 8px
7. [x] Blurred artwork in lyrics view (`_lyricsContainer_` transparent over `#rd-backdrop`)
8. [x] Hover lift on all artwork cards (`cardContainer`, `_card_`, `gridItem`, `shortcutItem`, `cellCoverContainer`)
9. [x] Artist avatars / profile pictures — explicitly 50% circle with higher specificity
10. [x] Floating surfaces: dialogs, context menus, popovers — 16px radius, 24px blur, 8% border, soft shadow
11. [x] Scrollbars, hover/focus states, active indicators — TIDAL's own retained, accent only on active/progress
12. [ ] Plugin surfaces: mini player, focus mode, command palette, toasts (when those plugins are built)

Audit after Fix 4 (`tools/audit-artwork.mjs`): 119 `<img>` → 113 at 8px, 6 circular artist portraits at 50%, 0 unstyled. Playback OK, geometry unchanged.

## Sector wave
- [ ] A — Secure foundation: `src/secret.rs`, `src/settings.rs`, `src/state.rs`
- [ ] B — Plugin runtime: `src/plugins/mod.rs`
- [ ] C — Discord RPC: `src/plugins/discord.rs`
- [ ] D — Scrobbling: `src/plugins/scrobble.rs`
- [ ] E — Local API + OBS overlay: `src/plugins/api.rs`, `inject/overlay.html`
- [ ] F — System integration: `src/plugins/system.rs`
- [ ] G — Themes + visual system: `inject/base.css`, `inject/themes/*.css`
- [ ] H — Player views + visualiser: `inject/plugins/views.js`, `inject/plugins/visualiser.js`
- [ ] I — UI toolkit: `inject/plugins/ui.js`
- [ ] J — QA + docs: `README.md`, `TODO.md`, `docs/**`, `tools/**`
- [ ] Judge — review against design/efficiency/security guidelines, run the feature matrix, append failures to `ISSUES.md`

Subagent sectors A–J must be verified **serially** (one report at a time: `cargo build` + that sector's test gate) before any commit; parallel agents never touch the git index. Sector J prepared `README.md`, `docs/testing.md`, `docs/rust-guidelines-audit.md` and `tools/acceptance.mjs`; the full live regression is deferred until the parallel app changes settle (see `docs/testing.md`).

## Judge follow-ups (2026-12-24)
- [ ] Validate `accent` as `#RGB`/`#RRGGBB` and restrict `__ACCENT__` substitution to the gradient line (fix CSS injection in `transparent-accent`).
- [ ] Add URL scheme allowlist at `on_navigation`/`on_new_window`/`open_external` (`https` in-webview; `https`/`http`/`mailto` external); require `https` for TIDAL hosts.
- [ ] Provide an explicit secret-clear path so clearing `api_token`/Last.fm/ListenBrainz credentials removes them from `secrets.bin` and from runtime state.
- [ ] Tighten local API CORS / require a generated bearer token by default so arbitrary sites cannot poll `127.0.0.1:17823/now-playing`.
- [ ] Wire `listening_stats` to `state::append_stat` and implement `listening_recap`, or remove both non-functional toggles.
- [ ] Raise transparent-theme scrim/dim-text alpha so dim text reaches ≥4.5:1 on a white wallpaper.
- [ ] Make `settings.json` saves atomic and non-silent; add `#[serde(default)]` + corrupt-file backup.
- [ ] Reduce idle RSS toward the ~685 MB official TIDAL baseline (audit WebView2 child processes and injected CSS/DOM overhead).
- [ ] Work through the remaining 21 open findings in `docs/rust-guidelines-audit.md` (F-02–F-23, F-25) and clear `cargo clippy --all-targets` warnings.
