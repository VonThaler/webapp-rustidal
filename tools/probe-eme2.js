const out = {};
for (const ks of ['com.widevine.alpha', 'com.microsoft.playready', 'org.w3.clearkey']) {
  for (const [label, cfgs] of [
    ['empty', [{}]],
    ['audio-only', [{ audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] }]],
    ['cenc', [{ initDataTypes: ['cenc'], audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] }]],
  ]) {
    try {
      const a = await navigator.requestMediaKeySystemAccess(ks, cfgs);
      out[`${ks}/${label}`] = { ok: true, cfg: a.getConfiguration() };
    } catch (e) {
      out[`${ks}/${label}`] = String(e);
    }
  }
}
return out;
