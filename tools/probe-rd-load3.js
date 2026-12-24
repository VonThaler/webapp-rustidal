const hits = [];
const b = window.__RD.__beginPlugin, e = window.__RD.__endPlugin;
window.__RD.__beginPlugin = function (n) { hits.push('begin:' + n); return b.apply(this, arguments); };
window.__RD.__endPlugin = function (n, api, err) { hits.push('end:' + n + ':' + (err || (api ? 'api' : 'null'))); return e.apply(this, arguments); };
const r = await window.__RD.invoke('rd_load_plugin', { name: 'command_palette' });
await new Promise(r => setTimeout(r, 800));
window.__RD.__beginPlugin = b; window.__RD.__endPlugin = e;
return { r, hits, loaded: Object.keys(window.__RD.loaded || {}) };
