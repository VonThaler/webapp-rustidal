try {
  await window.__RD.invoke('rd_set_toggle', { key: 'command_palette', value: true });
  await new Promise(r => setTimeout(r, 2000));
  return {
    toggle: window.__RD.settings.toggles.command_palette,
    loaded: Object.keys(window.__RD.loaded || {}),
    loading: Object.keys(window.__RD.loading || {}),
    failed: window.__RD.failed,
    state: await window.__RD.invoke('rd_state').then(s => ({ cp: s.settings.toggles.command_palette, secretFlags: s.secret_flags })),
  };
} catch (e) { return { error: String(e) }; }
