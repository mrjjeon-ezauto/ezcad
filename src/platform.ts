// Platform layer: Tauri desktop (Windows/macOS) or plain browser fallback.
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
/** Android / iOS app (Tauri mobile): no auto-update, no ODA converter, touch input. */
export const isMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);

export interface OpenedFile { name: string; path: string | null; bytes: Uint8Array }

export async function openFileDialog(exts = ['dwg', 'dxf', 'pdf'], label = '도면 (DWG, DXF, PDF)'): Promise<OpenedFile | null> {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readFile } = await import('@tauri-apps/plugin-fs');
    const path = await open({ multiple: false, filters: [{ name: label, extensions: [...exts, ...exts.map(e => e.toUpperCase())] }] });
    if (!path || Array.isArray(path)) return null;
    const bytes = await readFile(path);
    return { name: path.split(/[\\/]/).pop() || path, path, bytes };
  }
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = exts.map(e => '.' + e).join(',');
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return resolve(null);
      resolve({ name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) });
    };
    inp.click();
  });
}

export async function readPath(path: string): Promise<Uint8Array> {
  const { readFile } = await import('@tauri-apps/plugin-fs');
  return readFile(path);
}

export async function saveDialog(defaultName: string): Promise<string | null> {
  if (!isTauri) return defaultName;
  const { save } = await import('@tauri-apps/plugin-dialog');
  return save({
    defaultPath: defaultName,
    filters: [
      { name: 'AutoCAD 도면 (*.dwg)', extensions: ['dwg'] },
      { name: 'DXF (*.dxf)', extensions: ['dxf'] },
    ],
  });
}

export type DwgVersion = 'ACAD2018' | 'ACAD2013' | 'ACAD2010' | 'ACAD2007' | 'ACAD2004' | 'ACAD2000';

/** Write the drawing. DXF directly; DWG through the ODA File Converter on the desktop. */
export async function writeDrawing(path: string, dxf: string, dwgVersion: DwgVersion, odaPath: string | null): Promise<void> {
  const lower = path.toLowerCase();
  if (!isTauri) {
    const blob = new Blob([dxf], { type: 'application/dxf' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = lower.endsWith('.dxf') ? path : path.replace(/\.dwg$/i, '') + '.dxf';
    a.click();
    URL.revokeObjectURL(a.href);
    return;
  }
  if (isMobile) {
    // Android: the save dialog returns a document URI; write through the fs plugin (DXF only)
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    await writeTextFile(path, dxf);
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  if (lower.endsWith('.dxf')) {
    await invoke('write_text_file', { path, contents: dxf });
    return;
  }
  await invoke('dxf_to_dwg', { dxf, outPath: path, version: dwgVersion, odaPath: odaPath || null });
}

export async function findOdaConverter(custom: string | null): Promise<string | null> {
  if (!isTauri || isMobile) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('find_oda_converter', { custom: custom || null });
}

export async function setWindowTitle(t: string) {
  document.title = t;
  if (!isTauri) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setTitle(t);
  } catch { /* ignore */ }
}

/** End the program after the unsaved-drawing questions were answered. */
export async function quitApp() {
  if (!isTauri) { window.close(); return; }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('quit_app');
}

export async function openUrl(url: string) {
  if (isTauri && !isMobile) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_url', { url });
  } else window.open(url, '_blank');
}

/** Check GitHub releases for a newer version; returns a description or null. */
export async function checkForUpdate(): Promise<{ version: string; notes: string; install: (onProgress: (pct: number) => void) => Promise<void> } | null> {
  if (!isTauri || isMobile) return null;
  const { check } = await import('@tauri-apps/plugin-updater');
  const upd = await check();
  if (!upd) return null;
  return {
    version: upd.version,
    notes: upd.body ?? '',
    install: async onProgress => {
      let total = 0, got = 0;
      await upd.downloadAndInstall(ev => {
        if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
        else if (ev.event === 'Progress') { got += ev.data.chunkLength; if (total) onProgress(Math.round((got / total) * 100)); }
      });
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    },
  };
}

/** Save binary data (e.g. a PDF) through a save dialog. Returns the path or null. */
export async function saveBinary(defaultName: string, ext: string, label: string, data: Uint8Array): Promise<string | null> {
  if (!isTauri) {
    const blob = new Blob([data.slice().buffer as ArrayBuffer], { type: ext === 'pdf' ? 'application/pdf' : 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = defaultName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return defaultName;
  }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeFile } = await import('@tauri-apps/plugin-fs');
  const path = await save({ defaultPath: defaultName, filters: [{ name: label, extensions: [ext] }] });
  if (!path) return null;
  await writeFile(path, data);
  return path;
}

/** Open data in the system's default viewer (used for printing PDFs). */
export async function openWithSystem(name: string, data: Uint8Array) {
  if (isMobile) { await saveBinary(name, 'pdf', 'PDF', data); return; }
  if (!isTauri) {
    const blob = new Blob([data.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
    window.open(URL.createObjectURL(blob), '_blank');
    return;
  }
  const { tempDir, join } = await import('@tauri-apps/api/path');
  const { writeFile } = await import('@tauri-apps/plugin-fs');
  const { invoke } = await import('@tauri-apps/api/core');
  const path = await join(await tempDir(), name);
  await writeFile(path, data);
  await invoke('open_path', { path });
}

export interface PrinterInfo { name: string; default: boolean }
/** Installed system printers (desktop app only). */
export async function listPrinters(): Promise<PrinterInfo[]> {
  if (!isTauri || isMobile) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  try { return await invoke<PrinterInfo[]>('list_printers'); } catch { return []; }
}
/** Send a PDF straight to a printer (desktop app). Throws with the system's message on failure. */
export async function printPdf(name: string, data: Uint8Array, printer: string, copies: number, media: string): Promise<void> {
  const { tempDir, join } = await import('@tauri-apps/api/path');
  const { writeFile } = await import('@tauri-apps/plugin-fs');
  const { invoke } = await import('@tauri-apps/api/core');
  const path = await join(await tempDir(), name);
  await writeFile(path, data);
  await invoke('print_pdf', { path, printer, copies, media });
}
