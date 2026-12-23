// Verifies player-bar controls stay visible at multiple sizes & display scales.
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); } };
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const cases = [
  { name: '800x560 @100%', w: 800, h: 560, dpr: 1 },
  { name: '1280x800 @100%', w: 1280, h: 800, dpr: 1 },
  { name: '1920x1080 @125%', w: 1536, h: 864, dpr: 1.25 },
  { name: '1920x1080 @150%', w: 1280, h: 720, dpr: 1.5 },
  { name: '2560x1440 @200%', w: 1280, h: 720, dpr: 2 },
  { name: '1280x800 @200%', w: 640, h: 400, dpr: 2 },
];
const probe = `(() => {
  const fp = document.getElementById('footerPlayer');
  const sels = ['[data-test="play-queue-button"]','[data-test="volume"]','[class*="badgeText"]',
                '[data-test="pause"],[data-test="play"]','#progressBar','[data-test="footer-track-title"]'];
  const fpR = fp.getBoundingClientRect();
  const items = sels.map(s => {
    const e = document.querySelector(s); if (!e) return { sel: s, missing: true };
    const r = e.getBoundingClientRect();
    return { sel: s, bottom: +r.bottom.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1) };
  });
  return { vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio,
           docScroll: document.documentElement.scrollHeight,
           fp: { top: +fpR.top.toFixed(1), bottom: +fpR.bottom.toFixed(1), h: +fpR.height.toFixed(1) },
           items };
})()`;
for (const c of cases) {
  await send('Emulation.setDeviceMetricsOverride', { width: c.w, height: c.h, deviceScaleFactor: c.dpr, mobile: false });
  await new Promise(r => setTimeout(r, 400));
  const r = await send('Runtime.evaluate', { expression: probe, returnByValue: true });
  const v = r.result.value;
  const bad = v.items.filter(i => i.missing || i.bottom > v.vh + 0.5 || i.right > v.vw + 0.5 || i.bottom > v.fp.bottom + 0.5 || i.top < v.fp.top - 0.5);
  console.log(c.name, v.docScroll > v.vh ? 'DOC_OVERFLOW' : 'doc-ok',
    'fp=' + v.fp.top + '..' + v.fp.bottom,
    bad.length ? 'CLIPPED: ' + JSON.stringify(bad) : 'ALL_CONTROLS_VISIBLE');
}
await send('Emulation.clearDeviceMetricsOverride');
ws.close();
