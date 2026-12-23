const st = document.getElementById('rd-base');
if (st) st.disabled = true;
await new Promise(r => setTimeout(r, 300));
const fp = document.getElementById('footerPlayer');
const s = getComputedStyle(fp);
const kids = [...fp.querySelectorAll('[class*="trackInfo"], [class*="centerSection"], [class*="utilityContainer"]')].map(e => ({
  cls: String(e.className).slice(0, 50), rect: e.getBoundingClientRect().toJSON(),
}));
const vars = Object.fromEntries(['--miniPlayerHeight', '--miniPlayerClearance', '--os-title-bar-height', '--headerHeight']
  .map(v => [v, getComputedStyle(document.documentElement).getPropertyValue(v)]));
const out = {
  fp: { rect: fp.getBoundingClientRect().toJSON(), height: s.height, pad: s.padding, gap: s.gap, rows: s.gridTemplateRows, placeContent: s.placeContent },
  kids, vars, innerH: innerHeight, docScrollH: document.documentElement.scrollHeight,
};
if (st) st.disabled = false;
return out;
