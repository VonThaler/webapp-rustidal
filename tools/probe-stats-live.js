await window.__RD.invoke('rd_set_toggle', { key: 'listening_stats', value: true });
await new Promise(r => setTimeout(r, 1000));
const start = { needs: window.__RD.needsProgressTicks, playing: window.__RD.now?.playing, pos: window.__RD.now?.position };
if (!start.playing) window.__RD.action('play');
await new Promise(r => setTimeout(r, 38000));
const mid = { playing: window.__RD.now?.playing, pos: window.__RD.now?.position,
  stats: await window.__RD.invoke('rd_stats'), recap: await window.__RD.invoke('rd_recap') };
return { start, mid };
