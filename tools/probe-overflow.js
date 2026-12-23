const root = getComputedStyle(document.documentElement);
const vars = ['--os-title-bar-height', '--miniPlayerClearance', '--headerHeight', '--sidebarWidth', '--desktop-sidebar-top-offset', '--tabbarHeight'];
const fp = document.getElementById('footerPlayer');
const kids = fp ? [...fp.children].map(e => ({ cls: String(e.className).slice(0, 70), rect: e.getBoundingClientRect().toJSON(), cs: { h: getComputedStyle(e).height, pad: getComputedStyle(e).padding, align: getComputedStyle(e).alignItems, minH: getComputedStyle(e).minHeight } })) : [];
const inner = fp?.querySelector('[class*="playerContent"]');
const innerKids = inner ? [...inner.children].map(e => ({ cls: String(e.className).slice(0, 70), rect: e.getBoundingClientRect().toJSON(), cs: { h: getComputedStyle(e).height, pad: getComputedStyle(e).padding, align: getComputedStyle(e).alignItems, minH: getComputedStyle(e).minHeight } })) : [];
return {
  vars: Object.fromEntries(vars.map(v => [v, root.getPropertyValue(v)])),
  bodyCS: { h: getComputedStyle(document.body).height, pad: getComputedStyle(document.body).padding, pos: getComputedStyle(document.body).position },
  fpCS: { h: getComputedStyle(fp).height, pad: getComputedStyle(fp).padding, pos: getComputedStyle(fp).position, top: getComputedStyle(fp).top, bottom: getComputedStyle(fp).bottom, grid: getComputedStyle(fp).gridTemplateRows, align: getComputedStyle(fp).alignItems },
  fpKids: kids,
  innerCS: inner ? { h: getComputedStyle(inner).height, pad: getComputedStyle(inner).padding, align: getComputedStyle(inner).alignItems, minH: getComputedStyle(inner).minHeight } : null,
  innerKids,
  utility: fp?.querySelector('[class*="utilityContainer"]')?.getBoundingClientRect().toJSON(),
  scrubber: fp?.querySelector('.scrubberRow')?.getBoundingClientRect().toJSON() || fp?.querySelector('[class*="scrubberRow"]')?.getBoundingClientRect().toJSON(),
};
