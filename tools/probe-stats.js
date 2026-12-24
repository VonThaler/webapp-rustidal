await window.__RD.invoke('rd_set_toggle', { key: 'listening_stats', value: true });
await new Promise(r => setTimeout(r, 2000));
const a = await window.__RD.invoke('rd_stats');
const b = await window.__RD.invoke('rd_recap');
await window.__RD.invoke('rd_set_toggle', { key: 'listening_stats', value: false });
return { stats: a, recap: b };
