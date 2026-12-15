// User symbol library: change the shape of a built-in electrical / mechanical symbol, replace it with
// other geometry, or add new symbols. Kept in localStorage (survives app updates) and exportable as .ezsym (JSON).
import type { Editor } from './editor';
import { Drawing, BYLAYER, BYBLOCK, type Entity, type PointEnt, type TextEnt, type Pt, type AttDef } from './model';
import { SYMBOLS, type SymbolDef } from './electrical';
import { registerCommand } from './commands';
import { registerIcon } from './icons';
import { symbolIcon, symbolCmd, symbolSvg, insertSymbol } from './elecmds';
import { explodeEnt } from './commands';
import { takeAttdefs } from './xref';
import { transformEnt, matTranslate, entBox, boxValid } from './geom';
import { modal } from './dialogs';
import { form } from './mechanical';
import type { Panel } from './ribbon';

const KEY = 'ezcad.symlib';
export const CONN_LAYER = '심볼_연결점';
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

interface LibFile { app: 'EZCAD'; type: 'symbols'; version: 1; symbols: SymbolDef[] }

/** Copies of the built-in symbols as shipped, for "restore default". */
const BUILTIN = new Map<string, SymbolDef>();
let lib: SymbolDef[] = [];

function store() { localStorage.setItem(KEY, JSON.stringify({ app: 'EZCAD', type: 'symbols', version: 1, symbols: lib } satisfies LibFile)); }

export interface SymHost {
  /** Open a drawing in a new tab. */
  openDrawing(d: Drawing, name: string): void;
  /** All open drawings (to update symbol blocks already placed). */
  drawings(): Drawing[];
  /** Rebuild the palette and the ribbon. */
  refreshUi(): void;
  saveText(name: string, text: string): void;
  openText(): Promise<string | null>;
}
let host: SymHost;

/** Put a library entry into the live symbol list (overriding a built-in with the same kind). */
function applyEntry(s: SymbolDef) {
  const i = SYMBOLS.findIndex(x => x.kind === s.kind);
  const e: SymbolDef = { ...clone(s), custom: BUILTIN.has(s.kind) ? 'mod' : 'new' };
  if (i >= 0) SYMBOLS[i] = e;
  else { const dot = SYMBOLS.findIndex(x => x.kind === 'DOT'); SYMBOLS.splice(dot < 0 ? SYMBOLS.length : dot, 0, e); }
  registerCommand({ name: symbolCmd(s.kind), ko: s.ko, aliases: [], fn: async ed => insertSymbol(ed, SYMBOLS.find(x => x.kind === s.kind)!) });
  registerIcon(symbolCmd(s.kind), symbolIcon(e));
}

/** Load the user library (call once at start, after the electrical commands are registered). */
export function initSymbolLibrary(h: SymHost) {
  host = h;
  for (const s of SYMBOLS) if (!BUILTIN.has(s.kind)) BUILTIN.set(s.kind, clone(s));
  try {
    const f = JSON.parse(localStorage.getItem(KEY) || 'null') as LibFile | null;
    lib = Array.isArray(f?.symbols) ? f!.symbols.filter(valid) : [];
  } catch { lib = []; }
  for (const s of lib) applyEntry(s);
}

const valid = (s: SymbolDef) => !!s && typeof s.kind === 'string' && /^[A-Z0-9_]+$/.test(s.kind) && Array.isArray(s.ents) && Array.isArray(s.conns);

export const userSymbols = () => SYMBOLS.filter(s => s.custom === 'new');
const isMech = (s: SymbolDef) => s.group.startsWith('기계');

/** Ribbon panel with the symbol tools and the user's own symbols. */
export function symbolPanel(mech: boolean): Panel {
  const mine = userSymbols().filter(s => isMech(s) === mech).map(s => symbolCmd(s.kind));
  const builtins = mech ? SYMBOLS.filter(s => isMech(s) && !s.custom).map(s => symbolCmd(s.kind)) : [];
  return {
    title: mech ? '기호 블록·내 심볼' : '내 심볼',
    large: ['SYMNEW', 'SYMEDIT'],
    small: ['SYMREPLACE', 'SYMLIB', ...mine].slice(0, mech ? 3 : 9),
    more: [...mine.slice(mech ? 1 : 7), ...builtins, 'SYMSAVE'],
  };
}

/** Update the symbol's block in every open drawing so placed symbols show the new shape. */
function updateBlocks(s: SymbolDef): number {
  let n = 0;
  for (const d of host.drawings()) {
    const b = d.blocks.get('EZ_' + s.kind);
    if (!b) continue;
    b.ents = s.ents.map(e => ({ ...clone(e), id: d.newId() }));
    b.attdefs = clone(s.attdefs ?? []);
    b.conns = clone(s.conns);
    n++;
  }
  return n;
}

function saveSymbol(ed: Editor, s: SymbolDef) {
  const def: SymbolDef = clone({ ...s, custom: undefined });
  delete def.custom;
  const i = lib.findIndex(x => x.kind === def.kind);
  if (i >= 0) lib[i] = def; else lib.push(def);
  store();
  applyEntry(def);
  const n = updateBlocks(SYMBOLS.find(x => x.kind === def.kind)!);
  host.refreshUi();
  ed.redraw();
  ed.log(`심볼 "${def.ko}" (${def.kind}) 을(를) 내 심볼 라이브러리에 저장했습니다.${n ? ` 열린 도면 ${n}개의 기존 심볼도 새 모양으로 바뀌었습니다.` : ''} 리본 버튼: ${symbolCmd(def.kind)}`);
}

/** Back to the shipped shape (built-in) or delete (user symbol). */
function restoreSymbol(kind: string): string {
  lib = lib.filter(x => x.kind !== kind);
  store();
  const b = BUILTIN.get(kind);
  const i = SYMBOLS.findIndex(x => x.kind === kind);
  if (b) {
    SYMBOLS[i] = clone(b);
    registerIcon(symbolCmd(kind), symbolIcon(b));
    updateBlocks(b);
    host.refreshUi();
    return `"${b.ko}" 을(를) 기본 모양으로 되돌렸습니다.`;
  }
  const ko = SYMBOLS[i]?.ko ?? kind;
  if (i >= 0) SYMBOLS.splice(i, 1);
  host.refreshUi();
  return `내 심볼 "${ko}" 을(를) 삭제했습니다. (이미 그린 도면의 심볼은 그대로 남습니다)`;
}

// ---------------- geometry <-> symbol ----------------
/** Turn picked entities (relative to base point) into symbol geometry, attribute definitions and connection points. */
function toSymbolGeometry(ed: Editor, picked: Entity[], base: Pt): { ents: Entity[]; attdefs: AttDef[]; conns: Pt[] } {
  const flat: Entity[] = [];
  const take = (e: Entity, depth = 0) => {
    if (e.type === 'insert' && depth < 4) { for (const x of explodeEnt(ed, e) ?? []) take(x, depth + 1); return; }
    if (e.type === 'dim' || e.type === 'viewport' || e.type === 'solid') return;
    flat.push(clone(e));
  };
  for (const e of picked) take(e);
  const m = matTranslate(-base.x, -base.y);
  for (const e of flat) transformEnt(e, m);
  const conns: Pt[] = [];
  const rest: Entity[] = [];
  for (const e of flat) {
    if (e.type === 'point' && (e.layer === CONN_LAYER || e.layer.toUpperCase() === 'CONN')) conns.push(e.p);
    else rest.push(e);
  }
  const { ents, attdefs } = takeAttdefs(rest);
  for (const e of ents) {
    e.id = 0;
    e.layer = '0';
    if (e.color === BYLAYER) e.color = BYBLOCK;
    delete e.grp;
  }
  return { ents, attdefs, conns };
}

/** Lay a symbol out in a drawing for editing: geometry on layer 0, attributes as ATTDEF texts, connection points as points. */
function symbolDrawing(s: SymbolDef): Drawing {
  const d = new Drawing();
  d.ensureLayer(CONN_LAYER, 3);
  d.ensureLayer('심볼_안내', 8);
  for (const e of s.ents) d.add({ ...clone(e), layer: '0', color: e.color === BYBLOCK ? BYLAYER : e.color } as Parameters<Drawing['add']>[0]);
  let low = 0;
  for (const e of s.ents) for (const p of e.type === 'line' ? [e.p1, e.p2] : e.type === 'poly' ? e.pts : e.type === 'circle' || e.type === 'arc' ? [{ x: e.c.x, y: e.c.y - e.r }] : []) low = Math.min(low, p.y);
  let hid = 0;
  for (const a of s.attdefs ?? []) d.add<TextEnt>({ type: 'text', layer: '0', color: BYLAYER, p: a.hidden ? { x: 0, y: low - 4 - 3 * hid++ } : a.p, h: a.h, rot: 0, text: a.tag, align: a.align, role: 'attdef', tag: a.tag, prompt: a.prompt, def: a.def, hidden: a.hidden });
  for (const c of s.conns) d.add<PointEnt>({ type: 'point', layer: CONN_LAYER, color: BYLAYER, p: c });
  // origin marker = insertion point (kept out of the symbol by its layer)
  d.add({ type: 'line', layer: '심볼_안내', color: BYLAYER, p1: { x: -1.5, y: 0 }, p2: { x: 1.5, y: 0 } });
  d.add({ type: 'line', layer: '심볼_안내', color: BYLAYER, p1: { x: 0, y: -1.5 }, p2: { x: 0, y: 1.5 } });
  return d;
}
const editing = new WeakMap<Drawing, string>();
function fitSymbol(ed: Editor, d: Drawing) {
  let x1 = -5, y1 = -5, x2 = 5, y2 = 5;
  for (const e of d.ents) { const b = entBox(d, e); if (boxValid(b)) { x1 = Math.min(x1, b.x1); y1 = Math.min(y1, b.y1); x2 = Math.max(x2, b.x2); y2 = Math.max(y2, b.y2); } }
  const m = Math.max(x2 - x1, y2 - y1) * 0.6;
  ed.view.zoomBox({ x1: x1 - m, y1: y1 - m, x2: x2 + m, y2: y2 + m });
  ed.redraw();
}

// ---------------- dialogs ----------------
/** Pick a symbol from a grid of previews, grouped. */
export function pickSymbol(title: string, filter: (s: SymbolDef) => boolean = () => true): Promise<SymbolDef | null> {
  return new Promise(resolve => {
    let done = false;
    const fin = (v: SymbolDef | null) => { if (!done) { done = true; resolve(v); } };
    const list = SYMBOLS.filter(s => s.kind !== 'DOT' && filter(s));
    const groups = [...new Set(list.map(s => s.group))];
    const { box, close } = modal(`<h3>${esc(title)}</h3>
      <input class="symfind" placeholder="이름 또는 코드로 찾기">
      <div class="sympick">${groups.map(g => `<div class="symgroup">${esc(g)}</div><div class="symgrid">${list.filter(s => s.group === g).map(s =>
        `<button class="sym${s.custom ? ' mine ' + s.custom : ''}" data-k="${s.kind}" title="${esc(s.ko)} (${s.kind})${s.custom === 'mod' ? ' - 모양 변경됨' : s.custom === 'new' ? ' - 내 심볼' : ''}">${symbolSvg(s)}<span>${esc(s.ko)}</span></button>`).join('')}</div>`).join('')}</div>
      <div class="row"><button data-a="cancel">취소</button></div>`, 620, () => fin(null));
    box.querySelectorAll<HTMLButtonElement>('button[data-k]').forEach(b => b.onclick = () => { fin(SYMBOLS.find(s => s.kind === b.dataset.k) ?? null); close(); });
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    const find = box.querySelector<HTMLInputElement>('.symfind')!;
    find.addEventListener('keydown', ev => ev.stopPropagation());
    find.oninput = () => {
      const q = find.value.trim().toUpperCase();
      box.querySelectorAll<HTMLButtonElement>('button[data-k]').forEach(b => { b.style.display = !q || b.title.toUpperCase().includes(q) ? '' : 'none'; });
    };
    find.focus();
  });
}

/** Name / group / tag prefix of a symbol. */
async function symbolInfo(s: Partial<SymbolDef>, isNew: boolean): Promise<Partial<SymbolDef> & { addTag?: boolean } | null> {
  const groups = [...new Set(SYMBOLS.map(x => x.group))];
  const v = await form(isNew ? '새 심볼 등록' : `심볼 저장 - ${s.ko}`, [
    { name: 'ko', label: '이름', value: s.ko ?? '' },
    { name: 'kind', label: '코드 (영문·숫자)', value: s.kind ?? '' },
    { name: 'group', label: '그룹', value: s.group ?? '전기 - 내 심볼', options: [...new Set([...groups, '전기 - 내 심볼', '기계 - 내 심볼'])] },
    { name: 'newgroup', label: '새 그룹 이름 (선택)', value: '' },
    { name: 'prefix', label: '태그 접두어 (예: MC, PB)', value: s.prefix ?? '' },
    { name: 'contact', label: '접점 (코일 태그를 따라감)', value: s.contactOf ? '1' : '', check: true },
    ...(isNew ? [{ name: 'tag', label: '태그·사양 속성 자동 추가 (속성 정의가 없을 때)', value: '1', check: true }] : []),
  ], '그룹이 "기계"로 시작하면 기계 탭에, 그 밖에는 전기 탭과 심볼 팔레트에 나타납니다.');
  if (!v) return null;
  const kind = (v.kind || v.ko).toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  if (!kind) return null;
  return { ko: v.ko || kind, kind: isNew && !/^U_/.test(kind) && BUILTIN.has(kind) ? 'U_' + kind : kind, group: v.newgroup.trim() || v.group, prefix: v.prefix.trim().toUpperCase(), contactOf: !!v.contact || undefined, addTag: !!v.tag };
}

const DEFAULT_ATTS = (conns: Pt[], ents: Entity[]): AttDef[] => {
  let x = 0, y = 0;
  for (const e of ents) for (const p of e.type === 'line' ? [e.p1, e.p2] : e.type === 'poly' ? e.pts : e.type === 'circle' || e.type === 'arc' ? [{ x: e.c.x + e.r, y: e.c.y }] : []) { x = Math.max(x, p.x); y = Math.min(y, p.y); }
  void conns; void y;
  return [
    { tag: 'TAG', prompt: '태그', p: { x: x + 1.5, y: -3.2 }, h: 2.5, align: 0, def: '' },
    { tag: 'SPEC', prompt: '사양', p: { x: x + 1.5, y: -6.8 }, h: 2, align: 0, def: '' },
    { tag: 'DESC', prompt: '설명', p: { x: 0, y: 0 }, h: 2, align: 0, def: '', hidden: true },
  ];
};

/** Select objects + base point + connection points in the current drawing. */
async function captureGeometry(ed: Editor) {
  ed.ov.selection.clear();
  const sel = await ed.getSelection('심볼로 쓸 객체 선택 (속성 정의 ATTDEF 문자도 함께 선택하면 속성이 됩니다)');
  if (!sel.size) return null;
  const picked = ed.d.ents.filter(e => sel.has(e.id));
  const bp = await ed.getPoint('삽입 기준점 지정 (심볼을 놓을 때 커서가 잡는 점)');
  if (!bp || typeof bp === 'string') return null;
  const geo = toSymbolGeometry(ed, picked, bp);
  for (;;) {
    const c = await ed.getPoint(`전선 연결점 지정 (${geo.conns.length}개, Enter = 끝)`, undefined, undefined, ['끝(E)']);
    if (!c || typeof c === 'string') break;
    geo.conns.push({ x: c.x - bp.x, y: c.y - bp.y });
  }
  if (!geo.conns.length) geo.conns.push({ x: 0, y: 0 });
  ed.ov.selection.clear();
  return geo;
}

// ---------------- commands ----------------
async function SYMNEW(ed: Editor) {
  const geo = await captureGeometry(ed);
  if (!geo) return;
  if (!geo.ents.length) { ed.log('그릴 객체가 없습니다.'); return; }
  const info = await symbolInfo({}, true);
  if (!info) return;
  if (SYMBOLS.some(s => s.kind === info.kind && s.custom === 'new')) {
    const r = await ed.getString(`"${info.kind}" 내 심볼이 이미 있습니다. 바꿀까요? [예(Y)/아니오(N)]`, 'Y');
    if (!r?.toUpperCase().startsWith('Y')) return;
  }
  const attdefs = geo.attdefs.length ? geo.attdefs : info.addTag ? DEFAULT_ATTS(geo.conns, geo.ents) : [];
  saveSymbol(ed, { kind: info.kind!, ko: info.ko!, group: info.group!, prefix: info.prefix ?? '', contactOf: info.contactOf, ents: geo.ents, conns: geo.conns, attdefs });
}

async function SYMREPLACE(ed: Editor) {
  const s = await pickSymbol('모양을 바꿀 심볼 선택 (지금 도면의 객체로 교체)');
  if (!s) return;
  ed.log(`"${s.ko}" 의 새 모양을 도면에서 선택하세요. 태그·사양 등 속성은 선택에 속성 정의가 없으면 기존 것을 그대로 씁니다.`);
  const geo = await captureGeometry(ed);
  if (!geo || !geo.ents.length) return;
  saveSymbol(ed, { ...s, ents: geo.ents, conns: geo.conns, attdefs: geo.attdefs.length ? geo.attdefs : s.attdefs });
}

async function SYMEDIT(ed: Editor) {
  const s = await pickSymbol('편집할 심볼 선택 (심볼 편집기에서 모양 수정)');
  if (!s) return;
  const d = symbolDrawing(s);
  editing.set(d, s.kind);
  host.openDrawing(d, `심볼편집_${s.kind}.dwg`);
  fitSymbol(ed, d);
  ed.log(`심볼 편집기: "${s.ko}". 원점(0,0)이 삽입 기준점, 초록 점(도면층 ${CONN_LAYER})이 전선 연결점, 속성은 ATTDEF 문자입니다. 고친 뒤 SYMSAVE 로 저장하세요.`);
}

async function SYMSAVE(ed: Editor) {
  const kind = editing.get(ed.d);
  const all = ed.d.ents.filter(e => e.layer !== '심볼_안내');
  if (!kind) {
    ed.log('지금 도면은 심볼 편집기가 아닙니다. 도면의 객체를 새 심볼로 등록합니다.');
    return SYMNEW(ed);
  }
  const s = SYMBOLS.find(x => x.kind === kind)!;
  const geo = toSymbolGeometry(ed, all, { x: 0, y: 0 });
  if (!geo.ents.length) { ed.log('심볼에 그려진 객체가 없습니다.'); return; }
  const info = await symbolInfo(s, false);
  if (!info) return;
  if (info.kind !== kind) { // saved under another code = a new symbol based on this one
    saveSymbol(ed, { ...s, ...info, kind: info.kind!, ents: geo.ents, conns: geo.conns.length ? geo.conns : [{ x: 0, y: 0 }], attdefs: geo.attdefs });
    return;
  }
  saveSymbol(ed, { ...s, ko: info.ko!, group: info.group!, prefix: info.prefix ?? '', contactOf: info.contactOf, ents: geo.ents, conns: geo.conns.length ? geo.conns : [{ x: 0, y: 0 }], attdefs: geo.attdefs });
  ed.dirty = false;
}

async function SYMLIB(ed: Editor) {
  const render = () => {
    const changed = SYMBOLS.filter(s => s.custom);
    return changed.length
      ? `<table class="sc"><thead><tr><th></th><th>이름</th><th>코드</th><th>그룹</th><th>상태</th><th></th></tr></thead><tbody>${changed.map(s => `<tr>
          <td class="ic">${symbolSvg(s)}</td><td>${esc(s.ko)}</td><td>${s.kind}</td><td>${esc(s.group)}</td><td>${s.custom === 'mod' ? '모양 변경' : '내 심볼'}</td>
          <td><button data-ed="${s.kind}">편집</button> <button data-rm="${s.kind}">${s.custom === 'mod' ? '기본값 복원' : '삭제'}</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="hint">아직 바꾸거나 추가한 심볼이 없습니다. 아래 버튼으로 시작하세요.</p>';
  };
  const { box, close } = modal(`<h3>내 심볼 라이브러리</h3>
    <p class="hint">바꾼 심볼과 추가한 심볼은 이 컴퓨터에 저장되어 업데이트 후에도 유지됩니다. 다른 컴퓨터로 옮길 때는 내보내기/가져오기(.ezsym)를 쓰세요.</p>
    <div class="sc-scroll symlib">${render()}</div>
    <div class="row left"><button data-a="new">새 심볼 (SYMNEW)</button><button data-a="edit">심볼 편집 (SYMEDIT)</button><button data-a="rep">모양 교체 (SYMREPLACE)</button></div>
    <div class="row left"><button data-a="export">내보내기</button><button data-a="import">가져오기</button></div>
    <div class="row"><button class="primary" data-a="close">닫기</button></div>`, 640);
  const wire = () => {
    box.querySelectorAll<HTMLButtonElement>('[data-rm]').forEach(b => b.onclick = () => {
      ed.log(restoreSymbol(b.dataset.rm!));
      box.querySelector('.symlib')!.innerHTML = render(); wire();
    });
    box.querySelectorAll<HTMLButtonElement>('[data-ed]').forEach(b => b.onclick = () => {
      const s = SYMBOLS.find(x => x.kind === b.dataset.ed)!;
      close();
      const d = symbolDrawing(s); editing.set(d, s.kind); host.openDrawing(d, `심볼편집_${s.kind}.dwg`); fitSymbol(ed, d);
      ed.log(`심볼 편집기: "${s.ko}". 고친 뒤 SYMSAVE 로 저장하세요.`);
    });
  };
  wire();
  const run = (fn: (ed: Editor) => Promise<void>) => { close(); void fn(ed); };
  box.querySelector<HTMLButtonElement>('[data-a=new]')!.onclick = () => run(SYMNEW);
  box.querySelector<HTMLButtonElement>('[data-a=edit]')!.onclick = () => run(SYMEDIT);
  box.querySelector<HTMLButtonElement>('[data-a=rep]')!.onclick = () => run(SYMREPLACE);
  box.querySelector<HTMLButtonElement>('[data-a=close]')!.onclick = () => close();
  box.querySelector<HTMLButtonElement>('[data-a=export]')!.onclick = () => {
    if (!lib.length) { ed.log('내보낼 심볼이 없습니다.'); return; }
    host.saveText('내심볼.ezsym', JSON.stringify({ app: 'EZCAD', type: 'symbols', version: 1, symbols: lib } satisfies LibFile, null, 1));
  };
  box.querySelector<HTMLButtonElement>('[data-a=import]')!.onclick = async () => {
    const t = await host.openText();
    if (!t) return;
    const n = importLibrary(t);
    ed.log(n < 0 ? '심볼 파일을 읽지 못했습니다 (.ezsym 형식이 아닙니다).' : `심볼 ${n}개를 가져왔습니다.`);
    box.querySelector('.symlib')!.innerHTML = render(); wire();
  };
}

/** Merge symbols from an .ezsym file; returns the count or -1 when the file is not valid. */
export function importLibrary(text: string): number {
  let f: LibFile;
  try { f = JSON.parse(text); } catch { return -1; }
  if (f?.type !== 'symbols' || !Array.isArray(f.symbols)) return -1;
  const ok = f.symbols.filter(valid);
  for (const s of ok) {
    const i = lib.findIndex(x => x.kind === s.kind);
    if (i >= 0) lib[i] = s; else lib.push(s);
    applyEntry(s);
    updateBlocks(SYMBOLS.find(x => x.kind === s.kind)!);
  }
  store();
  host.refreshUi();
  return ok.length;
}

export function registerSymbolLibraryCommands() {
  registerCommand({ name: 'SYMNEW', ko: '새 심볼 등록', aliases: ['NEWSYM'], fn: SYMNEW });
  registerCommand({ name: 'SYMEDIT', ko: '심볼 편집', aliases: ['SYMED', 'BEDITSYM'], fn: SYMEDIT });
  registerCommand({ name: 'SYMSAVE', ko: '심볼 저장', aliases: ['SYMCLOSE'], fn: SYMSAVE });
  registerCommand({ name: 'SYMREPLACE', ko: '심볼 모양 교체', aliases: ['SYMREP'], fn: SYMREPLACE });
  registerCommand({ name: 'SYMLIB', ko: '내 심볼 라이브러리', aliases: ['SYMLIBRARY'], fn: SYMLIB });
  registerIcon('SYMNEW', '<rect x="3" y="5" width="12" height="12" rx="1"/><path d="M9 8v6M6 11h6"/><path d="M18 14v7M14.5 17.5h7"/>');
  registerIcon('SYMEDIT', '<circle cx="9" cy="11" r="5"/><path d="M9 3v3M9 16v4"/><path d="M14 20l7-7-2-2-7 7-1 3z"/>');
  registerIcon('SYMSAVE', '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>');
  registerIcon('SYMREPLACE', '<rect x="3" y="3" width="8" height="8"/><circle cx="17" cy="17" r="4"/><path d="M14 6h5v5M17 6l-1-1M10 18H5v-5"/>');
  registerIcon('SYMLIB', '<path d="M4 4h4v16H4zM10 4h4v16h-4z"/><path d="M16 5l3.5-1 3 15.5-3.5 1z"/>');
}
