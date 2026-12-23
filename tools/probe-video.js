const out = {};
for (const contentType of ['video/mp4; codecs="avc1.42E01E"', 'video/mp4; codecs="avc1.640028"']) {
  for (const ks of ['com.widevine.alpha', 'com.microsoft.playready']) {
    try {
      const a = await navigator.requestMediaKeySystemAccess(ks, [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType }] }]);
      out[`${ks}/${contentType}`] = { ok: true, cfg: a.getConfiguration().videoCapabilities };
    } catch (e) { out[`${ks}/${contentType}`] = String(e); }
  }
}
return out;
