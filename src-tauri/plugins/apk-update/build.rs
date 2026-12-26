const COMMANDS: &[&str] = &["can_install", "allow_install", "install"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
