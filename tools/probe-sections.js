const main = document.querySelector('[data-test="main"]');
const slot = document.querySelector('[class*="_scrollSlot_"]');
const info = el => el ? {
  tag: el.tagName, cls: String(el.className).slice(0, 80), dataTest: el.getAttribute('data-test'),
  rect: el.getBoundingClientRect().toJSON(), children: el.children.length,
} : null;
return {
  mainChildren: main ? [...main.children].map(info).slice(0, 15) : null,
  slotChildren: slot ? [...slot.children].map(info).slice(0, 15) : null,
  sections: [...document.querySelectorAll('main section, [data-test="main"] section, [class*="_scrollSlot_"] section')].slice(0, 15).map(info),
};
