//! Keep the native caption and its snap flyout, hit targets and system menu.
//! Only the colour attributes of this app's own window change.
use tauri::WebviewWindow;

#[cfg(windows)]
pub fn paint(window: &WebviewWindow, dark: bool, contrast: bool, system: bool, welcome: bool) {
    use windows_sys::Win32::Graphics::Dwm::{
        DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_COLOR_DEFAULT, DWMWA_TEXT_COLOR,
        DWMWA_USE_IMMERSIVE_DARK_MODE, DwmSetWindowAttribute,
    };
    let Ok(handle) = window.hwnd() else {
        return;
    };
    let apply = |attribute: i32, value: u32| {
        // DWM copies a DWORD (COLORREF or BOOL) synchronously. Versions of
        // Windows without a particular attribute retain their native defaults.
        unsafe {
            DwmSetWindowAttribute(
                handle.0,
                attribute as u32,
                std::ptr::from_ref(&value).cast(),
                std::mem::size_of::<u32>() as u32,
            );
        }
    };
    let colour = |rgb: u32| {
        if system {
            DWMWA_COLOR_DEFAULT
        } else {
            (rgb.swap_bytes()) >> 8
        }
    };
    // --base on the welcome screen, --surface over editor tabs, --ink and --border from apps/web/base.css. Windows owns
    // forced colours, including when a contrast theme changes mid-session.
    let (surface, ink, border) = if dark {
        (
            if welcome { 0x141225 } else { 0x18162a },
            0xf8f8ff,
            0x51486e,
        )
    } else {
        (
            if welcome { 0xf0effa } else { 0xf8f8ff },
            0x201a3d,
            0xd6d0e7,
        )
    };
    apply(DWMWA_USE_IMMERSIVE_DARK_MODE, u32::from(dark && !system));
    apply(DWMWA_CAPTION_COLOR, colour(surface));
    apply(DWMWA_TEXT_COLOR, colour(ink));
    apply(
        DWMWA_BORDER_COLOR,
        colour(if contrast { ink } else { border }),
    );
}

#[cfg(not(windows))]
pub fn paint(_: &WebviewWindow, _: bool, _: bool, _: bool, _: bool) {}

#[tauri::command]
pub fn window_appearance(
    window: WebviewWindow,
    dark: bool,
    contrast: bool,
    system: bool,
    welcome: bool,
) {
    if window.label() == "main" {
        paint(&window, dark, contrast, system, welcome);
    }
}
