const b = document.querySelector('#footerPlayer button[aria-label="Now Playing"]');
if (!b) return 'not found';
b.click();
return 'clicked';
