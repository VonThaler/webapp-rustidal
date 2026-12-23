const fp = document.getElementById('footerPlayer');
if (!fp) return 'no footerPlayer';
const nodes = [];
for (const el of [fp, ...fp.querySelectorAll('*')]) {
  if (nodes.length >= 140) break;
  nodes.push({
    tag: el.tagName,
    id: el.id || undefined,
    role: el.getAttribute('role'),
    aria: el.getAttribute('aria-label'),
    title: el.getAttribute('title'),
    cls: (typeof el.className === 'string' ? el.className : '').replace(/_\w+_[0-9a-f]+/g, m => m.split('_')[1] || m).slice(0, 90),
    txt: el.children.length === 0 ? (el.textContent || '').trim().slice(0, 60) : undefined,
    src: el.tagName === 'IMG' ? (el.currentSrc || el.src || '').split('?')[0].slice(-80) : undefined,
  });
}
return nodes;
