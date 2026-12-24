window.__RD.css('rd-diag-title',
  '#wimp { margin-top: 32px !important; height: calc(100dvh - 32px) !important; }\n' +
  '.has-footer-player,[class*="_mainContainer_"],[class*="_containerRow_"],[data-test="main-layout-sidebar-wrapper"] { height: 100% !important; }\n' +
  '#mainHeader,[data-test="main-layout-header"] { top: 32px !important; }');
return {
  header: document.getElementById('mainHeader')?.getBoundingClientRect().toJSON(),
  sidebar: document.getElementById('sidebar')?.getBoundingClientRect().toJSON(),
  footer: document.getElementById('footerPlayer')?.getBoundingClientRect().toJSON(),
  main: document.querySelector('[data-test="main"]')?.getBoundingClientRect().toJSON(),
};
