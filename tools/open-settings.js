document.querySelector('[data-test="header-settings-menu-button"]').click();
await new Promise(r => setTimeout(r, 600));
const btn = [...document.querySelectorAll('button,a')].find(e => (e.innerText || '').trim() === 'Settings');
if (!btn) return 'menu item not found';
btn.click();
await new Promise(r => setTimeout(r, 1500));
const l = document.querySelector('[data-test="switch-adaptive-streaming"]')?.parentElement;
const a = l && getComputedStyle(l, '::after');
return {
  url: location.pathname,
  label: l ? { w: l.getBoundingClientRect().width, h: l.getBoundingClientRect().height,
    bg: getComputedStyle(l).backgroundColor, r: getComputedStyle(l).borderRadius } : null,
  thumb: a ? { w: a.width, h: a.height, left: a.left, bg: a.backgroundColor } : null,
};
