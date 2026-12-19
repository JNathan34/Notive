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
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!(
        "{}-{}-{}",
        time,
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    )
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
pub(crate) fn single_link(file: &std::fs::File) -> Result<bool> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };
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

fn reject_link(meta: &cap_std::fs::Metadata) -> Result<()> {
    if meta.is_symlink() {
        return Err(invalid());
    }
    #[cfg(windows)]
    {
        use cap_std::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        // Junctions and provider placeholders are not always reported as
        // symlinks. Never follow one outside the selected ordinary folder.
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(invalid());
        }
    }
    Ok(())
}

// On NTFS, a short alias can name a different long entry. In particular,
// VAULT~1 must not provide a second way into the hidden recovery directory.
fn reject_alias(dir: &Dir, name: &str) -> Result<()> {
    if cfg!(windows) && name.contains('~') {
        for entry in dir.entries()? {
            if entry?.file_name() == name {
                return Ok(());
            }
        }
        return Err(invalid());
    }
    Ok(())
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
    reject_link(&meta)?;
    reject_alias(parent, name)?;
    if !meta.is_dir() {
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
    reject_link(&meta)?;
    reject_alias(dir, name)?;
    if !meta.is_file() {
        return Err(invalid());
    }
    let file = dir.open(name)?.into_std();
    let before = file.metadata()?;
    if !before.is_file() {
        return Err(invalid());
    }
    if !single_link(&file)? {
        return Err(io::Error::new(ErrorKind::InvalidData, "linked"));
    }
    if before.len() > LIMIT {
        return Err(size_error());
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    (&file).take(LIMIT + 1).read_to_end(&mut bytes)?;
    let after = file.metadata()?;
    if !single_link(&file)?
        || after.len() != before.len()
        || before.len() != bytes.len() as u64
        || after.modified()? != before.modified()?
    {
        return Err(stale());
    }
    let modified = after
        .modified()?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    Ok((bytes, modified as u64))
}

fn item(dir: &Dir, name: &str, path: &str) -> Result<Item> {
    let (bytes, modified) = read_at(dir, name)?;
    Ok(Item {
        path: path.to_owned(),
        hash: digest(&bytes),
        size: bytes.len() as u64,
        modified,
    })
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
            let path = if base.is_empty() {
                name.clone()
            } else {
                format!("{base}/{name}")
            };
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

fn editable(dir: &Dir, name: &str, expected: &str) -> Result<Vec<u8>> {
    let data = same(dir, name, expected)?;
    // On some filesystems directory rights allow replacing a read-only file.
    // Honour the user's read-only setting even when the OS would allow it.
    if dir.symlink_metadata(name)?.permissions().readonly() {
        return Err(ErrorKind::PermissionDenied.into());
    }
    Ok(data)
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

// The recovery copy survives a crash. A process outside Notive can still race
// the final comparison, so the shared sync planner requires human review.
pub fn write(root: &Dir, path: &str, data: &[u8], prior: Option<&str>) -> Result<Item> {
    if data.len() as u64 > LIMIT {
        return Err(size_error());
    }
    let (dir, name) = parent(root, path, prior.is_none())?;
    if let Some(hash) = prior {
        preserve(root, path, &editable(&dir, name, hash)?)?;
    }
    let pending = format!(".folio-{}.tmp", nonce());
    stage(&dir, &pending, data)?;
    #[cfg(test)]
    tests::checkpoint("staged");
    if let Some(hash) = prior {
        editable(&dir, name, hash)?;
        dir.rename(&pending, &dir, name)?;
    } else {
        // Publish a complete file only if the destination is still free.
        // A volume without hard links returns an explicit error.
        if let Err(e) = dir.hard_link(&pending, &dir, name) {
            dir.remove_file(&pending)?;
            return Err(e);
        }
        #[cfg(test)]
        tests::checkpoint("linked");
        dir.remove_file(&pending)?;
    }
    #[cfg(test)]
    tests::checkpoint("published");
    let saved = item(&dir, name, path)?;
    if saved.hash != digest(data) {
        return Err(stale());
    }
    Ok(saved)
}

pub fn trash(root: &Dir, path: &str, expected: &str) -> Result<()> {
    let (dir, name) = parent(root, path, false)?;
    preserve(root, path, &editable(&dir, name, expected)?)?;
    editable(&dir, name, expected)?;
    dir.remove_file(name)
}

pub fn relocate(root: &Dir, path: &str, destination: &str, expected: &str) -> Result<Item> {
    if path.to_lowercase() == destination.to_lowercase() {
        return Err(invalid());
    }
    let (dir, name) = parent(root, path, false)?;
    let saved = write(root, destination, &editable(&dir, name, expected)?, None)?;
    trash(root, path, expected)?;
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use cap_std::ambient_authority;

    thread_local! {
        static STOP: std::cell::Cell<Option<&'static str>> = const {std::cell::Cell::new(None)};
    }

    pub(super) fn checkpoint(stage: &str) {
        if STOP.get() == Some(stage) {
            // Intentionally leave the child's open handles and temporary files.
            // A new process must be able to recover the exact bytes.
            std::process::exit(71);
        }
    }

    #[test]
    fn restart_after_abrupt_exit() -> Result<()> {
        use std::process::Command;
        const CHILD: &str = "FOLIO_TEST_DESKTOP_INTERRUPTION";
        const OLD: &[u8] = b"---\r\nunknown: [yes, no]\r\n---\r\nkeep\r\n";
        const NEW: &[u8] = b"\xef\xbb\xbf# New\r\n";
        const PATH: &str = "Écriture 旅.md";
        let stages = ["staged", "linked", "published"];
        if let Ok(specimen) = std::env::var(CHILD) {
            let (stage, suffix) = specimen.split_once(':').unwrap();
            let stage = stages.into_iter().find(|&s| s == stage).unwrap();
            assert!(suffix.bytes().all(|b| b.is_ascii_digit() || b == b'-'));
            let temp = std::env::temp_dir().join(format!("folio-crash-{suffix}"));
            std::fs::create_dir(&temp)?;
            let root = Dir::open_ambient_dir(&temp, ambient_authority())?;
            let prior = if stage == "linked" {
                None
            } else {
                Some(write(&root, PATH, OLD, None)?.hash)
            };
            STOP.set(Some(stage));
            write(&root, PATH, NEW, prior.as_deref())?;
            panic!("did not hit the requested interruption");
        }
        for stage in stages {
            let suffix = nonce();
            let temp = std::env::temp_dir().join(format!("folio-crash-{suffix}"));
            let status = Command::new(std::env::current_exe()?)
                .args(["--exact", "disk::tests::restart_after_abrupt_exit"])
                .env(CHILD, format!("{stage}:{suffix}"))
                .status()?;
            assert_eq!(status.code(), Some(71));
            let root = Dir::open_ambient_dir(&temp, ambient_authority())?;
            if stage == "linked" {
                // Ambiguous extra links are never cleared automatically. Simulate
                // an operator inspecting and resolving the known staged copy.
                assert!(scan(&root).is_err());
                let pending = std::fs::read_dir(&temp)?
                    .find_map(|e| {
                        let name = e.ok()?.file_name();
                        name.to_string_lossy()
                            .starts_with(".folio-")
                            .then_some(name)
                    })
                    .unwrap();
                assert_eq!(root.read(&pending)?, NEW);
                assert_eq!(root.read(PATH)?, NEW);
                root.remove_file(pending)?;
            } else {
                let recovery = root
                    .read_dir(".vault/recovery")?
                    .next()
                    .unwrap()?
                    .file_name();
                let old = temp.join(".vault/recovery").join(recovery).join(PATH);
                assert_eq!(std::fs::read(old)?, OLD);
            }
            let expected = if stage == "staged" { OLD } else { NEW };
            assert_eq!(read(&root, PATH, &digest(expected))?, expected);
            assert_eq!(scan(&root)?.files.len(), 1);
            drop(root);
            std::fs::remove_dir_all(&temp)?;
        }
        Ok(())
    }

    #[test]
    fn unicode_bytes_and_empty_attachments_survive_reopen() -> Result<()> {
        let temp = std::env::temp_dir().join(format!("folio-旅-{}", nonce()));
        std::fs::create_dir(&temp)?;
        let root = Dir::open_ambient_dir(&temp, ambient_authority())?;
        let content = "\u{feff}---\r\ncustom: [ø, 旅]\r\n---\r\nCafé #📝\r\n".as_bytes();
        let note = write(&root, "Création/旅行 📝.md", content, None)?;
        let zero = write(&root, "Images/空.bin", &[], None)?;
        let binary = [0, 255, 0, 128, 13, 10];
        let image = write(&root, "Images/写真.bin", &binary, None)?;
        drop(root);
        let root = Dir::open_ambient_dir(&temp, ambient_authority())?;
        assert_eq!(read(&root, &note.path, &note.hash)?, content);
        assert!(read(&root, &zero.path, &zero.hash)?.is_empty());
        assert_eq!(read(&root, &image.path, &image.hash)?, binary);
        assert_eq!(scan(&root)?.files.len(), 3);
        drop(root);
        std::fs::remove_dir_all(&temp)
    }

    #[cfg(windows)]
    #[test]
    fn locked_files_are_never_overwritten_or_removed() -> Result<()> {
        use std::os::windows::fs::OpenOptionsExt;
        let temp = std::env::temp_dir().join(format!("folio-lock-{}", nonce()));
        std::fs::create_dir(&temp)?;
        let root = Dir::open_ambient_dir(&temp, ambient_authority())?;
        let item = write(&root, "Locked.md", b"preserve", None)?;
        let handle = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(temp.join(&item.path))?;
        assert!(write(&root, &item.path, b"overwrite", Some(&item.hash)).is_err());
        assert!(trash(&root, &item.path, &item.hash).is_err());
        assert!(scan(&root).is_err());
        drop(handle);
        assert_eq!(read(&root, &item.path, &item.hash)?, b"preserve");
        drop(root);
        std::fs::remove_dir_all(&temp)
    }

    #[test]
    fn read_only_files_do_not_get_moved_or_replaced() -> Result<()> {
        let temp = std::env::temp_dir().join(format!("folio-protected-{}", nonce()));
        std::fs::create_dir(&temp)?;
        let root = Dir::open_ambient_dir(&temp, ambient_authority())?;
        let item = write(&root, "Keep.md", b"preserve", None)?;
        let file = temp.join(&item.path);
        let original = file.metadata()?.permissions();
        let mut readonly = original.clone();
        readonly.set_readonly(true);
        std::fs::set_permissions(&file, readonly)?;
        let blocked = write(&root, &item.path, b"overwrite", Some(&item.hash));
        assert!(blocked.is_err_and(|e| e.kind() == ErrorKind::PermissionDenied));
        assert!(relocate(&root, &item.path, "Should not exist.md", &item.hash).is_err());
        assert!(trash(&root, &item.path, &item.hash).is_err());
        assert_eq!(read(&root, &item.path, &item.hash)?, b"preserve");
        assert_eq!(scan(&root)?.files.len(), 1);
        std::fs::set_permissions(&file, original)?;
        drop(root);
        std::fs::remove_dir_all(&temp)
    }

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
