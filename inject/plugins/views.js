/* rustidal views plugin (sector H): mini player, focus mode, compact list,
   vinyl disc and immersive lyrics.
 *
 * Class contract (this plugin injects it as <style id="rd-plugin-views">):
 *   html.rd-mini         mini player: sidebar/header/queue hidden, player kept
 *   html.rd-focus        focus mode: same chrome hidden, player kept
 *   html.rd-compact      denser track rows in the main list
 *   #rd-vinyl.rd-vinyl   rotating artwork disc; .rd-on shown, .rd-paused stopped
 *   #rd-lyrics-btn.rd-on opens the immersive lyrics overlay
 *   #rd-view-exit.rd-on  exits mini/focus mode
 *   #rd-lyrics.rd-open   full-screen lyrics overlay (also .rd-empty)
 *   .rd-lyrics-bg/.rd-lyrics-scrim/.rd-lyrics-head/.rd-lyrics-title/
 *   .rd-lyrics-artist/.rd-lyrics-close/.rd-lyrics-lines/.rd-lyrics-empty/
 *   .rd-lyric-line, .rd-lyric-line.rd-active
 *
 * core.js evaluates this file once per enabled toggle (mini_player,
 * focus_mode, compact_list, immersive_lyrics, vinyl_disc). Each evaluation
 * gets its own RD facade but they all share window.__RD, so the controller is
 * a ref-counted singleton on window.__RD.__views. Every instance attaches its
 * own listeners (the loader removes them with that toggle's scope) and
 * returns its own destroy(); only the last one tears the controller down.
 *
 * TIDAL's own DOM is only read (lyrics mirroring) or hidden with classes/CSS;
 * nothing is removed or rebuilt.
 */
return (function (RD) {
  'use strict';

  var VIEW_CSS = [
    /* ---- mini player + focus mode: hide chrome, keep the player ---- */
    'html.rd-mini #sidebar,',
    'html.rd-mini [data-test="main-layout-sidebar-wrapper"],',
    'html.rd-mini #mainHeader,',
    'html.rd-mini [data-test="main-layout-header"],',
    'html.rd-mini [data-test="play-queue"],',
    'html.rd-mini [data-test="queue"],',
    'html.rd-mini [class*="playQueue"],',
    'html.rd-mini [class*="queuePanel"],',
    'html.rd-focus #sidebar,',
    'html.rd-focus [data-test="main-layout-sidebar-wrapper"],',
    'html.rd-focus #mainHeader,',
    'html.rd-focus [data-test="main-layout-header"],',
    'html.rd-focus [data-test="play-queue"],',
    'html.rd-focus [data-test="queue"],',
    'html.rd-focus [class*="playQueue"],',
    'html.rd-focus [class*="queuePanel"] {',
    '  display: none !important;',
    '}',
    'html.rd-mini:root, html.rd-focus:root {',
    '  --sidebarWidth: 0px !important;',
    '  --headerHeight: 0px !important;',
    '  --desktop-sidebar-top-offset: 0px !important;',
    '}',
    'html.rd-mini #footerPlayer, html.rd-mini [data-test="footer-player"],',
    'html.rd-focus #footerPlayer, html.rd-focus [data-test="footer-player"] {',
    '  display: flex !important;',
    '}',

    /* ---- compact list: denser track rows ---- */
    'html.rd-compact [data-test="main"] [data-test="tracklist-row"],',
    'html.rd-compact [data-test="main"] [data-test="track-row"],',
    'html.rd-compact [data-test="main"] [class*="_trackRow_"],',
    'html.rd-compact [data-test="main"] [class*="trackRow"],',
    'html.rd-compact [data-test="main"] [class*="_rowContainer_"],',
    'html.rd-compact [data-test="main"] [role="row"] {',
    '  min-height: 40px !important;',
    '  padding-top: 4px !important;',
    '  padding-bottom: 4px !important;',
    '}',
    'html.rd-compact [data-test="main"] [data-test="tracklist-row"] img,',
    'html.rd-compact [data-test="main"] [data-test="track-row"] img,',
    'html.rd-compact [data-test="main"] [class*="_trackRow_"] img,',
    'html.rd-compact [data-test="main"] [class*="trackRow"] img,',
    'html.rd-compact [data-test="main"] [class*="cellCoverContainer"] img {',
    '  width: 32px !important;',
    '  height: 32px !important;',
    '}',

    /* ---- vinyl disc ---- */
    '#rd-vinyl {',
    '  position: fixed; right: 16px; bottom: calc(var(--miniPlayerHeight, 80px) + 16px);',
    '  width: 96px; height: 96px; border-radius: 50%; z-index: 997;',
    '  pointer-events: none; background-color: #111; background-size: cover;',
    '  background-position: center; opacity: 0;',
    '  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.48), inset 0 0 0 1px rgba(255, 255, 255, 0.08);',
    '  transition: opacity 190ms ease-out;',
    '  animation: rd-vinyl-spin 14s linear infinite;',
    '}',
    '#rd-vinyl.rd-on { opacity: 1; }',
    '#rd-vinyl.rd-paused { animation-play-state: paused; }',
    '#rd-vinyl::before {',
    '  content: ""; position: absolute; inset: 0; border-radius: 50%;',
    '  background: repeating-radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.05) 0 1px, transparent 1px 4px);',
    '}',
    '#rd-vinyl::after {',
    '  content: ""; position: absolute; left: 50%; top: 50%; width: 20px; height: 20px;',
    '  margin: -10px 0 0 -10px; border-radius: 50%;',
    '  background: radial-gradient(circle at 50% 50%, #0A0A0A 0 3px, rgba(255, 255, 255, 0.14) 3px 5px, #0A0A0A 5px);',
    '  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08);',
    '}',
    '@keyframes rd-vinyl-spin { to { transform: rotate(360deg); } }',
    'html.rd-hidden #rd-vinyl { animation-play-state: paused !important; }',
    '@media (prefers-reduced-motion: reduce) { #rd-vinyl { animation: none !important; } }',

    /* ---- floating buttons ---- */
    '#rd-view-exit, #rd-lyrics-btn {',
    '  position: fixed; z-index: 9997; display: none; place-items: center;',
    '  width: 32px; height: 32px; padding: 0; cursor: pointer;',
    '  background: var(--rd-panel, rgba(255, 255, 255, 0.06));',
    '  -webkit-backdrop-filter: blur(var(--rd-blur, 24px));',
    '  backdrop-filter: blur(var(--rd-blur, 24px));',
    '  border: 1px solid var(--rd-border, rgba(255, 255, 255, 0.08));',
    '  border-radius: var(--rd-r-btn, 10px);',
    '  color: var(--rd-text-dim, rgba(255, 255, 255, 0.64));',
    '  transition: color 160ms ease-out, background-color 160ms ease-out;',
    '}',
    '#rd-view-exit { top: calc(var(--os-title-bar-height, 32px) + 8px); right: 8px; }',
    '#rd-lyrics-btn { right: 120px; bottom: calc(var(--miniPlayerHeight, 80px) + 16px); }',
    '#rd-view-exit.rd-on, #rd-lyrics-btn.rd-on { display: grid; }',
    '#rd-view-exit:hover, #rd-lyrics-btn:hover {',
    '  color: var(--rd-text, rgba(255, 255, 255, 0.92));',
    '  background: rgba(255, 255, 255, 0.10);',
    '}',
    '#rd-view-exit:focus-visible, #rd-lyrics-btn:focus-visible, .rd-lyrics-close:focus-visible {',
    '  outline: 2px solid var(--rd-accent, #5CE1E6); outline-offset: 2px;',
    '}',
    '#rd-view-exit svg, #rd-lyrics-btn svg, .rd-lyrics-close svg {',
    '  width: 14px; height: 14px; fill: none; stroke: currentColor;',
    '  stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round;',
    '}',

    /* ---- immersive lyrics overlay ---- */
    '#rd-lyrics {',
    '  position: fixed; inset: 0; z-index: 9990;',
    '  display: flex; flex-direction: column;',
    '  padding: calc(var(--os-title-bar-height, 32px) + 24px) 24px 24px;',
    '  background: rgba(10, 10, 10, 0.72); overflow: hidden;',
    '  opacity: 0; visibility: hidden; pointer-events: none;',
    '  transition: opacity 190ms ease-out, visibility 0s linear 190ms;',
    '}',
    '#rd-lyrics.rd-open {',
    '  opacity: 1; visibility: visible; pointer-events: auto;',
    '  transition: opacity 190ms ease-out;',
    '}',
    '.rd-lyrics-bg {',
    '  position: absolute; inset: -96px; z-index: -2;',
    '  background-size: cover; background-position: center;',
    '  filter: blur(80px) saturate(1.2) brightness(0.42);',
    '  transform: scale(1.12);',
    '}',
    '.rd-lyrics-scrim {',
    '  position: absolute; inset: 0; z-index: -1;',
    '  background: linear-gradient(to bottom, rgba(10, 10, 10, 0.35), rgba(10, 10, 10, 0.78) 55%, rgba(10, 10, 10, 0.94));',
    '}',
    'html.rd-perf .rd-lyrics-bg { display: none !important; }',
    'html.rd-perf #rd-lyrics { background: var(--rd-bg, #0A0A0A) !important; }',
    '.rd-lyrics-head {',
    '  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;',
    '  width: 100%; max-width: 880px; margin: 0 auto 16px; flex: 0 0 auto;',
    '}',
    '.rd-lyrics-title {',
    '  font-size: var(--rd-fs-2, 14px); font-weight: 600;',
    '  color: var(--rd-text, rgba(255, 255, 255, 0.92));',
    '}',
    '.rd-lyrics-artist {',
    '  margin-top: 4px; font-size: var(--rd-fs-1, 12px);',
    '  color: var(--rd-text-dim, rgba(255, 255, 255, 0.64));',
    '}',
    '.rd-lyrics-close {',
    '  flex: 0 0 auto; width: 32px; height: 32px; display: grid; place-items: center;',
    '  background: var(--rd-panel, rgba(255, 255, 255, 0.06));',
    '  border: 1px solid var(--rd-border, rgba(255, 255, 255, 0.08));',
    '  border-radius: var(--rd-r-btn, 10px); cursor: pointer;',
    '  color: var(--rd-text-dim, rgba(255, 255, 255, 0.64));',
    '}',
    '.rd-lyrics-lines {',
    '  position: relative; flex: 1 1 auto; min-height: 0; overflow-y: auto;',
    '  display: flex; flex-direction: column; gap: 8px;',
    '  width: 100%; max-width: 880px; margin: 0 auto; padding: 32px 0;',
    '  scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.16) transparent;',
    '  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 48px, #000 calc(100% - 48px), transparent 100%);',
    '  mask-image: linear-gradient(to bottom, transparent 0, #000 48px, #000 calc(100% - 48px), transparent 100%);',
    '}',
    '.rd-lyrics-lines::-webkit-scrollbar { width: 8px; }',
    '.rd-lyrics-lines::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.16); border-radius: 4px; }',
    '.rd-lyric-line {',
    '  font-size: var(--rd-fs-3, 24px); line-height: 1.35; font-weight: 600;',
    '  color: rgba(255, 255, 255, 0.32); opacity: 0.7; padding: 4px 0;',
    '  transform-origin: left center;',
    '  transition: color 190ms ease-out, opacity 190ms ease-out, transform 190ms ease-out;',
    '}',
    '.rd-lyric-line.rd-active {',
    '  color: var(--rd-accent, #5CE1E6); opacity: 1; transform: scale(1.04);',
    '}',
    '.rd-lyrics-empty {',
    '  position: absolute; inset: 0; display: none; place-items: center;',
    '  color: var(--rd-text-dim, rgba(255, 255, 255, 0.64));',
    '  font-size: var(--rd-fs-2, 14px); pointer-events: none;',
    '}',
    '#rd-lyrics.rd-empty .rd-lyrics-empty { display: grid; }',
    '#rd-lyrics.rd-empty .rd-lyrics-lines { visibility: hidden; }',
  ].join('\n');

  var EXIT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3H5a2 2 0 0 0-2 2v4M15 3h4a2 2 0 0 1 2 2v4M9 21H5a2 2 0 0 1-2-2v-4M15 21h4a2 2 0 0 0 2-2v-4"/></svg>';
  var LYRIC_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 10h10M4 14h16M4 18h7"/></svg>';
  var CLOSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  /* window.__RD is the one object every per-toggle RD facade inherits from. */
  var root = (window && window.__RD) || RD;

  /* Shared controller. Only the last instance tears it down; earlier ones
     re-apply on a microtask because the loader removes that toggle's tracked
     CSS after destroy() returns. */
  function release(shared) {
    shared.refs -= 1;
    if (shared.refs > 0) {
      Promise.resolve().then(function () {
        if (shared.refs > 0 && root.__views === shared) shared.api.apply();
      });
      return;
    }
    try { shared.api.destroy(); } catch (e) {}
    if (root.__views === shared) delete root.__views;
  }

  /* Every instance registers its own listeners so the loader can release them
     with that toggle's scope. Stateful handlers de-duplicate by event object
     (all wrappers receive the same event). */
  function attach(shared) {
    document.addEventListener('rd:settings', function (event) { shared.api.onSettings(event); });
    document.addEventListener('rd:track', function (event) { shared.api.onTrack(event); });
    document.addEventListener('rd:tick', function (event) { shared.api.onTick(event); });
    document.addEventListener('rd:visibility', function (event) { shared.api.onVisibility(event); });
    document.addEventListener('rd:action', function (event) { shared.api.onAction(event); });
    document.addEventListener('keydown', function (event) { shared.api.onKey(event); }, true);
  }

  var shared = root.__views;
  if (shared) {
    shared.refs += 1;
    shared.api.apply();
  } else {
    shared = root.__views = { refs: 1, api: create() };
  }
  attach(shared);
  return { destroy: function () { release(shared); } };

  function create() {
    var reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var els = {};
    var mounted = false;
    var dismissedMini = false;
    var dismissedFocus = false;
    var lyricsOpen = false;
    var lyricsWasOn = false;
    var lyricsContainer = null;
    var lyricsObserver = null;
    var bodyScan = null;
    var lastBodyScan = 0;
    var lyricsQueued = 0;
    var lyricsKey = '';
    var lyricSources = [];
    var lyricNodes = [];
    var activeLine = -1;
    var lastVinylPaused = null;
    var lastKeyEvent = null;
    var lastActionEvent = null;

    /* ---------- helpers ---------- */
    function el(tag, cls, html) {
      var node = document.createElement(tag);
      if (cls) node.className = cls;
      if (html != null) node.innerHTML = html;
      return node;
    }
    function motionReduced() { return !!(reduceMotion && reduceMotion.matches); }
    function artUrl() {
      var n = RD.now;
      return n && n.art_url ? String(n.art_url) : '';
    }
    function cssUrl(url) {
      return url ? 'url("' + url.replace(/"/g, '%22') + '")' : '';
    }

    /* ---------- mount static UI ---------- */
    function mount() {
      if (mounted || !document.body) return;
      mounted = true;

      var exit = el('button', '', EXIT_SVG);
      exit.id = 'rd-view-exit';
      exit.type = 'button';
      exit.title = 'Exit compact view (Esc)';
      exit.setAttribute('aria-label', 'Exit compact view');
      exit.addEventListener('click', function () {
        dismissedMini = true;
        dismissedFocus = true;
        apply();
      });

      var lyricBtn = el('button', '', LYRIC_SVG);
      lyricBtn.id = 'rd-lyrics-btn';
      lyricBtn.type = 'button';
      lyricBtn.title = 'Immersive lyrics';
      lyricBtn.setAttribute('aria-label', 'Immersive lyrics');
      lyricBtn.addEventListener('click', toggleLyrics);

      var vinyl = el('div', 'rd-vinyl');
      vinyl.id = 'rd-vinyl';
      vinyl.setAttribute('aria-hidden', 'true');

      var overlay = el('div', 'rd-lyrics');
      overlay.id = 'rd-lyrics';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', 'Lyrics');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.innerHTML =
        '<div class="rd-lyrics-bg" aria-hidden="true"></div>' +
        '<div class="rd-lyrics-scrim" aria-hidden="true"></div>' +
        '<header class="rd-lyrics-head">' +
          '<div class="rd-lyrics-meta">' +
            '<div class="rd-lyrics-title"></div>' +
            '<div class="rd-lyrics-artist"></div>' +
          '</div>' +
          '<button type="button" class="rd-lyrics-close" aria-label="Close lyrics">' + CLOSE_SVG + '</button>' +
        '</header>' +
        '<div class="rd-lyrics-lines" role="list"></div>' +
        '<div class="rd-lyrics-empty" aria-live="polite">Lyrics unavailable</div>';

      document.body.appendChild(exit);
      document.body.appendChild(lyricBtn);
      document.body.appendChild(vinyl);
      document.body.appendChild(overlay);

      els.exit = exit;
      els.lyricBtn = lyricBtn;
      els.vinyl = vinyl;
      els.overlay = overlay;
      els.bg = overlay.querySelector('.rd-lyrics-bg');
      els.title = overlay.querySelector('.rd-lyrics-title');
      els.artist = overlay.querySelector('.rd-lyrics-artist');
      els.lines = overlay.querySelector('.rd-lyrics-lines');
      els.close = overlay.querySelector('.rd-lyrics-close');
      els.close.addEventListener('click', closeLyrics);
    }

    /* ---------- toggles ---------- */
    function apply() {
      mount();
      if (!mounted) return;
      RD.css('rd-plugin-views', VIEW_CSS);

      var miniOn = RD.on('mini_player');
      var focusOn = RD.on('focus_mode');
      var lyricsOn = RD.on('immersive_lyrics');
      if (!miniOn) dismissedMini = false;
      if (!focusOn) dismissedFocus = false;

      var mini = miniOn && !dismissedMini;
      var focus = focusOn && !dismissedFocus;
      var rootEl = document.documentElement;
      rootEl.classList.toggle('rd-mini', mini);
      rootEl.classList.toggle('rd-focus', focus);
      rootEl.classList.toggle('rd-compact', RD.on('compact_list'));

      if (els.exit) els.exit.classList.toggle('rd-on', mini || focus);
      if (els.lyricBtn) els.lyricBtn.classList.toggle('rd-on', lyricsOn);

      updateArt();
      updateVinylMotion();

      if (lyricsOn && !lyricsWasOn) openLyrics();
      else if (!lyricsOn) closeLyrics();
      lyricsWasOn = lyricsOn;
    }

    /* ---------- artwork / vinyl ---------- */
    function updateArt() {
      var url = artUrl();
      var css = cssUrl(url);
      if (els.vinyl) {
        els.vinyl.style.backgroundImage = css;
        els.vinyl.classList.toggle('rd-on', RD.on('vinyl_disc') && !!url);
      }
      if (els.bg) els.bg.style.backgroundImage = css;
      var n = RD.now || {};
      if (els.title) els.title.textContent = n.title || '';
      if (els.artist) els.artist.textContent = n.artist || '';
    }

    function updateVinylMotion() {
      if (!els.vinyl) return;
      var playing = !!(RD.now && RD.now.playing);
      var paused = RD.hidden || document.hidden || motionReduced() || !playing;
      if (paused === lastVinylPaused) return;
      lastVinylPaused = paused;
      els.vinyl.classList.toggle('rd-paused', paused);
    }

    /* ---------- immersive lyrics ---------- */
    var LYRIC_CONTAINER_SELECTORS = [
      '[class*="_lyricsContainer_"]',
      '[class*="lyricsContainer"]',
      '[data-test="lyrics-container"]',
      '[data-test="lyrics"]',
      '[id*="lyrics"]'
    ];

    function isOurUi(node) {
      return !!(node && node.closest && node.closest('#rd-lyrics, #rd-lyrics-btn, #rd-view-exit'));
    }

    function findLyricsContainer() {
      for (var i = 0; i < LYRIC_CONTAINER_SELECTORS.length; i++) {
        var nodes = document.querySelectorAll(LYRIC_CONTAINER_SELECTORS[i]);
        for (var j = 0; j < nodes.length; j++) {
          if (!isOurUi(nodes[j])) return nodes[j];
        }
      }
      return null;
    }

    /* While the overlay is open, watch the app for TIDAL's lyrics panel
       appearing/disappearing. MutationObserver instead of a timer keeps the
       work tied to real DOM changes and outside the loader's timer scope. */
    function startBodyScan() {
      if (bodyScan || !document.body) return;
      lastBodyScan = Date.now();
      bodyScan = new MutationObserver(function () {
        var now = Date.now();
        if (now - lastBodyScan < 500) return;
        lastBodyScan = now;
        syncLyrics();
      });
      bodyScan.observe(document.body, { childList: true, subtree: true });
    }

    function stopBodyScan() {
      if (!bodyScan) return;
      bodyScan.disconnect();
      bodyScan = null;
    }

    function openLyrics() {
      if (!RD.on('immersive_lyrics') || !els.overlay) return;
      lyricsOpen = true;
      els.overlay.classList.add('rd-open');
      els.overlay.setAttribute('aria-hidden', 'false');
      updateArt();
      syncLyrics();
      startBodyScan();
      if (els.close) {
        try { els.close.focus({ preventScroll: true }); } catch (e) { els.close.focus(); }
      }
    }

    function closeLyrics() {
      lyricsOpen = false;
      if (els.overlay) {
        els.overlay.classList.remove('rd-open');
        els.overlay.setAttribute('aria-hidden', 'true');
      }
      stopBodyScan();
      if (lyricsObserver) { lyricsObserver.disconnect(); lyricsObserver = null; }
      lyricsContainer = null;
    }

    function toggleLyrics() {
      if (lyricsOpen) closeLyrics();
      else openLyrics();
    }

    function syncLyrics() {
      if (!lyricsOpen) return;
      if (lyricsContainer && !document.contains(lyricsContainer)) lyricsContainer = null;
      if (!lyricsContainer) lyricsContainer = findLyricsContainer();
      var container = lyricsContainer;
      if (container && (!lyricsObserver || lyricsObserver.__rdTarget !== container)) {
        if (lyricsObserver) lyricsObserver.disconnect();
        lyricsObserver = new MutationObserver(scheduleLyricsRender);
        lyricsObserver.__rdTarget = container;
        lyricsObserver.observe(container, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['class', 'aria-current', 'data-active', 'data-test', 'style']
        });
        lyricsKey = '';
      }
      renderLyrics();
    }

    function scheduleLyricsRender() {
      if (lyricsQueued) return;
      lyricsQueued = 1;
      var run = function () { lyricsQueued = 0; renderLyrics(); };
      if (window.requestAnimationFrame) window.requestAnimationFrame(run);
      else setTimeout(run, 16);
    }

    /* Innermost text blocks become lines: an element with direct text is one
       line (inline children belong to it), otherwise its children are walked. */
    function collectLines(rootNode) {
      var out = [];
      var SKIP = { SCRIPT: 1, STYLE: 1, SVG: 1, NOSCRIPT: 1, TEMPLATE: 1 };

      function directText(node) {
        var text = '';
        for (var i = 0; i < node.childNodes.length; i++) {
          if (node.childNodes[i].nodeType === 3) text += node.childNodes[i].nodeValue;
        }
        return text.replace(/\s+/g, ' ').trim();
      }
      function fullText(node) {
        return (node.textContent || '').replace(/\s+/g, ' ').trim();
      }
      function walk(node) {
        if (!node || node.nodeType !== 1 || SKIP[node.tagName]) return;
        if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return;
        if (directText(node)) {
          var text = fullText(node);
          if (text && text.length <= 400 && !/^\d{1,2}:\d{2}([.:]\d+)?$/.test(text)) {
            out.push({ el: node, text: text });
          }
          return;
        }
        var kids = node.children;
        for (var i = 0; i < kids.length; i++) walk(kids[i]);
      }
      walk(rootNode);
      return out;
    }

    function renderLyrics() {
      if (!lyricsOpen || !els.lines) return;
      if (!lyricsContainer) { setLyricsEmpty(true); return; }
      var lines = collectLines(lyricsContainer);
      if (!lines.length) { setLyricsEmpty(true); return; }
      setLyricsEmpty(false);

      var key = '';
      var stale = lyricSources.length !== lines.length;
      for (var i = 0; i < lines.length; i++) {
        key += lines[i].text + '\u001f';
        if (!stale && !lyricsContainer.contains(lyricSources[i].el)) stale = true;
      }
      if (key !== lyricsKey || stale) {
        lyricsKey = key;
        lyricSources = lines;
        lyricNodes = [];
        var frag = document.createDocumentFragment();
        for (var j = 0; j < lines.length; j++) {
          var line = document.createElement('div');
          line.className = 'rd-lyric-line';
          line.setAttribute('role', 'listitem');
          line.textContent = lines[j].text;
          lyricNodes.push(line);
          frag.appendChild(line);
        }
        els.lines.textContent = '';
        els.lines.appendChild(frag);
        activeLine = -1;
      }
      updateActiveLine();
    }

    function isActiveLine(sourceEl) {
      var node = sourceEl;
      for (var depth = 0; node && depth < 5; depth++, node = node.parentElement) {
        if (node === lyricsContainer) break;
        var cls = typeof node.className === 'string' ? node.className : (node.getAttribute && node.getAttribute('class')) || '';
        if (/(^|[-_\s])(active|current|highlight(ed)?|selected)([-_\s]|$)/i.test(cls)) return true;
        if (node.getAttribute) {
          var current = node.getAttribute('aria-current');
          if (current && current !== 'false') return true;
          if (node.getAttribute('data-active') === 'true') return true;
          if (node.getAttribute('data-test') === 'active') return true;
        }
      }
      return false;
    }

    function updateActiveLine() {
      var index = -1;
      for (var i = 0; i < lyricSources.length; i++) {
        if (isActiveLine(lyricSources[i].el)) { index = i; break; }
      }
      if (index === activeLine) return;
      if (activeLine >= 0 && lyricNodes[activeLine]) lyricNodes[activeLine].classList.remove('rd-active');
      activeLine = index;
      if (index >= 0 && lyricNodes[index]) {
        lyricNodes[index].classList.add('rd-active');
        scrollToLine(index);
      }
    }

    function scrollToLine(index) {
      var node = lyricNodes[index];
      if (!node || !els.lines) return;
      var top = node.offsetTop - els.lines.clientHeight / 2 + node.offsetHeight / 2;
      if (top < 0) top = 0;
      if (els.lines.scrollTo) els.lines.scrollTo({ top: top, behavior: motionReduced() ? 'auto' : 'smooth' });
      else els.lines.scrollTop = top;
    }

    function setLyricsEmpty(empty) {
      if (els.overlay) els.overlay.classList.toggle('rd-empty', !!empty);
    }

    /* ---------- events ---------- */
    function onSettings() { apply(); }
    function onTrack() { updateArt(); if (lyricsOpen) syncLyrics(); }
    function onTick() { updateVinylMotion(); }
    function onVisibility() { updateVinylMotion(); }

    function onAction(event) {
      if (event === lastActionEvent) return;
      lastActionEvent = event;
      var detail = event.detail || {};
      var cmd = String(detail.cmd || '');
      if (cmd === 'miniPlayer' || cmd === 'mini_player') {
        dismissedMini = !dismissedMini;
        apply();
      } else if (cmd === 'focusMode' || cmd === 'focus_mode') {
        dismissedFocus = !dismissedFocus;
        apply();
      } else if (cmd === 'immersiveLyrics' || cmd === 'immersive_lyrics' || cmd === 'lyrics') {
        toggleLyrics();
      }
    }

    function bindingMatches(event, binding) {
      if (!binding) return false;
      var parts = String(binding).split('+');
      var key = parts.pop();
      var needCtrl = false, needShift = false, needAlt = false, needMeta = false;
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i].toLowerCase();
        if (p === 'ctrl' || p === 'control') needCtrl = true;
        else if (p === 'shift') needShift = true;
        else if (p === 'alt') needAlt = true;
        else if (p === 'meta' || p === 'win' || p === 'cmd') needMeta = true;
      }
      if (!!event.ctrlKey !== needCtrl || !!event.shiftKey !== needShift) return false;
      if (!!event.altKey !== needAlt || !!event.metaKey !== needMeta) return false;
      var pressed = event.key || '';
      if (/^[a-z]$/i.test(key)) return pressed.toLowerCase() === key.toLowerCase();
      if (/^space$/i.test(key)) return pressed === ' ' || event.code === 'Space';
      if (/^esc(ape)?$/i.test(key)) return pressed === 'Escape' || event.keyCode === 27;
      return pressed === key || event.code === key;
    }

    function onKey(event) {
      if (event === lastKeyEvent) return;
      lastKeyEvent = event;
      if (event.defaultPrevented) return;
      var target = event.target;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;

      if (event.key === 'Escape' || event.keyCode === 27) {
        if (lyricsOpen) { closeLyrics(); event.preventDefault(); return; }
        if (document.documentElement.classList.contains('rd-mini') ||
            document.documentElement.classList.contains('rd-focus')) {
          dismissedMini = true;
          dismissedFocus = true;
          apply();
          event.preventDefault();
          return;
        }
      }

      var bindings = (RD.settings && RD.settings.shortcut_bindings) || {};
      if (bindingMatches(event, bindings.miniPlayer)) {
        dismissedMini = !dismissedMini;
        apply();
        event.preventDefault();
      } else if (bindingMatches(event, bindings.focusMode)) {
        dismissedFocus = !dismissedFocus;
        apply();
        event.preventDefault();
      }
    }

    /* ---------- lifecycle ---------- */
    function destroy() {
      closeLyrics();
      ['exit', 'lyricBtn', 'vinyl', 'overlay'].forEach(function (key) {
        var node = els[key];
        if (node && node.parentNode) node.parentNode.removeChild(node);
      });
      els = {};
      mounted = false;
      RD.removeCss('rd-plugin-views');
      var rootEl = document.documentElement;
      rootEl.classList.remove('rd-mini', 'rd-focus', 'rd-compact');
    }

    apply();

    return {
      apply: apply,
      destroy: destroy,
      onSettings: onSettings,
      onTrack: onTrack,
      onTick: onTick,
      onVisibility: onVisibility,
      onAction: onAction,
      onKey: onKey
    };
  }
})(RD);
