const rules = [];
for (const sheet of document.styleSheets) {
  let rs; try { rs = sheet.cssRules; } catch (e) { continue; }
  for (const r of rs) {
    if (r.selectorText && /footerPlayer|playerContent|utilityContainer|has-footer-player/.test(r.selectorText)) {
      rules.push(r.cssText.slice(0, 500));
    }
  }
}
return rules.slice(0, 30);
