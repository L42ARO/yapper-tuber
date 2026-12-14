//! Alt+Q: read the text selected in the app in front out loud.
//!
//! Windows has no general way to ask another app for its selection, so this
//! copies it: it presses Ctrl+C for you, reads the clipboard, and puts back
//! what the clipboard held before. If nothing new lands on the clipboard (no
//! selection, or an app that doesn't copy), nothing is said.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{GlobalFree, HANDLE, HWND};
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData, GetClipboardSequenceNumber,
    OpenClipboard, SetClipboardData,
};
use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
use windows_sys::Win32::System::Threading::GetCurrentProcessId;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_LWIN,
    VK_MENU, VK_RWIN, VK_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId, HWND_MESSAGE,
};

use crate::keys::OWN_INPUT;
use crate::shared::Shared;

static BUSY: AtomicBool = AtomicBool::new(false);

/// Window classes where Ctrl+C with nothing selected stops the running
/// program instead of copying: classic consoles, Windows Terminal, mintty.
const TERMINALS: [&str; 3] = ["ConsoleWindowClass", "CASCADIA_HOSTING_WINDOW_CLASS", "mintty"];

/// Clipboard text as UTF-16.
const CF_UNICODETEXT: u32 = 13;

/// Clipboard formats whose data isn't a block of memory (bitmaps, metafiles,
/// palettes, owner-drawn): they can't be copied byte for byte, so they are not
/// put back. Windows rebuilds a bitmap from the saved DIB anyway.
const NOT_MEMORY: [u32; 8] = [2, 3, 9, 14, 0x80, 0x82, 0x83, 0x8E];

/// Starts reading the selection on its own thread; the keyboard hook must not wait.
pub fn read_aloud(shared: Arc<Shared>) {
    if BUSY.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        match copy_selection() {
            Ok(text) => {
                let prefix = shared.read_prefix();
                let prefix = prefix.trim();
                let line = if prefix.is_empty() { text } else { format!("{prefix} {text}") };
                shared.say(&line, false);
            }
            Err(why) => shared.set_voice(why),
        }
        BUSY.store(false, Ordering::SeqCst);
    });
}

fn down(vk: u16) -> bool {
    unsafe { GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0 }
}

fn press(keys: &[(u16, bool)]) {
    let inputs: Vec<INPUT> = keys
        .iter()
        .map(|&(vk, up)| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                    time: 0,
                    dwExtraInfo: OWN_INPUT,
                },
            },
        })
        .collect();
    unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
}

fn class_name(window: HWND) -> String {
    let mut buffer = [0u16; 128];
    let len = unsafe { GetClassNameW(window, buffer.as_mut_ptr(), buffer.len() as i32) };
    String::from_utf16_lossy(&buffer[..len.max(0) as usize])
}

/// Opens the clipboard, retrying while another app (often the one that just
/// copied) still holds it.
fn open_clipboard(owner: HWND) -> bool {
    for _ in 0..20 {
        if unsafe { OpenClipboard(owner) } != 0 {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    false
}

fn copy_selection() -> Result<String, &'static str> {
    // Wait for the shortcut's keys to come up, so the app sees Ctrl+C and not
    // Ctrl+Alt+C. People let go within a moment; after that, give up.
    let start = Instant::now();
    while [VK_MENU, VK_SHIFT, VK_CONTROL, VK_LWIN, VK_RWIN].into_iter().any(down) {
        if start.elapsed() > Duration::from_secs(2) {
            return Err("Let go of Alt after Alt+Q to read the selection.");
        }
        std::thread::sleep(Duration::from_millis(10));
    }

    let window = unsafe { GetForegroundWindow() };
    if window.is_null() {
        return Err("Nothing selected.");
    }
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(window, &mut pid) };
    if pid == unsafe { GetCurrentProcessId() } {
        return Err("Alt+Q reads text selected in other apps.");
    }
    if TERMINALS.contains(&class_name(window).as_str()) {
        return Err("Alt+Q doesn't copy from terminals (Ctrl+C would stop the program).");
    }

    // A hidden window to own the clipboard while it is put back.
    let owner = unsafe {
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        CreateWindowExW(
            0,
            class.as_ptr(),
            std::ptr::null(),
            0,
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null(),
        )
    };
    if owner.is_null() {
        return Err("Could not read the clipboard.");
    }
    let result = copy_with(owner);
    unsafe { DestroyWindow(owner) };
    result
}

fn copy_with(owner: HWND) -> Result<String, &'static str> {
    let saved = save_clipboard(owner).ok_or("Could not read the clipboard.")?;
    let before = unsafe { GetClipboardSequenceNumber() };
    press(&[(VK_CONTROL, false), (b'C' as u16, false), (b'C' as u16, true), (VK_CONTROL, true)]);

    let start = Instant::now();
    while unsafe { GetClipboardSequenceNumber() } == before {
        if start.elapsed() > Duration::from_millis(600) {
            return Err("Nothing selected.");
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    // Let the app finish writing every format before reading.
    std::thread::sleep(Duration::from_millis(30));
    let text = read_text(owner);
    restore_clipboard(owner, &saved);

    let text = text.ok_or("The selection has no text.")?;
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return Err("The selection has no text.");
    }
    Ok(text)
}

fn save_clipboard(owner: HWND) -> Option<Vec<(u32, Vec<u8>)>> {
    if !open_clipboard(owner) {
        return None;
    }
    let mut saved = Vec::new();
    let mut format = 0;
    loop {
        format = unsafe { EnumClipboardFormats(format) };
        if format == 0 {
            break;
        }
        if NOT_MEMORY.contains(&format) {
            continue;
        }
        if let Some(bytes) = unsafe { memory_bytes(GetClipboardData(format)) } {
            saved.push((format, bytes));
        }
    }
    unsafe { CloseClipboard() };
    Some(saved)
}

unsafe fn memory_bytes(handle: HANDLE) -> Option<Vec<u8>> {
    if handle.is_null() {
        return None;
    }
    let size = GlobalSize(handle);
    let data = GlobalLock(handle) as *const u8;
    if data.is_null() || size == 0 {
        return None;
    }
    let bytes = std::slice::from_raw_parts(data, size).to_vec();
    GlobalUnlock(handle);
    Some(bytes)
}

fn read_text(owner: HWND) -> Option<String> {
    if !open_clipboard(owner) {
        return None;
    }
    let bytes = unsafe { memory_bytes(GetClipboardData(CF_UNICODETEXT)) };
    unsafe { CloseClipboard() };
    let units: Vec<u16> = bytes?.as_chunks::<2>().0.iter().map(|&pair| u16::from_le_bytes(pair)).collect();
    let end = units.iter().position(|&unit| unit == 0).unwrap_or(units.len());
    Some(String::from_utf16_lossy(&units[..end]))
}

fn restore_clipboard(owner: HWND, saved: &[(u32, Vec<u8>)]) {
    if !open_clipboard(owner) {
        return;
    }
    unsafe {
        EmptyClipboard();
        for (format, bytes) in saved {
            let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            if memory.is_null() {
                continue;
            }
            let data = GlobalLock(memory) as *mut u8;
            if data.is_null() {
                GlobalFree(memory);
                continue;
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), data, bytes.len());
            GlobalUnlock(memory);
            // On success the clipboard owns the memory.
            if SetClipboardData(*format, memory).is_null() {
                GlobalFree(memory);
            }
        }
        CloseClipboard();
    }
}
