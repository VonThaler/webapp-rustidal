window.__RD.css('rd-diag-title',
  'body > div:first-child { margin-top: 32px !important; height: calc(100dvh - 32px) !important; }\n' +
  '#mainHeader,[data-test="main-layout-header"] { top: 32px !important; }');
return {
  header: document.getElementById('mainHeader')?.getBoundingClientRect().toJSON(),
  sidebar: document.getElementById('sidebar')?.getBoundingClientRect().toJSON(),
  footer: document.getElementById('footerPlayer')?.getBoundingClientRect().toJSON(),
  root: document.body.firstElementChild?.getBoundingClientRect().toJSON(),
  titlebar: document.getElementById('rd-titlebar')?.getBoundingClientRect().toJSON(),
};
