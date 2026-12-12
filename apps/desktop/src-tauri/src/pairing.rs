//! Narrow bridge for desktop pairing. Sign-in, the account choice and consent
//! happen in the system browser. There is no shell or custom URL handler.
use crate::Reply;

const INVALID: &str = "Use an exact HTTPS server address.";
const UNAVAILABLE: &str = "Secure session storage is unavailable on this computer.";

fn base64url(value: &str) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn check_origin(origin: &str) -> Reply<()> {
    let url = tauri::Url::parse(origin).map_err(|_| INVALID)?;
    if url.scheme() != "https"
        || matches!(url.host_str(), Some("tauri.localhost" | "notive.localhost"))
        || url.port() == Some(0)
        || url.origin().ascii_serialization() != origin
        || origin.len() > 300
        || !url.host_str().is_some_and(|host| {
            !host.ends_with('.')
                && host
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b))
        })
    {
        return Err(INVALID);
    }
    Ok(())
}

fn check_pairing(url: &str) -> Reply<()> {
    let (origin, code) = url.split_once("/pair/#").ok_or(INVALID)?;
    check_origin(origin)?;
    if !(32..=80).contains(&code.len()) || !base64url(code) {
        return Err("The sign-in link is invalid. Start again.");
    }
    Ok(())
}

#[tauri::command]
pub fn open_pairing(url: String) -> Reply<()> {
    check_pairing(&url)?;
    #[cfg(windows)]
    {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let address: Vec<u16> = url.encode_utf16().chain([0]).collect();
        // SAFETY: the terminated address is kept alive for the call. Only the
        // exact, checked HTTPS pairing URL reaches the registered web browser.
        let status = unsafe {
            ShellExecuteW(
                null_mut(),
                windows_sys::w!("open"),
                address.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        if status as isize > 32 {
            return Ok(());
        }
        Err("Could not start your default browser. Check the HTTPS file association.")
    }
    #[cfg(not(windows))]
    Err(UNAVAILABLE)
}

#[cfg(windows)]
mod protected {
    use super::{Reply, UNAVAILABLE, base64url};
    use keyring_core::{CredentialStore, Entry, Error};
    use std::collections::HashMap;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    // Tauri's synchronous commands keep all access on the same UI thread.
    // Entries are scoped to this Windows account and machine, never roaming.
    pub(super) fn entry(origin: &str) -> Reply<Entry> {
        let store: Arc<CredentialStore> =
            windows_native_keyring_store::Store::new().map_err(|_| UNAVAILABLE)?;
        let service = format!(
            "local.folio.workspace.{}",
            crate::disk::digest(origin.as_bytes())
        );
        Entry::new_in_store_with_modifiers(
            &store,
            &service,
            "Notive",
            &HashMap::from([("persistence", "Local")]),
        )
        .map_err(|_| UNAVAILABLE)
    }

    fn now() -> Reply<u64> {
        Ok(SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| UNAVAILABLE)?
            .as_secs())
    }

    fn remove(entry: &Entry) -> Reply<()> {
        match entry.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err(UNAVAILABLE),
        }
    }

    pub(super) fn store(origin: &str, token: Option<&str>) -> Reply<()> {
        let key = entry(origin)?;
        match token {
            Some(session) => {
                let expiry = (now()? + 12 * 60 * 60).to_be_bytes();
                let record = [&expiry[..], session.as_bytes()].concat();
                key.set_secret(&record).map_err(|_| UNAVAILABLE)
            }
            None => remove(&key),
        }
    }

    pub(super) fn load(origin: &str) -> Reply<Option<String>> {
        let key = entry(origin)?;
        let record = match key.get_secret() {
            Ok(v) if v.len() == 8 + 43 => v,
            Err(Error::NoEntry) => return Ok(None),
            _ => return Err(UNAVAILABLE),
        };
        let expiry = u64::from_be_bytes(record[..8].try_into().map_err(|_| UNAVAILABLE)?);
        if expiry <= now()? {
            remove(&key)?;
            return Ok(None);
        }
        let session = std::str::from_utf8(&record[8..]).map_err(|_| UNAVAILABLE)?;
        if !base64url(session) {
            return Err(UNAVAILABLE);
        }
        Ok(Some(session.to_owned()))
    }
}

#[tauri::command]
pub fn get_session(origin: String) -> Reply<Option<String>> {
    check_origin(&origin)?;
    #[cfg(windows)]
    return protected::load(&origin);
    #[cfg(not(windows))]
    Err(UNAVAILABLE)
}

#[tauri::command]
pub fn set_session(origin: String, token: Option<String>) -> Reply<()> {
    check_origin(&origin)?;
    if token
        .as_ref()
        .is_some_and(|s| s.len() != 43 || !base64url(s))
    {
        return Err("Invalid session. Reconnect to this server.");
    }
    #[cfg(windows)]
    return protected::store(&origin, token.as_deref());
    #[cfg(not(windows))]
    Err(UNAVAILABLE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_canonical_origins_and_pairing_fragments() {
        let code = "x0_-".repeat(10);
        for origin in [
            "https://notes.example",
            "https://notes.example:8443",
            "https://[::1]",
        ] {
            assert!(check_pairing(&format!("{origin}/pair/#{code}")).is_ok());
        }
        for bad in [
            "https://tauri.localhost",
            "https://notive.localhost",
            "http://notes.example",
            "file:///test",
            "https://host/",
            "https://USER@host",
            "https://host:443",
            "https://host:0",
            "https://host.",
            "https://host/../",
            " https://host",
            "https://host?bad",
            "https://host#bad",
            "https://host\\other",
            "https://host\n",
            "https://host%00",
            "https://127.1",
            "https://other/redirect",
        ] {
            assert!(check_pairing(&format!("{bad}/pair/#{code}")).is_err());
            assert!(get_session(bad.to_owned()).is_err());
        }
        for suffix in ["/", "/pair/#bad", "/pair/?bad#", "/pair/#", "/other/#"] {
            assert!(check_pairing(&format!("https://notes.example{suffix}")).is_err());
        }
        for bad in ["/", "\n", "?", "%30", "#", "&", "."] {
            assert!(check_pairing(&format!("https://notes.example/pair/#{code}{bad}")).is_err());
        }
        assert!(set_session("https://notes.example".into(), Some("!".repeat(43))).is_err());
        assert!(set_session("https://notes.example".into(), Some("x".repeat(44))).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn synthetic_session_isolated_expires_and_can_be_forgotten() -> Reply<()> {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let origin = format!("https://review-{unique}.invalid");
        let other = format!("{origin}:8443");
        let sample = "a".repeat(43);
        assert!(get_session(origin.clone())?.is_none());
        set_session(origin.clone(), Some(sample.clone()))?;
        assert!(get_session(origin.clone())? == Some(sample.clone()));
        assert!(get_session(other)?.is_none());
        let key = protected::entry(&origin)?;
        let attrs = key.get_attributes().map_err(|_| UNAVAILABLE)?;
        assert!(attrs["persistence"].eq_ignore_ascii_case("local"));
        key.set_secret(&[&[0; 8][..], sample.as_bytes()].concat())
            .map_err(|_| UNAVAILABLE)?;
        assert!(get_session(origin.clone())?.is_none());
        set_session(origin.clone(), Some(sample))?;
        set_session(origin.clone(), None)?;
        set_session(origin.clone(), None)?;
        assert!(get_session(origin)?.is_none());
        Ok(())
    }
}
