//! Native part of the Android version: in-app update, and keeping the page clear of the system bars (ScreenInsets.kt).
//! The commands live in Kotlin (android/), the UI calls them
//! directly as `plugin:apk-update|can_install`, `|allow_install` and `|install`.
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("apk-update")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ezauto.apkupdate", "ApkUpdatePlugin")?;
            Ok(())
        })
        .build()
}
