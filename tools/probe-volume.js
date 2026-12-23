const v = document.querySelector('[data-test="volume"]');
if (!v) return 'no volume button';
v.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
v.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
await new Promise(r => setTimeout(r, 600));
const sliders = [...document.querySelectorAll('[role="slider"], input[type="range"], [class*="volume"], [data-test*="volume"]')].map(e => ({
  tag: e.tagName, cls: String(e.className).slice(0, 90), aria: e.getAttribute('aria-label'),
  val: e.getAttribute('aria-valuenow') || e.value, rect: e.getBoundingClientRect().toJSON(),
}));
return { sliders, parentHtml: v.parentElement.parentElement.outerHTML.slice(0, 1200) };
