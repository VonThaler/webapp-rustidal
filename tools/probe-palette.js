await window.__RD.invoke('rd_set_toggle', { key: 'command_palette', value: true });
await new Promise(r => setTimeout(r, 1200));
const before = { loaded: !!window.__RD.loaded.command_palette, hasUi: !!window.__RD_UI_TOOLKIT, root: !!document.getElementById('rd-ui-root') };
const opts = { key: 'k', code: 'KeyK', keyCode: 75, ctrlKey: true, bubbles: true, cancelable: true };
document.dispatchEvent(new KeyboardEvent('keydown', opts));
window.dispatchEvent(new KeyboardEvent('keydown', opts));
await new Promise(r => setTimeout(r, 400));
return { before, after: { root: !!document.getElementById('rd-ui-root'),
  palette: !!document.querySelector('.rd-palette'),
  scrim: !!document.querySelector('.rd-scrim'),
  uiTootlit: !!window.__RD_UI_TOOLKIT } };
