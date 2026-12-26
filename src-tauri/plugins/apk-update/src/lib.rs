//! In-app update for the Android version. The commands live in Kotlin (android/), the UI calls them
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
