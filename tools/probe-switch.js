const l = document.querySelector('[data-test="switch-adaptive-streaming"]')?.parentElement;
const s = getComputedStyle(l);
const a = getComputedStyle(l, '::after');
const b = getComputedStyle(l, '::before');
const inp = l?.querySelector('input');
return {
  labelHTML: l?.outerHTML.slice(0, 500),
  labelBg: s.backgroundColor,
  before: { content: b.content, bg: b.backgroundColor, w: b.width, h: b.height, pos: b.position },
  after: { content: a.content, bg: a.backgroundColor, w: a.width, h: a.height, pos: a.position },
  inputAppearance: inp && getComputedStyle(inp).appearance,
  inputOpacity: inp && getComputedStyle(inp).opacity,
};
