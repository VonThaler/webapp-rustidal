const v = [...document.querySelectorAll('video')].find(x => x.currentSrc && x.duration > 30 && !x.paused);
if (!v) return 'no playing video';
const before = v.currentTime;
let ac, src, an, gain;
try {
  ac = new AudioContext();
  src = ac.createMediaElementSource(v);
  an = ac.createAnalyser();
  an.fftSize = 256;
  gain = ac.createGain();
  gain.gain.value = 0;
  src.connect(an);
  an.connect(gain);
  gain.connect(ac.destination);
  await ac.resume();
  await new Promise(r => setTimeout(r, 1500));
  const arr = new Uint8Array(an.frequencyBinCount);
  an.getByteFrequencyData(arr);
  const sum = arr.reduce((a, b) => a + b, 0);
  const max = Math.max(...arr);
  return { before, after: v.currentTime, paused: v.paused, sum, max, state: ac.state };
} catch (e) {
  return { err: String(e), before, after: v.currentTime, paused: v.paused };
} finally {
  try { src.disconnect(); an.disconnect(); gain.disconnect(); await ac.close(); } catch (e) {}
}
