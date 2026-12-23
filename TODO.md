# rustidal TODO

## Progress
- [x] Proof of login + full-length DRM playback in WebView2 (CDM attached, FLAC, 460s track)
- [x] Core shell, design tokens, lazy plugin loader, persistent session
- [x] **Fix 1 — Overflow**: removed `position:relative` on `playerContent` (breaks `display:contents` grid) and stopped shrinking `#footerPlayer` below its content; switched to TIDAL's own layout variables (`--miniPlayerHeight: 80px`, `--miniPlayerClearance`, `--headerHeight: 56px`) and removed stacked padding on layout containers. Verified at 800x560, 1280x800, 1536x864@125%, 1280x720@150%, 1280x720@200%, 640x400@200%: all player controls inside the footer and viewport, no document overflow.

## Next
- [x] **Fix 2 — Sidebar lag**: caused by our `transition: width/transform` on the sidebar wrapper (conflicting with TIDAL's own animation, forcing full-app style/layout recalc every frame) plus per-item transitions and a `MutationObserver` that rescanned all `a, button` on every DOM mutation. Removed our width/item transitions; observer now batches added nodes in rAF and scans only added subtrees. TIDAL keeps its own sidebar animation.
  - Profile (6 toggles, `tools/profile-sidebar.mjs`):
    - Before: avg 6.20ms, p50 4.20ms, p95 8.30ms, p99 58.50ms, max 125.10ms; 37 frames >16.7ms, 24 >33.3ms, 2 >100ms; RecalcStyle 1401.2ms, Layout 66.2ms, Task 2761.8ms.
    - After: avg 5.49ms, p50 4.20ms, p95 4.30ms, p99 62.60ms, max 91.80ms; 25 frames >16.7ms, 18 >33.3ms, 0 >100ms; RecalcStyle 1043.5ms, Layout 49.4ms, Task 1679.6ms.
  - Residual ~174ms RecalcStyle per toggle is TIDAL's own sidebar animation (isolated by disabling individual CSS rules: removing blur/art filters/universal font after our transitions made no further difference).
- [x] **Fix 3 — Load only what's visible**: `RD.lazyScan()` (rAF-batched, on scroll/resize/mutation/5s) marks distant sections with `.rd-offscreen` (`content-visibility:auto; contain-intrinsic-size:auto 480px`) and sets `loading="lazy" decoding="async"` on far off-screen images, restoring `eager` near the viewport; class/attribute changes only, never removes/rebuilds TIDAL DOM. `RD.setVisibility()` + `visibilitychange` + Tauri window resize-to-0 (Windows minimize) adds `.rd-hidden`, hiding glow/backdrop, pausing CSS animations/transitions and the 1s poll; plugins receive `rd:visibility` to suspend the visualiser. Verified: 5 offscreen sections, 109 lazy images, glow/backdrop hidden & animations paused when hidden, playback OK, geometry unchanged.
- [ ] **Fix 4 — Artwork coverage**: finish each page/component below

## Artwork / custom-style coverage inventory
To verify one by one (pages and components our CSS currently misses):

### Pages
1. Home / For you
2. Explore / Browse
3. Feed
4. My Collection (Playlists, Albums, Tracks, Videos, Artists, Purchases, Save for Later)
5. Mixes & Radio
6. Studio
7. Search (results + search popover)
8. Album / Playlist / Artist / Track detail pages
9. Lyrics / Now Playing full-screen view
10. Play queue panel
11. Settings (General, Account, About)
12. Upgrade / checkout / promo pages (deliberately de-cluttered)
13. Login / OAuth page (deliberately untouched — TIDAL's own)

### Components
1. Sidebar navigation items + badges/counters
2. Top header (back/forward, search, profile menu, version badge)
3. Footer player (artwork, title/artist, progress, volume, quality badge, queue button)
4. Album / playlist / artist cards (hover lift, 8px art radius)
5. Track list rows and cover thumbnails
6. Hero / featured banners and editorial tiles
7. Play queue / now-playing cell artwork
8. Now Playing large tilted artwork + vinyl view
9. Crossfading blurred artwork backdrop + player-bar glow
10. Context menus, dropdowns, dialogs, popovers (floating surfaces)
11. Scrollbars, hover/focus states, active indicators
12. Mini player, focus mode, command palette, toasts (plugins)
