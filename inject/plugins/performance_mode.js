/* Performance mode: no blur, animations, transitions or visualiser */
(function (RD) {
  document.documentElement.classList.add('rd-perf');
  RD.invoke('rd_window_alpha', { alpha: 255 }).catch(function () {});
  return {
    destroy: function () {
      document.documentElement.classList.remove('rd-perf');
      RD.invoke('rd_window_alpha', { alpha: 10 }).catch(function () {});
    },
  };
})(RD);
