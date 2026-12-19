//! Install only a newer Notive release for this executable's architecture.
//! No file path, download address or command line can come from the renderer.
use crate::Reply;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    Manager, WebviewWindow,
    ipc::{InvokeBody, Request},
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

const KEY: &str = include_str!("../../../../packages/security/update-public.txt");
const BUILD: &str = include_str!("../../../../packages/core/build-number.txt");
const VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX: usize = 25 * 1024 * 1024;
const INVALID: &str = "The update is not a verified, newer installer for this copy of Notive.";
const SAVE: &str = "Could not prepare the update. Check disk space and permissions.";
const TARGET: &str = if cfg!(target_arch = "aarch64") {
    "windows-arm64"
} else if cfg!(target_arch = "x86_64") {
    "windows-x64"
} else {
    "unsupported"
};
static INSTALLING: AtomicBool = AtomicBool::new(false);

#[derive(Serialize)]
pub struct Installed {
    target: &'static str,
    version: &'static str,
    build: u32,
}

#[tauri::command]
pub fn update_info() -> Reply<Installed> {
    Ok(Installed {
        target: TARGET,
        version: VERSION,
        build: BUILD.trim().parse().map_err(|_| INVALID)?,
    })
}

fn decode(text: &str) -> Reply<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.bytes().all(|ch| ch.is_ascii_hexdigit()) {
        return Err(INVALID);
    }
    (0..text.len())
        .step_by(2)
        .map(|offset| u8::from_str_radix(&text[offset..offset + 2], 16).map_err(|_| INVALID))
        .collect()
}

#[cfg(windows)]
fn authentic(modulus: &[u8], text: &[u8], signature: &[u8]) -> bool {
    use sha2::{Digest, Sha256};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Security::Cryptography::*;
    if modulus.len() != 384 || signature.len() != 384 {
        return false;
    }
    let mut public = Vec::with_capacity(411);
    // BCRYPT_RSAPUBLIC_BLOB has six DWORD fields followed by the big-endian
    // exponent (65537) and the pinned 3072-bit public modulus. No private key.
    for field in [BCRYPT_RSAPUBLIC_MAGIC, 3072, 3, 384, 0, 0] {
        public.extend_from_slice(&field.to_le_bytes());
    }
    public.extend_from_slice(&[1, 0, 1]);
    public.extend_from_slice(modulus);
    let padding = BCRYPT_PKCS1_PADDING_INFO {
        pszAlgId: BCRYPT_SHA256_ALGORITHM,
    };
    let hash = Sha256::digest(text);
    let mut algo = null_mut();
    let mut key = null_mut();
    // SAFETY: byte lengths above are fixed. Buffers and padding outlive the
    // synchronous CNG calls. Close only successfully opened handles.
    unsafe {
        if BCryptOpenAlgorithmProvider(&mut algo, BCRYPT_RSA_ALGORITHM, null(), 0) != 0 {
            return false;
        }
        let imported = BCryptImportKeyPair(
            algo,
            null_mut(),
            BCRYPT_RSAPUBLIC_BLOB,
            &mut key,
            public.as_ptr(),
            public.len() as u32,
            0,
        ) == 0;
        let verified = imported
            && BCryptVerifySignature(
                key,
                std::ptr::from_ref(&padding).cast(),
                hash.as_ptr(),
                32,
                signature.as_ptr(),
                384,
                BCRYPT_PAD_PKCS1,
            ) == 0;
        if imported {
            BCryptDestroyKey(key);
        }
        BCryptCloseAlgorithmProvider(algo, 0);
        verified
    }
}
#[cfg(not(windows))]
fn authentic(_: &[u8], _: &[u8], _: &[u8]) -> bool {
    false
}

fn numbers(v: &str) -> Reply<[u32; 3]> {
    let mut result = [0; 3];
    let mut parts = v.split('.');
    for part in &mut result {
        let digits = parts.next().ok_or(INVALID)?;
        *part = digits.parse().map_err(|_| INVALID)?;
        if part.to_string() != digits || digits.len() > 6 {
            return Err(INVALID);
        }
    }
    if parts.next().is_some() {
        return Err(INVALID);
    }
    Ok(result)
}

struct Installer {
    version: String,
    build: u32,
    hash: String,
}
fn checked(text: &[u8], data: &[u8], installed: Installed) -> Reply<Installer> {
    let line = std::str::from_utf8(text).map_err(|_| INVALID)?;
    let fields: Vec<_> = line.split('\n').collect();
    if fields.len() != 8
        || fields[0] != "Notive update 1"
        || fields[1] != installed.target
        || !matches!(fields[1], "windows-x64" | "windows-arm64")
        || !matches!(fields[4], "private" | "direct")
        || fields[7].is_empty()
        || fields[7].chars().any(char::is_control)
        || fields[7].encode_utf16().count() > 360
    {
        return Err(INVALID);
    }
    let build: u32 = fields[3].parse().map_err(|_| INVALID)?;
    if build <= installed.build
        || build > 2_100_000_000
        || build.to_string() != fields[3]
        || numbers(fields[2])? < numbers(installed.version)?
        || data.len() > MAX
        || !data.starts_with(b"MZ")
        || data.len().to_string() != fields[5]
        || crate::disk::digest(data) != fields[6]
    {
        return Err(INVALID);
    }
    Ok(Installer {
        version: fields[2].to_owned(),
        build,
        hash: fields[6].to_owned(),
    })
}

// The passive installer may stop a second copy. Do not launch it over
// unsaved work in another window or profile. No process list leaves the PC.
#[cfg(windows)]
fn other_copy() -> bool {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, ERROR_NO_MORE_FILES, GetLastError, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        },
    };
    // SAFETY: the snapshot is owned until CloseHandle and entry has its
    // required size set. An incomplete scan fails closed.
    unsafe {
        let handle = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if handle == INVALID_HANDLE_VALUE {
            return true;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = Process32FirstW(handle, &mut entry);
        let mut other = false;
        while found != 0 {
            if entry.th32ProcessID != std::process::id() {
                let end = entry
                    .szExeFile
                    .iter()
                    .position(|n| *n == 0)
                    .unwrap_or(entry.szExeFile.len());
                if String::from_utf16_lossy(&entry.szExeFile[..end])
                    .eq_ignore_ascii_case("Notive.exe")
                {
                    other = true;
                    break;
                }
            }
            found = Process32NextW(handle, &mut entry);
        }
        let finished = GetLastError() == ERROR_NO_MORE_FILES;
        CloseHandle(handle);
        other || !finished
    }
}

#[cfg(windows)]
struct Prepared {
    path: std::path::PathBuf,
    _file: std::fs::File,
    _directory: std::fs::File,
}

#[cfg(windows)]
fn prepare(cache: &std::path::Path, verified: &Installer, data: &[u8]) -> Reply<Prepared> {
    use std::{
        fs::{self, OpenOptions},
        io::{Read, Write},
        os::windows::fs::{MetadataExt, OpenOptionsExt},
    };
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    let folder = cache.join("NotiveUpdates");
    fs::create_dir_all(&folder).map_err(|_| SAVE)?;
    let directory = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(&folder)
        .map_err(|_| SAVE)?;
    let meta = directory.metadata().map_err(|_| SAVE)?;
    if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(SAVE);
    }
    let path = folder.join(format!("Notive-{}.exe", verified.hash));
    let mut stream = OpenOptions::new()
        .write(true)
        .create_new(true)
        .share_mode(0)
        .open(&path);
    if let Ok(file) = &mut stream {
        let result = file.write_all(data).and_then(|_| file.sync_all());
        drop(stream);
        if result.is_err() {
            let _ = fs::remove_file(&path);
            return Err(SAVE);
        }
    } else if !matches!(stream,Err(ref e) if e.kind()==std::io::ErrorKind::AlreadyExists) {
        return Err(SAVE);
    }
    // Hold a read handle that excludes replacement and writes through launch.
    let mut guard = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(&path)
        .map_err(|_| SAVE)?;
    let stat = guard.metadata().map_err(|_| SAVE)?;
    if !stat.is_file()
        || !crate::disk::single_link(&guard).map_err(|_| SAVE)?
        || stat.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || stat.len() != data.len() as u64
    {
        return Err(SAVE);
    }
    let mut readback = vec![0; data.len()];
    guard.read_exact(&mut readback).map_err(|_| SAVE)?;
    if crate::disk::digest(&readback) != verified.hash {
        return Err(INVALID);
    }
    // Keep normal Windows publisher and reputation prompts for Internet files.
    let mut zone = path.as_os_str().to_owned();
    zone.push(":Zone.Identifier");
    fs::write(zone, b"[ZoneTransfer]\r\nZoneId=3\r\n").map_err(|_| SAVE)?;
    Ok(Prepared {
        path,
        _file: guard,
        _directory: directory,
    })
}

#[cfg(windows)]
fn run(window: &WebviewWindow, verified: &Installer, data: &[u8]) -> Reply<()> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let cache = window.path().app_cache_dir().map_err(|_| SAVE)?;
    let prepared = prepare(&cache, verified, data)?;
    if other_copy() {
        return Err("Close other Notive windows before installing.");
    }
    let path = &prepared.path;
    let folder = path.parent().ok_or(SAVE)?;
    let file: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let directory: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: Windows sees our verified file, fixed NSIS flags, no user arguments
    // and a stable working directory. /R reopens Notive after the update.
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            windows_sys::w!("open"),
            file.as_ptr(),
            windows_sys::w!("/P /UPDATE /R"),
            directory.as_ptr(),
            SW_SHOWNORMAL,
        )
    };
    drop(prepared);
    if (result as isize) <= 32 {
        return Err("Windows did not open the installer.");
    }
    Ok(())
}

#[cfg(not(windows))]
fn run(_: &WebviewWindow, _: &Installer, _: &[u8]) -> Reply<()> {
    Err(INVALID)
}

#[tauri::command]
pub async fn install_update(window: WebviewWindow, request: Request<'_>) -> Reply<&'static str> {
    if window.label() != "main"
        || window
            .url()
            .map_err(|_| INVALID)?
            .origin()
            .ascii_serialization()
            != "https://tauri.localhost"
    {
        return Err(INVALID);
    }
    let InvokeBody::Raw(data) = request.body() else {
        return Err(INVALID);
    };
    if data.len() > MAX {
        return Err(INVALID);
    }
    let header = |name: &str, limit: usize| {
        let raw = request
            .headers()
            .get(name)
            .filter(|v| v.len() <= limit)
            .ok_or(INVALID)?;
        decode(raw.to_str().map_err(|_| INVALID)?)
    };
    let text = header("x-notive-record", 4096)?;
    let signature = header("x-notive-signature", 768)?;
    if !authentic(&decode(KEY.trim())?, &text, &signature) {
        return Err(INVALID);
    }
    let verified = checked(&text, data, update_info()?)?;
    if INSTALLING.swap(true, Ordering::AcqRel) {
        return Err("An update is already open.");
    }
    let question = format!(
        "Install Notive {} (build {}) and restart?\n\nSave your work and close other Notive windows first. The update signature was verified. Windows may still ask about the installer publisher.",
        verified.version, verified.build
    );
    let confirm = window
        .dialog()
        .message(question)
        .title("Notive update")
        .parent(&window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Install and restart".into(),
            "Cancel".into(),
        ))
        .blocking_show();
    if !confirm {
        INSTALLING.store(false, Ordering::Release);
        return Ok("cancelled");
    }
    if let Err(e) = run(&window, &verified, data) {
        INSTALLING.store(false, Ordering::Release);
        return Err(e);
    }
    window.app_handle().exit(0);
    Ok("opened")
}

#[cfg(test)]
mod tests {
    use super::*;
    const DATA: &[u8] = b"MZtest";
    fn example() -> String {
        format!(
            "Notive update 1\nwindows-x64\n0.2.0\n3\nprivate\n6\n{}\nExample update 旅",
            crate::disk::digest(DATA)
        )
    }
    fn installed() -> Installed {
        Installed {
            target: "windows-x64",
            version: "0.1.0",
            build: 2,
        }
    }

    #[test]
    fn update_records_bind_version_delivery_and_contents() {
        let good = example();
        let validate = |s: &str| checked(s.as_bytes(), DATA, installed());
        assert!(validate(&good).is_ok());
        assert!(validate(&good.replace("private", "direct")).is_ok());
        assert!(checked(good.as_bytes(), b"MZfake", installed()).is_err());
        for (field, invalid) in [
            ("windows-x64", "android-review"),
            ("private", "play"),
            ("private", "https://example.invalid"),
            ("0.2.0", "0.0.9"),
            ("0.2.0", "00.2.0"),
            ("0.2.0", "0.1.1-rc"),
            ("0.2.0", "0.2.0.1"),
            ("\n3\n", "\n2\n"),
            ("\n3\n", "\n1\n"),
            ("\n6\n", "\n7\n"),
            ("旅", "new\nfield"),
        ] {
            assert!(validate(&good.replace(field, invalid)).is_err());
        }
        assert!(decode("f+").is_err());
        assert!(decode("123").is_err());
        assert!(decode("+1").is_err());
    }

    #[test]
    #[cfg(windows)]
    fn windows_checks_standard_rsa_signatures() {
        let mut lines = include_str!("../../../../tests/fixtures/update-signature.txt").lines();
        let n = decode(lines.next().unwrap()).unwrap();
        let mut signature = decode(lines.next().unwrap()).unwrap();
        let text = example();
        assert!(authentic(&n, text.as_bytes(), &signature));
        assert!(!authentic(
            &decode(KEY.trim()).unwrap(),
            text.as_bytes(),
            &signature
        ));
        assert!(!authentic(&n, b"changed", &signature));
        signature[1] ^= 1;
        assert!(!authentic(&n, text.as_bytes(), &signature));
    }

    #[test]
    #[cfg(windows)]
    fn installer_readback_protects_user_files_and_keeps_windows_zone() {
        use std::fs;
        let temp = std::env::temp_dir().join(format!("notive-update-test-{}", std::process::id()));
        fs::create_dir(&temp).unwrap();
        let update = checked(example().as_bytes(), DATA, installed()).unwrap();
        let locked = prepare(&temp, &update, DATA).unwrap();
        let path = locked.path.clone();
        assert_eq!(fs::read(&path).unwrap(), DATA);
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        assert!(fs::read_to_string(stream).unwrap().contains("ZoneId=3"));
        assert!(fs::write(&path, b"broken").is_err());
        assert!(fs::remove_file(&path).is_err());
        drop(locked);
        drop(prepare(&temp, &update, DATA).unwrap());
        let other = temp.join("user.txt");
        fs::hard_link(&path, &other).unwrap();
        assert!(prepare(&temp, &update, DATA).is_err());
        fs::remove_file(&other).unwrap();
        fs::write(&path, b"broken").unwrap();
        assert!(prepare(&temp, &update, DATA).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"broken");
        fs::remove_file(path).unwrap();
        fs::remove_dir(temp.join("NotiveUpdates")).unwrap();
        fs::remove_dir(temp).unwrap();
    }
}
