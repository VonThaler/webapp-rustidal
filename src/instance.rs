//! One running shell per desktop session. A second launch brings the open
//! window forward instead of creating another copy (pattern from Rustify's
//! `instance.rs`, reimplemented with windows-sys).

/// Returns true when this process owns the instance and should continue.
pub fn acquire() -> bool {
    imp::acquire()
}

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, FindWindowW, IsIconic, SetForegroundWindow, ShowWindow,
        SwitchToThisWindow, SW_RESTORE, SW_SHOW,
    };

    const MUTEX: &str = "Local\\rustidal.Shell.v1";
    const TITLE: &str = "rustidal";

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn acquire() -> bool {
        let name = wide(MUTEX);
        unsafe {
            let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
            if handle.is_null() {
                // Cannot determine ownership; allow start rather than lock the user out.
                return true;
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                CloseHandle(handle);
                focus_existing();
                false
            } else {
                // Intentionally never closed: the handle lives for the process
                // lifetime and the OS releases the mutex on exit.
                true
            }
        }
    }

    fn focus_existing() {
        let title = wide(TITLE);
        unsafe {
            let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
            if hwnd.is_null() {
                return;
            }
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            } else {
                ShowWindow(hwnd, SW_SHOW);
            }
            BringWindowToTop(hwnd);
            if SetForegroundWindow(hwnd) == 0 {
                SwitchToThisWindow(hwnd, 1);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn acquire() -> bool {
        true
    }
}
