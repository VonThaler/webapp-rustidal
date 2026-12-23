// Minimal CDP client for inspecting the WebView2 probe (no credentials/tokens touched).
// Usage: node tools/cdp.mjs "<js expression>" [--events] [--url <targetSubstring>]
const [, , expr, ...flags] = process.argv;
const events = flags.includes('--events');
const urlFlag = flags.indexOf('--url');
const targetFilter = urlFlag >= 0 ? flags[urlFlag + 1] : undefined;

const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const target = targets.find(t => t.type === 'page' && (!targetFilter || t.url.includes(targetFilter)));
if (!target) { console.error('No matching page target', targets.map(t => `${t.type}:${t.url}`)); process.exit(1); }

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
  } else if (events && msg.method) {
    if (['Runtime.consoleAPICalled', 'Runtime.exceptionThrown', 'Log.entryAdded', 'Media.playerCreated', 'Media.playerStateChanged', 'Media.playerEventsAdded'].includes(msg.method)) {
      const p = msg.params;
      if (msg.method === 'Runtime.consoleAPICalled') {
        console.log('[console.' + p.type + ']', p.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 500));
      } else if (msg.method === 'Runtime.exceptionThrown') {
        console.log('[exception]', JSON.stringify(p.exceptionDetails).slice(0, 600));
      } else if (msg.method === 'Log.entryAdded') {
        console.log('[log.' + p.entry.level + ']', p.entry.text.slice(0, 400), p.entry.url || '');
      } else {
        console.log('[' + msg.method + ']', JSON.stringify(p).slice(0, 600));
      }
    }
  }
};
function send(method, params = {}) {
  const i = ++id;
  return new Promise((res, rej) => { pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
}
await send('Runtime.enable');
await send('Log.enable');
if (events) await send('Media.enable');
const source = expr?.startsWith('@') ? (await import('node:fs')).readFileSync(expr.slice(1), 'utf8') : expr;
if (source) {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => { ${source} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) console.log('EVAL_EXCEPTION', JSON.stringify(r.exceptionDetails, null, 2));
  else console.log(JSON.stringify(r.result.value, null, 2));
}
ws.close();
