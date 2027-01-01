import { ALL_SNAPS, SNAP_LABELS, type SnapKind } from './snap';
import { showHelp, setHelpRunner } from './help';
import { setFindHelp } from './findreplace';
import { modal } from './dialogs';
import { registerXrefCommands, loadAllXrefs } from './xref';
import { registerLayoutCommands, renderLayoutTabs, switchSpace, viewportAt, zoomViewport } from './layouts';
import { registerStyleCommands, ltOptions, ltSwatch } from './stylecmds';
import { Editor } from './editor';
import { findCommand, runCommand, registerCommand, type CmdDef } from './commands';
import { icon } from './icons';
import { renderAppBar, renderTabs as renderRibbonTabs, renderRibbon, renderFloats, resetFloats, resetRibbonCustom, highlight, type RibbonHost } from './ribbon';
import { aciToCss, ACI_NAMES } from './aci';
import { richSelect, syncRichSelect } from './richselect';
import { BYLAYER, Drawing, type ViewportEnt, type Entity } from './model';
import { importBytes, exportDxf } from './io';
import { plotPdf, extents, findFrames, type PlotOptions, type Frame } from './plot';
import { importPdfPage, pdfPageCount } from './pdfimport';
import { plotDialog, shortcutDialog, PRINTER_PDF, type SavedPlot } from './dialogs';
import { sheetListDialog, runSheets, type Sheet } from './plotui';
import { registerClipboardCommands } from './clipboard';
import { registerMoreCommands } from './commands2';
import { registerDrawCommands } from './draw';
import { registerEditCommands } from './edit';
import { registerNoteCommands, editNote } from './notes';
import { registerAdvancedCommands } from './commands3';
import { registerSolidCommands, setup3d, refresh3d } from './solid3d';
import { registerMechanicalCommands } from './mechanical';
import { initSymbolLibrary, registerSymbolLibraryCommands, symbolPanel } from './symlib';
import { TABS } from './ribbon';
import { loadPrefs, optionsDialog, showMenu, closeMenu, type MenuItem } from './options';
import { PropertiesPalette, hitGrip, gripEdit } from './properties';
import { editTextInPlace } from './textedit';
import { registerElectricalCommands, buildPalette, insertSymbol, editAttributes, insertAt } from './elecmds';
import { initShortcuts, keyMap, keyString } from './shortcuts';
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  saveBinary, listPrinters,
  isTauri, isMobile, isLinux, openFileDialog, readPath, saveDialog, writeDrawing, findOdaConverter, setWindowTitle, quitApp, checkForUpdate, openUrl, type DwgVersion, isWindows, smartAppControl, openAppControlSettings } from './platform';
import { updateGuide, doneMessage } from './updateguide';

declare const __APP_VERSION__: string;
export const VERSION = __APP_VERSION__;

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const canvas = $<HTMLCanvasElement>('#cv');
const ed = new Editor(canvas);
const cmdInput = $<HTMLInputElement>('#cmdinput');
const history = $('#history');
let lastCmd: CmdDef | null = null;
let recentCmds: CmdDef[] = [];

// ---------------- settings ----------------
/** Linear display precision (UNITS). */
let luprec = 4;
const settingsKey = 'ezcad.settings';
const saved = JSON.parse(localStorage.getItem(settingsKey) || '{}');
const appSettings = {
  odaPath: (saved.odaPath as string) || '',
  dwgVersion: (saved.dwgVersion as DwgVersion) || 'ACAD2018',
};
ed.settings.ortho = !!saved.ortho;
ed.settings.osnap = saved.osnap ?? true;
ed.settings.gridSnap = !!saved.gridSnap;
ed.view.grid = saved.grid ?? true;
ed.settings.polar = saved.polar ?? true;
ed.settings.otrack = saved.otrack ?? true;
if (saved.polarInc > 0) ed.settings.polarInc = saved.polarInc;
if (Array.isArray(saved.snapModes)) ed.settings.snapModes = new Set(saved.snapModes);
if (saved.luprec >= 0) luprec = saved.luprec;
// ---------------- preferences (OPTIONS) ----------------
const prefs = loadPrefs();
function applyPrefs() {
  const v = ed.view;
  v.bg = prefs.bg; v.crossPct = prefs.crossPct; v.crossColor = prefs.crossColor; v.markerColor = prefs.markerColor; v.markerSize = prefs.markerSize;
  v.pickbox = prefs.pickbox; v.gripSize = prefs.gripSize; v.gripColor = prefs.gripColor; v.selColor = prefs.selColor; v.hoverHighlight = prefs.hoverHighlight;
  v.gridSpacing = prefs.gridSpacing;
  ed.settings.aperture = prefs.aperture; ed.settings.pickadd = prefs.pickadd;
  ed.redraw?.();
}
applyPrefs();
const persist = () => localStorage.setItem(settingsKey, JSON.stringify({
  ...appSettings, ortho: ed.settings.ortho, osnap: ed.settings.osnap, gridSnap: ed.settings.gridSnap, grid: ed.view.grid,
  polar: ed.settings.polar, otrack: ed.settings.otrack, polarInc: ed.settings.polarInc, snapModes: [...ed.settings.snapModes], luprec,
}));

// ---------------- dialogs ----------------
function dialog(title: string, body: string, buttons: string[], input?: string): Promise<{ btn: number; value: string }> {
  return new Promise(resolve => {
    const back = document.createElement('div');
    back.className = 'dlg-back';
    const box = document.createElement('div');
    box.className = 'dlg';
    box.innerHTML = `<h3></h3><p></p>${input !== undefined ? '<input />' : ''}<div class="row"></div>`;
    box.querySelector('h3')!.textContent = title;
    box.querySelector('p')!.textContent = body;
    const inp = box.querySelector('input');
    if (inp) inp.value = input!;
    const row = box.querySelector('.row')!;
    buttons.forEach((b, i) => {
      const btn = document.createElement('button');
      btn.textContent = b;
      if (i === 0) btn.className = 'primary';
      btn.onclick = () => { back.remove(); resolve({ btn: i, value: inp?.value ?? '' }); canvas.focus(); };
      row.appendChild(btn);
    });
    const cancel = buttons.length === 1 ? 0 : buttons.indexOf('취소');
    // The canvas may take the focus back just after a typed command, so the keys are caught
    // here: otherwise Enter and Esc would go to the drawing behind the question.
    const onKey = (ev: KeyboardEvent) => {
      if (!back.isConnected) { window.removeEventListener('keydown', onKey, true); return; }
      if ([...document.querySelectorAll('.dlg-back')].pop() !== back || ev.isComposing) return;
      if (ev.key === 'Escape') {
        ev.preventDefault(); ev.stopPropagation();
        if (cancel >= 0) (row.children[cancel] as HTMLButtonElement).click();
      } else if (!back.contains(document.activeElement)) {
        ev.preventDefault(); ev.stopPropagation();
        first.focus();
        if (ev.key === 'Enter' && !ev.repeat) first.click(); // not the held-down Enter that ended the command
      }
    };
    window.addEventListener('keydown', onKey, true);
    back.appendChild(box);
    document.body.appendChild(back);
    const first = inp ?? row.querySelector('button')!;
    first.focus();
    setTimeout(() => { if (back.isConnected && !back.contains(document.activeElement)) first.focus(); });
  });
}

// ---------------- log / prompt ----------------
ed.onLog = s => {
  const div = document.createElement('div');
  div.textContent = s;
  history.appendChild(div);
  while (history.childElementCount > 300) history.firstElementChild!.remove();
  history.scrollTop = history.scrollHeight;
};
ed.onPrompt = s => { $('#prompt').textContent = s; };
ed.onCursor = p => { $('#coords').textContent = `${p.x.toFixed(luprec)}, ${p.y.toFixed(luprec)}`; };
ed.onChange = () => {
  updateTitle();
  refresh3d();
  const n = ed.ov.selection.size;
  $('#selinfo').textContent = n ? `${n}개 선택됨` : '';
  refreshLayerUi();
  highlightRibbon();
  props?.refresh();
  renderLayoutTabs($('#laytabs'), ed, name => { switchSpace(ed, name); ed.onChange(); });
};

function updateTitle() {
  const name = ed.fileName ?? '도면1.dwg';
  $('#doctitle').textContent = `${name}${ed.dirty ? ' *' : ''}`;
  setWindowTitle(`EZCAD v${VERSION} - ${name}${ed.dirty ? ' *' : ''}`);
  renderTabs();
}

// ---------------- documents (tabs) ----------------
// Several drawings can be open at once, one tab each. The editor works on the active one;
// the clipboard (Ctrl+C / Ctrl+V) is shared so objects can be copied between drawings.
interface Doc {
  uid: number;
  d: Drawing;
  fileName: string | null;
  path: string | null;
  dirty: boolean;
  view: { ox: number; oy: number; scale: number } | null;
  selection: Set<number>;
}
let docSeq = 0;
let untitled = 0;
const docs: Doc[] = [];
let cur: Doc;
let currentPath: string | null = null;

function newDoc(d = new Drawing(), fileName: string | null = null, path: string | null = null): Doc {
  return { uid: ++docSeq, d, fileName: fileName ?? `도면${++untitled}.dwg`, path, dirty: false, view: null, selection: new Set() };
}

/** Copy the editor's state into the active doc record. */
function stashDoc() {
  if (!cur) return;
  cur.d = ed.d; cur.fileName = ed.fileName; cur.path = currentPath; cur.dirty = ed.dirty;
  cur.view = { ox: ed.view.ox, oy: ed.view.oy, scale: ed.view.scale };
  cur.selection = ed.ov.selection;
}

function activate(doc: Doc) {
  if (ed.busy) ed.escape();
  if (cur && cur !== doc) stashDoc();
  cur = doc;
  ed.d = doc.d; ed.fileName = doc.fileName; currentPath = doc.path; ed.dirty = doc.dirty;
  ed.ov.selection = doc.selection; ed.ov.preview = []; ed.ov.hover = null; ed.ov.snap = null;
  if (doc.view) { ed.view.ox = doc.view.ox; ed.view.oy = doc.view.oy; ed.view.scale = doc.view.scale; }
  else if (doc.d.ents.length) ed.view.zoomExtents(doc.d);
  else ed.view.zoomBox({ x1: 0, y1: 0, x2: 420, y2: 297 });
  ed.onChange();
  ed.redrawView(); // each drawing keeps its own display list
  canvas.focus();
}

function renderTabs() {
  if (cur) { cur.fileName = ed.fileName; cur.dirty = ed.dirty; }
  const bar = $('#doctabs');
  bar.innerHTML = '';
  for (const doc of docs) {
    const t = document.createElement('div');
    t.className = 'tab' + (doc === cur ? ' active' : '');
    t.title = doc.path ?? doc.fileName ?? '';
    const name = document.createElement('span');
    name.textContent = `${doc.fileName}${doc.dirty ? ' *' : ''}`;
    const x = document.createElement('button');
    x.className = 'x'; x.textContent = '✕'; x.title = '도면 닫기 (Ctrl+W)';
    x.onclick = ev => { ev.stopPropagation(); closeDoc(doc); };
    t.append(name, x);
    t.onmousedown = ev => { if (ev.button === 1) { ev.preventDefault(); closeDoc(doc); } };
    t.onclick = () => { if (doc !== cur) activate(doc); };
    bar.appendChild(t);
  }
  const add = document.createElement('button');
  add.className = 'add'; add.textContent = '+'; add.title = '새 도면 시트 (Ctrl+N)';
  add.onclick = () => startCommand(findCommand('NEW')!);
  bar.appendChild(add);
  bar.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function confirmDiscard(): Promise<boolean> {
  if (!ed.dirty) return true;
  const r = await dialog('저장되지 않은 변경', `${ed.fileName} 의 변경 내용을 저장하시겠습니까?`, ['저장', '저장 안 함', '취소']);
  if (r.btn === 2) return false;
  if (r.btn === 0) return save(false);
  return true;
}

async function closeDoc(doc: Doc): Promise<boolean> {
  if (doc !== cur) activate(doc);
  if (!(await confirmDiscard())) return false;
  const i = docs.indexOf(doc);
  docs.splice(i, 1);
  doc.d.clearHistory(); // frees its share of the undo memory
  if (!docs.length) docs.push(newDoc());
  cur = undefined as unknown as Doc;
  activate(docs[Math.min(i, docs.length - 1)]);
  return true;
}

/** Ask about every unsaved drawing before the program ends (AutoCAD: "변경 내용을 저장하시겠습니까?"). */
async function confirmQuit(): Promise<boolean> {
  stashDoc();
  for (const doc of [...docs]) {
    if (!doc.dirty) continue;
    activate(doc);
    if (!(await confirmDiscard())) return false;
    stashDoc();
  }
  return true;
}

let quitting = false;
/** Window close button, Cmd+Q / Alt+F4 and the QUIT command all end here. */
async function requestQuit() {
  if (quitting) return;
  quitting = true;
  try {
    if (ed.busy) ed.escape();
    if (!(await confirmQuit())) { ed.log('종료를 취소했습니다.'); return; }
    await quitApp();
  } finally { quitting = false; }
}

/** Prepare a big drawing's undo texts in idle slices, so the first edit after opening does not stall. */
function warmUndoSoon(d: Drawing) {
  const step = () => { if (!docs.some(x => x.d === d) && ed.d !== d) return; if (!d.warmUndo(10)) setTimeout(step, 25); };
  setTimeout(step, 500);
}

/** A blank, untouched tab can be reused when opening a file. */
const isBlank = (doc: Doc) => !doc.path && !ed.dirty && doc === cur && !ed.d.ents.length && ed.d.undoCount() === 0;

function loadDrawing(d: Drawing, name: string | null, path: string | null) {
  d.clearHistory();
  const existing = path ? docs.find(x => x.path === path) : undefined;
  if (existing) { activate(existing); ed.log(`${existing.fileName} 은(는) 이미 열려 있습니다.`); return; }
  const doc = newDoc(d, name, path);
  if (cur && isBlank(cur)) docs.splice(docs.indexOf(cur), 1, doc);
  else docs.push(doc);
  activate(doc);
  warmUndoSoon(d);
  ed.view.zoomExtents(ed.d);
  ed.redraw();
  requestAnimationFrame(resize); // fresh surface once the new tab and log line are laid out
}

function cycleDoc(step: number) {
  if (docs.length < 2) return;
  activate(docs[(docs.indexOf(cur) + step + docs.length) % docs.length]);
}

async function openDrawing(file: { name: string; path: string | null; bytes: Uint8Array }) {
  if (file.name.toLowerCase().endsWith('.pdf')) {
    const d = new Drawing();
    if (!(await importPdfInto(d, file.bytes, file.name))) return;
    loadDrawing(d, file.name.replace(/\.pdf$/i, '.dwg'), null);
    ed.dirty = true;
    ed.onChange();
    return;
  }
  const kind = file.name.toLowerCase().endsWith('.dxf') ? 'dxf' : 'dwg';
  ed.log(`열기: ${file.name} ...`);
  try {
    const { d, rep } = await importBytes(file.bytes, kind, wasmDir());
    loadDrawing(d, file.name, file.path);
    void loadAllXrefs(ed, file.path, wasmDir());
    const skipped = Object.entries(rep.skipped).map(([k, v]) => `${k} ${v}`).join(', ');
    ed.log(`${rep.imported}개 객체를 읽었습니다.${skipped ? ' (미지원/생략: ' + skipped + ')' : ''}`);
  } catch (e) {
    ed.log('열기 실패: ' + (e as Error).message);
    await dialog('열기 실패', `${file.name}\n${(e as Error).message}`, ['확인']);
  }
}

function wasmDir() { return new URL('./wasm', document.baseURI).href; }

async function save(saveAs: boolean): Promise<boolean> {
  let path = currentPath;
  const defName = (ed.fileName ?? '도면1.dwg').replace(/\.(dxf|dwg)$/i, '') + (isMobile || prefs.saveFormat === 'dxf' ? '.dxf' : '.dwg');
  if (!path || saveAs || !isTauri) {
    path = await saveDialog(defName);
    if (!path) return false;
  }
  const dxf = exportDxf(ed.d);
  if (isMobile) path = path.replace(/\.dwg$/i, '.dxf');
  else if (isTauri && path.toLowerCase().endsWith('.dwg')) {
    const oda = await findOdaConverter(appSettings.odaPath || null);
    if (!oda) {
      const r = await dialog('DWG 저장 도구 필요',
        'DWG로 저장하려면 무료 프로그램 "ODA File Converter"가 한 번 설치되어 있어야 합니다.\n설치 후 다시 저장하세요. 지금은 DXF로 저장할 수도 있습니다 (AutoCAD에서 그대로 열립니다).',
        ['DXF로 저장', 'ODA 다운로드 페이지 열기', '취소']);
      if (r.btn === 1) { openUrl('https://www.opendesign.com/guestfiles/oda_file_converter'); return false; }
      if (r.btn === 2) return false;
      path = path.replace(/\.dwg$/i, '.dxf');
    }
  }
  try {
    await writeDrawing(path, dxf, appSettings.dwgVersion, appSettings.odaPath || null);
  } catch (e) {
    await dialog('저장 실패', String((e as Error).message ?? e), ['확인']);
    return false;
  }
  currentPath = isTauri ? path : null;
  ed.fileName = path.split(/[\\/]/).pop() || path;
  ed.dirty = false;
  ed.log(`저장됨: ${path}`);
  ed.onChange();
  return true;
}

registerCommand({ name: 'NEW', ko: '새 도면', aliases: ['QNEW'], fn: async () => { const doc = newDoc(); docs.push(doc); activate(doc); ed.log(`새 도면 ${doc.fileName} 을(를) 열었습니다.`); } });
registerCommand({ name: 'OPEN', ko: '열기', aliases: [], fn: async () => { const f = await openFileDialog(); if (f) await openDrawing(f); } });
registerCommand({ name: 'CLOSE', ko: '도면 닫기', aliases: [], fn: async () => { await closeDoc(cur); } });
registerCommand({ name: 'CLOSEALL', ko: '모든 도면 닫기', aliases: [], fn: async () => { for (const doc of [...docs]) if (!(await closeDoc(doc))) return; } });
registerCommand({ name: 'QUIT', ko: '프로그램 종료', aliases: ['EXIT'], fn: async () => { await requestQuit(); } });
registerCommand({ name: 'NEXTDOC', ko: '다음 도면', aliases: [], fn: async () => { cycleDoc(1); } });
registerCommand({ name: 'PREVDOC', ko: '이전 도면', aliases: [], fn: async () => { cycleDoc(-1); } });
registerCommand({ name: 'QSAVE', ko: '저장', aliases: ['SAVE'], fn: async () => { await save(false); } });
registerCommand({ name: 'SAVEAS', ko: '다른 이름으로 저장', aliases: [], fn: async () => { await save(true); } });
registerCommand({ name: 'LAYER', ko: '도면층', aliases: ['LA'], fn: async () => { toggleLayerPanel(true); } });
registerCommand({
  name: 'OPTIONS', ko: '옵션', aliases: ['OP', 'PREFERENCES'], fn: async () => {
    const found = await findOdaConverter(appSettings.odaPath || null).catch(() => null);
    const run = (n: string) => { const d = findCommand(n); if (d) setTimeout(() => startCommand(d), 0); };
    optionsDialog({
      prefs, odaPath: appSettings.odaPath, dwgVersion: appSettings.dwgVersion, odaFound: found,
      apply: () => { ed.view.grid = prefs.showGrid; applyPrefs(); persist(); ed.redraw(); refresh3d(); },
      saveOda: (path, ver) => { appSettings.odaPath = path; if (/^ACAD20(18|13|10|07|04|00)$/.test(ver)) appSettings.dwgVersion = ver as DwgVersion; persist(); },
      drafting: () => run('DSETTINGS'), units: () => run('UNITS'), shortcuts: () => run('ALIASEDIT'),
    });
  },
});
// ---------------- PDF import ----------------
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

async function importPdfInto(d: Drawing, bytes: Uint8Array, name: string): Promise<boolean> {
  try {
    const n = await pdfPageCount(bytes);
    let page = 1;
    if (n > 1) {
      const r = await dialog('PDF 가져오기', `${name} 은(는) ${n}쪽입니다. 가져올 쪽 번호를 입력하세요.`, ['가져오기', '취소'], '1');
      if (r.btn !== 0) return false;
      page = Math.min(n, Math.max(1, parseInt(r.value) || 1));
    }
    const res = await importPdfPage(d, bytes, page);
    ed.log(`PDF ${page}쪽 가져오기: 선 ${res.lines}, 폴리선 ${res.polys}, 채우기 ${res.fills}, 문자 ${res.texts} (도면층 PDF_GEOMETRY, PDF_TEXT, 단위 mm)`);
    if (res.lines + res.polys + res.fills + res.texts === 0) {
      await dialog('PDF 가져오기', '가져올 수 있는 선이나 문자가 없습니다. 스캔한 이미지 PDF는 아직 변환할 수 없습니다.', ['확인']);
    }
    return true;
  } catch (e) {
    await dialog('PDF 가져오기 실패', String((e as Error).message ?? e), ['확인']);
    return false;
  }
}

registerCommand({
  name: 'PDFIMPORT', ko: 'PDF 가져오기', aliases: ['PDFI'], fn: async () => {
    const f = await openFileDialog(['pdf'], 'PDF');
    if (!f) return;
    ed.d.checkpoint();
    const before = ed.d.ents.length;
    if (await importPdfInto(ed.d, f.bytes, f.name)) {
      ed.ov.selection = new Set(ed.d.ents.slice(before).map(e => e.id));
      ed.view.zoomExtents(ed.d);
      ed.modified();
      ed.redraw();
    }
  },
});

// ---------------- plot ----------------
async function plotCommand() {
  const printers = await listPrinters();
  for (;;) {
    const saved = ed.d.plotSet as SavedPlot | null;
    const r = await plotDialog(printers, isTauri && !isMobile, saved);
    if (!r) return;
    const lay = ed.d.layout(ed.d.space);
    const base = (ed.fileName ?? '도면1').replace(/\.(dwg|dxf|pdf)$/i, '');
    const style = { mono: r.mono, style: r.style, lineWidth: r.lineWidth } as const;
    const pageFor = (area: { x1: number; y1: number; x2: number; y2: number }, paper = r.paper, landscape = r.landscape, scale: 'fit' | number = r.scale): PlotOptions =>
      ({ paper, landscape, area, scale, ...style, margin: 5, center: r.center, offset: r.offset });
    let sheets: Sheet[] = [];
    if (lay) {
      sheets = [{ label: `배치 ${lay.name}`, on: true, page: { d: ed.d, o: { paper: lay.paper, landscape: lay.pw > lay.ph, size: [lay.pw, lay.ph], area: { x1: 0, y1: 0, x2: lay.pw, y2: lay.ph }, scale: 1, ...style, margin: 0, center: false } } }];
      ed.log(`배치 "${lay.name}" 를 ${lay.paper} (${lay.pw}×${lay.ph}mm) 1:1 로 출력합니다.`);
    } else if (r.area === 'saved' && saved?.areas?.length) {
      // same areas as last time; paper / scale follow the dialog unless the area came from a frame
      sheets = saved.areas.map((a, i) => ({ label: a.label ?? `영역 ${i + 1}`, on: true, page: { d: ed.d, o: pageFor({ x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2 },
        a.paper && r.paper === saved.r.paper ? a.paper : r.paper, a.landscape !== undefined && r.paper === saved.r.paper && r.landscape === saved.r.landscape ? a.landscape : r.landscape, r.scale) } }));
    } else if (r.area === 'extents') sheets = [{ label: '범위', on: true, page: { d: ed.d, o: pageFor(extents(ed.d)) } }];
    else if (r.area === 'display') {
      const a = ed.view.toWorld(0, ed.view.h), b = ed.view.toWorld(ed.view.w, 0);
      sheets = [{ label: '현재 화면', on: true, page: { d: ed.d, o: pageFor({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }) } }];
    } else if (r.area === 'window' || r.area === 'multi') {
      const boxes = await pickPlotWindows(r.area === 'multi');
      if (!boxes.length) return;
      sheets = boxes.map((bx, i) => ({ label: `윈도우 ${i + 1}`, on: true, page: { d: ed.d, o: pageFor(bx) } }));
    } else if (r.area === 'frame' || r.area === 'frames') {
      const frames = findFrames(ed.d);
      if (!frames.length) { ed.log('도곽(용지 비율의 사각형이나 도곽 블록)을 찾지 못했습니다. 윈도우로 지정하세요.'); continue; }
      let chosen = frames;
      if (r.area === 'frame') {
        const fs = await pickFrames(frames);
        if (!fs.length) return;
        chosen = fs;
      }
      // frames: paper and scale follow each frame unless the user fixed a scale
      sheets = chosen.map((f, i) => ({ label: `도곽 ${i + 1}`, on: true, page: { d: ed.d, o: pageFor(f.box, f.paper, f.landscape, r.scale === 'fit' ? 'fit' : r.scale) } }));
    }
    if (!sheets.length) return;
    let printer = r.printer, copies = r.copies, preview = r.action === 'preview';
    if (sheets.length > 1) {
      const sl = await sheetListDialog(`출력 목록 (${sheets.length}장)`, sheets, printers, '순서는 ▲▼로 바꿀 수 있습니다. 체크한 장만 이 순서대로 출력합니다.');
      if (!sl) return;
      sheets = sl.sheets; printer = sl.printer; copies = sl.copies; preview = preview || sl.action === 'preview';
    }
    const res = await runSheets(sheets, printer, copies, preview, base, t => ed.log(t));
    if (res === 'done') {
      // remember everything in the drawing (saved with the file, like an AutoCAD page setup)
      const keepAreas = !lay && r.area !== 'extents' && r.area !== 'display';
      ed.d.plotSet = { r: { ...r, printer, copies, action: 'print' }, ...(keepAreas ? { areas: sheets.map(sh => ({ ...sh.page.o.area, label: sh.label, paper: String(sh.page.o.paper), landscape: sh.page.o.landscape, scale: sh.page.o.scale })) } : {}) } as unknown as Record<string, unknown>;
      ed.modified();
      ed.log('출력 설정을 이 도면에 저장했습니다. 도면을 저장하면 다음에 열 때도 그대로 불러옵니다.');
    }
    if (res !== 'back') return;
  }
}

/** Pick one or several plot windows; earlier windows stay on screen with their numbers. */
async function pickPlotWindows(multi: boolean) {
  const boxes: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const marks = (): Entity[] => boxes.flatMap((b, i) => {
    const h = Math.max(b.x2 - b.x1, b.y2 - b.y1) * 0.06;
    return [
      { id: -1, type: 'poly', layer: '0', color: 3, pts: [{ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y1 }, { x: b.x2, y: b.y2 }, { x: b.x1, y: b.y2 }], bulges: [0, 0, 0, 0], closed: true },
      { id: -1, type: 'text', layer: '0', color: 3, p: { x: b.x1 + h * 0.4, y: b.y2 - h * 1.3 }, h, rot: 0, text: String(i + 1), align: 0 },
    ] as Entity[];
  });
  for (;;) {
    const n = boxes.length + 1;
    const a = await ed.getPoint(multi ? `출력 윈도우 ${n}: 첫 번째 구석 지정 (Enter = 지정 끝, 취소 U)` : '출력 영역의 첫 번째 구석 지정', undefined, () => marks(), multi ? ['끝(E)', '취소(U)'] : undefined);
    if (a === null) break;
    if (typeof a === 'string') {
      const k = a.trim().toUpperCase();
      if (k === 'U') { boxes.pop(); continue; }
      break;
    }
    const b = await ed.getPoint(multi ? `출력 윈도우 ${n}: 반대 구석 지정` : '반대 구석 지정', a, q => [...marks(),
      { id: -1, type: 'poly', layer: '0', color: 2, pts: [a, { x: q.x, y: a.y }, q, { x: a.x, y: q.y }], bulges: [0, 0, 0, 0], closed: true } as Entity]);
    if (!b || typeof b === 'string') break;
    boxes.push({ x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) });
    if (!multi) break;
    ed.log(`윈도우 ${boxes.length} 지정됨.`);
  }
  ed.ov.preview = []; ed.redraw();
  return boxes;
}

/** Click inside frames to choose them (several, in click order). */
async function pickFrames(frames: Frame[]) {
  const chosen: Frame[] = [];
  const marks = (): Entity[] => frames.flatMap(f => {
    const b = f.box, i = chosen.indexOf(f), h = Math.max(b.x2 - b.x1, b.y2 - b.y1) * 0.06;
    return [
      { id: -1, type: 'poly', layer: '0', color: i >= 0 ? 3 : 8, pts: [{ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y1 }, { x: b.x2, y: b.y2 }, { x: b.x1, y: b.y2 }], bulges: [0, 0, 0, 0], closed: true },
      ...(i >= 0 ? [{ id: -1, type: 'text', layer: '0', color: 3, p: { x: b.x1 + h * 0.4, y: b.y2 - h * 1.3 }, h, rot: 0, text: String(i + 1), align: 0 }] : []),
    ] as Entity[];
  });
  for (;;) {
    const p = await ed.getPoint(`출력할 도곽 안을 클릭 (${chosen.length}개 선택, 순서대로 출력, Enter = 끝, 모두 A)`, undefined, () => marks(), ['모두(A)']);
    if (p === null) break;
    if (typeof p === 'string') { if (p.trim().toUpperCase() === 'A') { chosen.splice(0, chosen.length, ...frames); } break; }
    const hit = frames.filter(f => p.x >= f.box.x1 && p.x <= f.box.x2 && p.y >= f.box.y1 && p.y <= f.box.y2)
      .sort((a, b) => (a.box.x2 - a.box.x1) - (b.box.x2 - b.box.x1))[0];
    if (!hit) { ed.log('그 위치에는 도곽이 없습니다.'); continue; }
    const i = chosen.indexOf(hit);
    if (i >= 0) chosen.splice(i, 1); else chosen.push(hit);
  }
  ed.ov.preview = []; ed.redraw();
  return chosen;
}

/** PUBLISH: many sheets at once from every open drawing (frames, model extents, layouts). */
async function publishCommand() {
  stashDoc();
  const printers = await listPrinters();
  const st = JSON.parse(localStorage.getItem('ezcad.plot') || '{}');
  const style = { mono: st.style ? st.style === 'mono' : st.mono !== false, style: st.style ?? 'mono', lineWidth: st.lineWidth ?? 0.25 };
  const sheets: Sheet[] = [];
  for (const doc of docs) {
    const d = doc.d, name = doc.fileName ?? '도면';
    const prev = d.space;
    d.setSpace(null);
    try {
      const sv = d.plotSet as SavedPlot | null;
      const frames = findFrames(d);
      if (sv?.areas?.length) sv.areas.forEach((a, i) => sheets.push({ label: `${name} · ${a.label ?? `영역 ${i + 1}`} (저장된 설정)`, on: true, page: { d, space: null, o: { paper: a.paper ?? sv.r.paper, landscape: a.landscape ?? sv.r.landscape, area: { x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2 }, scale: a.scale ?? sv.r.scale, mono: sv.r.mono, style: sv.r.style, lineWidth: sv.r.lineWidth, margin: 5, center: sv.r.center, offset: sv.r.offset } } }));
      else if (frames.length) frames.forEach((f, i) => sheets.push({ label: `${name} · 도곽 ${i + 1}`, on: true, page: { d, space: null, o: { paper: f.paper, landscape: f.landscape, area: f.box, scale: 'fit', ...style, margin: 5, center: true } } }));
      else if (d.ents.length) sheets.push({ label: `${name} · 모형 범위`, on: true, page: { d, space: null, o: { paper: st.paper ?? 'A3', landscape: st.landscape !== false, area: extents(d), scale: 'fit', ...style, margin: 5, center: true } } });
    } finally { d.setSpace(prev); }
    for (const L of d.layouts) {
      if (!L.ents.length && !(prev === L.name && d.ents.length)) continue;
      sheets.push({ label: `${name} · 배치 ${L.name}`, on: false, page: { d, space: L.name, o: { paper: L.paper, landscape: L.pw > L.ph, size: [L.pw, L.ph], area: { x1: 0, y1: 0, x2: L.pw, y2: L.ph }, scale: 1, ...style, margin: 0, center: false } } });
    }
  }
  if (!sheets.length) { ed.log('출력할 도면이 없습니다.'); return; }
  for (;;) {
    const r = await sheetListDialog(`여러 장 출력 (PUBLISH) - ${sheets.length}장`, sheets, printers, '열린 모든 도면의 도곽(자동으로 찾음), 모형 범위, 배치가 나열됩니다. 체크한 장만 이 순서대로 출력하며, PDF로 저장하면 한 파일에 여러 쪽으로 들어갑니다.');
    if (!r) return;
    const res = await runSheets(r.sheets, r.printer, r.copies, r.action === 'preview', '여러장출력', t => ed.log(t));
    if (res !== 'back') return;
  }
}

registerCommand({ name: 'PLOT', ko: '출력', aliases: ['PRINT'], fn: async () => { await plotCommand(); } });
registerCommand({ name: 'PUBLISH', ko: '여러 장 출력', aliases: ['BATCHPLOT', 'PUB'], fn: async () => { await publishCommand(); } });
registerCommand({ name: 'PREVIEW', ko: '출력 미리보기', aliases: ['PRE'], fn: async () => {
  const st = JSON.parse(localStorage.getItem('ezcad.plot') || '{}');
  const lay = ed.d.layout(ed.d.space);
  const style = { mono: st.style ? st.style === 'mono' : st.mono !== false, style: st.style ?? 'mono', lineWidth: st.lineWidth ?? 0.25 };
  const o: PlotOptions = lay ? { paper: lay.paper, landscape: lay.pw > lay.ph, size: [lay.pw, lay.ph], area: { x1: 0, y1: 0, x2: lay.pw, y2: lay.ph }, scale: 1, ...style, margin: 0, center: false }
    : { paper: st.paper ?? 'A3', landscape: st.landscape !== false, area: extents(ed.d), scale: st.scale ?? 'fit', ...style, margin: 5, center: st.center !== false, offset: st.offset };
  const printers = await listPrinters();
  const printer = st.printer ?? printers.find(p => p.default)?.name ?? PRINTER_PDF;
  const base = (ed.fileName ?? '도면1').replace(/\.(dwg|dxf|pdf)$/i, '');
  await runSheets([{ label: lay ? `배치 ${lay.name}` : '범위', on: true, page: { d: ed.d, o } }], printer, st.copies ?? 1, true, base, t => ed.log(t));
} });

// ---------------- shortcuts ----------------
registerCommand({
  name: 'ALIASEDIT', ko: '단축키 설정', aliases: ['SHORTCUTS', 'CUI'], fn: async () => {
    shortcutDialog(
      () => { ed.log('단축키와 마우스 설정을 저장했습니다.'); buildRibbon(); applyPrefs(); },
      text => { saveBinary('ezcad.pgp', 'pgp', 'PGP', new TextEncoder().encode(text)); },
      async () => { const f = await openFileDialog(['pgp', 'txt'], '단축키 파일'); return f ? new TextDecoder().decode(f.bytes) : null; },
      prefs,
    );
  },
});
registerCommand({ name: 'SELECTALL', ko: '모두 선택', aliases: [], fn: async () => { for (const e of ed.d.ents) if (ed.d.isEditable(e)) ed.ov.selection.add(e.id); } });

registerCommand({ name: 'ABOUT', ko: '정보', aliases: [], fn: async () => { await dialog('EZCAD', `EZCAD v${VERSION}\n윈도우·맥·리눅스 공용 2D CAD`, ['확인']); } });

// ---------------- ribbon ----------------
function layerPanel(): HTMLElement {
  const grp = document.createElement('div');
  grp.className = 'rlayer';
  grp.innerHTML = `<button class="rbtn big" data-cmd="LAYER" title="도면층 관리 (LA)">${icon('LAYER')}<span>도면층</span></button>
      <div class="rcol"><select id="layersel" title="현재 도면층"></select><select id="colorsel" title="현재 색상"></select><select id="ltsel" title="현재 선종류 (LINETYPE)"></select></div>`;
  grp.querySelector<HTMLButtonElement>('[data-cmd=LAYER]')!.onclick = () => toggleLayerPanel();
  richSelect(grp.querySelector<HTMLSelectElement>('#layersel')!, v => layerItemHtml(v));
  richSelect(grp.querySelector<HTMLSelectElement>('#colorsel')!, v => colorItemHtml(parseInt(v)));
  richSelect(grp.querySelector<HTMLSelectElement>('#ltsel')!, (v, t) => ltItemHtml(v, t));
  const cs = grp.querySelector<HTMLSelectElement>('#colorsel')!;
  cs.innerHTML = `<option value="256">ByLayer</option>` + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => `<option value="${i}">■ ${i} ${ACI_NAMES[i]}</option>`).join('');
  cs.onchange = () => {
    const c = parseInt(cs.value);
    if (ed.ov.selection.size) {
      ed.d.checkpoint();
      for (const e of ed.d.ents) if (ed.ov.selection.has(e.id)) e.color = c;
      ed.modified(); ed.redraw();
    } else ed.d.currentColor = c;
    refreshLayerUi();
  };
  const ls = grp.querySelector<HTMLSelectElement>('#ltsel')!;
  ls.onchange = () => {
    if (ed.ov.selection.size) {
      ed.d.checkpoint();
      for (const e of ed.d.ents) if (ed.ov.selection.has(e.id)) { if (ls.value === 'BYLAYER') delete e.lt; else e.lt = ls.value; }
      ed.modified(); ed.redraw();
    } else ed.d.currentLt = ls.value;
    refreshLayerUi();
  };
  grp.querySelector<HTMLSelectElement>('#layersel')!.onchange = ev => {
    const v = (ev.target as HTMLSelectElement).value;
    if (ed.ov.selection.size) {
      ed.d.checkpoint();
      for (const e of ed.d.ents) if (ed.ov.selection.has(e.id)) e.layer = v;
      ed.modified(); ed.redraw();
    } else ed.d.currentLayer = v;
    refreshLayerUi();
  };
  return grp;
}

const escHtml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const ltLabel = (n: string) => (n === 'BYLAYER' ? 'ByLayer' : n === 'BYBLOCK' ? 'ByBlock' : n === 'CONTINUOUS' ? 'Continuous' : n);
const swatchHtml = (c: number) => `<span class="swatch" style="background:${aciToCss(c)}"></span>`;
const curLayer = () => ed.d.layer(ed.d.currentLayer);
function layerItemHtml(name: string): string {
  const l = ed.d.layer(name);
  if (!l) return escHtml(name);
  return `<span class="li-st" title="${l.on ? '켜짐' : '꺼짐'}">${l.on ? '💡' : '⚫'}</span><span class="li-st">${l.locked ? '🔒' : ''}</span>${swatchHtml(l.color)}<span class="li-name">${escHtml(l.name)}</span><span class="li-lt">${ltSwatch((l.linetype || 'CONTINUOUS').toUpperCase(), 56)}</span>`;
}
function colorItemHtml(c: number): string {
  if (c === BYLAYER || c === 256) { const lc = curLayer()?.color ?? 7; return `${swatchHtml(lc)}<span>ByLayer</span>`; }
  if (c === 0) return `${swatchHtml(7)}<span>ByBlock</span>`;
  return `${swatchHtml(c)}<span>${c} ${ACI_NAMES[c] ?? ''}</span>`;
}
function ltItemHtml(v: string, text: string): string {
  const n = v.toUpperCase();
  const pat = n === 'BYLAYER' ? (curLayer()?.linetype || 'CONTINUOUS').toUpperCase() : n === 'BYBLOCK' ? 'CONTINUOUS' : n;
  const desc = text.replace(ltLabel(n), '').trim();
  return `<span class="lt-pv">${ltSwatch(pat, 60)}</span><span>${escHtml(ltLabel(n))}</span>${desc ? `<span class="lt-desc">${escHtml(desc)}</span>` : ''}`;
}

const ribbonHost: RibbonHost = {
  run: name => { const d = findCommand(name); if (d) startCommand(d); },
  layerPanel,
  active: () => ed.cmdName,
  layoutChanged: () => requestAnimationFrame(resize),
};
function buildRibbon() {
  // symbol library panels (user symbols change at run time)
  for (const [id, mech] of [['elec', false], ['mech', true]] as const) {
    const t = TABS.find(x => x.id === id);
    if (!t) continue;
    const i = t.panels.findIndex(p => p.title.includes('내 심볼'));
    const panel = symbolPanel(mech);
    if (i >= 0) t.panels[i] = panel; else t.panels.splice(mech ? t.panels.length - 1 : 1, 0, panel);
  }
  renderAppBar(ribbonHost);
  // clicking a tab while the ribbon is hidden shows it again; clicking the active tab hides / shows it (AutoCAD style)
  renderRibbonTabs(ribbonHost, same => {
    if (layout.rib === 'hidden') { layout.rib = 'full'; applyLayout(); }
    else if (same) { layout.rib = 'hidden'; applyLayout(); }
  });
  renderRibbon(ribbonHost);
  renderFloats(ribbonHost);
  refreshLayerUi();
}
const highlightRibbon = () => highlight(ribbonHost);

// ---------------- properties palette + grips ----------------
// eslint-disable-next-line prefer-const
let props: PropertiesPalette | undefined;
props = new PropertiesPalette(ed, $('#propbody'), () => refreshLayerUi());
function togglePropPanel(force?: boolean) {
  const p = $('#proppanel');
  const show = force ?? p.classList.contains('hidden');
  p.classList.toggle('hidden', !show);
  requestAnimationFrame(() => { resize(); props?.refresh(true); });
}
$('#propclose').onclick = () => togglePropPanel(false);
registerCommand({ name: 'PROPERTIES', ko: '특성', aliases: ['PR', 'PROPS', 'MO'], fn: async () => { togglePropPanel(); } });
registerCommand({ name: 'PROPERTIESCLOSE', ko: '특성 닫기', aliases: ['PRCLOSE'], fn: async () => { togglePropPanel(false); } });
ed.onGripClick = (sx, sy) => {
  const g = hitGrip(ed, sx, sy);
  if (!g) return false;
  startCommand({ name: 'GRIP', ko: '그립 편집', aliases: [], fn: async e => { try { await gripEdit(e, g.p); } finally { e.ov.selection.clear(); } } });
  return true;
};

// ---------------- electrical symbol palette ----------------
function toggleSymPanel(force?: boolean) {
  const p = $('#sympanel');
  const show = force ?? p.classList.contains('hidden');
  p.classList.toggle('hidden', !show);
  requestAnimationFrame(() => { resize(); });
}
$('#symclose').onclick = () => toggleSymPanel(false);
function rebuildPalette() {
  buildPalette($('#symbody'),
    s => startCommand({ name: 'SYMBOL', ko: s.ko, aliases: [], fn: e => insertSymbol(e, s) }),
    name => startCommand(findCommand(name)!));
}
rebuildPalette();

// ---------------- layers ----------------
function toggleLayerPanel(force?: boolean) {
  const p = $('#layerpanel');
  const show = force ?? p.classList.contains('hidden');
  p.classList.toggle('hidden', !show);
  requestAnimationFrame(() => { resize(); });
  refreshLayerUi();
}
$('#layerclose').onclick = () => toggleLayerPanel(false);
$('#addlayer').onclick = () => {
  const inp = $<HTMLInputElement>('#newlayer');
  const n = inp.value.trim();
  if (!n) return;
  ed.d.checkpoint();
  ed.d.ensureLayer(n, 7);
  inp.value = '';
  ed.modified();
};

function refreshLayerUi() {
  const sel = document.querySelector<HTMLSelectElement>('#layersel');
  if (sel) {
    sel.innerHTML = '';
    for (const l of ed.d.layers) {
      const o = document.createElement('option');
      o.value = l.name; o.textContent = `${l.on ? '●' : '○'} ${l.name}`;
      sel.appendChild(o);
    }
    sel.value = ed.d.currentLayer;
  }
  const cs = document.querySelector<HTMLSelectElement>('#colorsel');
  if (cs && document.activeElement !== cs) {
    const v = String(ed.d.currentColor === BYLAYER ? 256 : ed.d.currentColor);
    if (![...cs.options].some(o => o.value === v)) cs.insertAdjacentHTML('beforeend', `<option value="${v}">색상 ${v}</option>`);
    cs.value = v;
  }
  const lsel = document.querySelector<HTMLSelectElement>('#ltsel');
  if (lsel && document.activeElement !== lsel) lsel.innerHTML = ltOptions(ed.d.currentLt);
  syncRichSelect(sel); syncRichSelect(cs); syncRichSelect(lsel);
  const tb = document.querySelector('#layertable tbody');
  if (!tb || $('#layerpanel').classList.contains('hidden')) return;
  tb.innerHTML = '';
  for (const l of ed.d.layers) {
    const tr = document.createElement('tr');
    if (l.name === ed.d.currentLayer) tr.className = 'cur';
    tr.innerHTML = `<td>${l.name === ed.d.currentLayer ? '✔' : ''}</td><td></td><td>${l.on ? '💡' : '⚫'}</td><td>${l.locked ? '🔒' : '🔓'}</td><td><span class="swatch" style="background:${aciToCss(l.color)}"></span> ${l.color}</td><td><select class="ltcell">${ltOptions(l.linetype || 'CONTINUOUS', false)}</select></td>`;
    tr.children[1].textContent = l.name;
    const tds = tr.children;
    (tds[0] as HTMLElement).onclick = (tds[1] as HTMLElement).ondblclick = () => { ed.d.currentLayer = l.name; refreshLayerUi(); };
    (tds[2] as HTMLElement).onclick = () => { ed.d.checkpoint(); l.on = !l.on; ed.modified(); ed.redraw(); };
    (tds[3] as HTMLElement).onclick = () => { ed.d.checkpoint(); l.locked = !l.locked; ed.modified(); };
    (tds[4] as HTMLElement).onclick = async () => {
      const r = await dialog('도면층 색상', `${l.name} 도면층의 색상 번호 (1~255)`, ['확인', '취소'], String(l.color));
      const c = parseInt(r.value);
      if (r.btn === 0 && c >= 1 && c <= 255) { ed.d.checkpoint(); l.color = c; ed.modified(); ed.redraw(); }
    };
    const lsc = tr.querySelector<HTMLSelectElement>('.ltcell')!;
    lsc.onchange = () => { ed.d.checkpoint(); l.linetype = lsc.value; ed.modified(); ed.redraw(); };
    tb.appendChild(tr);
  }
}

// ---------------- command line ----------------
function startCommand(def: CmdDef) {
  if (ed.busy) { ed.escape(); setTimeout(() => startCommand(def), 0); return; }
  lastCmd = ['UNDO', 'REDO', 'ZOOMEXTENTS'].includes(def.name) ? lastCmd : def;
  if (!['UNDO', 'REDO', 'GRIP'].includes(def.name)) { recentCmds = [def, ...recentCmds.filter(c => c.name !== def.name)].slice(0, 6); }
  runCommand(ed, def);
  ed.onChange();
  canvas.focus();
}

function submitCmdLine() {
  const t = cmdInput.value;
  cmdInput.value = '';
  if (ed.busy) {
    if (t.trim()) ed.log(`${$('#prompt').textContent} ${t}`);
    ed.feedText(t);
    return;
  }
  const s = t.trim();
  if (!s) { if (lastCmd) startCommand(lastCmd); return; }
  const def = findCommand(s);
  if (!def) { ed.log(`알 수 없는 명령 "${s}". F1 (HELP) 도움말에서 명령을 찾아볼 수 있습니다.`); return; }
  startCommand(def);
}

registerCommand({ name: 'HELP', ko: '도움말', aliases: ['?', 'F1'], viewOnly: true, fn: async () => { showHelp(); } });
setFindHelp(showHelp);
setHelpRunner(name => { const def = findCommand(name); if (def) startCommand(def); });

cmdInput.addEventListener('keydown', ev => {
  if (ev.ctrlKey || ev.metaKey) return; // shortcuts such as Ctrl+S work while the cursor is in the command line
  if (/^F\d+$/.test(ev.key)) return; // function keys (help, snap, ortho …) work here too
  if (ev.key === 'Enter') { ev.preventDefault(); submitCmdLine(); }
  else if (ev.key === ' ' && !ed.wantsText && !(ed.busy && /^(도면층 이름|블록 이름|새 도면층)/.test($('#prompt').textContent || ''))) { ev.preventDefault(); submitCmdLine(); }
  else if (ev.key === 'Escape') { cmdInput.value = ''; ed.escape(); }
  ev.stopPropagation();
});

// keyboard anywhere -> command line (AutoCAD style)
window.addEventListener('keydown', ev => {
  if (ev.key === 'F1' && !ev.ctrlKey && !ev.metaKey && !document.querySelector('.helpdlg')) { ev.preventDefault(); showHelp(ed.cmdName ?? undefined); return; }
  if (document.querySelector('.dlg-back')) return;
  if ((ev.target as HTMLElement).tagName === 'INPUT' && ev.target !== cmdInput) return;
  if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Tab') { ev.preventDefault(); cycleDoc(ev.shiftKey ? -1 : 1); return; }
  const ks = keyString(ev);
  // let the command line keep normal text copy/paste while typing
  if (ev.target === cmdInput && cmdInput.value && /^Ctrl\+[CVXAZY]$/.test(ks ?? "")) return;
  if (ks && keyMap[ks] && !(ks === 'Delete' && (ed.busy || !ed.ov.selection.size))) {
    const def = findCommand(keyMap[ks]);
    if (def) { ev.preventDefault(); startCommand(def); return; }
  }
  if (ev.ctrlKey || ev.metaKey) return;
  switch (ev.key) {
    case 'F3': ev.preventDefault(); toggle('osnap'); return;
    case 'F7': ev.preventDefault(); toggle('grid'); return;
    case 'F8': ev.preventDefault(); toggle('ortho'); return;
    case 'F9': ev.preventDefault(); toggle('gridSnap'); return;
    case 'F10': ev.preventDefault(); toggle('polar'); return;
    case 'F11': ev.preventDefault(); toggle('otrack'); return;
    case 'Escape': cmdInput.value = ''; ed.escape(); return;
    case ' ': if (ed.wantsText) { cmdInput.focus(); return; } // falls through: Space = Enter
    case 'Enter': ev.preventDefault(); submitCmdLine(); return;
  }
  if (ev.key.length === 1 && ev.target !== cmdInput) { cmdInput.focus(); }
});

// ---------------- status toggles ----------------
function toggle(name: string) {
  if (name === 'grid') ed.view.grid = !ed.view.grid;
  else if (name === 'ortho' && !ed.settings.ortho) { ed.settings.ortho = true; ed.settings.polar = false; }
  else if (name === 'polar' && !ed.settings.polar) { ed.settings.polar = true; ed.settings.ortho = false; }
  else (ed.settings as unknown as Record<string, boolean>)[name] = !(ed.settings as unknown as Record<string, boolean>)[name];
  ed.log(`<${({ grid: '그리드', ortho: '직교', osnap: '객체스냅', gridSnap: '스냅', polar: '극좌표 추적', otrack: '객체 스냅 추적' } as Record<string, string>)[name]} ${isOn(name) ? '켜기' : '끄기'}>`);
  persist();
  syncToggles();
  ed.redraw();
}
const isOn = (name: string) => name === 'grid' ? ed.view.grid : (ed.settings as unknown as Record<string, boolean>)[name];
function syncToggles() {
  document.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach(b => b.classList.toggle('on', isOn(b.dataset.toggle!)));
}
document.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach(b => { b.onclick = () => { toggle(b.dataset.toggle!); canvas.focus(); }; });

// ---------------- drafting settings (DSETTINGS / OSNAP) and UNITS ----------------
function draftingDialog() {
  const st = ed.settings;
  const { box, close } = modal(`
    <h3>제도 설정 (DSETTINGS)</h3>
    <div class="form">
      <label class="chk"><input name="osnap" type="checkbox" ${st.osnap ? 'checked' : ''}/> 객체 스냅 켜기 (F3)</label>
      <div class="snapgrid">${ALL_SNAPS.map(k => `<label class="chk"><input type="checkbox" data-snap="${k}" ${st.snapModes.has(k) ? 'checked' : ''}/> ${SNAP_LABELS[k]}</label>`).join('')}</div>
      <div class="row" style="justify-content:flex-start"><button data-a="all">모두 선택</button><button data-a="none">모두 지우기</button></div>
      <label class="chk"><input name="polar" type="checkbox" ${st.polar ? 'checked' : ''}/> 극좌표 추적 (F10)</label>
      <label>증분 각도<select name="inc">${[90, 45, 30, 22.5, 18, 15, 10, 5].map(a => `<option ${a === st.polarInc ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <label class="chk"><input name="otrack" type="checkbox" ${st.otrack ? 'checked' : ''}/> 객체 스냅 추적 (F11): 스냅점 위에 잠시 멈추면 그 점에서 정렬선이 나옵니다</label>
      <label class="chk"><input name="ortho" type="checkbox" ${st.ortho ? 'checked' : ''}/> 직교 (F8)</label>
    </div>
    <div class="row"><button class="primary" data-a="ok">확인</button><button data-a="cancel">취소</button></div>`, 460);
  const q = (n: string) => box.querySelector(`[name=${n}]`) as HTMLInputElement;
  box.querySelector<HTMLButtonElement>('[data-a=all]')!.onclick = () => box.querySelectorAll<HTMLInputElement>('[data-snap]').forEach(c => { c.checked = true; });
  box.querySelector<HTMLButtonElement>('[data-a=none]')!.onclick = () => box.querySelectorAll<HTMLInputElement>('[data-snap]').forEach(c => { c.checked = false; });
  box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = close;
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
    st.osnap = q('osnap').checked; st.polar = q('polar').checked; st.otrack = q('otrack').checked; st.ortho = q('ortho').checked && !st.polar;
    st.polarInc = parseFloat((box.querySelector('[name=inc]') as HTMLSelectElement).value) || 15;
    st.snapModes = new Set([...box.querySelectorAll<HTMLInputElement>('[data-snap]')].filter(c => c.checked).map(c => c.dataset.snap as SnapKind));
    persist(); syncToggles(); close();
  };
}
registerCommand({ name: 'DSETTINGS', ko: '제도 설정', aliases: ['OS', 'OSNAP', 'DS', 'SE', 'DDOSNAP', 'POLAR'], fn: async () => draftingDialog() });
for (const id of ['osnap', 'polar', 'otrack']) document.querySelector<HTMLElement>(`[data-toggle=${id}]`)?.addEventListener('contextmenu', ev => { ev.preventDefault(); draftingDialog(); });

const UNIT_CODES: [number, string][] = [[4, '밀리미터 (mm)'], [5, '센티미터 (cm)'], [6, '미터 (m)'], [1, '인치 (inch)'], [0, '단위 없음']];
registerCommand({
  name: 'UNITS', ko: '단위', aliases: ['UN', 'DDUNITS'], fn: async () => {
    const { box, close } = modal(`
      <h3>도면 단위 (UNITS)</h3>
      <div class="form">
        <label>길이 정밀도 (좌표 표시)<select name="prec">${[0, 1, 2, 3, 4, 5, 6].map(n => `<option value="${n}" ${n === luprec ? 'selected' : ''}>${(0).toFixed(n)}</option>`).join('')}</select></label>
        <label>삽입 단위 (DWG/DXF에 기록)<select name="ins">${UNIT_CODES.map(([c, l]) => `<option value="${c}" ${c === ed.d.insunits ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <p class="hint">각도는 도(°) 단위, 0° = 동쪽, 반시계 방향이 + 입니다 (AutoCAD 기본).</p>
      </div>
      <div class="row"><button class="primary" data-a="ok">확인</button><button data-a="cancel">취소</button></div>`, 400);
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = close;
    box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
      luprec = parseInt((box.querySelector('[name=prec]') as HTMLSelectElement).value);
      const ins = parseInt((box.querySelector('[name=ins]') as HTMLSelectElement).value);
      if (ins !== ed.d.insunits) { ed.d.checkpoint(); ed.d.insunits = ins; ed.modified(); }
      persist(); close();
    };
  },
});

// ---------------- right click (OPTIONS > 사용자 기본 설정) ----------------
let rcDown: { t: number; x: number; y: number } | null = null;
const cmdItem = (name: string, label?: string): MenuItem => {
  const d = findCommand(name);
  return { label: label ?? d?.ko ?? name, hint: name, fn: () => { if (d) startCommand(d); }, disabled: !d };
};
function rightClick(x: number, y: number, long: boolean) {
  closeMenu();
  const mode = ed.busy ? 'cmd' : ed.ov.selection.size ? 'edit' : 'idle';
  const wantMenu = prefs.rcTime ? long : mode === 'cmd' ? prefs.rcCmd === 'menu' : mode === 'edit' ? prefs.rcEdit === 'menu' : prefs.rcIdle === 'menu';
  if (!wantMenu) {
    if (mode === 'cmd') { ed.feedText(''); return; }
    if (mode === 'edit' && !prefs.rcTime && prefs.rcEdit === 'clear') { ed.ov.selection.clear(); ed.onChange(); ed.redraw(); return; }
    if (mode === 'idle' && !prefs.rcTime && prefs.rcIdle === 'none') return;
    if (lastCmd) startCommand(lastCmd); else submitCmdLine();
    return;
  }
  const items: MenuItem[] = [];
  if (mode === 'cmd') {
    items.push({ label: 'Enter', fn: () => ed.feedText('') }, { label: '취소', hint: 'Esc', fn: () => ed.escape() });
    const kws = ed.keywords;
    if (kws.length) { items.push('-'); for (const k of kws) items.push({ label: k, fn: () => ed.feedText(k) }); }
    items.push('-');
    const snaps: [SnapKind, string][] = [['end', '끝점'], ['mid', '중간점'], ['int', '교차점'], ['cen', '중심'], ['quad', '사분점'], ['tan', '접점'], ['per', '수직'], ['nea', '근처점'], ['ins', '삽입점']];
    for (const [k, l] of snaps) items.push({ label: `스냅 재지정: ${l}`, fn: () => { ed.snapOverride = k; ed.log(`다음 점 하나만 ${l} 스냅`); } });
    items.push('-', { label: '초점이동 (휠 버튼 끌기)', disabled: true }, cmdItem('ZOOMEXTENTS', '줌 범위'));
  } else if (mode === 'edit') {
    if (lastCmd) items.push({ label: `반복: ${lastCmd.ko}`, hint: lastCmd.name, fn: () => startCommand(lastCmd!) }, '-');
    for (const n of ['ERASE', 'MOVE', 'COPY', 'ROTATE', 'SCALE', 'MIRROR', 'OFFSET', 'ARRAY']) items.push(cmdItem(n));
    items.push('-', cmdItem('CUTCLIP'), cmdItem('COPYCLIP'), cmdItem('COPYBASE'), '-', cmdItem('PROPERTIES'), cmdItem('MATCHPROP'), cmdItem('GROUP'), cmdItem('UNGROUP'), cmdItem('EXPLODE'), cmdItem('DRAWORDER'), '-',
      cmdItem('QSELECT'), { label: '선택 해제', hint: 'Esc', fn: () => { ed.ov.selection.clear(); ed.onChange(); ed.redraw(); } });
  } else {
    if (lastCmd) items.push({ label: `반복: ${lastCmd.ko}`, hint: lastCmd.name, fn: () => startCommand(lastCmd!) });
    const rec = recentCmds.filter(c => c !== lastCmd).slice(0, 5);
    for (const c of rec) items.push({ label: `최근: ${c.ko}`, hint: c.name, fn: () => startCommand(c) });
    if (items.length) items.push('-');
    items.push(cmdItem('UNDO', '실행 취소'), cmdItem('REDO', '다시 실행'), '-', cmdItem('PASTECLIP'), cmdItem('PASTEORIG'), '-', cmdItem('ZOOMEXTENTS', '줌 범위'), cmdItem('3DORBIT'), '-',
      cmdItem('SELECTALL'), cmdItem('QSELECT'), cmdItem('FIND'), '-', cmdItem('DSETTINGS', '제도 설정…'), cmdItem('OPTIONS', '옵션…'));
  }
  showMenu(x, y, items);
}

// ---------------- autosave (OPTIONS > 열기 및 저장) ----------------
let lastAutosave = Date.now();
setInterval(() => {
  if (!prefs.autosaveMin || Date.now() - lastAutosave < prefs.autosaveMin * 60000) return;
  lastAutosave = Date.now();
  const dirty = docs.filter(doc => (doc === cur ? ed.dirty : doc.dirty));
  if (!dirty.length) return;
  try {
    const doc = dirty.includes(cur) ? cur : dirty[0];
    // big drawings do not fit in local storage (about 5 MB): skip instead of stalling on a write that fails
    if ((doc === cur ? ed.d : doc.d).ents.length > 30000) return;
    localStorage.setItem('ezcad.autosave', JSON.stringify({ name: (doc === cur ? ed.fileName : doc.fileName) ?? '도면', time: Date.now(), dxf: exportDxf(doc === cur ? ed.d : doc.d) }));
  } catch { /* storage full: skip */ }
}, 30000);
registerCommand({
  name: 'AUTOSAVERESTORE', ko: '자동 저장 복구', aliases: ['RECOVERAUTOSAVE', 'DRAWINGRECOVERY'], fn: async () => {
    const s = localStorage.getItem('ezcad.autosave');
    if (!s) { ed.log('자동 저장본이 없습니다.'); return; }
    const a = JSON.parse(s) as { name: string; time: number; dxf: string };
    const when = new Date(a.time).toLocaleString();
    const r = await dialog('자동 저장 복구', `${a.name} (${when}) 자동 저장본을 새 탭으로 엽니다.`, ['열기', '취소']);
    if (r.btn !== 0) return;
    await openDrawing({ name: `${a.name.replace(/\.(dwg|dxf)$/i, '')}-복구.dxf`, path: null, bytes: new TextEncoder().encode(a.dxf) });
  },
});

// ---------------- mouse ----------------
const activeViewport = () => (ed.d.space && ed.ov.activeVp ? (ed.d.ents.find(e => e.id === ed.ov.activeVp && e.type === 'viewport') as ViewportEnt | undefined) ?? null : null);
let panning: { x: number; y: number } | null = null;
let lastMiddle = 0;
const rect = () => canvas.getBoundingClientRect();
canvas.addEventListener('mousedown', ev => {
  const r = rect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
  if (ev.button === 1) {
    ev.preventDefault();
    const now = Date.now();
    if (prefs.middleDblExtents && now - lastMiddle < 350) { ed.view.zoomExtents(ed.d); ed.redrawView(); }
    lastMiddle = now;
    panning = { x, y };
    return;
  }
  if (ev.button === 0) ed.click(x, y, ev.shiftKey);
  if (ev.button === 2) {
    if (prefs.rcTime) rcDown = { t: Date.now(), x: ev.clientX, y: ev.clientY };
    else rightClick(ev.clientX, ev.clientY, false);
  }
  canvas.focus();
});
window.addEventListener('mouseup', ev => {
  if (ev.button === 1) panning = null;
  if (ev.button === 2 && rcDown) { const long = Date.now() - rcDown.t >= prefs.rcLongMs; const { x, y } = rcDown; rcDown = null; rightClick(x, y, long); }
});
canvas.addEventListener('mousemove', ev => {
  const r = rect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
  const avp = panning && activeViewport();
  if (panning && avp) {
    const k = ed.view.scale * avp.scale;
    avp.vc = { x: avp.vc.x - (x - panning.x) / k, y: avp.vc.y + (y - panning.y) / k };
    panning = { x, y }; ed.dirty = true; ed.redraw();
  } else if (panning) {
    ed.view.ox += x - panning.x; ed.view.oy += y - panning.y; panning = { x, y };
    // while panning only the picture moves: skip snap search and hover picking (they scan the whole drawing)
    ed.ov.cursor = ed.view.toWorld(x, y); ed.ov.snap = null; ed.ov.hover = null;
    ed.redrawView();
    return;
  }
  ed.mouseMove(x, y);
});
canvas.addEventListener('mouseleave', () => { ed.ov.cursor = null; ed.ov.snap = null; ed.redrawView(); });
canvas.addEventListener('wheel', ev => {
  ev.preventDefault();
  const r = rect();
  const dy = prefs.wheelReverse ? -ev.deltaY : ev.deltaY;
  const f = ev.ctrlKey ? Math.exp(-dy * 0.01) : Math.exp(-Math.sign(dy) * Math.min(Math.abs(dy), 100) * 0.0025 * prefs.wheelSpeed);
  const avp = activeViewport();
  if (avp) {
    zoomViewport(avp, ed.view.toWorld(ev.clientX - r.left, ev.clientY - r.top), f);
    ed.dirty = true; ed.redraw(); return;
  }
  if (!ev.ctrlKey && Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) { ed.view.ox -= ev.deltaX; ed.view.oy -= ev.deltaY; }
  else ed.view.zoomAt(ev.clientX - r.left, ev.clientY - r.top, f);
  ed.mouseMove(ev.clientX - r.left, ev.clientY - r.top);
}, { passive: false });
canvas.addEventListener('contextmenu', ev => ev.preventDefault());
// ---------------- touch (Android / tablets) ----------------
// one finger: tap = click, drag = pan, long press = Enter; two fingers: pinch zoom + pan
{
  let t0: { x: number; y: number; t: number; moved: boolean } | null = null;
  let pinch: { d: number; cx: number; cy: number } | null = null;
  let longTimer = 0;
  const pos = (t: Touch) => { const r = rect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('touchstart', ev => {
    ev.preventDefault();
    clearTimeout(longTimer);
    if (ev.touches.length === 1) {
      const p = pos(ev.touches[0]);
      t0 = { ...p, t: Date.now(), moved: false };
      ed.mouseMove(p.x, p.y);
      longTimer = window.setTimeout(() => {
        if (t0 && !t0.moved) { t0 = null; if (ed.busy) ed.feedText(''); else submitCmdLine(); }
      }, 650);
    } else if (ev.touches.length === 2) {
      t0 = null;
      const a = pos(ev.touches[0]), b = pos(ev.touches[1]);
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', ev => {
    ev.preventDefault();
    if (ev.touches.length === 2 && pinch) {
      const a = pos(ev.touches[0]), b = pos(ev.touches[1]);
      const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      ed.view.ox += cx - pinch.cx; ed.view.oy += cy - pinch.cy;
      if (pinch.d > 0) ed.view.zoomAt(cx, cy, d / pinch.d);
      pinch = { d, cx, cy };
      ed.redrawView();
      return;
    }
    if (ev.touches.length === 1 && t0) {
      const p = pos(ev.touches[0]);
      if (!t0.moved && Math.hypot(p.x - t0.x, p.y - t0.y) > 10) t0.moved = true;
      if (t0.moved) {
        clearTimeout(longTimer);
        if (ed.busy) ed.mouseMove(p.x, p.y); // rubber band while a command waits for a point
        else { ed.view.ox += p.x - t0.x; ed.view.oy += p.y - t0.y; t0.x = p.x; t0.y = p.y; ed.redrawView(); }
      }
    }
  }, { passive: false });
  canvas.addEventListener('touchend', ev => {
    ev.preventDefault();
    clearTimeout(longTimer);
    if (ev.touches.length < 2) pinch = null;
    if (t0 && ev.touches.length === 0) {
      const c = ev.changedTouches[0], r = rect();
      const x = c.clientX - r.left, y = c.clientY - r.top;
      if (!t0.moved || ed.busy) { ed.mouseMove(x, y); ed.click(x, y, false); }
      t0 = null;
    }
  }, { passive: false });
}

// double-click a symbol/block to edit its attributes (tag, spec, ...)
canvas.addEventListener('dblclick', async ev => {
  if (ed.busy || !prefs.dblclickEdit) return;
  const r = rect();
  if (ed.d.space) {
    ed.cancelWindow();
    // AutoCAD: double-click inside a viewport activates it, outside returns to paper
    const vp = viewportAt(ed.d, ed.view.toWorld(ev.clientX - r.left, ev.clientY - r.top));
    const was = ed.ov.activeVp;
    ed.ov.activeVp = vp && vp.id !== was ? vp.id : (vp && vp.id === was ? was : null);
    if (ed.ov.activeVp !== was) { ed.ov.selection.clear(); ed.log(ed.ov.activeVp ? '뷰포트 활성: 휠 = 확대/축소, 가운데 버튼 끌기 = 이동. 밖을 더블클릭하면 끝.' : '종이 공간'); ed.redraw(); return; }
  }
  const wp = ed.view.toWorld(ev.clientX - r.left, ev.clientY - r.top);
  // a text: edit it right where it is (AutoCAD in-place editor)
  const hit = ed.pick(wp);
  // multi-line text or leader: its own editor
  ed.cancelWindow();
  if (hit && await editNote(ed, hit)) { ed.ov.selection.clear(); ed.onChange(); ed.redraw(); return; }
  if (hit?.type === 'text' && hit.role !== 'attdef') { ed.cancelWindow(); ed.ov.selection.clear(); ed.onChange(); await editTextInPlace(ed, canvas, hit); return; }
  const e = insertAt(ed, wp);
  if (e && (e.attrs || ed.d.blocks.get(e.name)?.attdefs?.length)) { ed.ov.selection.clear(); await editAttributes(ed, e); }
});

// drag & drop open
window.addEventListener('dragover', ev => ev.preventDefault());
window.addEventListener('drop', async ev => {
  ev.preventDefault();
  for (const f of [...(ev.dataTransfer?.files ?? [])]) {
    if (/\.(dwg|dxf|pdf)$/i.test(f.name)) await openDrawing({ name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
});

// ---------------- layout ----------------
function resize() { ed.view.resize(); ed.redrawView(); }

// Screen space: ribbon size (full / compact / hidden) and command area height (drag splitter, collapse).
type RibMode = 'full' | 'compact' | 'hidden';
const LAYOUT_KEY = 'ezcad.layout';
const layout: { rib: RibMode; cmdh: number; cmdCollapsed: boolean; clean?: { rib: RibMode; cmdCollapsed: boolean }; ribZoom: number; panelW: Record<string, number> } = {
  rib: 'full', cmdh: 104, cmdCollapsed: false, ribZoom: 1, panelW: {}, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}'),
};
const RIB_LABEL: Record<RibMode, string> = { full: '도구모음 ▾', compact: '도구모음 ▴', hidden: '도구모음 보이기' };
function applyLayout() {
  document.body.classList.toggle('rib-compact', layout.rib === 'compact');
  document.body.classList.toggle('rib-hidden', layout.rib === 'hidden');
  document.body.classList.toggle('cmd-collapsed', layout.cmdCollapsed);
  const h = layout.cmdCollapsed ? 30 : Math.max(48, Math.min(layout.cmdh, Math.round(window.innerHeight * 0.6)));
  $('#app').style.setProperty('--cmdh', `${h}px`);
  document.documentElement.style.setProperty('--ribzoom', String(layout.ribZoom));
  for (const [id, w] of Object.entries(layout.panelW)) { const el = document.getElementById(id); if (el) el.style.width = `${w}px`; }
  const sw = layout.panelW.sympanel ?? 236;
  $('#sympanel').style.setProperty('--symcols', String(Math.max(2, Math.min(8, Math.round(sw / 80)))));
  $('#ribtoggle').textContent = RIB_LABEL[layout.rib];
  $('#cmdcollapse').textContent = layout.cmdCollapsed ? '▴' : '▾';
  localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  requestAnimationFrame(resize);
}
function cycleRibbon() {
  layout.rib = layout.rib === 'full' ? 'compact' : layout.rib === 'compact' ? 'hidden' : 'full';
  layout.clean = undefined;
  applyLayout();
}
function toggleCmdArea() { layout.cmdCollapsed = !layout.cmdCollapsed; layout.clean = undefined; applyLayout(); }
$('#ribtoggle').onclick = () => { cycleRibbon(); canvas.focus(); };
$('#cmdcollapse').onclick = () => { toggleCmdArea(); canvas.focus(); };
{
  const sp = $('#cmdsplit');
  let drag: { y: number; h: number } | null = null;
  sp.addEventListener('mousedown', ev => {
    ev.preventDefault();
    drag = { y: ev.clientY, h: layout.cmdCollapsed ? 30 : $('#cmdarea').getBoundingClientRect().height };
    sp.classList.add('drag');
  });
  window.addEventListener('mousemove', ev => {
    if (!drag) return;
    const h = Math.round(drag.h + (drag.y - ev.clientY));
    layout.cmdCollapsed = h < 44;
    if (!layout.cmdCollapsed) layout.cmdh = h;
    applyLayout();
  });
  window.addEventListener('mouseup', () => { if (drag) { drag = null; sp.classList.remove('drag'); canvas.focus(); } });
  sp.addEventListener('dblclick', () => toggleCmdArea());
}
// ribbon icon size: drag the line under the ribbon (zoom 60% … 200%)
{
  const sp = $('#ribsplit');
  sp.addEventListener('mousedown', ev => {
    ev.preventDefault();
    const y0 = ev.clientY, z0 = layout.ribZoom, h0 = Math.max(30, $('#ribbon').getBoundingClientRect().height);
    if (layout.rib === 'hidden') { layout.rib = 'full'; applyLayout(); }
    sp.classList.add('drag');
    const move = (e: MouseEvent) => {
      const z = z0 * (h0 + e.clientY - y0) / h0;
      layout.ribZoom = Math.round(Math.max(0.6, Math.min(2, z)) * 20) / 20;
      applyLayout();
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); sp.classList.remove('drag'); canvas.focus(); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  });
  sp.addEventListener('dblclick', () => { layout.ribZoom = 1; applyLayout(); });
}
// side palettes (symbols, properties, layers, docked panels): drag the inner edge to change the width
for (const id of ['sympanel', 'proppanel', 'layerpanel']) {
  const panel = document.getElementById(id)!;
  const grip = document.createElement('div');
  grip.className = 'vsplit';
  grip.title = '드래그해서 폭 조절, 더블클릭하면 기본 폭';
  panel.appendChild(grip);
  grip.addEventListener('mousedown', ev => {
    ev.preventDefault();
    const x0 = ev.clientX, w0 = panel.getBoundingClientRect().width;
    grip.classList.add('drag');
    const move = (e: MouseEvent) => { layout.panelW[id] = Math.round(Math.max(160, Math.min(window.innerWidth * 0.6, w0 + x0 - e.clientX))); applyLayout(); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); grip.classList.remove('drag'); canvas.focus(); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  });
  grip.addEventListener('dblclick', () => { delete layout.panelW[id]; panel.style.width = ''; applyLayout(); });
}
registerCommand({ name: 'RESETUI', ko: '화면 배치 초기화', aliases: ['UIRESET'], fn: async () => { layout.ribZoom = 1; layout.panelW = {}; ['sympanel', 'proppanel', 'layerpanel'].forEach(i => { (document.getElementById(i) as HTMLElement).style.width = ''; }); resetFloats(ribbonHost); resetRibbonCustom(); applyLayout(); ed.log('도구모음 크기, 아이콘 배치, 팔레트 폭, 떠 있는 창 배치를 기본값으로 되돌렸습니다.'); } });
registerCommand({ name: 'RIBBON', ko: '도구모음 크기', aliases: [], fn: async () => { cycleRibbon(); } });
registerCommand({ name: 'COMMANDLINE', ko: '명령 기록 접기/펴기', aliases: [], fn: async () => { toggleCmdArea(); } });
registerCommand({
  name: 'CLEANSCREEN', ko: '화면 넓게', aliases: [], fn: async () => {
    if (layout.clean) { layout.rib = layout.clean.rib; layout.cmdCollapsed = layout.clean.cmdCollapsed; layout.clean = undefined; }
    else { layout.clean = { rib: layout.rib, cmdCollapsed: layout.cmdCollapsed }; layout.rib = 'hidden'; layout.cmdCollapsed = true; }
    applyLayout();
  },
});
window.addEventListener('resize', resize);
// The drawing area can change size without the window changing (ribbon height, a panel, the tab bar):
// follow the canvas box itself, or the picture is stretched and the uncovered strip keeps old pixels.
let resizeQueued = false;
const resizeSoon = () => { if (!resizeQueued) { resizeQueued = true; requestAnimationFrame(() => { resizeQueued = false; resize(); }); } };
new ResizeObserver(resizeSoon).observe($('#canvaswrap'));
// moving the window to a screen with another pixel density
(function watchDpr() {
  matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => { resizeSoon(); watchDpr(); }, { once: true });
})();
// After a dialog closes (open file, PDF page, messages...) paint the drawing area on a fresh surface:
// the Mac web view sometimes left part of the dialog or the old picture on screen until the window was resized.
new MutationObserver(recs => {
  if (recs.some(r => [...r.removedNodes].some(n => n instanceof HTMLElement && n.classList.contains('dlg-back')))) resizeSoon();
}).observe(document.body, { childList: true });


window.addEventListener('beforeunload', ev => { stashDoc(); if (docs.some(x => x.dirty) && !isTauri) { ev.preventDefault(); } });

// ---------------- update check ----------------
let lastUpdateCheck = 0;
const SEEN_KEY = 'ezcad.seenversion';
const NOTES_KEY = 'ezcad.updatenotes';

/** First start of a version: say that the install or update worked and have the user confirm it. */
async function confirmInstalled() {
  let saved: { version?: string; notes?: string } = {};
  try { saved = JSON.parse(localStorage.getItem(NOTES_KEY) ?? '{}') ?? {}; } catch { /* damaged entry: no notes */ }
  const msg = doneMessage({
    version: VERSION, previous: localStorage.getItem(SEEN_KEY), notes: saved.version === VERSION ? saved.notes ?? '' : '',
    windows: isWindows, sac: await smartAppControl(),
  });
  if (!msg) return;
  await dialog(msg.title, msg.body, ['확인']);
  localStorage.setItem(SEEN_KEY, VERSION);
  localStorage.removeItem(NOTES_KEY);
}

async function autoUpdate() {
  lastUpdateCheck = Date.now();
  try {
    const u = await checkForUpdate(VERSION);
    if (!u) return;
    ed.log(`새 버전 v${u.version} 이 있습니다.`);
    for (;;) {
      const sac = await smartAppControl();
      const guide = updateGuide({ mobile: isMobile, windows: isWindows, linux: isLinux, sac });
      const buttons = ['지금 업데이트', '나중에'];
      if (sac === 1) buttons.push('Windows 보안 열기');
      const r = await dialog('업데이트 안내', `새 버전 EZCAD v${u.version} 이 나왔습니다. (현재 v${VERSION})\n${u.notes}\n\n${guide}`, buttons);
      if (r.btn === 0) break;
      if (r.btn === 1) return;
      await openAppControlSettings().catch(e => ed.log(`Windows 보안을 열지 못했습니다: ${String(e)}`));
    }
    // kept for the window shown after the new version has started
    localStorage.setItem(NOTES_KEY, JSON.stringify({ version: u.version, notes: u.notes }));
    stashDoc();
    for (const doc of [...docs]) if (doc.dirty) { activate(doc); if (!(await save(false))) return; }
    if (u.canInstall && u.allowInstall && !(await u.canInstall())) {
      const a = await dialog('설치 허용', "처음 한 번만 필요한 설정입니다.\n다음 화면에서 EZCAD 의 '이 출처 허용'(앱 설치 허용)을 켠 뒤 뒤로 가기를 눌러 주세요.\n\nEZCAD 가 닫히면 다시 열어 '지금 업데이트'를 누르면 됩니다.", ['설정 열기', '취소']);
      if (a.btn !== 0) return;
      if (!(await u.allowInstall())) { ed.log('앱 설치가 허용되지 않아 업데이트하지 않았습니다.'); return; }
    }
    ed.log('업데이트 다운로드 중...');
    try {
      await u.install(p => {
        $('#verstatus').textContent = p >= 100 ? '업데이트 설치 중...' : `업데이트 다운로드 ${p}%`;
        if (p >= 100 && !isMobile) ed.log('다운로드 완료. 설치 후 다시 시작합니다...');
      });
      if (isMobile) {
        $('#verstatus').textContent = `EZCAD v${VERSION}`;
        ed.log("안드로이드 설치 화면에서 '업데이트'를 누르세요. 취소하면 다음에 EZCAD 를 열 때 다시 묻습니다.");
      }
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      ed.log(`업데이트 설치 실패: ${msg}`);
      $('#verstatus').textContent = `업데이트 실패 (v${VERSION})`;
      if (isMobile) { await dialog('업데이트 실패', `업데이트에 실패했습니다.\n오류: ${msg}\n\n인터넷 연결을 확인하고 EZCAD 를 다시 열어 주세요.`, ['닫기']); return; }
      const mac = /Mac/i.test(navigator.platform || navigator.userAgent);
      const file = mac ? `EZCAD_${u.version}_universal.dmg` : isLinux ? `EZCAD_${u.version}_linux-setup.run` : `EZCAD_${u.version}_x64-setup.exe`;
      const r2 = await dialog('업데이트 실패', `자동 설치에 실패했습니다.\n오류: ${msg}\n\n설치파일을 직접 받아 설치할 수 있습니다.`, ['설치파일 받기', '닫기']);
      if (r2.btn === 0) openUrl(`https://raw.githubusercontent.com/mrjjeon-ezauto/ezcad-releases/main/releases/v${u.version}/${file}`);
    }
  } catch (e) {
    console.warn('update check failed', e);
    ed.log(`업데이트 확인 실패: ${String((e as Error)?.message ?? e)}`);
  }
}

// ---------------- start ----------------
$('#ver').textContent = `v${VERSION}`;
$('#verstatus').textContent = `EZCAD v${VERSION}${isTauri ? '' : ' (웹 미리보기)'}`;
if (isLinux) document.documentElement.classList.add('linux');
applyLayout();
registerClipboardCommands();
registerMoreCommands();
registerDrawCommands();
registerEditCommands();
registerNoteCommands();
registerAdvancedCommands();
registerSolidCommands();
registerMechanicalCommands();
setup3d($('#canvaswrap'), () => ed);
registerStyleCommands(() => { refreshLayerUi(); props?.refresh(); });
registerLayoutCommands({ ed: () => ed, changed: () => ed.onChange() });
registerXrefCommands({ hostPath: () => currentPath, wasmDir, refresh: () => ed.onChange() });
registerElectricalCommands(() => toggleSymPanel(true));
registerSymbolLibraryCommands();
initSymbolLibrary({
  openDrawing: (d, name) => { const doc = newDoc(d, name, null); docs.push(doc); activate(doc); ed.view.zoomBox({ x1: -15, y1: -20, x2: 25, y2: 15 }); ed.redraw(); },
  drawings: () => { stashDoc(); return docs.map(x => x.d); },
  refreshUi: () => { rebuildPalette(); buildRibbon(); },
  saveText: (name, text) => { void saveBinary(name, 'ezsym', 'EZCAD 심볼', new TextEncoder().encode(text)); },
  openText: async () => { const f = await openFileDialog(['ezsym', 'json'], 'EZCAD 심볼 (.ezsym)'); return f ? new TextDecoder().decode(f.bytes) : null; },
});
rebuildPalette();
initShortcuts();
docs.push(newDoc());
activate(docs[0]);
buildRibbon();
syncToggles();
resize();
ed.onPrompt('명령:');
ed.onChange();
ed.redraw();
ed.log(`EZCAD v${VERSION} 시작. 명령을 입력하거나 위 아이콘을 누르세요. (예: L 선, C 원, TR 자르기, F1 도움말)`);
canvas.focus();
if (isTauri) {
  setTimeout(async () => {
    try { await confirmInstalled(); } catch (e) { console.warn('install check failed', e); }
    await autoUpdate();
  }, 1500);
  // a tablet app is rarely closed: also check when coming back to it after a while
  if (isMobile) document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastUpdateCheck > 6 * 3600e3 && !document.querySelector('.dlg-back')) void autoUpdate();
  });
  openPendingFiles();
}

async function openPendingFiles() {
  const { invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');
  const openPaths = async (paths: string[]) => {
    for (const p of paths) await openDrawing({ name: p.split(/[\\/]/).pop() || p, path: p, bytes: await readPath(p) });
  };
  await listen('quit-requested', () => { void requestQuit(); });
  await listen<string[]>('open-files', ev => { invoke<string[]>('take_pending_files'); openPaths(ev.payload); });
  const pending = await invoke<string[]>('take_pending_files');
  if (pending.length) await openPaths(pending);
}

// expose for debugging/tests
(window as unknown as Record<string, unknown>).ezcad = { ed, docs, activate, openDrawing, exportDxf, plotPdf, extents, importPdfPage, Drawing };
