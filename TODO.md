# rustidal TODO

## Progress
- [x] Proof of login + full-length DRM playback in WebView2 (CDM attached, FLAC, 460s track)
- [x] Core shell, design tokens, lazy plugin loader, persistent session
- [x] **Fix 1 — Overflow**: removed `position:relative` on `playerContent` (breaks `display:contents` grid) and stopped shrinking `#footerPlayer` below its content; switched to TIDAL's own layout variables (`--miniPlayerHeight: 80px`, `--miniPlayerClearance`, `--headerHeight: 56px`) and removed stacked padding on layout containers. Verified at 800x560, 1280x800, 1536x864@125%, 1280x720@150%, 1280x720@200%, 640x400@200%: all player controls inside the footer and viewport, no document overflow.

## Next
- [ ] **Fix 2 — Sidebar lag**: profile before/after, report frame times
- [ ] **Fix 3 — Load only what's visible**: lazy images, `content-visibility: auto`, pause visualiser/glow/animations when hidden/minimised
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
