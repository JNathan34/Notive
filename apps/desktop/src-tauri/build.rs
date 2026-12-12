use std::{env, fs, path::PathBuf, process::Command};

// MinGW-w64 14 adds its own .rsrc before Tauri's application manifest. When
// both are present Windows misses Common Controls v6 and fails before main.
// Remove only this optional fallback for this binary, never modify the SDK.
fn use_application_manifest() {
    if env::var("TARGET").as_deref() != Ok("x86_64-pc-windows-gnu") {
        return;
    }
    let linker = env::var_os("RUSTC_LINKER").unwrap_or_else(|| "x86_64-w64-mingw32-gcc".into());
    let Ok(output) = Command::new(linker).arg("-dumpspecs").output() else {
        return;
    };
    let specs = String::from_utf8_lossy(&output.stdout);
    let Some((_, end)) = specs.split_once("*endfile:") else {
        return;
    };
    const DEFAULT: &str = "%{!shared:%:if-exists(default-manifest.o%s)}";
    let Some(line) = end
        .trim_start()
        .lines()
        .next()
        .filter(|line| line.contains(DEFAULT))
    else {
        return;
    };
    let spec_file = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("app.specs");
    fs::write(
        &spec_file,
        format!("*endfile:\n{}\n\n", line.replace(DEFAULT, "")),
    )
    .expect("write application linker settings");
    println!("cargo:rustc-link-arg=-specs={}", spec_file.display());
}

fn main() {
    let windows =
        tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows.manifest"));
    let attributes = tauri_build::Attributes::new().windows_attributes(windows);
    tauri_build::try_build(attributes).expect("build desktop resources");
    use_application_manifest();
}
