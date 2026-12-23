const out = {};
const img = document.querySelector('#footerPlayer img');
out.imgUrl = img?.currentSrc?.split('?')[0] || null;
if (img) {
  try {
    const r = await fetch(img.currentSrc, { mode: 'cors' });
    out.imageCors = { ok: r.ok, status: r.status, acao: r.headers.get('access-control-allow-origin') };
    const blob = await r.blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(8, 8);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0, 8, 8);
    const data = ctx.getImageData(0, 0, 8, 8).data;
    let r0 = 0, g0 = 0, b0 = 0;
    for (let i = 0; i < data.length; i += 4) { r0 += data[i]; g0 += data[i+1]; b0 += data[i+2]; }
    const n = data.length / 4;
    out.avgColor = '#' + [r0/n, g0/n, b0/n].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  } catch (e) { out.imageCorsError = String(e); }
}
const vid = [...document.querySelectorAll('video')].find(v => v.currentSrc && v.duration > 30);
out.video = vid ? { t: vid.currentTime, d: vid.duration, ready: vid.readyState } : null;
try {
  const ac = new AudioContext();
  const src = ac.createMediaElementSource(vid);
  out.mediaElementSource = 'created';
  const an = ac.createAnalyser();
  src.connect(an); an.connect(ac.destination);
  out.analyser = { fftSize: an.fftSize };
  await ac.close();
} catch (e) { out.mediaElementSourceError = String(e); }
return out;
