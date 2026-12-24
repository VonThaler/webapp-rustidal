const src = await window.__RD.invoke('rd_plugin_js', { name: 'command_palette' });
if (!src) return 'no js';
try {
  const factory = new Function('RD', 'window', 'document', src);
  const api = factory(window.__RD, window, document);
  return { ok: true, hasDestroy: typeof api?.destroy, len: src.length };
} catch (e) {
  return { ok: false, err: String(e), stack: String(e?.stack).slice(0, 600) };
}
