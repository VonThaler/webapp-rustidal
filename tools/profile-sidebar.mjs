// Profiles sidebar open/close frame times (rAF frame deltas + CDP Performance metrics).
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); } };
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable');
await send('Page.bringToFront');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Performance.enable');
const m0 = Object.fromEntries((await send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
const script = `(async () => {
  const frames = [];
  let last = performance.now();
  let running = true;
  function loop(now) { frames.push(now - last); last = now; if (running) requestAnimationFrame(loop); }
  requestAnimationFrame(loop);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  await sleep(300);
  const widths = [];
  for (let i = 0; i < 6; i++) {
    const before = document.getElementById('sidebar')?.getBoundingClientRect().width;
    const ok = window.__RD.action('toggleSidebar');
    await sleep(750);
    const after = document.getElementById('sidebar')?.getBoundingClientRect().width;
    widths.push([before, after, ok]);
  }
  await sleep(300);
  running = false;
  const f = frames.slice(2).sort((a,b)=>a-b);
  const sum = f.reduce((a,b)=>a+b,0);
  return {
    widths,
    frameCount: f.length,
    avgMs: +(sum / f.length).toFixed(2),
    p50Ms: +f[Math.floor(f.length*0.5)].toFixed(2),
    p95Ms: +f[Math.floor(f.length*0.95)].toFixed(2),
    p99Ms: +f[Math.floor(f.length*0.99)].toFixed(2),
    maxMs: +f[f.length-1].toFixed(2),
    over16ms: f.filter(x=>x>16.7).length,
    over33ms: f.filter(x=>x>33.3).length,
    over100ms: f.filter(x=>x>100).length,
  };
})()`;
const r = await send('Runtime.evaluate', { expression: script, awaitPromise: true, returnByValue: true });
const m1 = Object.fromEntries((await send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
const delta = {};
for (const k of ['LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration']) {
  delta[k] = +(((m1[k] || 0) - (m0[k] || 0)) * 1000).toFixed(1) + 'ms';
}
console.log(JSON.stringify({ ...r.result.value, cdp: delta }, null, 2));
ws.close();
