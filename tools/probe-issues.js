const vh = innerHeight;
const bottom = [...document.querySelectorAll('body *')].map(e => {
  const r = e.getBoundingClientRect();
  return { tag: e.tagName, id: e.id, cls: String(e.className || '').slice(0, 70),
    top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height),
    bg: getComputedStyle(e).backgroundColor, bd: getComputedStyle(e).backdropFilter,
    z: getComputedStyle(e).zIndex, pos: getComputedStyle(e).position };
}).filter(x => x.bottom > vh - 130 && x.h > 1 && x.h < 200).slice(-40);
const ranges = [...document.querySelectorAll('input[type=range], [role=slider], [role=switch]')].map(e => ({
  tag: e.tagName, role: e.getAttribute('role'), cls: String(e.className).slice(0, 70),
  aria: e.getAttribute('aria-label'), val: e.getAttribute('aria-valuenow') || e.value,
  rect: e.getBoundingClientRect().toJSON(),
}));
return { vh, osTitleBar: getComputedStyle(document.documentElement).getPropertyValue('--os-title-bar-height'),
  miniClearance: getComputedStyle(document.documentElement).getPropertyValue('--miniPlayerClearance'),
  bottom, ranges: ranges.slice(0, 30) };
