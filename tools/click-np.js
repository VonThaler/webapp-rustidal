const b = document.querySelector('[data-test="player-details-toggle-now-playing"]');
if (!b) return 'not found';
b.click();
return 'clicked';
