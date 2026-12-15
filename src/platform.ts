// Platform layer: Tauri desktop (Windows/macOS) or plain browser fallback.
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface OpenedFile { name: string; path: string | null; bytes: Uint8Array }

export async function openFileDialog(): Promise<OpenedFile | null> {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readFile } = await import('@tauri-apps/plugin-fs');
    const path = await open({ multiple: false, filters: [{ name: '도면 (DWG, DXF)', extensions: ['dwg', 'dxf', 'DWG', 'DXF'] }] });
    if (!path || Array.isArray(path)) return null;
    const bytes = await readFile(path);
    return { name: path.split(/[\\/]/).pop() || path, path, bytes };
  }
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.dwg,.dxf';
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
  const { invoke } = await import('@tauri-apps/api/core');
  if (lower.endsWith('.dxf')) {
    await invoke('write_text_file', { path, contents: dxf });
    return;
  }
  await invoke('dxf_to_dwg', { dxf, outPath: path, version: dwgVersion, odaPath: odaPath || null });
}

export async function findOdaConverter(custom: string | null): Promise<string | null> {
  if (!isTauri) return null;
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

export async function openUrl(url: string) {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_url', { url });
  } else window.open(url, '_blank');
}

/** Check GitHub releases for a newer version; returns a description or null. */
export async function checkForUpdate(): Promise<{ version: string; notes: string; install: (onProgress: (pct: number) => void) => Promise<void> } | null> {
  if (!isTauri) return null;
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
