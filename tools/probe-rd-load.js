try {
  const r = await window.__RD.invoke('rd_load_plugin', { name: 'command_palette' });
  await new Promise(r => setTimeout(r, 500));
  return { r, loaded: Object.keys(window.__RD.loaded || {}), api: Object.keys(window.__RD.plugins || {}) };
} catch (e) { return { err: String(e) }; }
