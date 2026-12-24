window.__RD.css('rd-diag-title',
  '#wimp { margin-top: 32px !important; height: calc(100dvh - 32px) !important; }\n' +
  '#mainHeader,[data-test="main-layout-header"] { top: 32px !important; }');
return {
  header: document.getElementById('mainHeader')?.getBoundingClientRect().toJSON(),
  sidebar: document.getElementById('sidebar')?.getBoundingClientRect().toJSON(),
  footer: document.getElementById('footerPlayer')?.getBoundingClientRect().toJSON(),
  queue: document.getElementById('playQueueSidebar')?.getBoundingClientRect().toJSON(),
  wimp: document.getElementById('wimp')?.getBoundingClientRect().toJSON(),
};
