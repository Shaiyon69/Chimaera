// The commands live in android/ (Kotlin); on mobile, JS invokes reach them directly.
const COMMANDS: &[&str] = &["start", "stop"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
