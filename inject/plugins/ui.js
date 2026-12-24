/* rustidal UI toolkit (sector I): command palette, settings panel, copy actions,
 * quality badge, hide-clutter, UI click sounds and scroll-to-change volume.
 *
 * One lazily built overlay root (#rd-ui-root) is shared by every dialog; the
 * plugin is loaded once per enabled UI toggle, so this file uses a ref-counted
 * singleton on window.__RD_UI_TOOLKIT and tears everything down at zero.
 *
 * Class contract (all injected from this file; base.css owns the tokens):
 *   #rd-ui-root, .rd-scrim, .rd-dialog, .rd-dialog-head, .rd-dialog-title,
 *   .rd-dialog-body, .rd-icon-btn, .rd-palette, .rd-palette-input,
 *   .rd-palette-list, .rd-palette-item(.is-active), .rd-palette-item-label,
 *   .rd-palette-item-hint, .rd-palette-empty, .rd-settings, .rd-settings-body,
 *   .rd-section, .rd-section-title, .rd-subtitle, .rd-row, .rd-row-label,
 *   .rd-switch, .rd-theme-grid, .rd-chip, .rd-field, .rd-input, .rd-textarea,
 *   .rd-btn, .rd-btn-primary, .rd-color, .rd-kbd-input, .rd-check-row,
 *   .rd-stat-row, .rd-stat-title, .rd-stat-time, .rd-muted, .rd-toast-stack,
 *   .rd-toast, .rd-quality-badge, .rd-gear-button(.rd-gear-fallback),
 *   .rd-clutter-hidden, .rd-file.
 */
(function (RD) {
  'use strict';

  // ---- singleton shared by every ui.js load (one per enabled UI toggle) ----
  var shared = window.__RD_UI_TOOLKIT;
  if (!shared) shared = window.__RD_UI_TOOLKIT = createToolkit();
  shared.refs += 1;
  var released = false;
  return {
    destroy: function () {
      if (released) return;
      released = true;
      shared.refs -= 1;
      if (shared.refs <= 0) {
        try { shared.teardown(); } catch (e) { console.warn('[rustidal] ui teardown', e); }
        window.__RD_UI_TOOLKIT = null;
      }
    }
  };

  function createToolkit() {
    var CSS_ID = 'rd-plugin-ui';
    var GEAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/>' +
      '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

    var TOGGLE_LABELS = {
      discord_rich_presence: 'Discord Rich Presence',
      scrobble_lastfm: 'Scrobble to Last.fm',
      scrobble_listenbrainz: 'Scrobble to ListenBrainz',
      theme_override: 'Theme override',
      mini_player: 'Mini player',
      focus_mode: 'Focus mode',
      compact_list: 'Compact list',
      immersive_lyrics: 'Immersive lyrics',
      vinyl_disc: 'Vinyl disc',
      audio_visualiser: 'Audio visualiser',
      equaliser: 'Equaliser',
      ui_click_sounds: 'UI click sounds',
      global_hotkeys: 'Global hotkeys',
      media_keys: 'Media keys',
      tray_icon: 'Tray icon',
      sleep_timer: 'Sleep timer',
      scroll_volume: 'Scroll to change volume',
      listening_stats: 'Listening stats',
      local_now_playing_api: 'Local now-playing API',
      command_palette: 'Command palette',
      shortcut_editor: 'Shortcut editor',
      theme_picker: 'Theme picker',
      copy_actions: 'Copy actions',
      quality_badge: 'Quality badge',
      listening_recap: 'Listening recap',
      auto_pause_tracks: 'Auto-pause after N tracks',
      stream_overlay: 'Stream overlay',
      hide_clutter: 'Hide clutter',
      performance_mode: 'Performance mode'
    };
    var TOGGLE_GROUPS = [
      { title: 'Playback & player', keys: ['mini_player', 'focus_mode', 'compact_list', 'vinyl_disc', 'immersive_lyrics', 'audio_visualiser', 'equaliser', 'quality_badge', 'scroll_volume'] },
      { title: 'Appearance', keys: ['theme_override', 'theme_picker', 'hide_clutter', 'performance_mode'] },
      { title: 'Interface', keys: ['command_palette', 'shortcut_editor', 'copy_actions', 'ui_click_sounds', 'listening_stats', 'listening_recap'] },
      { title: 'Integrations & system', keys: ['discord_rich_presence', 'scrobble_lastfm', 'scrobble_listenbrainz', 'local_now_playing_api', 'stream_overlay', 'media_keys', 'global_hotkeys', 'tray_icon', 'sleep_timer', 'auto_pause_tracks'] }
    ];
    var THEMES = [
      { value: '', label: 'Default' },
      { value: 'oled', label: 'OLED' },
      { value: 'mono', label: 'Mono' },
      { value: 'cover', label: 'Cover' },
      { value: 'transparent', label: 'Transparent' },
      { value: 'transparent-accent', label: 'Transparent + accent' },
      { value: 'custom', label: 'Custom' }
    ];
    var SHORTCUT_LABELS = {
      commandPalette: 'Command palette',
      toggleSidebar: 'Toggle sidebar',
      playPause: 'Play / pause',
      nextTrack: 'Next track',
      previousTrack: 'Previous track',
      focusMode: 'Focus mode',
      miniPlayer: 'Mini player'
    };
    var DEFAULT_BINDINGS = {
      commandPalette: 'Ctrl+K',
      toggleSidebar: 'Ctrl+B',
      playPause: 'MediaPlayPause',
      nextTrack: 'MediaNextTrack',
      previousTrack: 'MediaPrevTrack',
      focusMode: 'Ctrl+Shift+F',
      miniPlayer: 'Ctrl+Shift+M'
    };

    var CSS_LINES = [
      '#rd-ui-root { position: fixed; inset: 0; z-index: 12000; pointer-events: none; }',
      '#rd-ui-root > * { pointer-events: auto; }',
      '#rd-ui-root .rd-scrim { position: fixed; inset: 0; display: flex; align-items: flex-start; justify-content: center; padding: 88px 16px 24px; background: rgba(0, 0, 0, 0.52); animation: rd-ui-fade 140ms ease-out; }',
      '#rd-ui-root .rd-dialog { width: min(600px, 100%); max-height: min(78vh, 780px); display: flex; flex-direction: column; overflow: hidden; outline: none; }',
      '#rd-ui-root .rd-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--rd-border); flex: 0 0 auto; }',
      '#rd-ui-root .rd-dialog-title { margin: 0; font-size: var(--rd-fs-2); font-weight: 600; color: var(--rd-text); }',
      '#rd-ui-root .rd-dialog-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 8px 16px 16px; }',
      '#rd-ui-root .rd-icon-btn { width: 28px; height: 28px; display: grid; place-items: center; padding: 0; border: 1px solid transparent; border-radius: var(--rd-r-btn); background: transparent; color: var(--rd-text-dim); font-size: 18px; line-height: 1; cursor: pointer; }',
      '#rd-ui-root .rd-icon-btn:hover { background: rgba(255, 255, 255, 0.06); color: var(--rd-text); }',
      '#rd-ui-root :focus-visible { outline: 2px solid var(--rd-accent); outline-offset: 2px; }',
      '#rd-ui-root .rd-palette { width: min(640px, 100%); max-height: min(64vh, 560px); }',
      '#rd-ui-root .rd-palette-input { width: 100%; padding: 14px 16px; border: none; border-bottom: 1px solid var(--rd-border); background: transparent; color: var(--rd-text); font-size: var(--rd-fs-2); font-family: var(--rd-font); outline: none; }',
      '#rd-ui-root .rd-palette-input::placeholder { color: var(--rd-text-dim); }',
      '#rd-ui-root .rd-palette-list { list-style: none; margin: 0; padding: 8px; overflow-y: auto; flex: 1 1 auto; min-height: 0; }',
      '#rd-ui-root .rd-palette-item { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 8px 12px; border-radius: var(--rd-r-btn); cursor: pointer; color: var(--rd-text-dim); }',
      '#rd-ui-root .rd-palette-item.is-active { background: rgba(255, 255, 255, 0.08); color: var(--rd-text); }',
      '#rd-ui-root .rd-palette-item-label { font-size: var(--rd-fs-2); }',
      '#rd-ui-root .rd-palette-item-hint { font-size: var(--rd-fs-1); color: var(--rd-text-dim); white-space: nowrap; }',
      '#rd-ui-root .rd-palette-empty { padding: 16px 12px; font-size: var(--rd-fs-2); color: var(--rd-text-dim); }',
      '#rd-ui-root .rd-settings { width: min(600px, 100%); }',
      '#rd-ui-root .rd-settings-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 16px 16px; }',
      '#rd-ui-root .rd-section { padding: 12px 0; border-top: 1px solid var(--rd-border); }',
      '#rd-ui-root .rd-section:first-child { border-top: none; }',
      '#rd-ui-root .rd-section-title { margin: 0 0 8px; font-size: var(--rd-fs-1); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--rd-text-dim); }',
      '#rd-ui-root .rd-subtitle { margin: 12px 0 4px; font-size: var(--rd-fs-1); font-weight: 600; color: var(--rd-text); }',
      '#rd-ui-root .rd-subtitle:first-of-type { margin-top: 4px; }',
      '#rd-ui-root .rd-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; padding: 3px 0; }',
      '#rd-ui-root .rd-row-label { font-size: var(--rd-fs-2); color: var(--rd-text); }',
      '#rd-ui-root .rd-switch { width: 16px; height: 16px; accent-color: var(--rd-accent); cursor: pointer; }',
      '#rd-ui-root .rd-theme-grid { display: flex; flex-wrap: wrap; gap: 8px; }',
      '#rd-ui-root .rd-chip { padding: 6px 10px; border: 1px solid var(--rd-border); border-radius: 999px; background: transparent; color: var(--rd-text-dim); font-size: var(--rd-fs-1); font-family: var(--rd-font); cursor: pointer; transition: background-color var(--rd-t-fast), color var(--rd-t-fast), border-color var(--rd-t-fast); }',
      '#rd-ui-root .rd-chip:hover { background: rgba(255, 255, 255, 0.06); color: var(--rd-text); }',
      '#rd-ui-root .rd-chip[aria-pressed="true"] { border-color: var(--rd-accent); color: var(--rd-accent); background: rgba(255, 255, 255, 0.08); }',
      '#rd-ui-root .rd-field { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }',
      '#rd-ui-root .rd-input, #rd-ui-root .rd-textarea { background: rgba(0, 0, 0, 0.28); color: var(--rd-text); border: 1px solid var(--rd-border); border-radius: var(--rd-r-btn); padding: 8px 10px; font-size: var(--rd-fs-2); font-family: var(--rd-font); }',
      '#rd-ui-root .rd-textarea { resize: vertical; min-height: 96px; font-family: Consolas, "Segoe UI Mono", monospace; font-size: var(--rd-fs-1); line-height: 1.5; }',
      '#rd-ui-root .rd-btn { padding: 6px 12px; border: 1px solid var(--rd-border); border-radius: var(--rd-r-btn); background: transparent; color: var(--rd-text-dim); font-size: var(--rd-fs-1); font-family: var(--rd-font); cursor: pointer; transition: background-color var(--rd-t-fast), color var(--rd-t-fast); }',
      '#rd-ui-root .rd-btn:hover { background: rgba(255, 255, 255, 0.06); color: var(--rd-text); }',
      '#rd-ui-root .rd-btn-primary { border-color: var(--rd-accent); color: var(--rd-accent); }',
      '#rd-ui-root .rd-color { width: 48px; height: 28px; padding: 2px; border: 1px solid var(--rd-border); border-radius: 8px; background: transparent; cursor: pointer; }',
      '#rd-ui-root .rd-kbd-input { width: 180px; text-align: right; background: rgba(0, 0, 0, 0.28); color: var(--rd-text); border: 1px solid var(--rd-border); border-radius: var(--rd-r-btn); padding: 6px 10px; font-size: var(--rd-fs-1); font-family: Consolas, "Segoe UI Mono", monospace; cursor: pointer; }',
      '#rd-ui-root .rd-kbd-input:focus { border-color: var(--rd-accent); outline: none; }',
      '#rd-ui-root .rd-check-row { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: var(--rd-fs-1); color: var(--rd-text-dim); }',
      '#rd-ui-root .rd-check-row input { width: 14px; height: 14px; accent-color: var(--rd-accent); }',
      '#rd-ui-root .rd-check-row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '#rd-ui-root .rd-muted { margin: 8px 0 0; font-size: var(--rd-fs-1); color: var(--rd-text-dim); line-height: 1.5; }',
      '#rd-ui-root .rd-stat-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid var(--rd-border); font-size: var(--rd-fs-1); }',
      '#rd-ui-root .rd-stat-title { font-size: var(--rd-fs-2); color: var(--rd-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '#rd-ui-root .rd-stat-time { color: var(--rd-text-dim); white-space: nowrap; }',
      '#rd-ui-root .rd-toast-stack { position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 8px; z-index: 13000; pointer-events: none; }',
      '#rd-ui-root .rd-toast { max-width: min(420px, 80vw); padding: 8px 14px; border: 1px solid var(--rd-border); border-radius: 999px; background: var(--rd-panel-solid); color: var(--rd-text); font-size: var(--rd-fs-1); box-shadow: var(--rd-shadow); animation: rd-ui-toast 160ms ease-out; pointer-events: auto; }',
      '.rd-quality-badge { display: inline-flex; align-items: center; height: 16px; padding: 0 6px; margin-left: 8px; border: 1px solid var(--rd-border); border-radius: 999px; background: rgba(255, 255, 255, 0.06); color: var(--rd-text-dim); font-size: 10px; line-height: 1; letter-spacing: 0.02em; vertical-align: middle; }',
      '.rd-quality-badge[hidden] { display: none !important; }',
      '.rd-gear-button { display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 1px solid transparent; border-radius: var(--rd-r-btn); background: transparent; color: var(--rd-text-dim); cursor: pointer; }',
      '.rd-gear-button:hover { background: rgba(255, 255, 255, 0.06); color: var(--rd-text); }',
      '.rd-gear-button svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }',
      '.rd-gear-button.rd-gear-fallback { position: fixed; right: 16px; bottom: 92px; z-index: 11900; background: var(--rd-panel-solid); border-color: var(--rd-border); }',
      '.rd-clutter-hidden { display: none !important; }',
      '@keyframes rd-ui-fade { from { opacity: 0; } to { opacity: 1; } }',
      '@keyframes rd-ui-toast { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }',
      '@media (prefers-reduced-motion: reduce) { #rd-ui-root .rd-scrim, #rd-ui-root .rd-toast { animation: none; } }'
    ];
    var CSS = CSS_LINES.join('\n');

    var slice = Array.prototype.slice;
    var disposers = [];
    var toastTimers = [];
    var root = null;
    var palette = null;
    var settingsDialog = null;
    var activeClose = null;
    var gear = null;
    var badge = null;
    var audioCtx = null;
    var lastWheel = 0;
    var clutterApplied = [];
    var observer = null;
    var observerTimer = 0;

    // ---------------------------------------------------------------- helpers
    function el(tag, cls, text) {
      var node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }
    function q(sel, from) { return (from || document).querySelector(sel); }
    function qa(sel, from) { return slice.call((from || document).querySelectorAll(sel)); }
    function remove(node) { if (node && node.parentNode) node.parentNode.removeChild(node); }
    function listen(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      disposers.push(function () { target.removeEventListener(type, fn, opts); });
    }
    function cssAttr(value) {
      return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    }
    function warn(what, err) { console.warn('[rustidal] ui ' + what, err); }

    function setToggle(key, value) {
      RD.invoke('rd_set_toggle', { key: key, value: !!value }).catch(function (e) {
        warn('toggle', e);
        toast('Could not update setting');
      });
    }
    function saveSetting(key, value) {
      RD.invoke('rd_set_setting', { key: key, value: value }).catch(function (e) {
        warn('setting ' + key, e);
        toast('Could not save setting');
      });
    }

    // ------------------------------------------------------------ overlay root
    function ensureRoot() {
      if (root && document.documentElement.contains(root)) return root;
      root = el('div');
      root.id = 'rd-ui-root';
      document.body.appendChild(root);
      return root;
    }

    // ------------------------------------------------------------ focus trap
    function trapFocus(container, onEscape) {
      function focusables() {
        var nodes = qa('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', container);
        return nodes.filter(function (n) { return n.offsetParent !== null || n === document.activeElement; });
      }
      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onEscape();
          return;
        }
        if (e.key !== 'Tab') return;
        var list = focusables();
        if (!list.length) { e.preventDefault(); if (container.focus) container.focus(); return; }
        var first = list[0];
        var last = list[list.length - 1];
        var active = document.activeElement;
        if (e.shiftKey && (active === first || !container.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !container.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
      function onFocusIn(e) {
        if (container.contains(e.target)) return;
        var first = q('input, textarea, button, [tabindex]', container);
        (first || container).focus();
      }
      container.addEventListener('keydown', onKey);
      document.addEventListener('focusin', onFocusIn, true);
      return function release() {
        container.removeEventListener('keydown', onKey);
        document.removeEventListener('focusin', onFocusIn, true);
      };
    }

    function closeActive() {
      if (activeClose) {
        var close = activeClose;
        activeClose = null;
        try { close(); } catch (e) { warn('close dialog', e); }
      }
    }

    // ----------------------------------------------------------------- toasts
    function ensureToastStack() {
      var r = ensureRoot();
      var stack = q('.rd-toast-stack', r);
      if (!stack) {
        stack = el('div', 'rd-toast-stack');
        stack.setAttribute('role', 'status');
        stack.setAttribute('aria-live', 'polite');
        r.appendChild(stack);
      }
      return stack;
    }
    function toast(message) {
      if (RD.hidden) return;
      var stack = ensureToastStack();
      var node = el('div', 'rd-toast', message);
      stack.appendChild(node);
      while (stack.children.length > 3) remove(stack.firstChild);
      var timer = setTimeout(function () { remove(node); }, 2600);
      toastTimers.push(timer);
      node.addEventListener('click', function () { clearTimeout(timer); remove(node); });
    }

    // --------------------------------------------------------------- features
    function settingsEnabled() {
      return !!(RD.on('command_palette') || RD.on('theme_picker') || RD.on('shortcut_editor') || RD.on('hide_clutter'));
    }

    function toggleLabel(key) {
      if (TOGGLE_LABELS[key]) return TOGGLE_LABELS[key];
      return key.replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    }
    function shortcutLabel(key) {
      if (SHORTCUT_LABELS[key]) return SHORTCUT_LABELS[key];
      return toggleLabel(key);
    }

    // ------------------------------------------------------- command palette
    function fuzzyScore(query, text) {
      if (!query) return 1;
      var ql = query.toLowerCase();
      var tl = String(text || '').toLowerCase();
      var qi = 0;
      var score = 0;
      var last = -1;
      for (var i = 0; i < tl.length && qi < ql.length; i++) {
        if (tl.charAt(i) !== ql.charAt(qi)) continue;
        score += last === i - 1 ? 3 : 1;
        if (i === 0 || tl.charAt(i - 1) === ' ') score += 2;
        last = i;
        qi++;
      }
      return qi === ql.length ? score : -1;
    }

    function findButton(re) {
      var buttons = qa('#footerPlayer button, button');
      for (var i = 0; i < buttons.length; i++) {
        var label = (buttons[i].getAttribute('aria-label') || buttons[i].textContent || '').trim();
        if (re.test(label)) return buttons[i];
      }
      return null;
    }

    function paletteActions() {
      var actions = [];
      function add(id, label, hint, run) { actions.push({ id: id, label: label, hint: hint || '', run: run }); }
      var np = RD.now;
      add('playpause', np && np.playing ? 'Pause' : 'Play', 'Playback', function () { RD.action('playpause'); });
      add('next', 'Next track', 'Playback', function () { RD.action('next'); });
      add('previous', 'Previous track', 'Playback', function () { RD.action('previous'); });
      add('shuffle', 'Shuffle', 'Toggle shuffle', function () {
        var b = q('[data-test="shuffle"]') || findButton(/shuffle/i);
        if (b) b.click(); else toast('Shuffle control not found');
      });
      add('repeat', 'Repeat', 'Cycle repeat mode', function () {
        var b = q('[data-test="repeat"]') || findButton(/repeat/i);
        if (b) b.click(); else toast('Repeat control not found');
      });
      function toggleEntry(key, title) {
        var on = RD.on(key);
        add('toggle-' + key, (on ? 'Disable ' : 'Enable ') + title, 'Toggle', function () { setToggle(key, !on); });
      }
      toggleEntry('focus_mode', 'focus mode');
      toggleEntry('mini_player', 'mini player');
      toggleEntry('compact_list', 'compact list');
      toggleEntry('vinyl_disc', 'vinyl disc');
      toggleEntry('immersive_lyrics', 'lyrics');
      if (RD.on('theme_picker')) add('themes', 'Themes', 'Appearance', function () { openSettings('theme'); });
      add('stats', 'Listening stats', 'History', openStats);
      if (RD.on('listening_recap')) add('recap', 'Listening recap', 'History', openStats);
      if (RD.on('copy_actions')) {
        add('copy-link', 'Copy track link', 'Clipboard', copyTrackLink);
        add('copy-lyrics', 'Copy lyrics', 'Clipboard', copyLyrics);
        add('copy-now', 'Copy now playing', 'Clipboard', copyNowPlaying);
      }
      add('settings', 'Open settings', 'rustidal', function () { openSettings(); });
      add('sidebar', 'Toggle sidebar', 'Layout', function () { RD.action('toggleSidebar'); });
      if (RD.on('hide_clutter')) add('clutter', 'Hide clutter', 'Appearance', function () { openSettings('clutter'); });
      return actions;
    }

    function filterActions(actions, query) {
      if (!query) return actions.slice(0, 50);
      var scored = [];
      actions.forEach(function (action) {
        var score = Math.max(
          fuzzyScore(query, action.label),
          fuzzyScore(query, action.hint) - 2,
          fuzzyScore(query, action.id) - 2
        );
        if (score >= 0) scored.push({ action: action, score: score });
      });
      scored.sort(function (a, b) { return b.score - a.score; });
      return scored.slice(0, 50).map(function (s) { return s.action; });
    }

    function renderPalette() {
      if (!palette) return;
      var list = palette.list;
      var input = palette.input;
      list.textContent = '';
      var items = palette.items;
      if (!items.length) {
        var empty = el('li', 'rd-palette-empty', 'No matching commands');
        empty.setAttribute('role', 'presentation');
        list.appendChild(empty);
        palette.selected = -1;
        input.removeAttribute('aria-activedescendant');
        return;
      }
      if (palette.selected < 0 || palette.selected >= items.length) palette.selected = 0;
      items.forEach(function (action, index) {
        var li = el('li', 'rd-palette-item');
        li.id = 'rd-palette-opt-' + index;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', index === palette.selected ? 'true' : 'false');
        li.setAttribute('data-rd-index', String(index));
        if (index === palette.selected) li.classList.add('is-active');
        li.appendChild(el('span', 'rd-palette-item-label', action.label));
        if (action.hint) li.appendChild(el('span', 'rd-palette-item-hint', action.hint));
        list.appendChild(li);
      });
      input.setAttribute('aria-activedescendant', 'rd-palette-opt-' + palette.selected);
      var selected = list.children[palette.selected];
      if (selected && selected.scrollIntoView) selected.scrollIntoView({ block: 'nearest' });
    }

    function runPaletteIndex(index) {
      if (!palette) return;
      var action = palette.items[index];
      if (!action) return;
      var run = action.run;
      palette.close();
      try { run(); } catch (e) { warn('palette action', e); }
    }

    function openPalette() {
      if (!RD.on('command_palette')) return;
      if (palette) { palette.input.focus(); return; }
      closeActive();
      var previous = document.activeElement;
      var overlay = el('div', 'rd-scrim');
      overlay.setAttribute('data-rd', 'palette');
      var panel = el('div', 'rd-dialog rd-palette rd-floating');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-label', 'Command palette');
      panel.tabIndex = -1;
      var input = el('input', 'rd-palette-input');
      input.type = 'text';
      input.placeholder = 'Type a command…';
      input.setAttribute('aria-label', 'Search commands');
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-expanded', 'true');
      input.setAttribute('aria-controls', 'rd-palette-list');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('spellcheck', 'false');
      var list = el('ul', 'rd-palette-list');
      list.id = 'rd-palette-list';
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', 'Commands');
      panel.appendChild(input);
      panel.appendChild(list);
      overlay.appendChild(panel);
      ensureRoot().appendChild(overlay);

      var release = null;
      function close() {
        if (!palette) return;
        if (release) release();
        remove(overlay);
        palette = null;
        activeClose = null;
        if (previous && previous.focus) { try { previous.focus(); } catch (e) {} }
      }
      release = trapFocus(panel, close);

      palette = { overlay: overlay, panel: panel, input: input, list: list, all: paletteActions(), items: [], selected: 0, close: close };
      palette.items = palette.all.slice(0, 50);
      renderPalette();
      input.addEventListener('input', function () {
        if (!palette) return;
        palette.items = filterActions(palette.all, input.value.trim());
        palette.selected = 0;
        renderPalette();
      });
      input.addEventListener('keydown', function (e) {
        if (!palette) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!palette.items.length) return;
          var delta = e.key === 'ArrowDown' ? 1 : -1;
          palette.selected = (palette.selected + delta + palette.items.length) % palette.items.length;
          renderPalette();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (palette.items.length) runPaletteIndex(palette.selected);
        }
      });
      list.addEventListener('click', function (e) {
        var li = e.target && e.target.closest ? e.target.closest('[data-rd-index]') : null;
        if (li) runPaletteIndex(Number(li.getAttribute('data-rd-index')));
      });
      list.addEventListener('mousemove', function (e) {
        if (!palette) return;
        var li = e.target && e.target.closest ? e.target.closest('[data-rd-index]') : null;
        if (!li) return;
        var index = Number(li.getAttribute('data-rd-index'));
        if (index !== palette.selected) { palette.selected = index; renderPalette(); }
      });
      overlay.addEventListener('mousedown', function (e) {
        if (e.target === overlay) { e.preventDefault(); close(); }
      });
      activeClose = close;
      input.focus();
    }

    function togglePalette() {
      if (palette) palette.close();
      else openPalette();
    }

    // ------------------------------------------------------- settings panel
    function section(id, title) {
      var sec = el('section', 'rd-section');
      sec.setAttribute('data-rd-section', id);
      if (title) sec.appendChild(el('h3', 'rd-section-title', title));
      return sec;
    }

    function toggleRow(key, on) {
      var row = el('label', 'rd-row');
      row.appendChild(el('span', 'rd-row-label', toggleLabel(key)));
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'rd-switch';
      input.checked = !!on;
      input.setAttribute('data-rd-toggle', key);
      row.appendChild(input);
      return row;
    }

    function sectionPlugins() {
      var sec = section('plugins', 'Features');
      var toggles = RD.settings.toggles || {};
      var seen = {};
      TOGGLE_GROUPS.forEach(function (group) {
        var keys = group.keys.filter(function (k) { return Object.prototype.hasOwnProperty.call(toggles, k); });
        if (!keys.length) return;
        sec.appendChild(el('div', 'rd-subtitle', group.title));
        keys.forEach(function (k) {
          seen[k] = true;
          sec.appendChild(toggleRow(k, toggles[k]));
        });
      });
      var rest = Object.keys(toggles).filter(function (k) { return !seen[k]; });
      if (rest.length) {
        sec.appendChild(el('div', 'rd-subtitle', 'Other'));
        rest.forEach(function (k) { sec.appendChild(toggleRow(k, toggles[k])); });
      }
      return sec;
    }

    function sectionTheme() {
      var sec = section('theme', 'Theme');
      var grid = el('div', 'rd-theme-grid');
      var themeName = String(RD.settings.theme || '');
      if (themeName === 'default') themeName = '';
      var current = RD.on('theme_override') ? themeName : '';
      THEMES.forEach(function (theme) {
        var chip = el('button', 'rd-chip', theme.label);
        chip.type = 'button';
        chip.setAttribute('data-rd-theme', theme.value);
        chip.setAttribute('aria-pressed', theme.value === current ? 'true' : 'false');
        grid.appendChild(chip);
      });
      sec.appendChild(grid);
      sec.appendChild(el('p', 'rd-muted', 'Theme override applies the selected theme instantly. Custom uses your CSS below.'));
      return sec;
    }

    function normalizeHex(value) {
      var v = String(value || '').trim();
      if (/^#[0-9a-f]{6}$/i.test(v)) return v;
      if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + v.charAt(1) + v.charAt(1) + v.charAt(2) + v.charAt(2) + v.charAt(3) + v.charAt(3);
      return '';
    }

    function sectionAccent() {
      var sec = section('accent', 'Accent colour');
      var row = el('div', 'rd-row');
      row.appendChild(el('span', 'rd-row-label', 'Accent'));
      var color = document.createElement('input');
      color.type = 'color';
      color.className = 'rd-color';
      color.value = normalizeHex(RD.settings.accent) || '#5CE1E6';
      color.setAttribute('data-rd-accent', '1');
      color.setAttribute('aria-label', 'Accent colour');
      row.appendChild(color);
      sec.appendChild(row);
      return sec;
    }

    function sectionCustomCss() {
      var sec = section('custom-css', 'Custom CSS');
      var area = el('textarea', 'rd-textarea');
      area.value = RD.settings.custom_css || '';
      area.rows = 5;
      area.setAttribute('data-rd-css', '1');
      area.setAttribute('aria-label', 'Custom CSS');
      area.setAttribute('spellcheck', 'false');
      sec.appendChild(area);
      var row = el('div', 'rd-row');
      row.appendChild(el('span', 'rd-muted', 'Applied with the Custom theme.'));
      var save = el('button', 'rd-btn rd-btn-primary', 'Save CSS');
      save.type = 'button';
      save.setAttribute('data-rd-save-css', '1');
      row.appendChild(save);
      sec.appendChild(row);
      return sec;
    }

    function sectionShortcuts() {
      var sec = section('shortcuts', 'Keyboard shortcuts');
      var bindings = RD.settings.shortcut_bindings || {};
      Object.keys(bindings).forEach(function (key) {
        var row = el('label', 'rd-row');
        row.appendChild(el('span', 'rd-row-label', shortcutLabel(key)));
        var input = el('input', 'rd-kbd-input');
        input.type = 'text';
        input.readOnly = true;
        input.value = bindings[key];
        input.setAttribute('data-rd-binding', key);
        input.setAttribute('aria-label', shortcutLabel(key) + ' shortcut');
        row.appendChild(input);
        sec.appendChild(row);
      });
      var row2 = el('div', 'rd-row');
      row2.appendChild(el('span', 'rd-muted', 'Click a shortcut, then press the new combination. Esc cancels.'));
      var reset = el('button', 'rd-btn', 'Reset defaults');
      reset.type = 'button';
      reset.setAttribute('data-rd-reset-bindings', '1');
      row2.appendChild(reset);
      sec.appendChild(row2);
      return sec;
    }

    function sidebarItems() {
      var out = [];
      var seen = {};
      qa('[data-test^="sidebar-"]').forEach(function (node) {
        var value = node.getAttribute('data-test') || '';
        if (!value || /^sidebar-(expand|collapse)$/.test(value) || seen[value]) return;
        seen[value] = true;
        var label = (node.getAttribute('aria-label') || node.textContent || value).replace(/\s+/g, ' ').trim();
        out.push({ value: value, label: label ? label.slice(0, 48) : value });
      });
      return out;
    }

    function homeSections() {
      var main = q('[data-test="main"]') || q('main') || q('#main');
      if (!main) return [];
      var out = [];
      var seen = {};
      function take(node) {
        if (out.length >= 40) return;
        var rect = node.getBoundingClientRect ? node.getBoundingClientRect() : { height: 1 };
        if (rect.height < 60) return;
        var testId = node.getAttribute('data-test') || '';
        var heading = q('h1, h2, h3, [role="heading"]', node);
        var text = heading ? (heading.textContent || '') : '';
        text = text.replace(/\s+/g, ' ').trim();
        var value;
        var label;
        if (testId) { value = testId; label = text || testId; }
        else if (text) { value = 'text:' + text; label = text; }
        else return;
        if (seen[value]) return;
        seen[value] = true;
        out.push({ value: value, label: label.slice(0, 48) });
      }
      qa('section', main).forEach(take);
      if (!out.length) {
        slice.call(main.children).forEach(function (child) {
          if (child.getAttribute && (child.getAttribute('data-test') || child.tagName === 'SECTION')) take(child);
        });
      }
      return out;
    }

    function clutterRow(kind, value, label, checked) {
      var row = el('label', 'rd-check-row');
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = !!checked;
      input.setAttribute('data-rd-clutter', kind);
      input.setAttribute('data-rd-value', value);
      row.appendChild(input);
      row.appendChild(el('span', null, label || value));
      return row;
    }

    function sectionClutter() {
      var sec = section('clutter', 'Hide clutter');
      var settings = RD.settings || {};
      var hiddenSidebar = settings.hidden_sidebar_items || [];
      var hiddenHome = settings.hidden_home_sections || [];
      var side = sidebarItems();
      var home = homeSections();

      sec.appendChild(el('div', 'rd-subtitle', 'Sidebar'));
      if (!side.length) sec.appendChild(el('p', 'rd-muted', 'No sidebar items detected on this page.'));
      side.forEach(function (item) {
        sec.appendChild(clutterRow('sidebar', item.value, item.label, hiddenSidebar.indexOf(item.value) !== -1));
      });
      var extraSide = hiddenSidebar.filter(function (v) {
        return !side.some(function (item) { return item.value === v; });
      });
      extraSide.forEach(function (v) { sec.appendChild(clutterRow('sidebar', v, v, true)); });

      sec.appendChild(el('div', 'rd-subtitle', 'Home sections'));
      if (!home.length) sec.appendChild(el('p', 'rd-muted', 'No home sections detected on this page.'));
      home.forEach(function (item) {
        sec.appendChild(clutterRow('home', item.value, item.label, hiddenHome.indexOf(item.value) !== -1));
      });
      var extraHome = hiddenHome.filter(function (v) {
        return !home.some(function (item) { return item.value === v; });
      });
      extraHome.forEach(function (v) { sec.appendChild(clutterRow('home', v, v, true)); });

      sec.appendChild(el('p', 'rd-muted', 'Hidden items are styled with CSS only; TIDAL keeps its DOM.'));
      return sec;
    }

    function sectionData() {
      var sec = section('data', 'Import / export');
      var row = el('div', 'rd-row');
      var exportBtn = el('button', 'rd-btn', 'Export .json');
      exportBtn.type = 'button';
      exportBtn.setAttribute('data-rd-export', '1');
      var importBtn = el('button', 'rd-btn', 'Import .json');
      importBtn.type = 'button';
      importBtn.setAttribute('data-rd-import', '1');
      row.appendChild(exportBtn);
      row.appendChild(importBtn);
      sec.appendChild(row);
      var file = document.createElement('input');
      file.type = 'file';
      file.accept = '.json,application/json';
      file.hidden = true;
      file.setAttribute('data-rd-file', '1');
      sec.appendChild(file);
      sec.appendChild(el('p', 'rd-muted', 'Export contains your saved settings, including service tokens.'));
      return sec;
    }

    function renderSettingsBody(body) {
      var scroll = body.scrollTop;
      body.textContent = '';
      body.appendChild(sectionPlugins());
      if (RD.on('theme_picker')) {
        body.appendChild(sectionTheme());
        body.appendChild(sectionAccent());
        body.appendChild(sectionCustomCss());
      }
      if (RD.on('shortcut_editor')) body.appendChild(sectionShortcuts());
      if (RD.on('hide_clutter')) body.appendChild(sectionClutter());
      if (RD.on('theme_picker') || RD.on('shortcut_editor')) body.appendChild(sectionData());
      body.scrollTop = scroll;
    }

    function focusSelector(node) {
      if (!node || !node.getAttribute) return '';
      var toggle = node.getAttribute('data-rd-toggle');
      if (toggle) return '[data-rd-toggle="' + cssAttr(toggle) + '"]';
      var clutter = node.getAttribute('data-rd-clutter');
      if (clutter) return '[data-rd-clutter="' + cssAttr(clutter) + '"][data-rd-value="' + cssAttr(node.getAttribute('data-rd-value')) + '"]';
      var binding = node.getAttribute('data-rd-binding');
      if (binding) return '[data-rd-binding="' + cssAttr(binding) + '"]';
      return '';
    }

    function renderSettingsIfIdle() {
      if (!settingsDialog) return;
      var active = document.activeElement;
      var inPanel = active && settingsDialog.body.contains(active);
      if (inPanel && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && !active.readOnly && (active.type === 'text' || active.type === 'search')))) return;
      var selector = inPanel ? focusSelector(active) : '';
      var scroll = settingsDialog.body.scrollTop;
      renderSettingsBody(settingsDialog.body);
      settingsDialog.body.scrollTop = scroll;
      if (selector) {
        var again = q(selector, settingsDialog.body);
        if (again && again.focus) { try { again.focus(); } catch (e) {} }
      }
    }

    function scrollToSection(id) {
      if (!settingsDialog) return;
      var sec = q('[data-rd-section="' + cssAttr(id) + '"]', settingsDialog.body);
      if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: 'start' });
    }

    function openSettings(sectionId) {
      if (!settingsEnabled()) return;
      if (settingsDialog) {
        if (sectionId) scrollToSection(sectionId);
        return;
      }
      closeActive();
      var previous = document.activeElement;
      var overlay = el('div', 'rd-scrim');
      overlay.setAttribute('data-rd', 'settings');
      var panel = el('div', 'rd-dialog rd-settings rd-floating');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-label', 'rustidal settings');
      panel.tabIndex = -1;
      var head = el('div', 'rd-dialog-head');
      head.appendChild(el('h2', 'rd-dialog-title', 'Settings'));
      var closeBtn = el('button', 'rd-icon-btn', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Close settings');
      closeBtn.addEventListener('click', function () { close(); });
      head.appendChild(closeBtn);
      var body = el('div', 'rd-settings-body');
      panel.appendChild(head);
      panel.appendChild(body);
      overlay.appendChild(panel);
      ensureRoot().appendChild(overlay);

      var release = null;
      function close() {
        if (!settingsDialog) return;
        if (release) release();
        remove(overlay);
        settingsDialog = null;
        activeClose = null;
        if (gear) gear.setAttribute('aria-expanded', 'false');
        if (previous && previous.focus) { try { previous.focus(); } catch (e) {} }
      }
      release = trapFocus(panel, close);

      // delegated controls (the body is rebuilt, its listeners stay on body)
      body.addEventListener('change', function (e) {
        var t = e.target;
        if (!t || !t.getAttribute) return;
        var toggleKey = t.getAttribute('data-rd-toggle');
        if (toggleKey) { setToggle(toggleKey, t.checked); return; }
        if (t.getAttribute('data-rd-accent')) {
          var hex = normalizeHex(t.value);
          if (hex) saveSetting('accent', hex);
          return;
        }
        var clutterKind = t.getAttribute('data-rd-clutter');
        if (clutterKind) { saveClutter(clutterKind, t.getAttribute('data-rd-value'), t.checked); return; }
        if (t.getAttribute('data-rd-file')) {
          importSettings(t.files && t.files[0]);
          t.value = '';
        }
      });
      body.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var themeChip = t.closest('[data-rd-theme]');
        if (themeChip) { applyTheme(themeChip.getAttribute('data-rd-theme')); return; }
        if (t.closest('[data-rd-save-css]')) {
          var area = q('[data-rd-css]', body);
          if (area) { saveSetting('custom_css', area.value); toast('Custom CSS saved'); }
          return;
        }
        if (t.closest('[data-rd-export]')) { exportSettings(); return; }
        if (t.closest('[data-rd-import]')) {
          var file = q('[data-rd-file]', body);
          if (file) file.click();
          return;
        }
        if (t.closest('[data-rd-reset-bindings]')) { resetBindings(); return; }
      });
      body.addEventListener('keydown', function (e) {
        var t = e.target;
        var bindingKey = t && t.getAttribute ? t.getAttribute('data-rd-binding') : '';
        if (!bindingKey) return;
        if (e.key === 'Tab') return; // keep keyboard navigation usable in the editor
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') { t.blur(); return; }
        var combo = comboFromEvent(e);
        if (!combo) return;
        t.value = combo;
        var bindings = {};
        var current = RD.settings.shortcut_bindings || {};
        Object.keys(current).forEach(function (k) { bindings[k] = current[k]; });
        bindings[bindingKey] = combo;
        saveSetting('shortcut_bindings', bindings);
        toast('Shortcut: ' + combo);
      });

      settingsDialog = { overlay: overlay, panel: panel, body: body, close: close };
      activeClose = close;
      if (gear) gear.setAttribute('aria-expanded', 'true');
      renderSettingsBody(body);
      if (sectionId) scrollToSection(sectionId);
      panel.focus();
    }

    function toggleSettings() {
      if (settingsDialog) settingsDialog.close();
      else openSettings();
    }

    function applyTheme(value) {
      var option = null;
      THEMES.forEach(function (t) { if (t.value === value) option = t; });
      if (!value) {
        setToggle('theme_override', false);
        toast('Theme override off');
        return;
      }
      RD.invoke('rd_set_setting', { key: 'theme', value: value }).then(function () {
        return RD.invoke('rd_set_toggle', { key: 'theme_override', value: true });
      }).then(function () {
        toast('Theme: ' + (option ? option.label : value));
      }).catch(function (e) {
        warn('theme', e);
        toast('Could not apply theme');
      });
    }

    function saveClutter(kind, value, checked) {
      var key = kind === 'sidebar' ? 'hidden_sidebar_items' : 'hidden_home_sections';
      var list = (RD.settings[key] || []).slice();
      var index = list.indexOf(value);
      if (checked && index === -1) list.push(value);
      else if (!checked && index !== -1) list.splice(index, 1);
      RD.settings[key] = list;
      applyClutter();
      saveSetting(key, list);
    }

    function resetBindings() {
      var bindings = {};
      Object.keys(DEFAULT_BINDINGS).forEach(function (k) { bindings[k] = DEFAULT_BINDINGS[k]; });
      var current = RD.settings.shortcut_bindings || {};
      Object.keys(current).forEach(function (k) { if (!bindings[k]) bindings[k] = current[k]; });
      saveSetting('shortcut_bindings', bindings);
      toast('Shortcuts reset');
    }

    function comboFromEvent(e) {
      var key = e.key;
      if (!key || key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta' || key === 'OS') return '';
      var parts = [];
      if (e.ctrlKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      if (e.metaKey) parts.push('Meta');
      if (key === ' ') key = 'Space';
      else if (key.length === 1) key = key.toUpperCase();
      parts.push(key);
      return parts.join('+');
    }

    function bindingMatches(binding, e) {
      if (!binding || /^media/i.test(binding)) return false;
      var parts = String(binding).split('+');
      var key = parts.pop();
      var need = { ctrl: false, alt: false, shift: false, meta: false };
      parts.forEach(function (part) {
        var p = part.toLowerCase();
        if (p === 'ctrl' || p === 'control') need.ctrl = true;
        else if (p === 'alt') need.alt = true;
        else if (p === 'shift') need.shift = true;
        else if (p === 'meta' || p === 'win' || p === 'cmd') need.meta = true;
      });
      if (!!e.ctrlKey !== need.ctrl || !!e.altKey !== need.alt || !!e.shiftKey !== need.shift || !!e.metaKey !== need.meta) return false;
      var eventKey = e.key || '';
      if (key === 'Space') return eventKey === ' ' || eventKey === 'Spacebar';
      return eventKey.toLowerCase() === key.toLowerCase();
    }

    // ------------------------------------------------------------- stats view
    function fmtDuration(seconds) {
      var total = Math.max(0, Math.round(Number(seconds) || 0));
      var minutes = Math.floor(total / 60);
      if (minutes < 60) return minutes + ' min';
      var hours = Math.floor(minutes / 60);
      return hours + ' h ' + (minutes % 60) + ' min';
    }
    function fmtDate(at) {
      try { return new Date(Number(at) * 1000).toLocaleDateString(); } catch (e) { return ''; }
    }
    function renderStats(body, result) {
      body.textContent = '';
      var entries = (result && result.entries) || [];
      var total = 0;
      entries.forEach(function (entry) { total += Number(entry.seconds) || 0; });
      body.appendChild(el('p', 'rd-muted', entries.length + ' plays · ' + fmtDuration(total)));
      if (!entries.length) {
        body.appendChild(el('p', 'rd-muted', 'No listening history yet.'));
        return;
      }
      entries.slice().reverse().slice(0, 100).forEach(function (entry) {
        var row = el('div', 'rd-stat-row');
        var left = el('div');
        left.appendChild(el('div', 'rd-stat-title', entry.title || 'Unknown track'));
        var meta = entry.artist || '';
        if (entry.at) meta += (meta ? ' · ' : '') + fmtDate(entry.at);
        left.appendChild(el('div', 'rd-muted', meta));
        row.appendChild(left);
        row.appendChild(el('div', 'rd-stat-time', fmtDuration(entry.seconds)));
        body.appendChild(row);
      });
    }

    function openStats() {
      closeActive();
      var previous = document.activeElement;
      var overlay = el('div', 'rd-scrim');
      overlay.setAttribute('data-rd', 'stats');
      var panel = el('div', 'rd-dialog rd-floating');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-label', 'Listening stats');
      panel.tabIndex = -1;
      var head = el('div', 'rd-dialog-head');
      head.appendChild(el('h2', 'rd-dialog-title', 'Listening stats'));
      var closeBtn = el('button', 'rd-icon-btn', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Close stats');
      head.appendChild(closeBtn);
      var body = el('div', 'rd-dialog-body');
      body.appendChild(el('p', 'rd-muted', 'Loading…'));
      panel.appendChild(head);
      panel.appendChild(body);
      overlay.appendChild(panel);
      ensureRoot().appendChild(overlay);

      var release = null;
      function close() {
        if (release) release();
        remove(overlay);
        activeClose = null;
        if (previous && previous.focus) { try { previous.focus(); } catch (e) {} }
      }
      release = trapFocus(panel, close);
      closeBtn.addEventListener('click', close);
      overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) { e.preventDefault(); close(); } });
      activeClose = close;
      panel.focus();
      RD.invoke('rd_stats').then(function (result) {
        renderStats(body, result);
        if (RD.on('listening_recap')) {
          return RD.invoke('rd_recap').then(function (recap) {
            body.appendChild(el('h3', 'rd-subtitle', 'Top artists'));
            var artists = (recap && recap.top_artists) || [];
            if (!artists.length) body.appendChild(el('p', 'rd-muted', 'No artists yet.'));
            artists.slice(0, 5).forEach(function (a) {
              var row = el('div', 'rd-stat-row');
              row.appendChild(el('span', 'rd-stat-title', a.name));
              row.appendChild(el('span', 'rd-stat-time', a.plays + ' plays'));
              body.appendChild(row);
            });
            body.appendChild(el('h3', 'rd-subtitle', 'Top albums'));
            var albums = (recap && recap.top_albums) || [];
            if (!albums.length) body.appendChild(el('p', 'rd-muted', 'No albums yet.'));
            albums.slice(0, 5).forEach(function (a) {
              var row = el('div', 'rd-stat-row');
              row.appendChild(el('span', 'rd-stat-title', a.name));
              row.appendChild(el('span', 'rd-stat-time', a.plays + ' plays'));
              body.appendChild(row);
            });
          });
        }
      }).catch(function (e) {
        warn('stats', e);
        body.textContent = '';
        body.appendChild(el('p', 'rd-muted', 'Could not load stats.'));
      });
    }

    // -------------------------------------------------------------- clipboard
    function fallbackCopy(text) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      remove(area);
      return ok;
    }
    function copyText(text, doneMessage) {
      if (!text) { toast('Nothing to copy'); return; }
      var done = function () { toast(doneMessage); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () {
          if (fallbackCopy(text)) done(); else toast('Copy failed');
        });
      } else if (fallbackCopy(text)) {
        done();
      } else {
        toast('Copy failed');
      }
    }
    function copyTrackLink() {
      var np = RD.now;
      copyText(np && np.track_url ? np.track_url : '', 'Track link copied');
    }
    function lyricsText() {
      var selectors = ['[data-test="lyrics"]', '[data-test="lyrics-container"]', '[class*="lyricsContainer"]', '[class*="lyrics"]', '[class*="Lyrics"]'];
      var best = '';
      selectors.forEach(function (sel) {
        qa(sel).forEach(function (node) {
          var text = (node.innerText || node.textContent || '').trim();
          if (text.length > best.length) best = text;
        });
      });
      if (!best) return '';
      var lines = best.split(/\n+/).map(function (line) {
        return line.replace(/\s+/g, ' ').trim();
      }).filter(function (line) { return !!line; });
      var unique = [];
      lines.forEach(function (line) {
        if (unique[unique.length - 1] !== line) unique.push(line);
      });
      return unique.join('\n');
    }
    function copyLyrics() {
      var text = lyricsText();
      if (!text) { toast('No lyrics available'); return; }
      copyText(text, 'Lyrics copied');
    }
    function nowPlayingText() {
      var np = RD.now;
      if (!np || !np.title) return '';
      var line = np.title;
      if (np.artist) line += ' \u2013 ' + np.artist;
      if (np.track_url) line += '\n' + np.track_url;
      return line;
    }
    function copyNowPlaying() {
      var text = nowPlayingText();
      if (!text) { toast('Nothing playing'); return; }
      copyText(text, 'Now playing copied');
    }

    // -------------------------------------------------------- quality badge
    function ensureBadge() {
      var footer = q('#footerPlayer') || q('[data-test="footer-player"]');
      if (!RD.on('quality_badge') || !footer) { remove(badge); return; }
      if (!badge) {
        badge = el('span', 'rd-quality-badge');
        badge.setAttribute('aria-label', 'Audio quality');
        badge.hidden = true;
      }
      if (document.documentElement.contains(badge)) return;
      var title = q('[data-test="footer-track-title"]', footer) || q('[class*="titleContainer"]', footer);
      if (title && title.parentNode) title.parentNode.insertBefore(badge, title.nextSibling);
      else footer.appendChild(badge);
    }
    function updateBadge() {
      if (!badge) return;
      var text = RD.now && RD.now.quality ? String(RD.now.quality) : '';
      var show = RD.on('quality_badge') && !!text;
      badge.textContent = show ? text : '';
      if (show) badge.removeAttribute('hidden');
      else badge.setAttribute('hidden', '');
    }

    // ---------------------------------------------------------------- gear
    function ensureGear() {
      var footer = q('#footerPlayer') || q('[data-test="footer-player"]');
      if (!settingsEnabled() || !footer) { remove(gear); return; }
      if (!gear) {
        gear = el('button', 'rd-gear-button');
        gear.type = 'button';
        gear.setAttribute('aria-label', 'rustidal settings');
        gear.setAttribute('aria-haspopup', 'dialog');
        gear.setAttribute('aria-expanded', 'false');
        gear.innerHTML = GEAR_SVG;
        gear.addEventListener('click', function () { toggleSettings(); });
      }
      if (document.documentElement.contains(gear)) return;
      var host = q('[class*="utilityContainer"]', footer) || q('[class*="rightSection"]', footer) || q('[data-test="volume"]', footer);
      if (host && host.parentNode) {
        gear.classList.remove('rd-gear-fallback');
        host.parentNode.insertBefore(gear, host.nextSibling);
      } else {
        gear.classList.add('rd-gear-fallback');
        footer.appendChild(gear);
      }
    }
    function ensureChrome() {
      ensureGear();
      ensureBadge();
      updateBadge();
    }

    // ---------------------------------------------------------- hide clutter
    function clearClutter() {
      clutterApplied.forEach(function (node) { node.classList.remove('rd-clutter-hidden'); });
      clutterApplied = [];
    }
    function hideMatch(node) {
      if (!node || clutterApplied.indexOf(node) !== -1) return;
      node.classList.add('rd-clutter-hidden');
      clutterApplied.push(node);
    }
    function applyClutter() {
      if (RD.hidden) return;
      clearClutter();
      if (!RD.on('hide_clutter')) return;
      var settings = RD.settings || {};
      (settings.hidden_sidebar_items || []).forEach(function (value) {
        qa('[data-test="' + cssAttr(value) + '"]').forEach(hideMatch);
      });
      (settings.hidden_home_sections || []).forEach(function (value) {
        var text = String(value);
        if (text.indexOf('text:') === 0) {
          var wanted = text.slice(5).toLowerCase();
          var main = q('[data-test="main"]') || q('main');
          if (!main) return;
          qa('section', main).forEach(function (node) {
            var heading = q('h1, h2, h3, [role="heading"]', node);
            if (!heading) return;
            var own = (heading.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
            if (own === wanted) hideMatch(node);
          });
        } else {
          qa('[data-test="' + cssAttr(text) + '"]').forEach(hideMatch);
        }
      });
    }

    // ----------------------------------------------------------- click sounds
    function playClick() {
      try {
        var Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return;
        if (!audioCtx) audioCtx = new Ctor();
        if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume();
        var now = audioCtx.currentTime;
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1800, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.03, now + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.04);
      } catch (e) { /* audio is optional */ }
    }
    function onClickSound(e) {
      if (!RD.on('ui_click_sounds') || RD.hidden) return;
      var target = e.target;
      if (!target || !target.closest) return;
      if (!target.closest('button, [role="button"], [role="tab"], [role="switch"], input[type="checkbox"], input[type="radio"], .rd-chip')) return;
      playClick();
    }

    // ------------------------------------------------------------- scroll volume
    function onWheel(e) {
      if (!RD.on('scroll_volume') || RD.hidden) return;
      var target = e.target;
      if (!target || !target.closest) return;
      var slider = target.closest('input[type="range"][aria-label="Volume"]');
      if (!slider && target.closest('[data-test="volume"]')) slider = q('input[type="range"][aria-label="Volume"]');
      if (!slider) return;
      e.preventDefault();
      var now = Date.now();
      if (now - lastWheel < 60) return;
      lastWheel = now;
      var min = parseFloat(slider.min);
      if (isNaN(min)) min = 0;
      var max = parseFloat(slider.max);
      if (isNaN(max)) max = 1;
      var step = parseFloat(slider.step);
      if (isNaN(step) || step <= 0) step = (max - min) / 100 || 0.01;
      var value = parseFloat(slider.value);
      if (isNaN(value)) value = min;
      value += e.deltaY < 0 ? step : -step;
      if (value < min) value = min;
      if (value > max) value = max;
      var descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      if (descriptor && descriptor.set) descriptor.set.call(slider, String(value));
      else slider.value = String(value);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // ------------------------------------------------------------- shortcuts
    function onKeydown(e) {
      var target = e.target;
      var typing = !!(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable));
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        var key = String(e.key || '').toLowerCase();
        if (key === 'k') {
          if (RD.on('command_palette')) { e.preventDefault(); togglePalette(); }
          return;
        }
        if (e.key === ',') {
          if (settingsEnabled()) { e.preventDefault(); toggleSettings(); }
          return;
        }
      }
      if (typing || activeClose) return;
      var bindings = RD.settings.shortcut_bindings || {};
      if (bindingMatches(bindings.commandPalette, e)) {
        if (RD.on('command_palette')) { e.preventDefault(); togglePalette(); }
        return;
      }
      if (bindingMatches(bindings.toggleSidebar, e)) { e.preventDefault(); RD.action('toggleSidebar'); return; }
      if (bindingMatches(bindings.playPause, e)) { e.preventDefault(); RD.action('playpause'); return; }
      if (bindingMatches(bindings.nextTrack, e)) { e.preventDefault(); RD.action('next'); return; }
      if (bindingMatches(bindings.previousTrack, e)) { e.preventDefault(); RD.action('previous'); return; }
      if (bindingMatches(bindings.focusMode, e)) { e.preventDefault(); setToggle('focus_mode', !RD.on('focus_mode')); return; }
      if (bindingMatches(bindings.miniPlayer, e)) { e.preventDefault(); setToggle('mini_player', !RD.on('mini_player')); }
    }

    // ------------------------------------------------------------ data export
    function downloadFile(name, text) {
      var blob = new Blob([text], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(function () {
        URL.revokeObjectURL(url);
        remove(link);
      }, 1500);
    }
    function exportSettings() {
      RD.invoke('rd_export_settings').then(function (json) {
        var text = typeof json === 'string' ? json : JSON.stringify(json, null, 2);
        downloadFile('rustidal-settings.json', text);
        toast('Settings exported');
      }).catch(function (e) { warn('export', e); toast('Export failed'); });
    }
    function importSettings(file) {
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var text = String(reader.result || '');
        try { JSON.parse(text); } catch (e) { toast('Not a valid settings file'); return; }
        RD.invoke('rd_import_settings', { json: text }).then(function () {
          toast('Settings imported');
        }).catch(function (e) {
          warn('import', e);
          toast('Import failed');
        });
      };
      reader.onerror = function () { toast('Could not read file'); };
      reader.readAsText(file);
    }

    // -------------------------------------------------------------- lifecycle
    function onSettingsChanged() {
      ensureChrome();
      applyClutter();
      if (settingsDialog) renderSettingsIfIdle();
    }

    function needsChromeWatch() {
      return settingsEnabled() || RD.on('quality_badge') || RD.on('hide_clutter');
    }

    function startObserver() {
      if (observer) return;
      observer = new MutationObserver(function () {
        if (RD.hidden || observerTimer || !needsChromeWatch()) return;
        observerTimer = setTimeout(function () {
          observerTimer = 0;
          ensureChrome();
          applyClutter();
        }, 350);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }

    function teardown() {
      disposers.forEach(function (dispose) {
        try { dispose(); } catch (e) { /* ignore */ }
      });
      disposers = [];
      if (observer) { observer.disconnect(); observer = null; }
      if (observerTimer) { clearTimeout(observerTimer); observerTimer = 0; }
      toastTimers.forEach(function (timer) { clearTimeout(timer); });
      toastTimers = [];
      if (activeClose) {
        try { activeClose(); } catch (e) { /* ignore */ }
        activeClose = null;
      }
      clearClutter();
      remove(gear);
      remove(badge);
      gear = null;
      badge = null;
      if (audioCtx && audioCtx.close) { try { audioCtx.close(); } catch (e) { /* ignore */ } }
      audioCtx = null;
      remove(root);
      root = null;
      palette = null;
      settingsDialog = null;
      if (RD.removeCss) RD.removeCss(CSS_ID);
    }

    // ------------------------------------------------------------------- init
    RD.css(CSS_ID, CSS);
    ensureChrome();
    applyClutter();
    startObserver();
    listen(document, 'rd:action', function (e) {
      var detail = (e && e.detail) || {};
      if (detail.cmd === 'palette') {
        if (RD.on('command_palette')) openPalette();
      } else if (detail.cmd === 'settings') {
        if (settingsEnabled()) openSettings();
      }
    });
    listen(document, 'rd:settings', onSettingsChanged);
    listen(document, 'rd:tick', updateBadge);
    listen(document, 'rd:track', updateBadge);
    listen(document, 'rd:visibility', function (e) {
      var detail = e && e.detail;
      if (detail && detail.hidden) return;
      ensureChrome();
      applyClutter();
    });
    listen(window, 'keydown', onKeydown, true);
    listen(document, 'click', onClickSound, true);
    listen(document, 'wheel', onWheel, { capture: true, passive: false });

    return { refs: 0, teardown: teardown };
  }
})(RD);
