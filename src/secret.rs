//! DPAPI-protected local secret storage.
//!
//! A value is serialized to JSON, encrypted with Windows DPAPI
//! (`CryptProtectData`, current-user scope, UI forbidden) and stored as a hex
//! envelope so the file stays valid UTF-8 JSON:
//!
//! ```json
//! { "dpapi_v1": "<hex>" }
//! ```
//!
//! Writes are atomic (temporary file in the same directory, then rename).
//! Plaintext buffers are zeroized after use and are never logged.
//!
//! # Non-Windows fallback
//!
//! Development and CI builds on other platforms cannot call DPAPI, so they use
//! `{ "plain_v1": "<hex>" }` instead. Hex is an *encoding*, not encryption:
//! this fallback offers no protection at rest. Windows is the only supported
//! release platform for rustidal.
//!
//! # Legacy files
//!
//! A file that is not an envelope is treated as pre-DPAPI plaintext JSON: it is
//! read once and upgraded (on Windows, to the DPAPI envelope) in place.

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::io;
use std::path::Path;
use zeroize::{Zeroize, Zeroizing};

/// On-disk envelope. Exactly one field is present in files we write.
#[derive(Serialize, Deserialize, Default)]
struct Envelope {
    #[serde(skip_serializing_if = "Option::is_none")]
    dpapi_v1: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plain_v1: Option<String>,
}

/// Serialize `value` and store it encrypted at `path`.
pub fn write_private<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    let plain = Zeroizing::new(serde_json::to_vec(value).map_err(invalid_data)?);
    write_protected(path, &plain)
}

/// Read and deserialize a value written by [`write_private`].
///
/// A missing file is reported as [`io::ErrorKind::NotFound`]. Legacy plaintext
/// JSON files are returned and upgraded in place.
pub fn read_private<T: DeserializeOwned>(path: &Path) -> io::Result<T> {
    let raw = Zeroizing::new(std::fs::read(path)?);
    match decode_envelope(&raw)? {
        Some(plain) => serde_json::from_slice(plain.as_slice()).map_err(invalid_data),
        None => {
            // Legacy plaintext JSON from before DPAPI storage existed.
            let value = serde_json::from_slice(raw.as_slice()).map_err(invalid_data)?;
            // Best effort: never fail the read because the upgrade failed.
            let _ = write_protected(path, &raw);
            Ok(value)
        }
    }
}

fn write_protected(path: &Path, plain: &[u8]) -> io::Result<()> {
    let cipher = Zeroizing::new(protect(plain)?);
    let mut envelope = Envelope {
        dpapi_v1: if cfg!(windows) { Some(hex_encode(&cipher)) } else { None },
        plain_v1: if cfg!(windows) { None } else { Some(hex_encode(&cipher)) },
    };
    let encoded = serde_json::to_vec(&envelope).map_err(invalid_data)?;
    // The hex strings may encode plaintext on the fallback path.
    if let Some(hex) = envelope.dpapi_v1.as_mut() {
        hex.zeroize();
    }
    if let Some(hex) = envelope.plain_v1.as_mut() {
        hex.zeroize();
    }
    atomic_write(path, &encoded)
}

/// Decode an envelope to plaintext, or `None` when the file is legacy JSON.
fn decode_envelope(raw: &[u8]) -> io::Result<Option<Zeroizing<Vec<u8>>>> {
    let mut envelope: Envelope = match serde_json::from_slice(raw) {
        Ok(envelope) => envelope,
        Err(_) => return Ok(None),
    };
    let result = if let Some(hex) = envelope.dpapi_v1.as_deref() {
        decode_dpapi(hex).map(Some)
    } else if let Some(hex) = envelope.plain_v1.as_deref() {
        hex_decode(hex).map(|bytes| Some(Zeroizing::new(bytes)))
    } else {
        Ok(None)
    };
    // Envelope hex may encode plaintext on the fallback path.
    if let Some(hex) = envelope.dpapi_v1.as_mut() {
        hex.zeroize();
    }
    if let Some(hex) = envelope.plain_v1.as_mut() {
        hex.zeroize();
    }
    result
}

#[cfg(windows)]
fn decode_dpapi(hex: &str) -> io::Result<Zeroizing<Vec<u8>>> {
    let cipher = Zeroizing::new(hex_decode(hex)?);
    unprotect(&cipher)
}

#[cfg(not(windows))]
fn decode_dpapi(_hex: &str) -> io::Result<Zeroizing<Vec<u8>>> {
    Err(invalid_data("dpapi_v1 envelopes can only be read on Windows"))
}

/// Encrypt with DPAPI (current user, no UI prompt).
#[cfg(windows)]
fn protect(plaintext: &[u8]) -> io::Result<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plaintext.len()).map_err(|_| invalid_data("secret too large"))?,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: `input` points at a live slice for the duration of the call and
    // `output` is a valid out-parameter that DPAPI fills with a LocalAlloc'd
    // buffer, freed below with LocalFree.
    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: on success DPAPI guarantees `pbData`/`cbData` describe a valid buffer.
    let ciphertext = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    // SAFETY: `output.pbData` was allocated by the system and is freed exactly once.
    unsafe { LocalFree(output.pbData.cast()) };
    Ok(ciphertext)
}

/// Decrypt with DPAPI (current user, no UI prompt).
#[cfg(windows)]
fn unprotect(ciphertext: &[u8]) -> io::Result<Zeroizing<Vec<u8>>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(ciphertext.len()).map_err(|_| invalid_data("secret too large"))?,
        pbData: ciphertext.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: `input` points at a live slice for the duration of the call and
    // `output` is a valid out-parameter that DPAPI fills with a LocalAlloc'd
    // buffer, freed below with LocalFree.
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: on success DPAPI guarantees `pbData`/`cbData` describe a valid buffer.
    let plaintext = Zeroizing::new(
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec(),
    );
    // SAFETY: `output.pbData` was allocated by the system and is freed exactly once.
    unsafe { LocalFree(output.pbData.cast()) };
    Ok(plaintext)
}

/// No DPAPI outside Windows: the fallback envelope is hex-encoded plaintext.
#[cfg(not(windows))]
fn protect(plaintext: &[u8]) -> io::Result<Vec<u8>> {
    Ok(plaintext.to_vec())
}

#[cfg(not(windows))]
fn unprotect(ciphertext: &[u8]) -> io::Result<Zeroizing<Vec<u8>>> {
    Ok(Zeroizing::new(ciphertext.to_vec()))
}

static TMP_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Write via a unique temporary file in the target directory, then rename.
fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    use std::io::Write;

    if let Some(dir) = path.parent() {
        if !dir.as_os_str().is_empty() {
            std::fs::create_dir_all(dir)?;
        }
    }
    let file_name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let suffix = TMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut tmp_name = file_name.to_os_string();
    tmp_name.push(format!(".{}.{}.tmp", std::process::id(), suffix));
    let tmp = path.with_file_name(tmp_name);
    let result = (|| {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        std::fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

fn hex_encode(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[(byte >> 4) as usize] as char);
        out.push(DIGITS[(byte & 0x0f) as usize] as char);
    }
    out
}

fn hex_decode(hex: &str) -> io::Result<Vec<u8>> {
    let digits = hex.as_bytes();
    if digits.len() % 2 != 0 {
        return Err(invalid_data("odd-length hex"));
    }
    let mut out = Vec::with_capacity(digits.len() / 2);
    for pair in digits.chunks_exact(2) {
        out.push((hex_value(pair[0])? << 4) | hex_value(pair[1])?);
    }
    Ok(out)
}

fn hex_value(digit: u8) -> io::Result<u8> {
    match digit {
        b'0'..=b'9' => Ok(digit - b'0'),
        b'a'..=b'f' => Ok(digit - b'a' + 10),
        b'A'..=b'F' => Ok(digit - b'A' + 10),
        _ => Err(invalid_data("invalid hex digit")),
    }
}

fn invalid_data(err: impl std::fmt::Display) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;
    use std::path::PathBuf;

    #[derive(Serialize, Deserialize, PartialEq, Eq, Debug)]
    struct Sample {
        api_token: String,
        nested: Vec<u32>,
    }

    const MARKER: &str = "sk-super-secret-marker-0123456789";

    fn sample() -> Sample {
        Sample { api_token: MARKER.into(), nested: vec![1, 2, 3] }
    }

    fn temp_path(tag: &str) -> PathBuf {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "rustidal-secret-test-{}-{}-{}.bin",
            std::process::id(),
            tag,
            n
        ))
    }

    #[test]
    fn hex_roundtrip() {
        let bytes = [0u8, 1, 15, 16, 127, 128, 255];
        assert_eq!(hex_decode(&hex_encode(&bytes)).unwrap(), bytes);
        assert!(hex_decode("abc").is_err());
        assert!(hex_decode("zz").is_err());
    }

    #[test]
    fn protect_unprotect_roundtrip() {
        let path = temp_path("roundtrip");
        write_private(&path, &sample()).unwrap();
        let loaded: Sample = read_private(&path).unwrap();
        assert_eq!(loaded, sample());
        let _ = std::fs::remove_file(&path);
    }

    /// Write a secret, then decrypt it in a freshly spawned process (the same
    /// test binary with a different filter), proving a restart can read it.
    #[test]
    fn restart_roundtrip() {
        let path = temp_path("restart");
        write_private(&path, &sample()).unwrap();

        let exe = std::env::current_exe().unwrap();
        let status = std::process::Command::new(exe)
            .args(["--exact", "secret::tests::restart_helper", "--ignored"])
            .env("RD_SECRET_RESTART_PATH", &path)
            .status()
            .unwrap();

        let loaded: Sample = read_private(&path).unwrap();
        assert_eq!(loaded, sample());
        let _ = std::fs::remove_file(&path);
        assert!(status.success(), "fresh process could not read the secret");
    }

    #[test]
    #[ignore = "helper: spawned by restart_roundtrip"]
    fn restart_helper() {
        let path = std::env::var_os("RD_SECRET_RESTART_PATH").expect("RD_SECRET_RESTART_PATH");
        let loaded: Sample = read_private(std::path::Path::new(&path)).expect("read in fresh process");
        assert_eq!(loaded, sample());
    }

    #[test]
    fn written_file_contains_no_plaintext() {
        let path = temp_path("no-plaintext");
        write_private(&path, &sample()).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains(MARKER), "plaintext secret leaked to disk: {raw}");
        let envelope: serde_json::Value = serde_json::from_str(&raw).unwrap();
        if cfg!(windows) {
            assert!(envelope.get("dpapi_v1").is_some());
            assert!(envelope.get("plain_v1").is_none());
        } else {
            assert!(envelope.get("plain_v1").is_some());
        }
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn missing_file_is_not_found() {
        let path = temp_path("missing");
        let err = read_private::<Sample>(&path).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn legacy_plaintext_is_read_and_upgraded() {
        let path = temp_path("legacy");
        let legacy = serde_json::to_vec(&sample()).unwrap();
        std::fs::write(&path, &legacy).unwrap();

        let loaded: Sample = read_private(&path).unwrap();
        assert_eq!(loaded, sample());

        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains(MARKER), "legacy file was not upgraded: {raw}");
        let envelope: serde_json::Value = serde_json::from_str(&raw).unwrap();
        if cfg!(windows) {
            assert!(envelope.get("dpapi_v1").is_some());
        } else {
            assert!(envelope.get("plain_v1").is_some());
        }
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn plain_fallback_envelope_is_readable() {
        let path = temp_path("plain-fallback");
        let plain = serde_json::to_vec(&sample()).unwrap();
        let envelope = serde_json::json!({ "plain_v1": hex_encode(&plain) });
        std::fs::write(&path, serde_json::to_vec(&envelope).unwrap()).unwrap();

        let loaded: Sample = read_private(&path).unwrap();
        assert_eq!(loaded, sample());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn corrupt_envelope_is_invalid_data() {
        let path = temp_path("corrupt");
        std::fs::write(&path, br#"{"dpapi_v1":"zz"}"#).unwrap();
        let err = read_private::<Sample>(&path).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn empty_file_is_invalid_data() {
        let path = temp_path("empty");
        std::fs::write(&path, b"").unwrap();
        let err = read_private::<Sample>(&path).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        let _ = std::fs::remove_file(&path);
    }
}
