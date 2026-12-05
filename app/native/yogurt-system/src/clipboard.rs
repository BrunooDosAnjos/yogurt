//! Materialize the clipboard under its lock. Only a permanent copy may replace an unrestorable format.
use crate::win::{dictation_target, DictationTarget};
use std::io::{self, BufRead, Write};
use std::thread::sleep;
use std::time::Duration;
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{GetLastError, SetLastError, ERROR_SUCCESS, HANDLE, HGLOBAL, HWND},
        Graphics::Gdi::{CopyEnhMetaFileW, HENHMETAFILE},
        System::{
            Com::{STGMEDIUM, STGMEDIUM_0, TYMED_ENHMF, TYMED_GDI, TYMED_HGLOBAL, TYMED_MFPICT},
            DataExchange::*,
            Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
            Ole::{OleDuplicateData, ReleaseStgMedium, CLIPBOARD_FORMAT, CF_UNICODETEXT},
        },
        UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, HWND_MESSAGE, WINDOW_STYLE},
    },
};

struct Owner(HWND);
impl Drop for Owner {
    fn drop(&mut self) { unsafe { let _ = DestroyWindow(self.0); } }
}

struct Lock;
impl Lock {
    unsafe fn acquire(window: HWND) -> Option<Self> {
        for _ in 0..100 {
            if OpenClipboard(window).is_ok() { return Some(Self); }
            sleep(Duration::from_millis(10));
        }
        None
    }
}
impl Drop for Lock {
    fn drop(&mut self) { unsafe { let _ = CloseClipboard(); } }
}

struct Item { format: u32, handle: HANDLE }
impl Drop for Item {
    fn drop(&mut self) {
        if self.handle.is_invalid() { return; }
        let medium = match self.format {
            2 | 9 => TYMED_GDI, 3 => TYMED_MFPICT, 14 => TYMED_ENHMF, _ => TYMED_HGLOBAL,
        };
        unsafe {
            ReleaseStgMedium(&mut STGMEDIUM { tymed: medium.0 as u32,
                u: STGMEDIUM_0 { hGlobal: HGLOBAL(self.handle.0) }, ..Default::default() });
        }
    }
}
impl Item {
    unsafe fn bytes(format: u32, data: &[u8]) -> Option<Self> {
        let memory = GlobalAlloc(GMEM_MOVEABLE, data.len()).ok()?;
        let item = Self { format, handle: HANDLE(memory.0) };
        let dst = GlobalLock(memory).cast::<u8>();
        if dst.is_null() { return None; }
        std::ptr::copy_nonoverlapping(data.as_ptr(), dst, data.len());
        let _ = GlobalUnlock(memory);
        Some(item)
    }
    unsafe fn publish(&mut self) -> bool {
        if SetClipboardData(self.format, self.handle).is_err() { return false; }
        self.handle = HANDLE::default(); // the system owns the handle now
        true
    }
}

unsafe fn snapshot() -> Option<Vec<Item>> {
    let mut saved = Vec::new();
    let mut format = 0;
    loop {
        SetLastError(ERROR_SUCCESS);
        format = EnumClipboardFormats(format);
        if format == 0 { return (GetLastError() == ERROR_SUCCESS).then_some(saved); }
        // Owner-display, display proxies and private GDI handles cannot be restored independently.
        if (0x80..=0x8e).contains(&format) || (0x0200..=0x03ff).contains(&format) { return None; }
        let original = GetClipboardData(format).ok()?;
        let handle = if format == 14 {
            HANDLE(CopyEnhMetaFileW(HENHMETAFILE(original.0), PCWSTR::null()).0)
        } else {
            OleDuplicateData(original, CLIPBOARD_FORMAT(format as u16), GMEM_MOVEABLE)
        };
        if handle.is_invalid() { return None; }
        saved.push(Item { format, handle });
    }
}

unsafe fn private_text(utf16: &[u8]) -> Option<Vec<Item>> {
    let mut items = Vec::new();
    // Publish both opt-outs under the same lock, before publishing the text.
    for name in [w!("CanIncludeInClipboardHistory"), w!("CanUploadToCloudClipboard")] {
        let format = RegisterClipboardFormatW(name);
        if format == 0 { return None; }
        items.push(Item::bytes(format, &0u32.to_le_bytes())?);
    }
    items.push(Item::bytes(CF_UNICODETEXT.0 as u32, utf16)?);
    Some(items)
}

pub fn owns(sequence: u32) -> bool { unsafe { GetClipboardSequenceNumber() == sequence } }

#[derive(Clone, Copy)]
pub enum Transfer { Ok = 0, Failed = 1, Protected = 3 }

pub fn transfer(temporary: bool) -> Option<Transfer> {
    let mut input = io::stdin().lock();
    let mut line = String::new();
    input.read_line(&mut line).ok()?;
    let text: String = serde_json::from_str(&line).ok()?;
    let utf16: Vec<u8> = text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
    unsafe {
        let owner = Owner(CreateWindowExW(Default::default(), w!("STATIC"), None, WINDOW_STYLE(0),
            0, 0, 0, 0, HWND_MESSAGE, None, None, None).ok()?);
        let destination = if temporary { dictation_target() } else { DictationTarget::CopyOnly };
        if destination == DictationTarget::Protected { return Some(Transfer::Protected); }
        let mut lock = Lock::acquire(owner.0)?;
        let previous = GetClipboardSequenceNumber();
        let mut saved = snapshot();
        if !temporary && saved.is_none() { return None; }
        let direct = temporary && (destination == DictationTarget::CopyOnly || saved.is_none());
        if direct {
            drop(lock);
            writeln!(io::stdout(), "copy").and_then(|_| io::stdout().flush()).ok()?;
            line.clear();
            input.read_line(&mut line).ok()?;
            if line.trim_end() != "keep" { return None; }
            lock = Lock::acquire(owner.0)?;
        }
        let mut written = private_text(&utf16)?;
        if temporary && dictation_target() == DictationTarget::Protected { return Some(Transfer::Protected); }
        if !owns(previous) { return None; }
        EmptyClipboard().ok()?;
        let success = written.iter_mut().all(|item| item.publish());
        let sequence = GetClipboardSequenceNumber();
        drop(lock);
        let announced = success && (direct || writeln!(io::stdout(), "{sequence}").and_then(|_| io::stdout().flush()).is_ok());
        let mut keep = direct || !temporary;
        if temporary && !direct && announced {
            line.clear();
            keep = input.read_line(&mut line).is_ok() && line.trim_end() == "keep";
        }
        let protected = temporary && !direct && keep && dictation_target() == DictationTarget::Protected;
        if announced && keep && !protected { return owns(sequence).then_some(Transfer::Ok); }
        let _lock = Lock::acquire(owner.0)?;
        if owns(sequence) {
            if let Some(items) = saved.as_mut() {
                EmptyClipboard().ok()?;
                let mut complete = true;
                for item in items { complete &= item.publish(); }
                if !complete && !protected { return None; }
            }
        }
        if protected { return Some(Transfer::Protected); }
        announced.then_some(Transfer::Ok)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn temporary_and_manual_text_have_both_privacy_formats() {
        unsafe {
            let items = private_text(&[65, 0, 0, 0]).unwrap();
            for (item, name) in items.iter().zip(["CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"]) {
                let mut chars = [0u16; 64];
                let n = GetClipboardFormatNameW(item.format, &mut chars);
                assert_eq!(String::from_utf16(&chars[..n as usize]).unwrap(), name);
                let mem = HGLOBAL(item.handle.0);
                let ptr = GlobalLock(mem).cast::<u32>();
                assert!(!ptr.is_null());
                assert_eq!(*ptr, 0);
                let _ = GlobalUnlock(mem);
            }
            assert_eq!(items[2].format, CF_UNICODETEXT.0 as u32);
        }
    }
}
