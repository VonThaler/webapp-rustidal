const pb = document.getElementById('progressBar');
const fp = document.getElementById('footerPlayer');
return {
  pbAttrs: pb ? [...pb.attributes].map(a => [a.name, a.value]) : null,
  fillStyle: pb?.querySelector('.range')?.getAttribute('style'),
  title: fp?.querySelector('.titleContainer')?.innerText,
  artist: fp?.querySelector('.artistRow')?.innerText,
  quality: fp?.querySelector('.badgeText')?.innerText,
  qualityClass: fp?.querySelector('.badge')?.className,
  playing: !!fp?.querySelector('button[aria-label="Pause"]'),
  times: [...(fp?.querySelectorAll('time') || [])].map(t => t.textContent),
  tauri: typeof window.__TAURI__,
  internals: typeof window.__TAURI_INTERNALS__,
};
