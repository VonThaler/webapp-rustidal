const s = e => { if (!e) return null; const c = getComputedStyle(e); return {
  rect: e.getBoundingClientRect().toJSON(), pos: c.position, top: c.top, height: c.height,
  margin: c.margin, padding: c.padding, maxH: c.maxHeight, box: c.boxSizing }; };
const q = x => document.querySelector(x);
return {
  bodyFirst: document.body.firstElementChild?.tagName + ' ' + String(document.body.firstElementChild?.className).slice(0, 80),
  mainContainer: s(q('[class*="_mainContainer_"]')),
  containerRow: s(q('[class*="_containerRow_"]')),
  header: s(document.getElementById('mainHeader')),
  sidebarWrapper: s(q('[data-test="main-layout-sidebar-wrapper"]')),
  scrollSlot: s(q('[class*="_scrollSlot_"]')),
  navHeader: s(q('[data-test="main-layout-header"]')),
};
