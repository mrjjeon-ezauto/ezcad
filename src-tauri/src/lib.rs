use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
#[cfg(desktop)]
use tauri::Emitter;
#[cfg(target_os = "macos")]
use tauri::Manager;

/// Set once the UI has asked about unsaved drawings; until then closing the window or quitting is held back.
static QUIT_OK: AtomicBool = AtomicBool::new(false);

/// Called by the UI after every unsaved drawing was saved or discarded.
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    QUIT_OK.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// macOS: the stock "Quit" item ends the app at once, so use our own item that asks the UI first.
/// No "Close Window" item either: Cmd+W belongs to the drawing tabs (CLOSE).
#[cfg(target_os = "macos")]
fn mac_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as P, Submenu};
    let quit = MenuItem::with_id(app, "ezcad-quit", "EZCAD 종료", true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(app, "EZCAD", true, &[
        &P::about(app, None, None)?, &P::separator(app)?, &P::services(app, None)?, &P::separator(app)?,
        &P::hide(app, None)?, &P::hide_others(app, None)?, &P::show_all(app, None)?, &P::separator(app)?, &quit,
    ])?;
    let edit = Submenu::with_items(app, "Edit", true, &[
        &P::undo(app, None)?, &P::redo(app, None)?, &P::separator(app)?,
        &P::cut(app, None)?, &P::copy(app, None)?, &P::paste(app, None)?, &P::select_all(app, None)?,
    ])?;
    let view = Submenu::with_items(app, "View", true, &[&P::fullscreen(app, None)?])?;
    let window = Submenu::with_items(app, "Window", true, &[&P::minimize(app, None)?, &P::maximize(app, None)?])?;
    Menu::with_items(app, &[&app_menu, &edit, &view, &window])
}

/// Files passed on the command line or via macOS "Open With" before the UI was ready.
struct PendingFiles(Mutex<Vec<String>>);

fn is_drawing(p: &str) -> bool {
    let l = p.to_lowercase();
    l.ends_with(".dwg") || l.ends_with(".dxf")
}

#[tauri::command]
fn take_pending_files(state: tauri::State<PendingFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("{}: {}", path, e))
}

#[cfg(target_os = "linux")]
fn is_executable(p: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// Locate the ODA File Converter executable (custom path first, then the usual install locations).
fn locate_oda(custom: Option<String>) -> Option<PathBuf> {
    if let Some(c) = custom.filter(|c| !c.trim().is_empty()) {
        let p = PathBuf::from(c.trim());
        if p.is_file() {
            return Some(p);
        }
        // allow pointing at the .app bundle on macOS
        let inner = p.join("Contents/MacOS/ODAFileConverter");
        if inner.is_file() {
            return Some(inner);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let p = PathBuf::from("/Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter");
        if p.is_file() {
            return Some(p);
        }
        if let Ok(home) = std::env::var("HOME") {
            let p = PathBuf::from(home).join("Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter");
            if p.is_file() {
                return Some(p);
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        for root in ["C:\\Program Files\\ODA", "C:\\Program Files (x86)\\ODA"] {
            if let Ok(rd) = std::fs::read_dir(root) {
                let mut dirs: Vec<PathBuf> = rd.filter_map(|e| e.ok().map(|e| e.path())).collect();
                dirs.sort();
                dirs.reverse(); // newest version first
                for d in dirs {
                    let exe = d.join("ODAFileConverter.exe");
                    if exe.is_file() {
                        return Some(exe);
                    }
                }
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        for p in ["/usr/bin/ODAFileConverter", "/usr/local/bin/ODAFileConverter"] {
            if std::path::Path::new(p).is_file() {
                return Some(PathBuf::from(p));
            }
        }
        // the .deb may keep the program in a versioned folder; the AppImage lies wherever the user put it
        let home = std::env::var("HOME").map(PathBuf::from).unwrap_or_default();
        let mut found: Vec<PathBuf> = vec![];
        for dir in [PathBuf::from("/usr/bin"), PathBuf::from("/opt"), home.join("Applications"), home.join(".local/bin")] {
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for p in rd.filter_map(|e| e.ok().map(|e| e.path())) {
                if !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("ODAFileConverter")) {
                    continue;
                }
                let inner = p.join("ODAFileConverter");
                found.push(if inner.is_file() { inner } else { p });
            }
        }
        found.retain(|p| is_executable(p));
        found.sort(); // newest version last
        if let Some(p) = found.pop() {
            return Some(p);
        }
    }
    None
}

#[tauri::command]
fn find_oda_converter(custom: Option<String>) -> Option<String> {
    locate_oda(custom).map(|p| p.to_string_lossy().into_owned())
}

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Convert DXF text to a DWG file using the ODA File Converter.
#[tauri::command]
fn dxf_to_dwg(dxf: String, out_path: String, version: String, oda_path: Option<String>) -> Result<(), String> {
    let oda = locate_oda(oda_path).ok_or("ODA File Converter를 찾을 수 없습니다.")?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let work = std::env::temp_dir().join(format!("ezcad-{}", stamp));
    let in_dir = work.join("in");
    let out_dir = work.join("out");
    std::fs::create_dir_all(&in_dir).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
    std::fs::write(in_dir.join("drawing.dxf"), dxf).map_err(|e| e.to_string())?;
    let ver = match version.as_str() {
        "ACAD2018" | "ACAD2013" | "ACAD2010" | "ACAD2007" | "ACAD2004" | "ACAD2000" => version.clone(),
        _ => "ACAD2018".to_string(),
    };
    let status = hidden(
        Command::new(&oda)
            .arg(&in_dir)
            .arg(&out_dir)
            .arg(&ver)
            .arg("DWG")
            .arg("0")
            .arg("1")
            .arg("*.DXF"),
    )
    .status()
    .map_err(|e| format!("ODA File Converter 실행 실패: {}", e))?;
    let produced = out_dir.join("drawing.dwg");
    if !produced.is_file() {
        let _ = std::fs::remove_dir_all(&work);
        return Err(format!("DWG 변환에 실패했습니다 (종료 코드 {:?}).", status.code()));
    }
    std::fs::copy(&produced, &out_path).map_err(|e| format!("{}: {}", out_path, e))?;
    let _ = std::fs::remove_dir_all(&work);
    Ok(())
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("invalid url".into());
    }
    #[cfg(target_os = "macos")]
    let r = Command::new("open").arg(&url).spawn();
    #[cfg(target_os = "windows")]
    let r = hidden(Command::new("cmd").args(["/C", "start", "", &url])).spawn();
    #[cfg(target_os = "linux")]
    let r = Command::new("xdg-open").arg(&url).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let r: std::io::Result<()> = Err(std::io::Error::other("not supported on this platform"));
    r.map(|_| ()).map_err(|e| e.to_string())
}

/// State of Windows' Smart App Control: 0 off, 1 on (blocks unsigned programs), 2 evaluation.
/// None when it does not exist (older Windows, other systems). Read only.
#[tauri::command]
fn smart_app_control() -> Option<u32> {
    #[cfg(target_os = "windows")]
    {
        let out = hidden(Command::new("reg").args([
            "query", r"HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy", "/v", "VerifiedAndReputablePolicyState",
        ]))
        .output()
        .ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let hex = text.split_whitespace().find_map(|w| w.strip_prefix("0x"))?;
        return u32::from_str_radix(hex, 16).ok();
    }
    #[allow(unreachable_code)]
    None
}

/// Open Windows Security at "App & browser control", where the user can change Smart App Control.
#[tauri::command]
fn open_app_control_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        return hidden(Command::new("cmd").args(["/C", "start", "", "windowsdefender://appbrowser"]))
            .spawn().map(|_| ()).map_err(|e| e.to_string());
    }
    #[allow(unreachable_code)]
    Err("Windows에서만 쓸 수 있습니다.".into())
}

/// Open a file with the system's default application (e.g. a PDF in Preview / Edge for printing).
#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).is_file() {
        return Err(format!("{} 파일이 없습니다.", path));
    }
    #[cfg(target_os = "macos")]
    let r = Command::new("open").arg(&path).spawn();
    #[cfg(target_os = "windows")]
    let r = hidden(Command::new("cmd").args(["/C", "start", "", &path])).spawn();
    #[cfg(target_os = "linux")]
    let r = Command::new("xdg-open").arg(&path).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let r: std::io::Result<()> = Err(std::io::Error::other("not supported on this platform"));
    r.map(|_| ()).map_err(|e| e.to_string())
}


#[derive(serde::Serialize)]
struct PrinterInfo {
    name: String,
    default: bool,
}

/// Installed system printers (CUPS on macOS/Linux, Windows printers via PowerShell).
#[tauri::command]
fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let def = Command::new("lpstat").arg("-d").output().ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
        let def = def.rsplit(':').next().unwrap_or("").trim().to_string();
        // lpstat -e lists destination names one per line (also works when the language is not English)
        let out = Command::new("lpstat").arg("-e").output().map_err(|e| format!("lpstat: {}", e))?;
        let mut v: Vec<PrinterInfo> = String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .map(|name| PrinterInfo { default: name == def, name })
            .collect();
        if v.is_empty() {
            let out = Command::new("lpstat").arg("-p").output().map_err(|e| format!("lpstat: {}", e))?;
            for l in String::from_utf8_lossy(&out.stdout).lines() {
                let mut w = l.split_whitespace();
                if w.next() == Some("printer") {
                    if let Some(n) = w.next() {
                        v.push(PrinterInfo { default: n == def, name: n.to_string() });
                    }
                }
            }
        }
        return Ok(v);
    }
    #[cfg(target_os = "windows")]
    {
        let out = hidden(Command::new("powershell").args([
            "-NoProfile", "-NonInteractive", "-Command",
            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Printer | ForEach-Object { ($(if ($_.Default) {'*'} else {' '})) + $_.Name }",
        ]))
        .output()
        .map_err(|e| format!("powershell: {}", e))?;
        let v = String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter(|l| l.len() > 1)
            .map(|l| PrinterInfo { default: l.starts_with('*'), name: l[1..].trim().to_string() })
            .collect();
        return Ok(v);
    }
    #[allow(unreachable_code)]
    Ok(vec![])
}

/// Send a PDF to a printer. macOS/Linux: CUPS `lp`; Windows: the PDF viewer's "PrintTo" verb.
#[tauri::command]
fn print_pdf(path: String, printer: String, copies: u32, media: String) -> Result<String, String> {
    if !std::path::Path::new(&path).is_file() {
        return Err(format!("{} 파일이 없습니다.", path));
    }
    let copies = copies.clamp(1, 99).to_string();
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let mut c = Command::new("lp");
        if !printer.is_empty() {
            c.args(["-d", &printer]);
        }
        c.args(["-n", &copies]);
        if !media.is_empty() {
            c.args(["-o", &format!("media={}", media)]);
        }
        c.args(["-o", "fit-to-page", &path]);
        let out = c.output().map_err(|e| format!("lp: {}", e))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let _ = &media;
        let esc = |s: &str| s.replace('\'', "''");
        let script = format!(
            "$ErrorActionPreference='Stop'; for($i=0;$i -lt {}; $i++) {{ Start-Process -FilePath '{}' -Verb PrintTo -ArgumentList '\"{}\"' -WindowStyle Hidden }}",
            copies, esc(&path), esc(&printer)
        );
        let out = hidden(Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]))
            .output()
            .map_err(|e| format!("powershell: {}", e))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(String::new());
    }
    #[allow(unreachable_code)]
    Err("이 기기에서는 바로 인쇄를 지원하지 않습니다.".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // WebKitGTK shows a blank window with NVIDIA's own driver unless this renderer is off.
    #[cfg(target_os = "linux")]
    if std::path::Path::new("/proc/driver/nvidia/version").exists() && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    let initial: Vec<String> = std::env::args().skip(1).filter(|a| is_drawing(a)).collect();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_apk_update::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|app| mac_menu(app))
        .on_menu_event(|app, ev| {
            if ev.id().as_ref() == "ezcad-quit" {
                let _ = app.emit("quit-requested", ());
            }
        });
    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        // window close button / Alt+F4: let the UI ask about unsaved drawings first
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if !QUIT_OK.load(Ordering::SeqCst) {
                api.prevent_close();
                let _ = window.emit("quit-requested", ());
            }
        }
    });
    let app = builder
        .manage(PendingFiles(Mutex::new(initial)))
        .invoke_handler(tauri::generate_handler![
            take_pending_files,
            write_text_file,
            find_oda_converter,
            dxf_to_dwg,
            open_url,
            open_path,
            smart_app_control,
            open_app_control_settings,
            list_printers,
            print_pdf,
            quit_app
        ])
        .build(tauri::generate_context!())
        .expect("error while building EZCAD");

    app.run(|_handle, _event| {
        // a quit that did not come from our own code (e.g. the Dock's Quit, logout): ask the UI first.
        // Restarts after an update carry an exit code and pass through.
        #[cfg(desktop)]
        if let tauri::RunEvent::ExitRequested { code: None, api, .. } = &_event {
            if !QUIT_OK.load(Ordering::SeqCst) {
                api.prevent_exit();
                let _ = _handle.emit("quit-requested", ());
            }
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = &_event {
            let files: Vec<String> = urls
                .iter()
                .filter_map(|u| u.to_file_path().ok())
                .map(|p| p.to_string_lossy().into_owned())
                .filter(|p| is_drawing(p))
                .collect();
            if !files.is_empty() {
                if let Some(state) = _handle.try_state::<PendingFiles>() {
                    state.0.lock().unwrap().extend(files.clone());
                }
                let _ = _handle.emit("open-files", files);
            }
        }
    });
}

