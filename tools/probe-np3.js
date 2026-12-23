const art = document.querySelector('[data-test="now-playing-artwork"]');
return {
  artFound: !!art,
  artParent: art?.parentElement?.outerHTML.slice(0, 2500),
  lyricish: [...document.querySelectorAll('*')].filter(e => /lyric/i.test(String(e.className || '') + ' ' + (e.getAttribute('data-test') || '') + ' ' + (e.getAttribute('aria-label') || ''))).slice(0, 25).map(e => ({ tag: e.tagName, cls: String(e.className).slice(0, 90), dataTest: e.getAttribute('data-test'), txt: e.innerText?.slice(0, 150) })),
  bodyTail: document.body.innerText.slice(-1000),
};
