//! Makes Chimaera the system handler for `nxm://` links, so "Mod Manager Download" on
//! nexusmods.com in any browser installs through Chimaera. The link reaches the running app
//! through single-instance (`shortcuts::handle_second_instance`).

/// The first command-line argument that is a Nexus link.
pub fn link_arg(args: &[String]) -> Option<&str> {
    args.iter().map(String::as_str).find(|a| a.starts_with("nxm://"))
}

fn exe() -> Result<String, String> {
    crate::shortcuts::launcher_exe(std::env::var("APPIMAGE").ok()).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
const DESKTOP_FILE: &str = "chimaera-nxm.desktop";

#[cfg_attr(windows, allow(dead_code))]
/// The hidden desktop entry that claims the scheme. `%u` is the link. Inside the quoted argument
/// `\ " ` $` take a backslash, then every backslash doubles for the string level; `%` doubles.
fn desktop_entry(exe: &str) -> String {
    let quoted: String = exe.chars().flat_map(|c| if "\\\"`$".contains(c) { vec!['\\', c] } else { vec![c] }).collect();
    let exe = quoted.replace('\\', "\\\\").replace('%', "%%");
    format!("[Desktop Entry]\nType=Application\nName=Chimaera (Nexus links)\nExec=\"{exe}\" %u\nTerminal=false\nNoDisplay=true\nMimeType=x-scheme-handler/nxm;\n")
}

#[cfg(not(windows))]
fn xdg_mime(args: &[&str]) -> Result<String, String> {
    let mut command = std::process::Command::new("xdg-mime");
    crate::proton::use_host_env(&mut command);
    let out = command.args(args).output().map_err(|e| format!("xdg-mime: {e}"))?;
    if !out.status.success() {
        return Err(format!("xdg-mime failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(not(windows))]
fn applications_dir() -> Result<std::path::PathBuf, String> {
    let data = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()).map(std::path::PathBuf::from);
    let data = data.or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".local/share"))).ok_or("no home folder")?;
    Ok(data.join("applications"))
}

/// True when `nxm://` links open Chimaera (this build: the entry must name the current exe).
#[cfg(not(windows))]
pub fn is_registered() -> bool {
    let current = applications_dir().ok().and_then(|d| std::fs::read_to_string(d.join(DESKTOP_FILE)).ok());
    let ours = exe().ok().map(|e| desktop_entry(&e));
    current.is_some() && current == ours && xdg_mime(&["query", "default", "x-scheme-handler/nxm"]).is_ok_and(|d| d == DESKTOP_FILE)
}

#[cfg(not(windows))]
pub fn register() -> Result<(), String> {
    let dir = applications_dir()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(DESKTOP_FILE), desktop_entry(&exe()?)).map_err(|e| e.to_string())?;
    // Refreshes the mime cache some desktops read; missing on some systems, so best effort.
    let mut update = std::process::Command::new("update-desktop-database");
    let _ = crate::proton::use_host_env(&mut update).arg(&dir).output();
    xdg_mime(&["default", DESKTOP_FILE, "x-scheme-handler/nxm"]).map(|_| ())
}

#[cfg(windows)]
const CLASS_KEY: &str = r"Software\Classes\nxm";

#[cfg(windows)]
fn command_line() -> Result<String, String> {
    Ok(format!("\"{}\" \"%1\"", exe()?))
}

#[cfg(windows)]
pub fn is_registered() -> bool {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let current = RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"{CLASS_KEY}\shell\open\command")).and_then(|k| k.get_value::<String, _>(""));
    current.ok().zip(command_line().ok()).is_some_and(|(a, b)| a == b)
}

#[cfg(windows)]
pub fn register() -> Result<(), String> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (class, _) = hkcu.create_subkey(CLASS_KEY).map_err(|e| e.to_string())?;
    class.set_value("", &"URL:NXM Protocol").map_err(|e| e.to_string())?;
    class.set_value("URL Protocol", &"").map_err(|e| e.to_string())?;
    let (command, _) = class.create_subkey(r"shell\open\command").map_err(|e| e.to_string())?;
    command.set_value("", &command_line()?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_link_argument() {
        let args = ["/opt/chimaera".to_string(), "nxm://cyberpunk2077/mods/1/files/2?key=a&expires=3".to_string()];
        assert_eq!(link_arg(&args), Some(args[1].as_str()));
        assert_eq!(link_arg(&["chimaera://run?shop=steam".to_string()]), None);
    }

    #[test]
    fn desktop_entry_quotes_the_exe() {
        let entry = desktop_entry("/home/u/My Apps/100%/Chimaera.AppImage");
        assert!(entry.contains("Exec=\"/home/u/My Apps/100%%/Chimaera.AppImage\" %u\n"));
        assert!(entry.contains("MimeType=x-scheme-handler/nxm;\n"));
        assert!(desktop_entry("/a/$b\"c").contains(r#"Exec="/a/\\$b\\"c" %u"#));
    }
}
