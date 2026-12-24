const chain = [];
let el = document.getElementById('sidebar');
while (el && el !== document.body) {
  const c = getComputedStyle(el);
  chain.push({ tag: el.tagName, id: el.id, cls: String(el.className).slice(0, 80),
    rect: el.getBoundingClientRect().toJSON(), pos: c.position, h: c.height, m: c.margin, p: c.padding });
  el = el.parentElement;
}
return chain;
