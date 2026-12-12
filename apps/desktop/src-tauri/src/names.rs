use std::io::{self, ErrorKind, Result};
use unicode_normalization::UnicodeNormalization;

pub fn invalid() -> io::Error {
    io::Error::new(ErrorKind::InvalidInput, "Unsupported or reserved path")
}

pub fn excluded(name: &str) -> bool {
    let key = name.to_ascii_lowercase();
    matches!(
        key.as_str(),
        ".git" | ".obsidian" | ".vault" | ".trash" | ".folio" | ".ds_store" | "node_modules"
    ) || key.starts_with(".folio-")
}

fn device(name: &str) -> bool {
    let head = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_lowercase();
    if matches!(
        head.as_str(),
        "aux" | "con" | "nul" | "prn" | "conout$" | "conin$" | "clock$"
    ) {
        return true;
    }
    head.strip_prefix("com")
        .or_else(|| head.strip_prefix("lpt"))
        .is_some_and(|end| end.chars().count() == 1 && "0123456789¹²³".contains(end))
}

pub fn check(path: &str) -> Result<()> {
    if path.encode_utf16().count() > 1024
        || path.split('/').count() > 64
        || !path.nfc().eq(path.chars())
    {
        return Err(invalid());
    }
    for name in path.split('/') {
        if name.is_empty()
            || name.len() > 240
            || name.trim() != name
            || name.ends_with('.')
            || excluded(name)
            || device(name)
            || name.chars().any(|c| {
                c.is_control()
                    || r#"<>:"\|?*"#.contains(c)
                    || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            return Err(invalid());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn relative_portable_names_only() {
        for bad in [
            "",
            "//net",
            "/foo",
            "a/../x",
            "a//x",
            "a/./b",
            r"..\bad",
            "x\u{0000}",
            "C:/dir",
            "x/.vault/state",
            "foo:bar",
            "AUX.md",
            "com¹.txt",
            ".GIT",
            "x. ",
            "a/.obsidian/config.js",
        ] {
            assert!(check(bad).is_err(), "accepted {bad}");
        }
        assert!(check("Ideas/Field work 旅.md").is_ok());
    }
}
