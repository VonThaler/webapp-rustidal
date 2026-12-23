// Audits artwork-related DOM/CSS classes and reports which ones our custom CSS misses.
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = targets.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(res => ws.onopen = res);
let id = 0;
const p = new Map();
ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id && p.has(msg.id)) { p.get(msg.id)(msg.result); p.delete(msg.id); } };
const send = (method, params = {}) => new Promise(res => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const script = `(() => {
  const ourCss = document.getElementById('rd-base')?.textContent || '';
  const tidalArtClasses = new Set();
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
    for (const r of rules) {
      const t = r.cssText || '';
      if (/artwork|cover|hero|tile|cardImage|albumArt|avatar|vinyl|disc|visual|lyric/i.test(t)) {
        for (const m of t.matchAll(/\\.((?:_[A-Za-z0-9]+_[0-9a-f]{6,}|[A-Za-z][A-Za-z0-9_-]*))/g)) {
          tidalArtClasses.add(m[1]);
        }
      }
    }
  }
  const domClasses = new Set();
  for (const el of document.querySelectorAll('*')) {
    if (typeof el.className !== 'string') continue;
    if (/artwork|cover|image|card|hero|tile|avatar|vinyl|disc|lyric|banner|badge/i.test(el.className)) {
      for (const c of el.className.split(/\\s+/)) domClasses.add(c);
    }
  }
  const domImgs = [...document.querySelectorAll('img')].map(img => ({
    cls: String(img.className).slice(0, 80),
    parentCls: String(img.parentElement?.className || '').slice(0, 80),
    radius: getComputedStyle(img).borderRadius,
    loading: img.getAttribute('loading'),
    w: Math.round(img.getBoundingClientRect().width),
    h: Math.round(img.getBoundingClientRect().height),
  }));
  return {
    ourRules: ourCss.length,
    tidalArtClassCount: tidalArtClasses.size,
    domArtClassCount: domClasses.size,
    sampleTidalClasses: [...tidalArtClasses].slice(0, 60),
    sampleDomClasses: [...domClasses].slice(0, 60),
    imgCount: domImgs.length,
    radii: Object.fromEntries([...new Set(domImgs.map(i => i.radius))].map(r => [r, domImgs.filter(i => i.radius === r).length])),
    sampleImgs: domImgs.slice(0, 20),
  };
})()`;
const r = await send('Runtime.evaluate', { expression: script, returnByValue: true });
console.log(JSON.stringify(r.result.value, null, 2));
ws.close();
