#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod disk;
mod frame;
mod names;
mod pairing;
mod update;

use cap_std::{ambient_authority, fs::Dir};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{self, ErrorKind};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

type Reply<T> = Result<T, &'static str>;
type Roots = Mutex<HashMap<String, Arc<Mutex<Dir>>>>;
const CLOSED: &str = "Choose the original folder in Sync activity to resume.";
const BUSY: &str = "Folder access was interrupted. Restart Notive and select the folder again.";

fn explain(e: io::Error) -> &'static str {
    match e.kind() {
        ErrorKind::PermissionDenied => "Access denied. Check the selected folder’s permissions.",
        ErrorKind::AlreadyExists => "A file already exists at that location. Review both versions.",
        ErrorKind::NotFound => "The item moved or is missing. Preview the folder changes.",
        ErrorKind::InvalidInput => {
            "Unsupported name, link or folder. Check the desktop storage requirements."
        }
        ErrorKind::FileTooLarge => "The folder contains an item over 96 MiB.",
        ErrorKind::StorageFull => "The selected disk is full. Make space and retry.",
        ErrorKind::InvalidData if e.to_string() == "linked" => {
            "A file has several hard links. Keep a backup and review the desktop recovery guide before retrying."
        }
        #[cfg(windows)]
        _ if matches!(e.raw_os_error(), Some(32 | 33)) => {
            "Another application is using this file. Close it and retry."
        }
        _ if e.to_string() == "stale" => {
            "Another editor changed this file. Review the folder and retry."
        }
        _ => {
            "Could not verify a file operation. Check disk health, hard link support and .vault/recovery."
        }
    }
}

fn identity(path: &Path) -> Reply<String> {
    let path = path
        .to_str()
        .ok_or("Choose a folder with a Unicode name.")?;
    #[cfg(windows)]
    let path = path.to_lowercase();
    Ok(format!("native:{}", disk::digest(path.as_bytes())))
}

#[derive(Serialize)]
struct Selection {
    id: String,
    name: String,
    parents: Vec<String>,
}

#[tauri::command]
async fn pick_folder(app: AppHandle, requested: Option<String>) -> Reply<Option<Selection>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(choice) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let path = choice.into_path().map_err(|_| "Select a local folder.")?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
            if path.symlink_metadata().map_err(explain)?.file_attributes()
                & FILE_ATTRIBUTE_REPARSE_POINT
                != 0
            {
                return Err("Choose an ordinary folder, outside links and cloud placeholders.");
            }
        }
        let canonical = path.canonicalize().map_err(explain)?;
        if path.symlink_metadata().map_err(explain)?.is_symlink()
            || canonical
                .components()
                .any(|part| names::excluded(&part.as_os_str().to_string_lossy()))
        {
            return Err("Choose a regular folder outside application state.");
        }
        let name = canonical
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or("Choose a dedicated folder inside the drive.")?
            .to_owned();
        let id = identity(&canonical)?;
        if requested.as_ref().is_some_and(|key| key != &id) {
            return Err("That is a different folder. Select the original one.");
        }
        let parents = canonical
            .ancestors()
            .skip(1)
            .map(identity)
            .collect::<Reply<Vec<_>>>()?;
        let root = Dir::open_ambient_dir(canonical, ambient_authority()).map_err(explain)?;
        app.state::<Roots>()
            .lock()
            .map_err(|_| BUSY)?
            .entry(id.clone())
            .or_insert_with(|| Arc::new(Mutex::new(root)));
        Ok(Some(Selection { id, name, parents }))
    })
    .await
    .map_err(|_| BUSY)?
}

#[tauri::command]
fn forget_folder(app: AppHandle, root: String) -> Reply<()> {
    app.state::<Roots>().lock().map_err(|_| BUSY)?.remove(&root);
    Ok(())
}

async fn with_root<T, F>(app: AppHandle, root: String, task: F) -> Reply<T>
where
    T: Send + 'static,
    F: FnOnce(&Dir) -> io::Result<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .state::<Roots>()
            .lock()
            .map_err(|_| BUSY)?
            .get(&root)
            .cloned()
            .ok_or(CLOSED)?;
        let dir = selected.lock().map_err(|_| BUSY)?;
        task(&dir).map_err(explain)
    })
    .await
    .map_err(|_| BUSY)?
}

#[tauri::command]
async fn check_folder(app: AppHandle, root: String) -> Reply<()> {
    with_root(app, root, |dir| dir.entries().map(|_| ())).await
}

#[tauri::command]
async fn scan_folder(app: AppHandle, root: String) -> Reply<disk::Listing> {
    with_root(app, root, disk::scan).await
}

#[tauri::command]
async fn read_entry(
    app: AppHandle,
    root: String,
    path: String,
    hash: String,
) -> Reply<tauri::ipc::Response> {
    let content = with_root(app, root, move |dir| disk::read(dir, &path, &hash)).await?;
    Ok(tauri::ipc::Response::new(content))
}

#[tauri::command]
async fn make_folder(app: AppHandle, root: String, path: String) -> Reply<()> {
    with_root(app, root, move |dir| disk::folder(dir, &path).map(|_| ())).await
}

#[tauri::command]
async fn move_entry(
    app: AppHandle,
    root: String,
    path: String,
    target: String,
    hash: String,
) -> Reply<disk::Item> {
    with_root(app, root, move |dir| {
        disk::relocate(dir, &path, &target, &hash)
    })
    .await
}

#[tauri::command]
async fn trash_entry(app: AppHandle, root: String, path: String, hash: String) -> Reply<()> {
    with_root(app, root, move |dir| disk::trash(dir, &path, &hash)).await
}

fn decode_name(hex: &str) -> Reply<String> {
    if hex.is_empty()
        || hex.len() > 8192
        || !hex.len().is_multiple_of(2)
        || !hex.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("Invalid filename.");
    }
    let bytes = (0..hex.len())
        .step_by(2)
        .map(|n| u8::from_str_radix(&hex[n..n + 2], 16).map_err(|_| "Invalid filename."))
        .collect::<Reply<Vec<u8>>>()?;
    String::from_utf8(bytes).map_err(|_| "Use a Unicode filename.")
}

#[tauri::command]
async fn write_entry(app: AppHandle, request: tauri::ipc::Request<'_>) -> Reply<disk::Item> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected a binary file.");
    };
    if bytes.len() as u64 > disk::LIMIT {
        return Err("The file exceeds 96 MiB.");
    }
    let header = |key: &'static str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
            .ok_or("Missing file details.")
    };
    let root = header("x-folio-root")?;
    let path = decode_name(&header("x-folio-path")?)?;
    let expected = header("x-folio-prior")?;
    let data = bytes.to_vec();
    if disk::digest(&data) != header("x-folio-sha")? {
        return Err("File integrity check failed.");
    }
    with_root(app, root, move |dir| {
        let prior = (expected != "create").then_some(expected.as_str());
        disk::write(dir, &path, &data, prior)
    })
    .await
}

fn main() {
    tauri::Builder::default()
        .manage(Roots::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            frame::window_appearance,
            update::update_info,
            update::install_update,
            pick_folder,
            forget_folder,
            check_folder,
            scan_folder,
            read_entry,
            make_folder,
            write_entry,
            move_entry,
            trash_entry,
            pairing::open_pairing,
            pairing::get_session,
            pairing::set_session
        ])
        .setup(|app| {
            let window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .initialization_script(include_str!("frame.js"))
                .on_navigation(|url| {
                    matches!(
                        (url.scheme(), url.host_str()),
                        ("tauri", Some("localhost")) | ("https", Some("tauri.localhost"))
                    ) && url.port().is_none()
                        && url.username().is_empty()
                        && url.password().is_none()
                })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            let dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
            frame::paint(&window, dark, false, false, true);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Could not start the desktop host");
}
