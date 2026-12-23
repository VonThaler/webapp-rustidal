// Incremental plugin verifier: toggles ONE plugin, checks playback + resource deltas.
// Usage: node tools/verify.mjs <toggleKey> [true|false]
import { execFileSync } from 'node:child_process';
const key = process.argv[2];
const val = process.argv[3] !== 'false';
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
let errors = [];
ws.onmessage = m => {
  const msg = JSON.parse(m.data);
  if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); }
  else if (msg.method === 'Runtime.exceptionThrown') errors.push((msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text || '').slice(0, 200));
  else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    const txt = msg.params.entry.text;
    if (/rustidal|Uncaught|TypeError|ReferenceError|SyntaxError/i.test(txt)) errors.push(txt.slice(0, 200));
  }
};
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;

const psSample = () => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `
$ids = @()
Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match 'rustidal' } | ForEach-Object { $ids += $_.ProcessId }
$p = @(Get-Process -Name rustidal -ErrorAction SilentlyContinue) + @($ids | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
[pscustomobject]@{
  procs = $p.Count
  ram = [math]::Round(($p | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 1)
  cpu = [math]::Round(($p | Measure-Object CPU -Sum).Sum, 2)
} | ConvertTo-Json -Compress
`], { encoding: 'utf8' }).trim());

const before = psSample();
if (key) {
  const setRes = await ev(`(async () => { await window.__RD.invoke('rd_set_toggle', { key: ${JSON.stringify(key)}, value: ${val} }); return window.__RD.settings.toggles[${JSON.stringify(key)}]; })()`);
  await new Promise(r => setTimeout(r, 1200));
  console.log('TOGGLE', key, '=', setRes);
}
// Ensure playback is active
const started = await ev(`(() => { const n = window.__RD?.now; if (!n) return 'no now-playing'; if (!n.playing) window.__RD.action('play'); return n.title + ' / ' + n.artist; })()`);
await new Promise(r => setTimeout(r, 2000));
const t0 = await ev(`(() => ({ pos: window.__RD.now?.position, playing: window.__RD.now?.playing, loaded: Object.keys(window.__RD.loaded), err: document.querySelector('video')?.error?.code }))()`);
await new Promise(r => setTimeout(r, 6000));
const t1 = await ev(`(() => ({ pos: window.__RD.now?.position, playing: window.__RD.now?.playing }))()`);
const after = psSample();
const advanced = (t1.pos ?? 0) - (t0.pos ?? 0);
const cpuPctOneCore = (((after.cpu - before.cpu) / 8) * 100).toFixed(1);
console.log(JSON.stringify({
  track: started,
  playback: advanced > 2 && t1.playing ? 'OK' : 'FAILED',
  advanced_sec: +advanced.toFixed(1),
  loaded_plugins: t0.loaded,
  ram_before_MB: before.ram, ram_after_MB: after.ram, ram_delta_MB: +(after.ram - before.ram).toFixed(1),
  cpu_delta_s: +(after.cpu - before.cpu).toFixed(2), cpu_pct_one_core_over_8s: cpuPctOneCore,
  errors: errors.slice(0, 6),
}, null, 2));
ws.close();
