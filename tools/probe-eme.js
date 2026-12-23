const specs = [{
  videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
  audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
  initDataTypes: ['cenc'],
  encryptionScheme: 'cenc',
}];
const out = { ua: navigator.userAgent, eme: !!navigator.requestMediaKeySystemAccess };
for (const k of ['com.widevine.alpha', 'com.microsoft.playready']) {
  try {
    const a = await navigator.requestMediaKeySystemAccess(k, [specs]);
    const cfg = a.getConfiguration();
    out[k] = {
      ok: true,
      audioRobustness: cfg.audioCapabilities?.[0]?.robustness ?? null,
      videoRobustness: cfg.videoCapabilities?.[0]?.robustness ?? null,
      distinctiveIdentifier: cfg.distinctiveIdentifier,
      persistentState: cfg.persistentState,
    };
  } catch (e) {
    out[k] = { ok: false, err: String(e) };
  }
}
return out;
