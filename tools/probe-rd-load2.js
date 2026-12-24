const logs = [];
const origWarn = console.warn;
console.warn = function () { logs.push(Array.from(arguments).map(String).join(' ').slice(0, 400)); origWarn.apply(console, arguments); };
try {
  const r = await window.__RD.invoke('rd_load_plugin', { name: 'command_palette' });
  await new Promise(r => setTimeout(r, 800));
  return { r, logs: logs.slice(-8), loaded: Object.keys(window.__RD.loaded || {}),
    currentScope: !!window.__RD.__currentScope, begin: typeof window.__RD.__beginPlugin, end: typeof window.__RD.__endPlugin };
} catch (e) { return { err: String(e), logs }; }
finally { console.warn = origWarn; }
