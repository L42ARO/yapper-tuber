//! System-wide shortcuts and keyboard dictation (Windows).
//!
//! A low-level keyboard hook sees every key press in every app while yapper
//! runs. It handles three shortcuts, which it keeps from reaching other apps:
//!
//! - Alt+`  turns dictation on and off (same as the overlay's Dictate button)
//! - Alt+1  sends the overlay's text, like pressing Enter in it
//! - Alt+2  brings the overlay forward with the cursor in its text box
//! - Alt+3  clears the overlay's text box
//! - Alt+Q  reads the text selected in the app in front (selection.rs)
//!
//! While dictation is on, text typed in other apps is copied into the
//! overlay's text box (Backspace deletes from it too); nothing is sent until
//! you send it. The keys still reach the app you are typing in. Keys typed in
//! the overlay itself are not copied, and nothing is kept outside the text box.

use std::cell::Cell;
use std::sync::{Arc, OnceLock};

use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentProcessId, GetCurrentThreadId};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, GetKeyboardLayout, SendInput, ToUnicodeEx, INPUT, INPUT_0, INPUT_KEYBOARD,
    KEYBDINPUT, KEYEVENTF_KEYUP, VK_BACK, VK_CAPITAL, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN,
    VK_MENU, VK_OEM_3, VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, CallNextHookEx, FindWindowW, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId,
    IsIconic, SetForegroundWindow, SetWindowsHookExW, ShowWindow, HC_ACTION, KBDLLHOOKSTRUCT, LLKHF_ALTDOWN, MSG,
    SW_RESTORE, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
};

use crate::shared::{KeyAction, Shared};

/// Tags the keys yapper injects itself, so the hook lets them through.
pub const OWN_INPUT: usize = 0x5941_5050; // "YAPP"
/// An unassigned virtual key: pressing it between Alt down and Alt up keeps
/// the app in front from opening its menu bar when Alt is released.
const MASK_KEY: u16 = 0xE8;
const KEY_1: u32 = b'1' as u32;
const KEY_2: u32 = b'2' as u32;
const KEY_3: u32 = b'3' as u32;
const KEY_Q: u32 = b'Q' as u32;

static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();

thread_local! {
    /// Shortcut keys whose press was kept from other apps, so their release is too.
    static SWALLOWED: Cell<[bool; 5]> = const { Cell::new([false; 5]) };
    /// Caps Lock, followed from the key presses (the hook thread's own key
    /// state does not see other apps' input).
    static CAPS: Cell<bool> = const { Cell::new(false) };
    static CAPS_HELD: Cell<bool> = const { Cell::new(false) };
}

/// Starts the hook on its own thread. Call once.
pub fn start(shared: Arc<Shared>) {
    if SHARED.set(shared).is_err() {
        return;
    }
    std::thread::Builder::new()
        .name("yapper-keys".into())
        .spawn(|| unsafe {
            CAPS.set(GetKeyState(VK_CAPITAL as i32) & 1 != 0);
            let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook_proc), GetModuleHandleW(std::ptr::null()), 0);
            if hook.is_null() {
                eprintln!("yapper: could not install the keyboard hook; shortcuts and dictation are off");
                return;
            }
            // The hook runs inside this thread's message loop.
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
        })
        .expect("keyboard thread");
}

fn down(vk: u16) -> bool {
    unsafe { GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0 }
}

fn shortcut_slot(vk: u32) -> Option<usize> {
    match vk {
        v if v == VK_OEM_3 as u32 => Some(0),
        KEY_1 => Some(1),
        KEY_2 => Some(2),
        KEY_3 => Some(3),
        KEY_Q => Some(4),
        _ => None,
    }
}

/// Presses and releases MASK_KEY, so releasing Alt after a shortcut doesn't
/// open the menu bar of the app in front.
fn mask_alt() {
    let key = |flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: MASK_KEY, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: OWN_INPUT },
        },
    };
    let inputs = [key(0), key(KEYEVENTF_KEYUP)];
    unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
}

/// Makes the overlay the window in front. Windows only lets the app in front
/// hand over the foreground, so a plain SetForegroundWindow from yapper is
/// refused (the taskbar button flashes instead). Joining the input of the
/// front window's thread for a moment lets yapper take it.
fn bring_overlay_forward() {
    unsafe {
        let title: Vec<u16> = crate::overlay::TITLE.encode_utf16().chain([0]).collect();
        let overlay = FindWindowW(std::ptr::null(), title.as_ptr());
        if overlay.is_null() {
            return;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(overlay, &mut pid);
        if pid != GetCurrentProcessId() {
            return;
        }
        if IsIconic(overlay) != 0 {
            ShowWindow(overlay, SW_RESTORE);
        }
        let front = GetForegroundWindow();
        if front == overlay {
            return;
        }
        let front_thread = if front.is_null() { 0 } else { GetWindowThreadProcessId(front, std::ptr::null_mut()) };
        let own_thread = GetCurrentThreadId();
        let joined = front_thread != 0 && AttachThreadInput(own_thread, front_thread, 1) != 0;
        BringWindowToTop(overlay);
        SetForegroundWindow(overlay);
        if joined {
            AttachThreadInput(own_thread, front_thread, 0);
        }
    }
}

/// The thread of the window in front, if that window belongs to another app.
fn foreground_thread_elsewhere() -> Option<u32> {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null() {
            return None;
        }
        let mut pid = 0;
        let thread = GetWindowThreadProcessId(window, &mut pid);
        (pid != GetCurrentProcessId()).then_some(thread)
    }
}

/// The text a key press types in the app in front, using that app's keyboard
/// layout. Doesn't touch the system's dead-key state, so the app still gets
/// accents right (dictation then copies the plain letter).
fn typed_text(event: &KBDLLHOOKSTRUCT, thread: u32, shift: bool, altgr: bool) -> Option<String> {
    let mut state = [0u8; 256];
    if shift {
        for vk in [VK_SHIFT, VK_LSHIFT, VK_RSHIFT] {
            state[vk as usize] = 0x80;
        }
    }
    if altgr {
        for vk in [VK_CONTROL, VK_LCONTROL, VK_MENU, VK_RMENU] {
            state[vk as usize] = 0x80;
        }
    }
    if CAPS.get() {
        state[VK_CAPITAL as usize] = 0x01;
    }
    let mut buffer = [0u16; 8];
    // Flag 4: leave the keyboard state alone (Windows 10 1607 and later).
    let count = unsafe {
        ToUnicodeEx(
            event.vkCode,
            event.scanCode,
            state.as_ptr(),
            buffer.as_mut_ptr(),
            buffer.len() as i32,
            4,
            GetKeyboardLayout(thread),
        )
    };
    if count <= 0 {
        return None;
    }
    let text: String = String::from_utf16_lossy(&buffer[..count as usize]).chars().filter(|c| !c.is_control()).collect();
    (!text.is_empty()).then_some(text)
}

unsafe extern "system" fn hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let event = &*(lparam as *const KBDLLHOOKSTRUCT);
        if event.dwExtraInfo != OWN_INPUT && handle(event, wparam as u32) {
            return 1; // keep the key from other apps
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

/// Returns true to keep the key from reaching other apps. Must stay quick:
/// Windows drops a hook that is slow to answer.
fn handle(event: &KBDLLHOOKSTRUCT, message: u32) -> bool {
    let Some(shared) = SHARED.get() else { return false };
    let pressed = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
    let released = message == WM_KEYUP || message == WM_SYSKEYUP;
    let vk = event.vkCode;

    if vk == VK_CAPITAL as u32 {
        if pressed && !CAPS_HELD.get() {
            CAPS.set(!CAPS.get());
        }
        CAPS_HELD.set(pressed);
        return false;
    }

    // Shortcuts: Alt plus the key, without Ctrl, Shift or Windows.
    if let Some(slot) = shortcut_slot(vk) {
        let mut swallowed = SWALLOWED.get();
        if released && swallowed[slot] {
            swallowed[slot] = false;
            SWALLOWED.set(swallowed);
            return true;
        }
        // In the overlay itself the shortcuts are handled by the overlay
        // (overlay.rs, take_shortcut): Windows doesn't reliably let this hook
        // keep keys from yapper's own window.
        if pressed && !swallowed[slot] && foreground_thread_elsewhere().is_none() {
            return false;
        }
        let alt = event.flags & LLKHF_ALTDOWN != 0;
        let others = down(VK_CONTROL) || down(VK_SHIFT) || down(VK_LWIN) || down(VK_RWIN);
        if pressed && alt && !others {
            if !swallowed[slot] {
                swallowed[slot] = true;
                SWALLOWED.set(swallowed);
                mask_alt();
                match slot {
                    0 => shared.set_dictating(!shared.dictating()),
                    1 => shared.push_key(KeyAction::Send),
                    2 => {
                        let shared = shared.clone();
                        std::thread::spawn(move || {
                            bring_overlay_forward();
                            shared.push_key(KeyAction::Focus);
                        });
                    }
                    3 => shared.push_key(KeyAction::Clear),
                    _ => crate::selection::read_aloud(shared.clone()),
                }
            }
            return true; // held keys repeat; act once
        }
    }

    if !pressed || !shared.dictating() {
        return false;
    }
    let Some(thread) = foreground_thread_elsewhere() else { return false };

    let ctrl = down(VK_CONTROL) || down(VK_LCONTROL) || down(VK_RCONTROL);
    let alt = event.flags & LLKHF_ALTDOWN != 0 || down(VK_LMENU) || down(VK_RMENU);
    let win = down(VK_LWIN) || down(VK_RWIN);
    let altgr = ctrl && alt; // Ctrl+Alt types characters on many layouts
    if vk == VK_BACK as u32 {
        if !alt && !win {
            shared.push_key(if ctrl { KeyAction::DeleteWord } else { KeyAction::Backspace });
        }
        return false;
    }
    // Other app shortcuts (Ctrl+C, Alt+Tab, Win+D) type nothing.
    if win || (ctrl != alt) {
        return false;
    }
    if let Some(text) = typed_text(event, thread, down(VK_SHIFT), altgr) {
        shared.push_key(KeyAction::Text(text));
    }
    false
}
