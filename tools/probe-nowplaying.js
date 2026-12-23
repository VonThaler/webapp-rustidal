const np = document.getElementById('nowPlaying');
const all = [...document.querySelectorAll('button,a,[role="tab"]')].filter(e => /lyric|now playing|credits/i.test((e.innerText || '') + ' ' + (e.getAttribute('aria-label') || '')));
return {
  npHTML: np?.outerHTML.slice(0, 1200),
  npCls: np?.className,
  npRect: np ? np.getBoundingClientRect().toJSON() : null,
  matches: all.slice(0, 30).map(e => ({ tag: e.tagName, aria: e.getAttribute('aria-label'), txt: e.innerText?.trim().slice(0, 60), cls: String(e.className).slice(0, 80) })),
};
