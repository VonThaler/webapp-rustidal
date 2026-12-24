/* rustidal visualiser + equaliser plugin (sector H).
 *
 * One shared Web Audio graph per playing <video> element. createMediaElementSource
 * can only be called once per element for the lifetime of the page, so the graph
 * registry lives on RD.__visAudio and is never discarded: disabling the plugin
 * disconnects our analyser/filters and reconnects the source straight to the
 * destination, keeping playback audible. The AudioContext is never closed or
 * suspended for the same reason.
 *
 * Signal path while enabled: source -> peaking EQs -> analyser -> destination.
 * EQ bands are set to 0 dB whenever the equaliser toggle is off, so the chain is
 * transparent and audio is neither muted nor doubled.
 *
 * core.js evaluates this file once per enabled toggle (audio_visualiser,
 * equaliser); the controller is ref-counted on RD.__vis and each instance
 * returns its own destroy().
 *
 * Canvas contract (injected as <style id="rd-plugin-visualiser">):
 *   #rd-visualiser       240x40 bars canvas (8px bar pitch), .rd-on visible
 */
(function (RD) {
  'use strict';

  var EQ_BANDS = [60, 240, 1000, 3500, 12000];
  var EQ_PRESETS = {
    flat: [0, 0, 0, 0, 0],
    bass: [6, 4, 1, -1, -2],
    vocal: [-2, 0, 4, 3, 0],
    rock: [4, 2, -1, 2, 4],
    night: [-3, 1, 4, 2, -2]
  };
  var CANVAS_W = 240;
  var CANVAS_H = 40;
  var BAR_COUNT = 30;
  var BAR_PITCH = 8;
  var BAR_W = 4;

  var VIS_CSS = [
    '#rd-visualiser {',
    '  position: fixed; left: 50%; bottom: calc(var(--miniPlayerHeight, 80px) + 8px);',
    '  transform: translateX(-50%); z-index: 997; pointer-events: none;',
    '  width: 240px; height: 40px; opacity: 0;',
    '  transition: opacity 190ms ease-out;',
    '}',
    '#rd-visualiser.rd-on { opacity: 1; }',
    'html.rd-hidden #rd-visualiser, html.rd-perf #rd-visualiser { display: none !important; }'
  ].join('\n');

  /* Persistent audio registry: survives plugin disable/re-enable. */
  function hub() {
    var h = RD.__visAudio;
    if (!h) h = RD.__visAudio = { ctx: null, entries: [], preset: 'flat', broken: false };
    return h;
  }

  function release(state) {
    state.refs -= 1;
    if (state.refs > 0) {
      state.api.apply();
      return;
    }
    try { state.api.destroy(); } catch (e) {}
    if (RD.__vis === state) delete RD.__vis;
  }

  function wrap(state) {
    return {
      destroy: function () { release(state); },
      presets: Object.keys(EQ_PRESETS),
      setPreset: function (name) { return state.api.setPreset(name); },
      getPreset: function () { return state.api.getPreset(); }
    };
  }

  var shared = RD.__vis;
  if (shared) {
    shared.refs += 1;
    shared.api.apply();
    return wrap(shared);
  }

  var state = RD.__vis = { refs: 1, api: create() };
  return wrap(state);

  function create() {
    var canvas = null;
    var c2d = null;
    var dpr = 1;
    var raf = 0;
    var running = false;
    var mounted = false;
    var accent = '#5CE1E6';

    /* ---------- canvas ---------- */
    function mount() {
      if (mounted || !document.body) return;
      mounted = true;
      RD.css('rd-plugin-visualiser', VIS_CSS);
      canvas = document.createElement('canvas');
      canvas.id = 'rd-visualiser';
      canvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(canvas);
      c2d = canvas.getContext('2d');
      sizeCanvas();
    }

    function sizeCanvas() {
      if (!canvas) return;
      dpr = window.devicePixelRatio || 1;
      canvas.style.width = CANVAS_W + 'px';
      canvas.style.height = CANVAS_H + 'px';
      canvas.width = Math.round(CANVAS_W * dpr);
      canvas.height = Math.round(CANVAS_H * dpr);
    }

    function clear() {
      if (!c2d) return;
      c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      c2d.clearRect(0, 0, CANVAS_W, CANVAS_H);
    }

    function draw(entry) {
      if (!c2d) return;
      c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      c2d.clearRect(0, 0, CANVAS_W, CANVAS_H);
      entry.analyser.getByteFrequencyData(entry.data);
      var usable = Math.min(entry.data.length, 96);
      c2d.fillStyle = accent;
      for (var i = 0; i < BAR_COUNT; i++) {
        var lo = Math.floor(Math.pow(i / BAR_COUNT, 1.6) * usable);
        var hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / BAR_COUNT, 1.6) * usable));
        var sum = 0;
        var count = 0;
        for (var b = lo; b < hi && b < usable; b++) { sum += entry.data[b]; count++; }
        var value = count ? (sum / count) / 255 : 0;
        var height = Math.max(2, value * (CANVAS_H - 2));
        c2d.globalAlpha = 0.35 + value * 0.65;
        c2d.fillRect(i * BAR_PITCH + 2, CANVAS_H - height, BAR_W, height);
      }
      c2d.globalAlpha = 1;
    }

    function refreshAccent() {
      var value = '';
      try { value = getComputedStyle(document.documentElement).getPropertyValue('--rd-accent'); } catch (e) {}
      accent = (value || '').trim() || '#5CE1E6';
    }

    /* ---------- audio graph ---------- */
    function audioContext() {
      var h = hub();
      if (h.broken) return null;
      if (h.ctx) return h.ctx;
      try {
        var Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) { h.broken = true; return null; }
        h.ctx = new Ctor();
      } catch (e) {
        h.broken = true;
        console.warn('[rustidal] visualiser: no AudioContext', e);
        return null;
      }
      return h.ctx;
    }

    /* Only touch the media element once the context is actually running:
       routing a <video> into a suspended context would silence playback. */
    function resumeContext() {
      var ctx = audioContext();
      if (!ctx) return false;
      if (ctx.state === 'running') return true;
      try { ctx.resume(); } catch (e) {}
      return ctx.state === 'running';
    }

    function playingVideo() {
      var videos = document.getElementsByTagName('video');
      for (var i = 0; i < videos.length; i++) {
        var video = videos[i];
        if (!video.paused && !video.ended && video.currentSrc) return video;
      }
      return null;
    }

    function entryFor(video) {
      if (!video) return null;
      var h = hub();
      for (var i = 0; i < h.entries.length; i++) {
        if (h.entries[i].video === video) return h.entries[i];
      }
      var ctx = h.ctx;
      if (!ctx) return null;
      var source;
      try {
        source = ctx.createMediaElementSource(video);
      } catch (e) {
        /* Another script already owns this element's source, or the element
           is not usable with Web Audio. Leave its audio alone. */
        console.warn('[rustidal] visualiser: media source unavailable', e);
        return null;
      }
      var filters = [];
      for (var b = 0; b < EQ_BANDS.length; b++) {
        var filter = ctx.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = EQ_BANDS[b];
        filter.Q.value = 1;
        filter.gain.value = 0;
        filters.push(filter);
      }
      var analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;
      var entry = {
        video: video,
        source: source,
        filters: filters,
        analyser: analyser,
        data: new Uint8Array(analyser.frequencyBinCount),
        wired: false
      };
      h.entries.push(entry);
      return entry;
    }

    function wire(entry) {
      if (!entry || entry.wired) return;
      var ctx = hub().ctx;
      if (!ctx) return;
      try { entry.source.disconnect(); } catch (e) {}
      var node = entry.source;
      for (var i = 0; i < entry.filters.length; i++) {
        node.connect(entry.filters[i]);
        node = entry.filters[i];
      }
      node.connect(entry.analyser);
      entry.analyser.connect(ctx.destination);
      entry.wired = true;
    }

    function unwire(entry) {
      if (!entry || !entry.wired) return;
      var ctx = hub().ctx;
      try { entry.source.disconnect(); } catch (e) {}
      try { entry.analyser.disconnect(); } catch (e) {}
      for (var i = 0; i < entry.filters.length; i++) {
        try { entry.filters[i].disconnect(); } catch (e) {}
      }
      /* Never leave the element muted: bypass straight to the destination. */
      if (ctx) { try { entry.source.connect(ctx.destination); } catch (e) {} }
      entry.wired = false;
    }

    function unwireAll() {
      var entries = hub().entries;
      for (var i = 0; i < entries.length; i++) unwire(entries[i]);
    }

    function applyGains() {
      var h = hub();
      var on = RD.on('equaliser');
      var preset = EQ_PRESETS[h.preset] || EQ_PRESETS.flat;
      for (var i = 0; i < h.entries.length; i++) {
        var filters = h.entries[i].filters;
        for (var b = 0; b < filters.length; b++) {
          filters[b].gain.value = on ? preset[b] : 0;
        }
      }
    }

    function setPreset(name) {
      if (!Object.prototype.hasOwnProperty.call(EQ_PRESETS, name)) return false;
      hub().preset = name;
      applyGains();
      return true;
    }

    function getPreset() { return hub().preset; }

    function ensureAudio() {
      if (!resumeContext()) return null;
      var video = playingVideo();
      if (!video) return null;
      var entry = entryFor(video);
      if (entry) wire(entry);
      return entry;
    }

    /* ---------- render loop ---------- */
    function canDraw() {
      return RD.on('audio_visualiser') && !RD.hidden && !document.hidden &&
        !document.documentElement.classList.contains('rd-perf');
    }

    function start() {
      if (running || raf || !canDraw()) return;
      running = true;
      raf = window.requestAnimationFrame(frame);
    }

    function stop() {
      running = false;
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
      clear();
    }

    function frame() {
      raf = 0;
      if (!canDraw() || !c2d) { running = false; return; }
      var entry = ensureAudio();
      if (!entry) {
        /* Paused/ended: rd:tick restarts us when playback resumes. */
        running = false;
        clear();
        return;
      }
      draw(entry);
      raf = window.requestAnimationFrame(frame);
    }

    /* ---------- toggles / events ---------- */
    function apply() {
      mount();
      startOrStop();
    }

    function startOrStop() {
      var visualiserOn = RD.on('audio_visualiser');
      var equaliserOn = RD.on('equaliser');
      if (canvas) {
        canvas.classList.toggle('rd-on', visualiserOn &&
          !document.documentElement.classList.contains('rd-perf'));
      }
      refreshAccent();
      if (!visualiserOn && !equaliserOn) {
        stop();
        return;
      }
      applyGains();
      ensureAudio();
      if (visualiserOn) start();
      else stop();
    }

    function onSettings() { startOrStop(); }

    function onTick() {
      if (!RD.on('audio_visualiser') && !RD.on('equaliser')) return;
      if (!resumeContext()) return;
      var video = playingVideo();
      if (!video) return;
      var entry = entryFor(video);
      if (!entry) return;
      wire(entry);
      if (RD.on('audio_visualiser') && !running) start();
    }

    function onVisibility() {
      if (RD.hidden || document.hidden) stop();
      else startOrStop();
    }

    function onAction(event) {
      var detail = event.detail || {};
      var cmd = String(detail.cmd || '');
      if (cmd === 'equalizer' || cmd === 'equaliser' || cmd === 'eq') {
        var names = Object.keys(EQ_PRESETS);
        var index = names.indexOf(hub().preset);
        setPreset(names[(index + 1) % names.length]);
      } else if (cmd === 'eqPreset' && detail.arg) {
        setPreset(String(detail.arg));
      }
    }

    function kick() { resumeContext(); }

    function destroy() {
      stop();
      document.removeEventListener('rd:settings', onSettings);
      document.removeEventListener('rd:tick', onTick);
      document.removeEventListener('rd:visibility', onVisibility);
      document.removeEventListener('rd:action', onAction);
      document.removeEventListener('pointerdown', kick, true);
      document.removeEventListener('keydown', kick, true);
      unwireAll();
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvas = null;
      c2d = null;
      mounted = false;
      RD.removeCss('rd-plugin-visualiser');
    }

    document.addEventListener('rd:settings', onSettings);
    document.addEventListener('rd:tick', onTick);
    document.addEventListener('rd:visibility', onVisibility);
    document.addEventListener('rd:action', onAction);
    document.addEventListener('pointerdown', kick, true);
    document.addEventListener('keydown', kick, true);

    apply();

    return {
      apply: apply,
      destroy: destroy,
      setPreset: setPreset,
      getPreset: getPreset
    };
  }
})(RD);
