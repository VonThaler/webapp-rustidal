// Captures the current WebView2 viewport to a PNG for visual inspection.
import fs from 'node:fs';
const out = process.argv[2] || 'shot.png';
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); } };
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
console.log('saved', out, fs.statSync(out).size, 'bytes');
ws.close();
