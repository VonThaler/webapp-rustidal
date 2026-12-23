const out = [];
function walk(rules, depth) {
  for (const r of rules) {
    if (r.cssRules) { walk(r.cssRules, depth + 1); continue; }
    const t = r.cssText || '';
    if (/grid-template-rows:\s*64px|#footerPlayer|\.has-footer-player/.test(t) && out.length < 40) {
      out.push(t.slice(0, 600));
    }
  }
}
for (const sheet of document.styleSheets) {
  try { walk(sheet.cssRules, 0); } catch (e) {}
}
return out;
