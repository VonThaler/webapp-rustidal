return {
  url: location.href,
  title: document.title,
  text: document.body.innerText.slice(0, 2000),
  inputs: [...document.querySelectorAll('input')].map(i => ({ type: i.type, name: i.name, placeholder: i.placeholder, autocomplete: i.autocomplete, id: i.id })),
  buttons: [...document.querySelectorAll('button,a')].map(b => ({ tag: b.tagName, text: (b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 80), href: b.getAttribute('href') })).filter(b => b.text || b.href).slice(0, 40),
  frames: [...document.querySelectorAll('iframe')].map(f => f.src),
};
