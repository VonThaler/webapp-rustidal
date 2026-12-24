/* rustidal core: design tokens, DOM observation, now-playing state, lazy plugin loader */
(function () {
  if (window.top !== window) return;
  var host = location.hostname;
  if (host !== 'tidal.com' && host !== 'listen.tidal.com') return;
  if (/^\/(login|auth)/.test(location.pathname)) return;
  if (window.__RD) return;

  var RD = window.__RD = {
    plugins: Object.create(null),
    loaded: Object.create(null),
    settings: { toggles: {}, theme: 'default', accent: '#5CE1E6' },
    now: null,
    invoke: function (cmd, args) {
      return window.__TAURI_INTERNALS__.invoke(cmd, args || {});
    },
    css: function (id, text) {
      var el = document.getElementById(id);
      if (!el) {
        el = document.createElement('style');
        el.id = id;
        document.head.appendChild(el);
      }
      if (el.textContent !== text) el.textContent = text;
      return el;
    },
    removeCss: function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    },
    on: function (key) { return !!RD.settings.toggles[key]; },
    hidden: false,
    setVisibility: function (hidden) {
      var h = !!hidden || !!document.hidden;
      if (RD.hidden === h) return;
      RD.hidden = h;
      document.documentElement.classList.toggle('rd-hidden', h);
      RD.event('visibility', { hidden: h });
    },
    event: function (name, detail) {
      document.dispatchEvent(new CustomEvent('rd:' + name, { detail: detail }));
    },
    action: function (cmd, arg) {
      var q = function (s) { return document.querySelector(s); };
      var click = function (s) { var e = q(s); if (e) { e.click(); return true; } return false; };
      switch (cmd) {
        case 'playpause':
          return click('[data-test="pause"]') || click('[data-test="play"]') ||
                 click('#footerPlayer button[aria-label="Pause"]') || click('#footerPlayer button[aria-label="Play"]');
        case 'pause':
          return click('[data-test="pause"]') || click('#footerPlayer button[aria-label="Pause"]');
        case 'play':
          return click('[data-test="play"]') || click('#footerPlayer button[aria-label="Play"]');
        case 'next':
          return click('[data-test="next"]') || click('#footerPlayer button[aria-label="Next"]');
        case 'previous':
          return click('[data-test="previous"]') || click('#footerPlayer button[aria-label="Previous"]');
        case 'mute':
          return click('[data-test="volume"]') || click('#footerPlayer button[aria-label="Volume"]');
        case 'toggleSidebar': {
          var sb = q('#sidebar');
          var collapsed = sb && sb.getBoundingClientRect().width < 120;
          return click(collapsed ? '[data-test="sidebar-expand"]' : '[data-test="sidebar-collapse"]') ||
                 click(collapsed ? '#sidebar button[aria-label="Expand sidebar"]' : '#sidebar button[aria-label="Collapse sidebar"]');
        }
        case 'nowPlaying':
          return click('[data-test="player-details-toggle-now-playing"]');
        case 'seek': {
          var pb = q('#progressBar');
          if (!pb) return false;
          var r = pb.getBoundingClientRect();
          var x = r.left + Math.max(0, Math.min(1, Number(arg))) * r.width;
          var y = r.top + r.height / 2;
          pb.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
          window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
          return true;
        }
        default:
          return RD.event('action', { cmd: cmd, arg: arg });
      }
    },
  };

  // In-app title bar (native decorations are removed so it matches the window).
  function titlebar() {
    if (!document.body || document.getElementById('rd-titlebar')) return;
    var bar = document.createElement('header');
    bar.id = 'rd-titlebar';
    bar.setAttribute('data-tauri-drag-region', '');
    bar.innerHTML =
      '<span class="rd-titlebar-name">rustidal</span>' +
      '<div class="rd-titlebar-controls">' +
      '<button type="button" data-rd-win="minimize" aria-label="Minimize"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button>' +
      '<button type="button" data-rd-win="maximizeToggle" aria-label="Maximize"><svg viewBox="0 0 24 24"><path d="M6 6h12v12H6z"/></svg></button>' +
      '<button type="button" data-rd-win="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
      '</div>';
    document.body.appendChild(bar);
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-rd-win]');
      if (b) RD.invoke('rd_window_control', { cmd: b.getAttribute('data-rd-win') }).catch(function () {});
    });
  }

  // Layer setup: crossfading blurred artwork background + player bar glow
  function layers() {
    if (!document.body || document.getElementById('rd-backdrop')) return;
    var bd = document.createElement('div');
    bd.id = 'rd-backdrop';
    bd.innerHTML = '<div class="rd-backdrop-layer"></div><div class="rd-backdrop-layer"></div>';
    var glow = document.createElement('div');
    glow.id = 'rd-glow';
    glow.innerHTML = '<div class="rd-glow-layer"></div><div class="rd-glow-layer"></div>';
    document.body.appendChild(bd);
    document.body.appendChild(glow);
    RD.layers = { bd: bd, bdLayers: bd.children, glow: glow, glowLayers: glow.children, active: 0 };
  }

  RD.setArt = function (url) {
    if (RD.hidden) return;
    layers();
    if (!RD.layers || !url) return;
    var L = RD.layers;
    var next = 1 - L.active;
    var big = url.replace(/\/\d+x\d+\.jpg/i, '/640x640.jpg');
    L.bdLayers[next].style.backgroundImage = 'url("' + big + '")';
    L.glowLayers[next].style.backgroundImage = 'url("' + big + '")';
    L.bdLayers[next].classList.add('show');
    L.glowLayers[next].classList.remove('show');
    L.bdLayers[L.active].classList.remove('show');
    L.glowLayers[L.active].classList.add('show');
    L.active = next;
    L.bd.classList.add('on');
    L.glow.classList.add('on');
  };

  function pickArt(img) {
    if (!img) return '';
    var srcset = img.getAttribute('srcset') || '';
    var best = '', bw = 0;
    srcset.split(',').forEach(function (part) {
      var m = part.trim().match(/^(.+?)\s+(\d+)w$/);
      if (m && Number(m[2]) <= 1280 && Number(m[2]) > bw) { bw = Number(m[2]); best = m[1]; }
    });
    return best || img.currentSrc || img.src || '';
  }

  RD.readNowPlaying = function () {
    var fp = document.getElementById('footerPlayer') || document.querySelector('[data-test="footer-player"]');
    if (!fp) return null;
    var titleEl = fp.querySelector('[data-test="footer-track-title"] a') || fp.querySelector('[class*="titleContainer"] a');
    var artistEl = fp.querySelector('[data-test="footer-artist-name"] a') || fp.querySelector('[data-test="footer-artist-name"]') || fp.querySelector('[class*="artistRow"] a');
    var img = fp.querySelector('[class*="artworkContainer"] img') || fp.querySelector('img');
    var pb = document.getElementById('progressBar') || fp.querySelector('[data-test="progress-bar"]');
    var title = (titleEl?.textContent || '').trim();
    if (!title) return null;
    var trackUrl = titleEl?.getAttribute('href') || '';
    if (trackUrl && trackUrl.startsWith('/')) trackUrl = 'https://tidal.com' + trackUrl;
    var idm = trackUrl.match(/\/track\/(\d+)/) || trackUrl.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    var quality = (fp.querySelector('[class*="badgeText"]')?.textContent || '').trim();
    return {
      title: title,
      artist: (artistEl?.getAttribute('title') || artistEl?.textContent || '').trim(),
      album: '',
      art_url: pickArt(img),
      track_url: trackUrl,
      track_id: idm ? (idm[1] || idm[0]) : '',
      duration: parseFloat(pb?.getAttribute('aria-valuemax') || '0') || 0,
      position: parseFloat(pb?.getAttribute('aria-valuenow') || '0') || 0,
      playing: !!fp.querySelector('[data-test="pause"], button[aria-label="Pause"]'),
      quality: quality,
    };
  };

  // Base promo clutter hiding (never touches login/authorization pages)
  var PROMO_TEXT = { 'Get started': 1, 'Download TIDAL': 1, 'Purchase now': 1, 'Start free trial': 1 };
  function markPromo(node) {
    if (!node || node.nodeType !== 1) return;
    if (PROMO_TEXT[(node.textContent || '').trim()]) {
      var p = node.parentElement;
      if (p && !p.hasAttribute('rd-promo')) {
        p.setAttribute('rd-promo', '1');
        p.classList.add('rd-hide-promo');
      }
    }
    var children = node.querySelectorAll ? node.querySelectorAll('a, button') : null;
    if (children) for (var i = 0; i < children.length; i++) markPromoLeaf(children[i]);
  }
  function markPromoLeaf(el) {
    if (PROMO_TEXT[(el.textContent || '').trim()]) {
      var p = el.parentElement;
      if (p && !p.hasAttribute('rd-promo')) {
        p.setAttribute('rd-promo', '1');
        p.classList.add('rd-hide-promo');
      }
    }
  }
  function hidePromo(root) {
    var nodes = (root || document).querySelectorAll('a, button');
    for (var i = 0; i < nodes.length; i++) markPromoLeaf(nodes[i]);
  }

  // Load only what's visible: mark distant sections with content-visibility:auto
  // and let the browser defer off-screen image loads. Class/attribute changes only.
  var lazyQueued = false;
  function lazyScan() {
    if (RD.hidden || lazyQueued) return;
    lazyQueued = true;
    requestAnimationFrame(function () {
      lazyQueued = false;
      var vh = window.innerHeight || 800;
      var far = vh + 600;
      var sections = document.querySelectorAll(
        '.mainContent > div > *, [data-test="main"] section, [class*="_feed_"] > *, ' +
        '[class*="_grid_"], [class*="_section_"], [class*="_shelf_"]'
      );
      var n = Math.min(sections.length, 80);
      for (var i = 0; i < n; i++) {
        var el = sections[i];
        var r = el.getBoundingClientRect();
        if (r.height < 120) continue;
        if (r.top > far || r.bottom < -far) {
          if (!el.classList.contains('rd-offscreen')) el.classList.add('rd-offscreen');
        } else if (el.classList.contains('rd-offscreen')) {
          el.classList.remove('rd-offscreen');
        }
      }
      var imgs = document.querySelectorAll('[data-test="main"] img, [class*="_feed_"] img');
      var im = Math.min(imgs.length, 200);
      for (var j = 0; j < im; j++) {
        var img = imgs[j];
        var ir = img.getBoundingClientRect();
        var isFar = ir.top > far || ir.bottom < -far;
        if (isFar && !img.complete && img.getAttribute('loading') !== 'lazy') {
          img.setAttribute('loading', 'lazy');
          img.setAttribute('decoding', 'async');
          img.setAttribute('rd-lazy', '1');
        } else if (!isFar && img.getAttribute('rd-lazy') === '1') {
          img.removeAttribute('rd-lazy');
          img.setAttribute('loading', 'eager');
        }
      }
    });
  }
  RD.lazyScan = lazyScan;

  // ---- Plugin runtime ------------------------------------------------------
  // A plugin is a script evaluated as factory(RD, window, document). It may
  // return an object with an optional destroy(). The loader runs enabled
  // plugins one at a time, never reloads a loaded plugin, and tears down
  // disabled ones (destroy + any timers/listeners it registered).

  var pluginScopes = Object.create(null); // name -> tracked resources
  var pluginLoading = Object.create(null); // name -> in-flight load promise
  var pluginFailed = Object.create(null); // name -> load failed; retried after re-enable
  var activeScope = null; // scope capturing resources while a factory runs

  function isEnabled(name) {
    return !!(RD.settings && RD.settings.toggles && RD.settings.toggles[name]);
  }

  function createScope(name) {
    return { name: name, timers: [], listeners: [], cleanups: [], css: [], disposed: false };
  }

  function trackTimer(scope, kind, id) {
    if (scope && !scope.disposed && id != null) scope.timers.push({ kind: kind, id: id });
  }

  function trackListener(scope, target, type, fn, opts) {
    if (scope && !scope.disposed && target && type && fn) {
      scope.listeners.push({ target: target, type: type, fn: fn, opts: opts });
    }
  }

  // Release everything a plugin created: custom cleanups first (LIFO), then
  // timers, listeners and styles. Every step is isolated so one bad teardown
  // cannot leak the rest.
  function disposeScope(scope) {
    if (!scope || scope.disposed) return;
    scope.disposed = true;
    var i;
    for (i = scope.cleanups.length - 1; i >= 0; i--) {
      try { scope.cleanups[i](); } catch (e) { console.warn('[rustidal] plugin cleanup ' + scope.name, e); }
    }
    for (i = 0; i < scope.timers.length; i++) {
      var t = scope.timers[i];
      try {
        if (t.kind === 'interval') clearInterval(t.id);
        else if (t.kind === 'timeout') clearTimeout(t.id);
        else cancelAnimationFrame(t.id);
      } catch (e) {}
    }
    for (i = 0; i < scope.listeners.length; i++) {
      var l = scope.listeners[i];
      try { l.target.removeEventListener(l.type, l.fn, l.opts); } catch (e) {}
    }
    for (i = 0; i < scope.css.length; i++) RD.removeCss(scope.css[i]);
    scope.timers = [];
    scope.listeners = [];
    scope.cleanups = [];
    scope.css = [];
  }

  // Wrap global timer/listener APIs while a plugin script is evaluated so
  // resources it registers synchronously can be released on disable.
  var captureRestore = null;
  function beginCapture(scope) {
    if (captureRestore) return;
    var origInterval = window.setInterval;
    var origTimeout = window.setTimeout;
    var origRaf = window.requestAnimationFrame;
    var proto = typeof EventTarget !== 'undefined' ? EventTarget.prototype : null;
    var origAdd = proto && proto.addEventListener;
    if (typeof origInterval === 'function') window.setInterval = function () {
      var id = origInterval.apply(window, arguments);
      trackTimer(scope, 'interval', id);
      return id;
    };
    if (typeof origTimeout === 'function') window.setTimeout = function () {
      var id = origTimeout.apply(window, arguments);
      trackTimer(scope, 'timeout', id);
      return id;
    };
    if (typeof origRaf === 'function') window.requestAnimationFrame = function () {
      var id = origRaf.apply(window, arguments);
      trackTimer(scope, 'raf', id);
      return id;
    };
    if (typeof origAdd === 'function') proto.addEventListener = function (type, listener, opts) {
      trackListener(scope, this, type, listener, opts);
      return origAdd.call(this, type, listener, opts);
    };
    activeScope = scope;
    captureRestore = function () {
      activeScope = null;
      if (typeof origInterval === 'function') window.setInterval = origInterval;
      if (typeof origTimeout === 'function') window.setTimeout = origTimeout;
      if (typeof origRaf === 'function') window.requestAnimationFrame = origRaf;
      if (typeof origAdd === 'function') proto.addEventListener = origAdd;
      captureRestore = null;
    };
  }
  function capture(scope, fn) {
    beginCapture(scope);
    try { return fn(); } finally { if (captureRestore) captureRestore(); }
  }

  // Per-plugin RD facade: the public API inherited from RD plus helpers that
  // register resources with the plugin's scope (usable after load, e.g. from
  // async callbacks, where `capture` is no longer active).
  function pluginApi(scope) {
    var api = Object.create(RD);
    api.onCleanup = function (fn) {
      if (typeof fn === 'function' && !scope.disposed) scope.cleanups.push(fn);
    };
    api.interval = function (fn, ms) {
      var id = window.setInterval(fn, ms);
      trackTimer(scope, 'interval', id);
      return id;
    };
    api.timeout = function (fn, ms) {
      var id = window.setTimeout(fn, ms);
      trackTimer(scope, 'timeout', id);
      return id;
    };
    api.listen = function (target, type, fn, opts) {
      if (!target || !type || !fn) return function () {};
      target.addEventListener(type, fn, opts);
      trackListener(scope, target, type, fn, opts);
      return function () { try { target.removeEventListener(type, fn, opts); } catch (e) {} };
    };
    api.css = function (id, text) {
      if (!scope.disposed && id && id !== 'rd-base' && id !== 'rd-theme' && scope.css.indexOf(id) === -1) {
        scope.css.push(id);
      }
      return RD.css(id, text);
    };
    return api;
  }

  // Rust evaluates plugin JS via WebView2 ExecuteScript to bypass TIDAL's
  // script-src CSP (which forbids 'unsafe-eval'), calling these hooks around it.
  var pendingEval = Object.create(null);
  RD.__beginPlugin = function (name) {
    RD.__currentScope = createScope(name);
    RD.__currentFacade = pluginApi(RD.__currentScope);
    beginCapture(RD.__currentScope);
  };
  RD.__endPlugin = function (name, api, error) {
    if (captureRestore) captureRestore();
    var scope = RD.__currentScope;
    var facade = RD.__currentFacade;
    RD.__currentScope = null;
    RD.__currentFacade = null;
    if (error) {
      console.warn('[rustidal] plugin ' + name + ' failed to load', error);
      disposeScope(scope);
      pluginFailed[name] = true;
    } else if (!isEnabled(name)) {
      try { if (api && typeof api.destroy === 'function') api.destroy(); } catch (e) {}
      disposeScope(scope);
    } else {
      pluginScopes[name] = scope;
      RD.plugins[name] = api || {};
      RD.loaded[name] = true;
    }
    var done = pendingEval[name];
    delete pendingEval[name];
    if (done) done();
  };

  // Load one enabled plugin. Rust-only plugins (no JS returned) count as
  // loaded; failures are recorded and skipped until the toggle is re-enabled.
  function loadPlugin(name) {
    if (RD.loaded[name] || pluginLoading[name] || pluginFailed[name]) return pluginLoading[name] || Promise.resolve();
    var done;
    var p = new Promise(function (resolve) {
      done = resolve;
      pendingEval[name] = resolve;
    });
    pluginLoading[name] = RD.invoke('rd_load_plugin', { name: name }).then(function (hasJs) {
      if (!hasJs) {
        delete pendingEval[name];
        if (isEnabled(name)) RD.loaded[name] = true;
        done();
      }
    }).catch(function (e) {
      console.warn('[rustidal] plugin ' + name, e);
      delete pendingEval[name];
      pluginFailed[name] = true;
      done();
    });
    return p.then(function () { delete pluginLoading[name]; });
  }

  // Tear a plugin down: destroy() first, then tracked resources and CSS.
  function unloadPlugin(name) {
    var api = RD.plugins[name];
    if (api && typeof api.destroy === 'function') {
      try { api.destroy(); } catch (e) { console.warn('[rustidal] plugin ' + name + ' destroy failed', e); }
    }
    disposeScope(pluginScopes[name]);
    delete pluginScopes[name];
    RD.removeCss('rd-plugin-' + name);
    delete RD.plugins[name];
    delete RD.loaded[name];
    delete pluginFailed[name];
  }

  // Unload every plugin that is no longer enabled, including failed ones so a
  // re-enabled toggle gets a fresh attempt.
  function unloadDisabled(enabled) {
    var known = Object.create(null);
    [RD.loaded, RD.plugins, pluginScopes, pluginFailed].forEach(function (map) {
      Object.keys(map).forEach(function (name) { known[name] = true; });
    });
    Object.keys(known).forEach(function (name) {
      if (enabled.indexOf(name) === -1) unloadPlugin(name);
    });
  }

  var syncInFlight = null;
  var syncQueued = false;
  var lastSettingsKey = '';

  function syncOnce() {
    return Promise.all([
      RD.invoke('rd_state'),
      window.__RD_BASE_CSS ? Promise.resolve(window.__RD_BASE_CSS) : RD.invoke('rd_base_css'),
    ]).then(function (res) {
      var s = res[0] || {};
      window.__RD_BASE_CSS = res[1];
      RD.settings = s.settings || RD.settings;
      RD.needsProgressTicks = !!s.needsProgressTicks;
      if (RD.settings.accent) document.documentElement.style.setProperty('--rd-accent', RD.settings.accent);
      RD.css('rd-base', window.__RD_BASE_CSS || '');
      RD.css('rd-theme', s.theme_css || '');
      document.documentElement.classList.toggle('rd-perf', !!RD.settings.toggles.performance_mode);
      layers();
      hidePromo();
      var enabled = Object.keys(RD.settings.toggles).filter(isEnabled);
      unloadDisabled(enabled);
      // One at a time keeps startup predictable and isolates failures.
      return enabled.reduce(function (chain, name) {
        return chain.then(function () { return loadPlugin(name); });
      }, Promise.resolve());
    }).then(function () {
      // Only notify on real changes so repeated syncs cannot make plugins
      // re-register their listeners or intervals.
      var key = '';
      try { key = JSON.stringify(RD.settings); } catch (e) {}
      if (key !== lastSettingsKey) {
        lastSettingsKey = key;
        RD.event('settings', RD.settings);
      }
      return true;
    });
  }

  // Refresh settings, theme and the plugin set. Repeated calls coalesce, so
  // overlapping syncs can never load the same plugin twice.
  RD.sync = function () {
    if (syncInFlight) {
      syncQueued = true;
      return syncInFlight;
    }
    syncInFlight = syncOnce().catch(function (e) {
      console.warn('[rustidal] sync', e);
      return false;
    }).then(function (ok) {
      syncInFlight = null;
      if (syncQueued) {
        syncQueued = false;
        return RD.sync();
      }
      return ok;
    });
    return syncInFlight;
  };

  var lastKey = '';
  RD.tick = function () {
    var np = RD.readNowPlaying();
    if (!np) return;
    var key = [np.title, np.artist, np.art_url, np.playing, np.quality, np.duration].join('\u001f');
    RD.now = np;
    if (key !== lastKey) {
      lastKey = key;
      RD.setArt(np.art_url);
      RD.event('track', np);
      RD.invoke('rd_now_playing', { data: np }).catch(function () {});
      hidePromo();
    } else if (RD.needsProgressTicks) {
      RD.invoke('rd_tick', { position: np.position, playing: np.playing }).catch(function () {});
    }
    RD.event('tick', np);
  };

  var booted = false;
  function ready() {
    titlebar();
    // Boot is idempotent: repeated RD.boot() calls must not stack timers,
    // listeners or observers.
    if (booted) return;
    booted = true;
    RD.setVisibility(document.hidden);
    RD.sync().then(function () {
      RD.tick();
      setInterval(function () { if (!RD.hidden) RD.tick(); }, 1000);
      document.addEventListener('visibilitychange', function () { RD.setVisibility(document.hidden); });
      document.addEventListener('scroll', lazyScan, { passive: true, capture: true });
      window.addEventListener('resize', lazyScan, { passive: true });
      setInterval(lazyScan, 5000);
      lazyScan();
      // Light DOM mutation observer for promo hiding + lazy scan
      var promoQueued = false;
      var mo = new MutationObserver(function (records) {
        if (window.__RD_DISABLE_PROMO_OBSERVER || promoQueued) return;
        promoQueued = true;
        requestAnimationFrame(function () {
          promoQueued = false;
          for (var i = 0; i < records.length; i++) {
            var added = records[i].addedNodes;
            for (var j = 0; j < added.length; j++) markPromo(added[j]);
          }
          lazyScan();
        });
      });
      mo.observe(document.body, { childList: true, subtree: true });
      RD.promoObserver = mo;
    }).catch(function (e) { console.warn('[rustidal] init', e); });
  }

  RD.boot = ready;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ready, { once: true });
  } else {
    // Allow Tauri IPC bridge to finish installing before first invoke
    setTimeout(ready, 0);
  }
})();
