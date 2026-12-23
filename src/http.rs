//! Minimal HTTPS client over WinHTTP (sector D owns this file).
//!
//! Only `https://` URLs are accepted, redirects are not followed, and the
//! certificate chain is validated by WinHTTP's default policy. Every session
//! gets explicit timeouts. Non-2xx responses are returned to the caller, not
//! treated as transport errors.

use std::ffi::c_void;
use std::fmt;
use std::time::Duration;
use windows_sys::Win32::Foundation::GetLastError;
use windows_sys::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
    WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetTimeouts,
    WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_FLAG_SECURE,
    WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
};

/// Timeout applied to name resolution, connect, send and receive.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(10);

/// Responses larger than this are rejected instead of buffered forever.
const MAX_BODY_BYTES: usize = 1024 * 1024;

/// Transport-level failure. HTTP status codes are not errors.
#[derive(Debug)]
pub enum HttpError {
    /// The URL or a header was rejected before any network activity.
    InvalidUrl(&'static str),
    /// A WinHTTP call failed; `step` names the call, `code` is `GetLastError()`.
    WinHttp { step: &'static str, code: u32 },
    /// The response body exceeded [`MAX_BODY_BYTES`].
    BodyTooLarge,
}

impl fmt::Display for HttpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidUrl(reason) => write!(f, "invalid request: {reason}"),
            Self::WinHttp { step, code } => write!(f, "{step} failed (win32 error {code})"),
            Self::BodyTooLarge => f.write_str("response body too large"),
        }
    }
}

impl std::error::Error for HttpError {}

/// Owns a WinHTTP handle and closes it exactly once.
struct Handle(*mut c_void);

impl Handle {
    fn new(raw: *mut c_void, step: &'static str) -> Result<Self, HttpError> {
        if raw.is_null() {
            Err(last_error(step))
        } else {
            Ok(Self(raw))
        }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: the handle came from a successful WinHttp* constructor and
            // is owned solely by this guard.
            unsafe { WinHttpCloseHandle(self.0) };
        }
    }
}

fn last_error(step: &'static str) -> HttpError {
    // SAFETY: GetLastError has no preconditions.
    HttpError::WinHttp { step, code: unsafe { GetLastError() } }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Splits an HTTPS URL into `(host, port, path-and-query)`.
///
/// Rejects every other scheme, userinfo, whitespace and control characters.
/// Scheme matching is case-insensitive per RFC 3986.
fn split_https_url(url: &str) -> Result<(String, u16, String), HttpError> {
    if url.chars().any(|c| c.is_control() || c == ' ') {
        return Err(HttpError::InvalidUrl("contains whitespace or control characters"));
    }
    let (scheme, rest) = url.split_once("://").ok_or(HttpError::InvalidUrl("missing scheme"))?;
    if !scheme.eq_ignore_ascii_case("https") {
        return Err(HttpError::InvalidUrl("only https:// is supported"));
    }
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    if authority.is_empty() {
        return Err(HttpError::InvalidUrl("missing host"));
    }
    if authority.contains('@') {
        return Err(HttpError::InvalidUrl("userinfo is not supported"));
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => {
            let port = port.parse::<u16>().map_err(|_| HttpError::InvalidUrl("invalid port"))?;
            (host, port)
        }
        None => (authority, 443),
    };
    if host.is_empty() {
        return Err(HttpError::InvalidUrl("missing host"));
    }
    let path = path.split('#').next().unwrap_or("/");
    Ok((host.to_string(), port, path.to_string()))
}

/// Encodes fields as `application/x-www-form-urlencoded` (`&`-joined, space as `+`).
pub fn form_encode(fields: &[(&str, &str)]) -> String {
    let mut out = String::new();
    for (i, (key, value)) in fields.iter().enumerate() {
        if i > 0 {
            out.push('&');
        }
        encode_component(key, &mut out);
        out.push('=');
        encode_component(value, &mut out);
    }
    out
}

fn encode_component(value: &str, out: &mut String) {
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => out.push(byte as char),
            b' ' => out.push('+'),
            _ => {
                out.push('%');
                out.push(hex_digit(byte >> 4));
                out.push(hex_digit(byte & 0x0f));
            }
        }
    }
}

fn hex_digit(nibble: u8) -> char {
    match nibble {
        0..=9 => (b'0' + nibble) as char,
        _ => (b'A' + nibble - 10) as char,
    }
}

/// GET request. Returns `(status_code, body)`.
#[allow(dead_code)] // Part of the shared HTTP surface; used by other sectors' plugins.
pub fn get(url: &str, headers: &[(&str, &str)]) -> Result<(u16, String), HttpError> {
    send("GET", url, headers, None, DEFAULT_TIMEOUT)
}

/// POST with an `application/x-www-form-urlencoded` body.
pub fn post_form(
    url: &str,
    headers: &[(&str, &str)],
    fields: &[(&str, &str)],
) -> Result<(u16, String), HttpError> {
    let body = form_encode(fields);
    let headers = with_content_type("application/x-www-form-urlencoded", headers);
    send("POST", url, &headers, Some(body.as_bytes()), DEFAULT_TIMEOUT)
}

/// POST with a JSON body.
pub fn post_json(
    url: &str,
    headers: &[(&str, &str)],
    json: &str,
) -> Result<(u16, String), HttpError> {
    let headers = with_content_type("application/json", headers);
    send("POST", url, &headers, Some(json.as_bytes()), DEFAULT_TIMEOUT)
}

fn with_content_type<'a>(
    content_type: &'a str,
    headers: &[(&'a str, &'a str)],
) -> Vec<(&'a str, &'a str)> {
    let mut all = Vec::with_capacity(headers.len() + 1);
    all.push(("Content-Type", content_type));
    all.extend(headers.iter().copied().filter(|(name, _)| !name.eq_ignore_ascii_case("content-type")));
    all
}

fn send(
    method: &str,
    url: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
    timeout: Duration,
) -> Result<(u16, String), HttpError> {
    let (host, port, path) = split_https_url(url)?;
    let host_w = wide(&host);
    let path_w = wide(&path);
    let verb_w = wide(method);
    let agent_w = wide(concat!("rustidal/", env!("CARGO_PKG_VERSION")));

    let mut header_text = String::new();
    for (name, value) in headers {
        if name.is_empty() || name.contains(['\r', '\n']) || value.contains(['\r', '\n']) {
            return Err(HttpError::InvalidUrl("invalid header"));
        }
        header_text.push_str(name);
        header_text.push_str(": ");
        header_text.push_str(value);
        header_text.push_str("\r\n");
    }
    if let Some(body) = body {
        if !headers.iter().any(|(name, _)| name.eq_ignore_ascii_case("content-length")) {
            header_text.push_str("Content-Length: ");
            header_text.push_str(&body.len().to_string());
            header_text.push_str("\r\n");
        }
    }
    let header_w: Vec<u16> = header_text.encode_utf16().collect();

    // SAFETY: agent_w is null-terminated; WinHTTP copies it during the call.
    let mut session_raw = unsafe {
        WinHttpOpen(
            agent_w.as_ptr(),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            std::ptr::null(),
            std::ptr::null(),
            0,
        )
    };
    if session_raw.is_null() {
        // AUTOMATIC_PROXY needs Windows 8.1+; fall back to the legacy default.
        // SAFETY: same contract as above.
        session_raw = unsafe {
            WinHttpOpen(
                agent_w.as_ptr(),
                WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                std::ptr::null(),
                std::ptr::null(),
                0,
            )
        };
    }
    let session = Handle::new(session_raw, "WinHttpOpen")?;

    let timeout_ms = timeout.as_millis().min(i32::MAX as u128) as i32;
    // SAFETY: session is a live WinHTTP session handle.
    if unsafe { WinHttpSetTimeouts(session.0, timeout_ms, timeout_ms, timeout_ms, timeout_ms) } == 0 {
        return Err(last_error("WinHttpSetTimeouts"));
    }

    // SAFETY: host_w is null-terminated and session is valid.
    let connection =
        Handle::new(unsafe { WinHttpConnect(session.0, host_w.as_ptr(), port, 0) }, "WinHttpConnect")?;
    // SAFETY: path_w and verb_w are null-terminated; WINHTTP_FLAG_SECURE keeps the
    // request on TLS and WinHTTP does not follow redirects on its own.
    let request = Handle::new(
        unsafe {
            WinHttpOpenRequest(
                connection.0,
                verb_w.as_ptr(),
                path_w.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                WINHTTP_FLAG_SECURE,
            )
        },
        "WinHttpOpenRequest",
    )?;

    let body_len = body.map(|b| u32::try_from(b.len()).unwrap_or(u32::MAX)).unwrap_or(0);
    let body_ptr = body.map(|b| b.as_ptr().cast::<c_void>()).unwrap_or(std::ptr::null());
    let total_len = if body.is_some() { body_len } else { 0 };
    // SAFETY: header/body pointers reference live buffers for the duration of the
    // call and their lengths match.
    if unsafe {
        WinHttpSendRequest(
            request.0,
            if header_w.is_empty() { std::ptr::null() } else { header_w.as_ptr() },
            header_w.len() as u32,
            body_ptr,
            body_len,
            total_len,
            0,
        )
    } == 0
    {
        return Err(last_error("WinHttpSendRequest"));
    }

    // SAFETY: request is a valid request handle; no reserved context is needed.
    if unsafe { WinHttpReceiveResponse(request.0, std::ptr::null_mut()) } == 0 {
        return Err(last_error("WinHttpReceiveResponse"));
    }

    let mut status: u32 = 0;
    let mut status_len = std::mem::size_of::<u32>() as u32;
    // SAFETY: status is a live DWORD and status_len describes it.
    let ok = unsafe {
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            std::ptr::null(),
            (&mut status as *mut u32).cast::<c_void>(),
            &mut status_len,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(last_error("WinHttpQueryHeaders"));
    }

    let mut response = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let mut read: u32 = 0;
        // SAFETY: chunk is a live buffer of the given length.
        if unsafe {
            WinHttpReadData(request.0, chunk.as_mut_ptr().cast::<c_void>(), chunk.len() as u32, &mut read)
        } == 0
        {
            return Err(last_error("WinHttpReadData"));
        }
        if read == 0 {
            break;
        }
        if response.len() + read as usize > MAX_BODY_BYTES {
            return Err(HttpError::BodyTooLarge);
        }
        response.extend_from_slice(&chunk[..read as usize]);
    }

    Ok((status as u16, String::from_utf8_lossy(&response).into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn https_only() {
        assert!(split_https_url("http://example.com/").is_err());
        assert!(split_https_url("ftp://example.com/").is_err());
        assert!(split_https_url("example.com").is_err());
        assert!(split_https_url("https://user:pw@example.com/").is_err());
        assert!(split_https_url("https://exa mple.com/").is_err());
    }

    #[test]
    fn url_parts() {
        assert_eq!(
            split_https_url("https://ws.audioscrobbler.com/2.0/").unwrap(),
            ("ws.audioscrobbler.com".to_string(), 443, "/2.0/".to_string())
        );
        assert_eq!(
            split_https_url("https://example.com").unwrap(),
            ("example.com".to_string(), 443, "/".to_string())
        );
        assert_eq!(
            split_https_url("HTTPS://example.com:8443/x?y=1").unwrap(),
            ("example.com".to_string(), 8443, "/x?y=1".to_string())
        );
    }

    #[test]
    fn form_encoding() {
        assert_eq!(form_encode(&[("a b", "x&y=1")]), "a+b=x%26y%3D1");
        assert_eq!(form_encode(&[("artist", "Sigur Rós")]), "artist=Sigur+R%C3%B3s");
        assert_eq!(form_encode(&[]), "");
    }
}
