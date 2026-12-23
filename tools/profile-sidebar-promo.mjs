// Isolates sidebar lag causes by toggling individual CSS rules via CDP (no source changes).
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); } };
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Page.bringToFront');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Performance.enable');

async function setOverride(css) {
  await send('Runtime.evaluate', { expression: `(() => { let s=document.getElementById('rd-diag'); if(!s){s=document.createElement('style');s.id='rd-diag';document.head.appendChild(s);} s.textContent=${JSON.stringify(css)}; })()` });
}
const script = `(async () => {
  const frames = []; let last = performance.now(); let running = true;
  function loop(now) { frames.push(now - last); last = now; if (running) requestAnimationFrame(loop); }
  requestAnimationFrame(loop);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  await sleep(250);
  for (let i = 0; i < 4; i++) { window.__RD.action('toggleSidebar'); await sleep(650); }
  await sleep(200); running = false;
  const f = frames.slice(2).sort((a,b)=>a-b);
  return { avg: +(f.reduce((a,b)=>a+b,0)/f.length).toFixed(2), p95: +f[Math.floor(f.length*.95)].toFixed(2),
           max: +f[f.length-1].toFixed(2), over16: f.filter(x=>x>16.7).length, over33: f.filter(x=>x>33.3).length };
})()`;
async function run(label, css) {
  await setOverride(css);
  await new Promise(r => setTimeout(r, 200));
  const m0 = Object.fromEntries((await send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
  const r = await send('Runtime.evaluate', { expression: script, awaitPromise: true, returnByValue: true });
  const m1 = Object.fromEntries((await send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
  const d = k => +(((m1[k]||0)-(m0[k]||0))*1000).toFixed(1);
  console.log(label, JSON.stringify({ ...r.result.value, recalcStyleMs: d('RecalcStyleDuration'), layoutMs: d('LayoutDuration'), taskMs: d('TaskDuration') }));
}
const noWidth = '#sidebar,[data-test="main-layout-sidebar-wrapper"]{transition:none !important}';
const noFont = 'body *:not(svg):not(path){font-family:inherit !important}';
const noBlur = '#sidebar,[data-test="main-layout-sidebar-wrapper"],#mainHeader,[data-test="main-layout-header"],#footerPlayer,[data-test="footer-player"]{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;background:#141414 !important}';
const noArt = '#rd-backdrop .rd-backdrop-layer,#rd-glow .rd-glow-layer{filter:none !important}';
const noSidebarTrans = '#sidebar [class*="navigationItem"],#sidebar a,#sidebar button{transition:none !important}';
await run('baseline', '');
await send('Runtime.evaluate',{expression:'window.__RD_DISABLE_PROMO_OBSERVER=true'});await run('no-promo-observer', '');
await send('Runtime.evaluate',{expression:'window.__RD_DISABLE_PROMO_OBSERVER=false'});
await run('no-width-transition', noWidth);
await run('+no-sidebar-item-transitions', noWidth + noSidebarTrans);
await run('+no-universal-font', noWidth + noSidebarTrans + noFont);
await run('+no-panel-blur', noWidth + noSidebarTrans + noFont + noBlur);
await run('+no-art-filters', noWidth + noSidebarTrans + noFont + noBlur + noArt);
await setOverride('');
ws.close();
