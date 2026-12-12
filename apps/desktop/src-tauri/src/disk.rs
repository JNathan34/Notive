use crate::names::{check, excluded, invalid};
use cap_std::fs::{Dir, OpenOptions};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{self, ErrorKind, Read, Result, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const LIMIT: u64 = 96 * 1024 * 1024;
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn nonce() -> String {
    let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    format!("{}-{}-{}", time, std::process::id(), SEQUENCE.fetch_add(1, Ordering::Relaxed))
}

pub fn digest(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        use std::fmt::Write;
        write!(out, "{byte:02x}").expect("writing into a String");
    }
    out
}

#[cfg(unix)]
fn single_link(file: &std::fs::File) -> Result<bool> {
    use std::os::unix::fs::MetadataExt;
    Ok(file.metadata()?.nlink() == 1)
}

#[cfg(windows)]
fn single_link(file: &std::fs::File) -> Result<bool> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};
    let mut info = std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::uninit();
    // SAFETY: the borrowed file stays open throughout the synchronous call.
    // Windows initializes the entire information structure on success.
    let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { info.assume_init() }.nNumberOfLinks == 1)
}

#[derive(Serialize)]
pub struct Item {
    pub path: String,
    pub hash: String,
    size: u64,
    modified: u64,
}

#[derive(Default, Serialize)]
pub struct Listing {
    files: Vec<Item>,
    folders: Vec<String>,
    skipped: usize,
}

fn stale() -> io::Error {
    io::Error::other("stale")
}

fn size_error() -> io::Error {
    io::Error::new(ErrorKind::FileTooLarge, "File exceeds 96 MiB")
}

// Walk each parent relative to an existing capability. An injected absolute path
// or symlink cannot turn a webview request into ambient filesystem access.
fn child(parent: &Dir, name: &str, create: bool) -> Result<Dir> {
    if create {
        match parent.create_dir(name) {
            Ok(()) => (),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => (),
            Err(e) => return Err(e),
        }
    }
    let meta = parent.symlink_metadata(name)?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(invalid());
    }
    parent.open_dir(name)
}

pub fn folder(root: &Dir, path: &str) -> Result<Dir> {
    check(path)?;
    let mut dir = root.try_clone()?;
    for part in path.split('/') {
        dir = child(&dir, part, true)?;
    }
    Ok(dir)
}

fn parent<'a>(root: &Dir, path: &'a str, create: bool) -> Result<(Dir, &'a str)> {
    check(path)?;
    let mut dir = root.try_clone()?;
    let mut parts = path.split('/');
    let name = parts.next_back().ok_or_else(invalid)?;
    for part in parts {
        dir = child(&dir, part, create)?;
    }
    Ok((dir, name))
}

fn read_at(dir: &Dir, name: &str) -> Result<(Vec<u8>, u64)> {
    let meta = dir.symlink_metadata(name)?;
    if !meta.is_file() || meta.file_type().is_symlink() {
        return Err(invalid());
    }
    let file = dir.open(name)?.into_std();
    let before = file.metadata()?;
    if !before.is_file() || !single_link(&file)? {
        return Err(invalid());
    }
    if before.len() > LIMIT {
        return Err(size_error());
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    (&file).take(LIMIT + 1).read_to_end(&mut bytes)?;
    let after = file.metadata()?;
    if after.len() != before.len() || before.len() != bytes.len() as u64 ||
        after.modified()? != before.modified()? {
        return Err(stale());
    }
    let modified = after.modified()?.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    Ok((bytes, modified as u64))
}

fn item(dir: &Dir, name: &str, path: &str) -> Result<Item> {
    let (bytes, modified) = read_at(dir, name)?;
    Ok(Item { path: path.to_owned(), hash: digest(&bytes), size: bytes.len() as u64, modified })
}

pub fn scan(root: &Dir) -> Result<Listing> {
    fn visit(dir: &Dir, base: &str, listing: &mut Listing) -> Result<()> {
        for entry in dir.entries()? {
            let name = entry?.file_name().into_string().map_err(|_| invalid())?;
            if excluded(&name) {
                listing.skipped += 1;
                continue;
            }
            if listing.folders.len() + listing.files.len() >= 60_000 {
                return Err(invalid());
            }
            let path = if base.is_empty() { name.clone() } else { format!("{base}/{name}") };
            check(&path)?;
            let meta = dir.symlink_metadata(&name)?;
            if meta.is_dir() {
                visit(&child(dir, &name, false)?, &path, listing)?;
                listing.folders.push(path);
            } else {
                listing.files.push(item(dir, &name, &path)?);
            }
        }
        Ok(())
    }
    let mut listing = Listing::default();
    visit(root, "", &mut listing)?;
    Ok(listing)
}

fn same(dir: &Dir, name: &str, expected: &str) -> Result<Vec<u8>> {
    let (bytes, _) = read_at(dir, name)?;
    if digest(&bytes) != expected {
        return Err(stale());
    }
    Ok(bytes)
}

pub fn read(root: &Dir, path: &str, expected: &str) -> Result<Vec<u8>> {
    let (dir, name) = parent(root, path, false)?;
    same(&dir, name, expected)
}

fn stage(dir: &Dir, name: &str, bytes: &[u8]) -> Result<()> {
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    let mut file = dir.open_with(name, &options)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    same(dir, name, &digest(bytes))?;
    Ok(())
}

fn preserve(root: &Dir, path: &str, bytes: &[u8]) -> Result<()> {
    let internal = child(root, ".vault", true)?;
    let recovery = child(&internal, "recovery", true)?;
    let key = nonce();
    recovery.create_dir(&key)?;
    let backup = child(&recovery, &key, false)?;
    let (dir, name) = parent(&backup, path, true)?;
    stage(&dir, name, bytes)
}

// The recovery copy survives a crash. A process outside Folio can still race
// the final comparison, so the shared sync planner requires human review.
pub fn write(root: &Dir, path: &str, data: &[u8], prior: Option<&str>) -> Result<Item> {
    if data.len() as u64 > LIMIT {
        return Err(size_error());
    }
    let (dir, name) = parent(root, path, prior.is_none())?;
    if let Some(hash) = prior {
        preserve(root, path, &same(&dir, name, hash)?)?;
    }
    let pending = format!(".folio-{}.tmp", nonce());
    stage(&dir, &pending, data)?;
    if let Some(hash) = prior {
        same(&dir, name, hash)?;
        dir.rename(&pending, &dir, name)?;
    } else {
        // Publish a complete file only if the destination is still free.
        // A volume without hard links returns an explicit error.
        if let Err(e) = dir.hard_link(&pending, &dir, name) {
            dir.remove_file(&pending)?;
            return Err(e);
        }
        dir.remove_file(&pending)?;
    }
    let saved = item(&dir, name, path)?;
    if saved.hash != digest(data) {
        return Err(stale());
    }
    Ok(saved)
}

pub fn trash(root: &Dir, path: &str, expected: &str) -> Result<()> {
    let (dir, name) = parent(root, path, false)?;
    preserve(root, path, &same(&dir, name, expected)?)?;
    same(&dir, name, expected)?;
    dir.remove_file(name)
}

pub fn relocate(root: &Dir, path: &str, destination: &str, expected: &str) -> Result<Item> {
    if path.to_lowercase() == destination.to_lowercase() {
        return Err(invalid());
    }
    let saved = write(root, destination, &read(root, path, expected)?, None)?;
    trash(root, path, expected)?;
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use cap_std::ambient_authority;

    #[test]
    fn refuses_collisions_preserves_versions_and_fails_closed() -> Result<()> {
        let temp = std::env::temp_dir().join(format!("folio-test-{}", nonce()));
        std::fs::create_dir(&temp)?;
        let root = Dir::open_ambient_dir(&temp, ambient_authority())?;
        let v1 = write(&root, "Ideas/One.md", b"first", None)?;
        assert!(write(&root, &v1.path, b"second", None).is_err());
        assert!(write(&root, &v1.path, b"second", Some("stale")).is_err());
        assert_eq!(read(&root, &v1.path, &v1.hash)?, b"first");
        let v2 = write(&root, &v1.path, b"second", Some(&v1.hash))?;
        let v3 = relocate(&root, &v2.path, "Elsewhere/Two.md", &v2.hash)?;
        assert_eq!(scan(&root)?.files.len(), 1);
        trash(&root, &v3.path, &v3.hash)?;
        assert!(scan(&root)?.files.is_empty());
        assert_eq!(root.read_dir(".vault/recovery")?.count(), 3);
        assert!(read(&root, "../other.md", &v1.hash).is_err());
        root.write("file.md", b"ok")?;
        root.hard_link("file.md", &root, "alias.md")?;
        assert!(scan(&root).is_err());
        drop(root);
        std::fs::remove_dir_all(&temp)
    }
}
