const fp = document.getElementById('footerPlayer');
const b = fp?.querySelector('button[aria-label="Play"]') || fp?.querySelector('button[aria-label="Pause"]');
if (!b) return 'no play button';
b.click();
return 'clicked ' + b.getAttribute('aria-label');
