// Monitors WebView2 player/DRM health via CDP. Never logs credentials, tokens, or query strings.
const durationMs = Number(process.argv[2] || 180000);
const safeUrl = u => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return String(u).slice(0, 80); } };
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const target = targets.find(t => t.type === 'page');
if (!target) { console.error('no page target'); process.exit(1); }
console.log('TARGET', safeUrl(target.url));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
  } else if (msg.method) {
    const p = msg.params || {};
    if (msg.method === 'Runtime.exceptionThrown') {
      console.log('[EXCEPTION]', (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').slice(0, 300));
    } else if (msg.method === 'Log.entryAdded' && (p.entry.level === 'error' || p.entry.level === 'warning')) {
      console.log(`[LOG.${p.entry.level}]`, p.entry.text.slice(0, 250), safeUrl(p.entry.url || ''));
    } else if (msg.method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) {
      const text = p.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 250);
      if (!/token|password|authorization|cookie/i.test(text)) console.log(`[CONSOLE.${p.type}]`, text);
    } else if (msg.method === 'Media.playerCreated') {
      console.log('[MEDIA.playerCreated]', p.playerId);
    } else if (msg.method === 'Media.playerPropertiesChanged') {
      console.log('[MEDIA.props]', JSON.stringify(p.properties).slice(0, 300));
    } else if (msg.method === 'Media.playerEventsAdded') {
      const names = (p.events || []).map(e => e.name);
      const interesting = names.filter(n => /key|decrypt|error|audio|play|start|cdm|drm/i.test(n));
      if (interesting.length) console.log('[MEDIA.events]', interesting.slice(0, 12).join(', '));
    } else if (msg.method === 'Media.playerStateChanged') {
      console.log('[MEDIA.state]', JSON.stringify(p).slice(0, 200));
    } else if (msg.method === 'Page.frameNavigated' && p.frame?.parentId === undefined) {
      console.log('[NAV]', safeUrl(p.frame.url), p.frame.title || '');
    }
  }
};
function send(method, params = {}) {
  const i = ++id;
  return new Promise((res, rej) => { pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
}
await send('Runtime.enable');
await send('Log.enable');
await send('Media.enable');
await send('Page.enable');
const t0 = Date.now();
const probe = `(() => {
  const m = [...document.querySelectorAll('audio,video')].map(el => ({
    tag: el.tagName, t: +el.currentTime.toFixed(1), d: +el.duration.toFixed(1),
    paused: el.paused, ready: el.readyState, err: el.error?.code ?? null,
    src: (el.currentSrc || el.src || '').split('?')[0].slice(0, 120)
  }));
  return { url: location.origin + location.pathname, title: document.title, media: m,
    loggedInHint: !!document.querySelector('[data-testid="user-menu"], [aria-label="Profile"], [aria-label="Account"]') };
})()`;
while (Date.now() - t0 < durationMs) {
  const r = await send('Runtime.evaluate', { expression: probe, returnByValue: true });
  const v = r.result?.value;
  if (v) console.log(`[POLL ${Math.round((Date.now() - t0) / 1000)}s]`, JSON.stringify(v));
  await new Promise(res => setTimeout(res, 5000));
}
ws.close();
