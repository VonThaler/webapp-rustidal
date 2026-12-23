const out = {};
out.url = location.origin + location.pathname;
out.title = document.title;
// Look for elements with player-ish ids/classes/testids/aria
const attrs = ['data-testid', 'aria-label', 'id', 'class'];
const hits = [];
for (const el of document.querySelectorAll('*')) {
  const s = [el.getAttribute('data-testid'), el.getAttribute('aria-label'), el.id, typeof el.className === 'string' ? el.className : ''].join(' ').toLowerCase();
  if (/player|now.?playing|track|playback|lyric|progress|volume|sidebar|navigation|cover|artwork|badge|quality/.test(s)) {
    if (hits.length < 120) hits.push({
      tag: el.tagName,
      testid: el.getAttribute('data-testid'),
      aria: el.getAttribute('aria-label'),
      id: el.id,
      cls: (typeof el.className === 'string' ? el.className : '').slice(0, 100),
      txt: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    });
  }
}
out.hits = hits;
out.bodyTail = document.body.innerText.slice(-800);
return out;
