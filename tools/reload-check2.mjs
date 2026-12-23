const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => {
  const msg = JSON.parse(m.data);
  if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); }
  else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    console.log('[EXC]', d.text, d.lineNumber, d.columnNumber, d.scriptId, d.exception?.description?.slice(0, 200));
  }
};
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.reload', { ignoreCache: true });
await new Promise(r => setTimeout(r, 5000));
const r = await send('Runtime.evaluate', { expression: 'JSON.stringify({rd:!!window.__RD, cssVar:typeof window.__RD_BASE_CSS, url:location.href})', returnByValue: true });
console.log(r.result.value);
ws.close();
