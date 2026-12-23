const out = [];
for (const sheet of document.styleSheets) {
  let rs; try { rs = sheet.cssRules; } catch (e) { continue; }
  for (const r of rs) {
    if (r.cssText && /footerPlayer/.test(r.cssText) && out.length < 30) out.push(r.cssText.slice(0, 700));
  }
}
return out;
