const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); } };
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.value;
await new Promise(r => setTimeout(r, 3000));
console.log('initial', await ev(`(() => ({
  hidden: window.__RD.hidden,
  offscreenSections: document.querySelectorAll('.rd-offscreen').length,
  lazyImgs: document.querySelectorAll('img[loading="lazy"]').length,
  eagerImgs: document.querySelectorAll('img[loading="eager"]').length,
  totalImgs: document.querySelectorAll('img').length,
  docScrollH: document.documentElement.scrollHeight,
}))()`));
console.log('setVisibility(true)', await ev(`(() => { window.__RD.setVisibility(true); return {
  hidden: window.__RD.hidden,
  cls: document.documentElement.classList.contains('rd-hidden'),
  glowVis: getComputedStyle(document.getElementById('rd-glow')).visibility,
  backdropVis: getComputedStyle(document.getElementById('rd-backdrop')).visibility,
  animPlay: getComputedStyle(document.querySelector('#rd-glow .rd-glow-layer')).animationPlayState,
}; })()`));
console.log('setVisibility(false)', await ev(`(() => { window.__RD.setVisibility(false); return {
  hidden: window.__RD.hidden,
  cls: document.documentElement.classList.contains('rd-hidden'),
  glowVis: getComputedStyle(document.getElementById('rd-glow')).visibility,
}; })()`));
console.log('geometry', (await import('node:child_process')).execFileSync('node', ['tools/check-geometry.mjs'], { encoding: 'utf8' }).trim());
ws.close();
