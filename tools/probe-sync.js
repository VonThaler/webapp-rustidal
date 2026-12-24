const s = await window.__RD.invoke('rd_state');
return {
  stateKeys: Object.keys(s),
  cp: s.settings?.toggles?.command_palette,
  cssLen: (s.theme_css || '').length,
  rdCp: window.__RD.settings?.toggles?.command_palette,
  rdLoaded: Object.keys(window.__RD.loaded || {}),
  baseCss: !!document.getElementById('rd-base'),
};
