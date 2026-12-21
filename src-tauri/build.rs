fn main() {
    // Same build-time API URL the Electron main process gets from .env via electron-vite.
    println!("cargo:rerun-if-changed=../.env");
    if let Ok(env) = std::fs::read_to_string("../.env") {
        for line in env.lines() {
            if let Some(url) = line.strip_prefix("MAIN_VITE_API_URL=") {
                println!("cargo:rustc-env=CHIMAERA_API_URL={}", url.trim());
            }
            // Desktop OAuth client for Drive save backups; Google treats its secret as public.
            if let Some(id) = line.strip_prefix("MAIN_VITE_GOOGLE_CLIENT_ID=") {
                println!("cargo:rustc-env=CHIMAERA_GOOGLE_CLIENT_ID={}", id.trim());
            }
            if let Some(secret) = line.strip_prefix("MAIN_VITE_GOOGLE_CLIENT_SECRET=") {
                println!("cargo:rustc-env=CHIMAERA_GOOGLE_CLIENT_SECRET={}", secret.trim());
            }
        }
    }
    // No libtorrent build for phones; torrent/ffi.rs stubs the bridge there.
    if !matches!(std::env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("android" | "ios")) {
        link_torrent_bridge();
    }
    native_strings();
    tauri_build::build()
}

/// The renderer strings Rust shows itself (toasts, local notifications, backup labels),
/// per language, into OUT_DIR/strings.json for src/i18n.rs.
fn native_strings() {
    use serde_json::{Map, Value};
    // (namespace, keys); None takes the whole namespace.
    const WANTED: &[(&str, Option<&[&str]>)] =
        &[("notifications", None), ("system_tray", None), ("achievement", None), ("game_details", Some(&["backup_from", "automatic_backup_from"]))];
    println!("cargo:rerun-if-changed=../src/locales");
    let mut all = Map::new();
    for entry in std::fs::read_dir("../src/locales").expect("src/locales").flatten() {
        let file = entry.path().join("translation.json");
        let Ok(text) = std::fs::read_to_string(&file) else { continue };
        println!("cargo:rerun-if-changed={}", file.display());
        let full: Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", file.display()));
        let mut picked = Map::new();
        for (ns, keys) in WANTED {
            let Some(Value::Object(strings)) = full.get(*ns) else { continue };
            let strings = match keys {
                None => strings.clone(),
                Some(keys) => strings.iter().filter(|(k, _)| keys.iter().any(|w| k.as_str() == *w || k.starts_with(&format!("{w}_")))).map(|(k, v)| (k.clone(), v.clone())).collect(),
            };
            picked.insert(ns.to_string(), Value::Object(strings));
        }
        all.insert(entry.file_name().to_string_lossy().into_owned(), Value::Object(picked));
    }
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("strings.json");
    std::fs::write(out, Value::Object(all).to_string()).expect("write strings.json");
}

/// Links the prebuilt libtorrent bridge (native/torrent-bridge) and puts the shared
/// library next to the dev and test binaries. HYDRA_TORRENT_LIB_DIR overrides the folder.
fn link_torrent_bridge() {
    use std::path::PathBuf;
    println!("cargo:rerun-if-env-changed=HYDRA_TORRENT_LIB_DIR");
    let windows = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let prebuilt = PathBuf::from(if windows { "../native/torrent-bridge/prebuilt/x64-windows-static" } else { "../native/torrent-bridge/prebuilt/x64-linux" });
    let lib_dir = std::env::var("HYDRA_TORRENT_LIB_DIR").map(PathBuf::from).unwrap_or_else(|_| prebuilt.join("lib"));
    println!("cargo:rustc-link-search=native={}", lib_dir.display());
    let shared = if windows { prebuilt.join("bin/hydra_torrent_bridge.dll") } else { lib_dir.join("libhydra_torrent_bridge.so") };
    if !windows {
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN");
        // Linux packages install the binary in usr/bin and the bundled library in usr/lib/<productName>.
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN/../lib/Chimaera");
    }
    println!("cargo:rerun-if-changed={}", shared.display());
    // OUT_DIR is target/<profile>/build/<pkg>/out.
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let profile = out.ancestors().nth(3).unwrap();
    for dir in [profile.to_path_buf(), profile.join("deps")] {
        let _ = std::fs::create_dir_all(&dir);
        // Swap it in by rename: writing over the file corrupts it inside a running app, which then crashes.
        let target = dir.join(shared.file_name().unwrap());
        let fresh = target.with_extension("new");
        if let Err(e) = std::fs::copy(&shared, &fresh).and_then(|_| std::fs::rename(&fresh, &target)) {
            println!("cargo:warning=Could not copy {}: {e}", shared.display());
        }
    }
}
