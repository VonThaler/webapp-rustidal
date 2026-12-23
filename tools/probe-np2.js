const np = document.querySelector('[data-test="new-now-playing"]');
return {
  html: np?.outerHTML.slice(0, 5000),
  tabs: [...document.querySelectorAll('[data-test^="toggle-"], [role="tab"], button')].map(e => e.innerText?.trim()).filter(Boolean).slice(-30),
};
