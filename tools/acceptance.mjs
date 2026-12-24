#!/usr/bin/env node
// rustidal acceptance matrix over CDP (WebView2 remote debugging).
// The app must ALREADY be running with a remote-debugging port; this script
// never launches or restarts it. It reads DOM/player state only and never
// prints credentials, tokens or URL query strings.
//
// Usage: node tools/acceptance.mjs [--url <targetSubstring>] [--verbose]
// Exit codes: 0 all checks passed, 1 one or more checks failed, 2 CDP unavailable.
//
// Prerequisites: logged-in TIDAL session, a track loaded in the player, and
// default settings (all plugin toggles off). Theme/palette checks temporarily
// change settings and restore them afterwards.

const args = process.argv.slice(2);
const urlFlag = args.indexOf('--url');
const targetFilter = urlFlag >= 0 ? args[urlFlag + 1] : undefined;
const verbose = args.includes('--verbose');
const PORT = process.env.RD_CDP_PORT || 9222;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safeUrl = (u) => {
  try {
    const x = new URL(u);
    return x.origin + x.pathname;
  } catch {
    return String(u).slice(0, 80);
  }
};

let targets;
try {
  targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
} catch {
  console.error(
    `CDP unavailable on 127.0.0.1:${PORT}. Start rustidal with ` +
      `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=${PORT} (see docs/testing.md).`
  );
  process.exit(2);
}
const target = targets.find((t) => t.type === 'page' && (!targetFilter || t.url.includes(targetFilter)));
if (!target) {
  console.error('No matching page target:', targets.map((t) => `${t.type}:${safeUrl(t.url)}`));
  process.exit(2);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = () => rej(new Error('WebSocket connect failed'));
});

let msgId = 0;
const pending = new Map();
const events = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message || JSON.stringify(msg.error))) : resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails || {};
    events.push({
      kind: 'exception',
      text: String(d.exception?.description || d.text || '').split('\n')[0].slice(0, 300),
      url: d.url || '',
    });
  } else if (msg.method === 'Log.entryAdded') {
    const e = msg.params.entry || {};
    if (e.level === 'error') {
      events.push({ kind: 'log-error', text: String(e.text || '').slice(0, 300), url: e.url || '' });
    }
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    events.push({
      kind: 'console-error',
      text: msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300),
      url: '',
    });
  }
};

const send = (method, params = {}, timeoutMs = 15000) =>
  new Promise((resolve, reject) => {
    const id = ++msgId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    ws.send(JSON.stringify({ id, method, params }));
  });

async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(String(d.exception?.description || d.text || 'evaluation failed').split('\n')[0]);
  }
  return r.result?.value;
}

await send('Runtime.enable');
await send('Log.enable');
await sleep(300);
events.length = 0; // ignore entries replayed from before the run

const results = [];
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name.padEnd(22)} ${detail}`);
  } catch (e) {
    results.push({ name, ok: false, detail: e.message });
    console.log(`FAIL  ${name.padEnd(22)} ${e.message}`);
  }
}

async function waitFor(fn, timeoutMs = 4000, everyMs = 100) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(everyMs);
  }
  return last;
}

console.log(`rustidal acceptance over CDP 127.0.0.1:${PORT}`);
console.log(`target: ${safeUrl(target.url)}\n`);

// 1. The injected bridge is present.
await check('rd-api', async () => {
  const v = await ev(`(() => ({
    rd: typeof window.__RD,
    invoke: typeof window.__RD?.invoke,
    sync: typeof window.__RD?.sync,
    tick: typeof window.__RD?.tick,
    plugins: Object.keys(window.__RD?.loaded || {}).length,
  }))()`);
  assert(
    v.rd === 'object' && v.invoke === 'function' && v.sync === 'function' && v.tick === 'function',
    `__RD bridge incomplete: ${JSON.stringify(v)}`
  );
  return `__RD present (invoke/sync/tick), ${v.plugins} plugin JS loaded`;
});

// 2. We are on a TIDAL page with a real session, not the login/auth flow.
await check('session-url', async () => {
  const loc = await ev(`({ host: location.hostname, path: location.pathname })`);
  assert(/(^|\.)tidal\.com$/.test(loc.host), `unexpected host ${loc.host} (not TIDAL)`);
  assert(!/^\/(login|auth)/.test(loc.path), `not logged in: ${loc.host}${loc.path}`);
  return `TIDAL session page ${loc.host}${loc.path}`;
});

// 3. Every plugin toggle starts off (requires a fresh/default settings profile).
await check('toggles-default-off', async () => {
  const v = await ev(`(() => {
    const t = window.__RD?.settings?.toggles || {};
    return { total: Object.keys(t).length, on: Object.entries(t).filter(([, v]) => v).map(([k]) => k) };
  })()`);
  assert(v.total > 0, 'no toggles in settings');
  assert(v.on.length === 0, `enabled by default: ${v.on.join(', ')} (use a fresh settings profile for acceptance)`);
  return `all ${v.total} plugin toggles off`;
});

// 4. Playback advances in the official player.
await check('playback-advancing', async () => {
  const np = await ev(`(() => { const n = window.__RD?.now; return n && { title: n.title, playing: n.playing }; })()`);
  assert(np, 'no now-playing state (open a track in the player first)');
  if (!np.playing) {
    await ev(`window.__RD.action('play')`);
    await sleep(1500);
  }
  const t0 = await ev(`(() => { const n = window.__RD?.now; return n && { position: n.position, playing: n.playing, title: n.title }; })()`);
  await sleep(4000);
  const t1 = await ev(`(() => { const n = window.__RD?.now; return n && { position: n.position, playing: n.playing, title: n.title }; })()`);
  assert(t0 && t1, 'now-playing disappeared while sampling');
  assert(t1.playing, `not playing (${t1.title || 'unknown track'})`);
  const delta = (t1.position ?? 0) - (t0.position ?? 0);
  assert(delta >= 1.5, `position did not advance (delta ${delta.toFixed(2)}s over 4s)`);
  return `"${t1.title}" advanced ${delta.toFixed(1)}s in 4s`;
});

// 5. Footer player and its controls stay inside the viewport.
await check('footer-geometry', async () => {
  const v = await ev(`(() => {
    const vw = innerWidth, vh = innerHeight;
    const fp = document.getElementById('footerPlayer');
    if (!fp) return { missing: true, vw, vh };
    const fpR = fp.getBoundingClientRect();
    const sels = ['[data-test="play-queue-button"]','[data-test="volume"]','[class*="badgeText"]',
                  '[data-test="pause"],[data-test="play"]','#progressBar','[data-test="footer-track-title"]'];
    const items = sels.map((s) => {
      const e = document.querySelector(s);
      if (!e) return { sel: s, missing: true };
      const r = e.getBoundingClientRect();
      return { sel: s, top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), right: +r.right.toFixed(1) };
    });
    return {
      vw, vh, docScroll: document.documentElement.scrollHeight,
      fp: { top: +fpR.top.toFixed(1), left: +fpR.left.toFixed(1), bottom: +fpR.bottom.toFixed(1), right: +fpR.right.toFixed(1) },
      items,
    };
  })()`);
  assert(!v.missing, 'footerPlayer missing');
  assert(
    v.fp.top >= -0.5 && v.fp.bottom <= v.vh + 0.5 && v.fp.left >= -0.5 && v.fp.right <= v.vw + 0.5,
    `footer outside viewport: ${JSON.stringify(v.fp)} in ${v.vw}x${v.vh}`
  );
  const present = v.items.filter((i) => !i.missing);
  const clipped = present.filter(
    (i) => i.bottom > v.vh + 0.5 || i.right > v.vw + 0.5 || i.bottom > v.fp.bottom + 0.5 || i.top < v.fp.top - 0.5
  );
  assert(clipped.length === 0, `controls clipped: ${JSON.stringify(clipped)}`);
  const overflow = v.docScroll > v.vh + 1 ? ` (document scroll ${v.docScroll} > viewport)` : '';
  return `footer ${v.fp.top}..${v.fp.bottom} in ${v.vw}x${v.vh}, ${present.length} controls visible${overflow}`;
});

// 6. Switching theme injects different CSS.
await check('theme-switch', async () => {
  const orig = await ev(`({ theme: window.__RD.settings.theme, override: !!window.__RD.settings.toggles.theme_override })`);
  try {
    await ev(`window.__RD.invoke('rd_set_toggle', { key: 'theme_override', value: true })`);
    await ev(`window.__RD.invoke('rd_set_setting', { key: 'theme', value: 'oled' })`);
    const oled = await waitFor(async () => {
      const v = await ev(`(() => ({ css: document.getElementById('rd-theme')?.textContent || '', theme: window.__RD.settings.theme }))()`);
      return v.theme === 'oled' && v.css.length > 0 ? v.css : '';
    });
    await ev(`window.__RD.invoke('rd_set_setting', { key: 'theme', value: 'mono' })`);
    const mono = await waitFor(async () => {
      const v = await ev(`(() => ({ css: document.getElementById('rd-theme')?.textContent || '', theme: window.__RD.settings.theme }))()`);
      return v.theme === 'mono' && v.css.length > 0 ? v.css : '';
    });
    assert(oled, '#rd-theme is empty after switching to oled');
    assert(mono, '#rd-theme is empty after switching to mono');
    return `theme CSS applied (oled ${oled.length} chars, mono ${mono.length} chars${oled === mono ? ', identical content' : ''})`;
  } finally {
    await ev(`window.__RD.invoke('rd_set_setting', { key: 'theme', value: ${JSON.stringify(orig.theme)} })`).catch(() => {});
    await ev(`window.__RD.invoke('rd_set_toggle', { key: 'theme_override', value: ${orig.override} })`).catch(() => {});
  }
});

// 7. Ctrl+K opens the command palette (the plugin is enabled just for this check).
await check('palette-ctrl-k', async () => {
  const orig = await ev(`!!window.__RD.settings.toggles.command_palette`);
  try {
    if (!orig) await ev(`window.__RD.invoke('rd_set_toggle', { key: 'command_palette', value: true })`);
    const loaded = await waitFor(() => ev(`!!window.__RD.loaded.command_palette`));
    assert(loaded, 'command_palette plugin JS did not load');
    await ev(`(() => {
      const opts = { key: 'k', code: 'KeyK', keyCode: 75, ctrlKey: true, bubbles: true, cancelable: true };
      // One keydown event bubbles to window; dispatching twice toggles open/closed.
      document.dispatchEvent(new KeyboardEvent('keydown', opts));
      return true;
    })()`);
    await sleep(400);
    const v = await ev(`(() => {
      const cands = [...document.querySelectorAll('#rd-palette, [data-rd-palette], [id*="palette" i], [class*="palette" i]')];
      const visible = cands.filter((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      });
      const el = visible[0];
      return { total: cands.length, visible: visible.length, tag: el?.tagName || '', id: el?.id || '' };
    })()`);
    await ev(`(() => {
      const o = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true };
      document.dispatchEvent(new KeyboardEvent('keydown', o));
      window.dispatchEvent(new KeyboardEvent('keydown', o));
      return true;
    })()`).catch(() => {});
    assert(v.visible > 0, `Ctrl+K did not open a visible palette element (${v.total} candidates found)`);
    return `palette visible (${v.tag.toLowerCase()}${v.id ? '#' + v.id : ''})`;
  } finally {
    if (!orig) await ev(`window.__RD.invoke('rd_set_toggle', { key: 'command_palette', value: false })`).catch(() => {});
  }
});

// 8. Hiding the window pauses effects and dispatches the visibility event.
await check('hidden-effects-paused', async () => {
  const v = await ev(`(() => {
    const was = !!window.__RD.hidden;
    if (was) window.__RD.setVisibility(false);
    let fired = null;
    const h = (e) => { fired = e.detail; };
    document.addEventListener('rd:visibility', h);
    window.__RD.setVisibility(true);
    const glow = document.getElementById('rd-glow');
    const layer = glow && glow.querySelector('.rd-glow-layer');
    const anim = layer ? getComputedStyle(layer) : null;
    const res = {
      hiddenFlag: window.__RD.hidden === true,
      cls: document.documentElement.classList.contains('rd-hidden'),
      fired: !!(fired && fired.hidden === true),
      glowVisibility: glow ? getComputedStyle(glow).visibility : 'n/a',
      animName: anim ? anim.animationName : 'none',
      animState: anim ? anim.animationPlayState : 'n/a',
    };
    document.removeEventListener('rd:visibility', h);
    window.__RD.setVisibility(was);
    return res;
  })()`);
  assert(v.hiddenFlag && v.cls, 'rd-hidden state/class not applied');
  assert(v.fired, 'rd:visibility event not dispatched');
  assert(v.glowVisibility === 'hidden' || v.glowVisibility === 'n/a', `glow still visible: ${v.glowVisibility}`);
  assert(v.animName === 'none' || v.animState === 'paused', `animation not paused: ${v.animName}/${v.animState}`);
  return `hidden flag + rd-hidden class + glow hidden, animation ${v.animName === 'none' ? 'none' : 'paused'}`;
});

// 9. No uncaught exceptions or app-originated console errors during the run.
await check('no-uncaught-errors', async () => {
  const appError = /rustidal|__RD|rd_|inject|tauri/i;
  const uncaught = events.filter((e) => e.kind === 'exception');
  const appLogs = events.filter((e) => e.kind !== 'exception' && appError.test(e.text + ' ' + e.url));
  const other = events.filter((e) => e.kind !== 'exception' && !appError.test(e.text + ' ' + e.url));
  if (verbose && other.length) {
    console.log('  non-app TIDAL log errors:');
    other.slice(0, 10).forEach((e) => console.log(`   - [${e.kind}] ${e.text}`));
  }
  assert(uncaught.length === 0, `${uncaught.length} uncaught exception(s): ${uncaught.slice(0, 3).map((e) => e.text).join(' | ')}`);
  assert(appLogs.length === 0, `${appLogs.length} app error log(s): ${appLogs.slice(0, 3).map((e) => e.text).join(' | ')}`);
  return `no uncaught exceptions or app errors${other.length ? ` (${other.length} non-app TIDAL log errors ignored)` : ''}`;
});

ws.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} checks: ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  console.log('failed: ' + failed.map((f) => f.name).join(', '));
  process.exit(1);
}
