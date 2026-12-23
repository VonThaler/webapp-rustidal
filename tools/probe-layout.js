const r = el => el ? el.getBoundingClientRect().toJSON() : null;
const cs = el => { if (!el) return null; const s = getComputedStyle(el); return {
  height: s.height, minHeight: s.minHeight, maxHeight: s.maxHeight,
  padding: s.padding, margin: s.margin, boxSizing: s.boxSizing,
  position: s.position, top: s.top, bottom: s.bottom,
  overflow: s.overflow, display: s.display,
}; };
const fp = document.getElementById('footerPlayer') || document.querySelector('[data-test="footer-player"]');
const main = document.querySelector('[data-test="main"]');
const mainContainer = document.querySelector('[class*="_mainContainer_"]');
const scrollSlot = document.querySelector('[class*="_scrollSlot_"]');
const sidebar = document.getElementById('sidebar');
const header = document.getElementById('mainHeader');
// Scan CSSOM for viewport-unit rules
const vhRules = [];
for (const sheet of document.styleSheets) {
  let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
  for (const rule of rules) {
    if (rule.cssText && /(100vh|100dvh|100svh|calc\(.*vh)/.test(rule.cssText) && vhRules.length < 25) {
      vhRules.push(rule.cssText.slice(0, 220));
    }
  }
}
return {
  win: { innerW: innerWidth, innerH: innerHeight, outerW: outerWidth, outerH: outerHeight, dpr: devicePixelRatio,
         docClientH: document.documentElement.clientHeight, docScrollH: document.documentElement.scrollHeight,
         bodyScrollH: document.body.scrollHeight, bodyClientH: document.body.clientHeight },
  footer: { rect: r(fp), cs: cs(fp), content: r(fp?.querySelector('[class*="playerContent"]')),
            controls: r(fp?.querySelector('[data-test="play-queue-button"]')),
            volume: r(fp?.querySelector('[data-test="volume"]')),
            quality: r(fp?.querySelector('[class*="badgeText"]')) },
  header: { rect: r(header), cs: cs(header) },
  sidebar: { rect: r(sidebar), cs: cs(sidebar) },
  main: { rect: r(main), cs: cs(main) },
  mainContainer: { rect: r(mainContainer), cs: cs(mainContainer) },
  scrollSlot: { rect: r(scrollSlot), cs: cs(scrollSlot) },
  vhRules,
};
