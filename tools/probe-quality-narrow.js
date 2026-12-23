const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); } };
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 560, deviceScaleFactor: 1, mobile: false });
await new Promise(r => setTimeout(r, 300));
const r = await send('Runtime.evaluate', {
  expression: `(() => {
    const q = document.querySelector('[class*="qualityBadgeContainer"]');
    const fp = document.getElementById('footerPlayer');
    return { q: !!q, disp: q && getComputedStyle(q).display, vis: q && getComputedStyle(q).visibility,
      rect: q && q.getBoundingClientRect().toJSON(), fp: fp.getBoundingClientRect().toJSON(),
      fpKids: [...fp.querySelectorAll('[class*="trackInfo"],[class*="centerSection"],[class*="utilityContainer"]')].map(e => ({ cls: String(e.className).slice(0,40), rect: e.getBoundingClientRect().toJSON() })) };
  })()`, returnByValue: true });
console.log(JSON.stringify(r.result.value, null, 2));
await send('Emulation.clearDeviceMetricsOverride');
ws.close();
