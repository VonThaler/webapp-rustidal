const logs = [];
const w = console.warn, er = console.error;
console.warn = function () { logs.push('warn:' + Array.from(arguments).map(String).join(' ').slice(0, 500)); w.apply(console, arguments); };
console.error = function () { logs.push('err:' + Array.from(arguments).map(String).join(' ').slice(0, 500)); er.apply(console, arguments); };
await window.__RD.invoke('rd_set_toggle', { key: 'command_palette', value: false });
await new Promise(r => setTimeout(r, 500));
await window.__RD.invoke('rd_set_toggle', { key: 'command_palette', value: true });
await new Promise(r => setTimeout(r, 1200));
console.warn = w; console.error = er;
return { logs, loaded: !!window.__RD.loaded.command_palette,
  pluginsKeys: Object.keys(window.__RD.plugins || {}), ui: !!window.__RD_UI_TOOLKIT };
