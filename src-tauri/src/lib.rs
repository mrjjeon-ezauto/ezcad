use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use tauri::{Emitter, Manager};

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial: Vec<String> = std::env::args().skip(1).filter(|a| is_drawing(a)).collect();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    let app = builder
        .manage(PendingFiles(Mutex::new(initial)))
        .invoke_handler(tauri::generate_handler![
            take_pending_files,
            write_text_file,
            find_oda_converter,
            dxf_to_dwg,
            open_url,
            open_path
        ])
        .build(tauri::generate_context!())
        .expect("error while building EZCAD");

    app.run(|_handle, _event| {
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

