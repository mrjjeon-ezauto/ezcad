// Electrical drafting commands and the symbol palette.
import type { Editor } from './editor';
import type { Entity, InsertEnt, Pt } from './model';
import { BYLAYER } from './model';
import { registerCommand } from './commands';
import { registerIcon } from './icons';
import { arcPoints, TAU, entBox, boxValid } from './geom';
import {
  SYMBOLS, symbolByKind, ensureSymbolBlock, nextTag, coilTags, numberWires, addJunctionDots, makeLadder,
  bom, ioList, crossRef, bomCsv, ioCsv, drawTable, ensureTitleBlock, WIRE_LAYER, SYMBOL_LAYER, type SymbolDef,
} from './electrical';
import { fieldsDialog } from './dialogs';
import { saveBinary } from './platform';
import { planPaths } from './mesh';

const ELEC_KEY = 'ezcad.elec';
const prefs: { wirePrefix: string; wireStart: number; wireStep: number; wireH: number; lastKind: string } = {
  wirePrefix: '', wireStart: 1, wireStep: 1, wireH: 2.5, lastKind: 'NO',
  ...JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(ELEC_KEY)) || '{}'),
};
const savePrefs = () => localStorage.setItem(ELEC_KEY, JSON.stringify(prefs));

// ---------------- symbol insertion ----------------
export async function insertSymbol(ed: Editor, s: SymbolDef) {
  prefs.lastKind = s.kind; savePrefs();
  const d = ed.d;
  d.ensureLayer(SYMBOL_LAYER, 7);
  let rot = 0;
  let tag = '';
  if (s.contactOf) {
    const coils = coilTags(d).filter(t => t.startsWith(s.prefix) || s.prefix === 'CR');
    const def = coils[0] ?? nextTag(d, s.prefix);
    const r = await ed.getString(`${s.ko}의 코일 태그 입력${coils.length ? ' (도면의 코일: ' + coils.slice(0, 8).join(', ') + ')' : ''}`, def);
    if (r === null) return;
    tag = r.trim().toUpperCase();
  }
  const blk = ensureSymbolBlock(d, s);
  for (;;) {
    const attrs: Record<string, string> = {};
    for (const a of blk.attdefs ?? []) attrs[a.tag] = a.def;
    if (blk.attdefs?.some(a => a.tag === 'TAG')) attrs.TAG = s.contactOf ? tag : s.prefix ? nextTag(d, s.prefix) : '';
    if (s.kind.startsWith('PLC_')) attrs.ADDR = nextPlcAddr(ed, s.kind === 'PLC_IN' ? 'IN' : 'OUT');
    const ghost = (p: Pt): Entity[] => [{ id: -1, type: 'insert', layer: SYMBOL_LAYER, color: BYLAYER, name: blk.name, p, sx: 1, sy: 1, rot, attrs }];
    const p = await ed.getPoint(`${s.ko} 삽입점 지정 (${attrs.TAG || attrs.ADDR || ''})`, undefined, ghost, ['회전(R)', '태그(T)']);
    if (p === null) return;
    if (typeof p === 'string') {
      const k = p.trim().toUpperCase();
      if (k === 'R') { rot = rot ? 0 : Math.PI / 2; ed.log(rot ? '가로 배치(90°)' : '세로 배치'); }
      else if (k === 'T') {
        const t = await ed.getString('태그 입력', attrs.TAG);
        if (t) { if (s.contactOf) tag = t.toUpperCase(); else { s = { ...s }; s.prefix = t.toUpperCase().replace(/\d+$/, ''); } }
      }
      continue;
    }
    d.checkpoint();
    const e = d.add<InsertEnt>({ type: 'insert', layer: SYMBOL_LAYER, color: BYLAYER, name: blk.name, p, sx: 1, sy: 1, rot, attrs });
    ed.modified();
    ed.log(`${s.ko} ${e.attrs?.TAG || e.attrs?.ADDR || ''} 배치. (계속 배치하거나 Enter로 종료, 더블클릭하면 태그/사양 편집)`);
  }
}

function nextPlcAddr(ed: Editor, type: 'IN' | 'OUT'): string {
  const list = ioList(ed.d).filter(r => r.type === type).map(r => r.addr);
  if (!list.length) return type === 'IN' ? 'P00' : 'P40';
  const last = list[list.length - 1];
  const m = last.match(/^(.*?)([0-9A-F]+)$/i);
  if (!m) return last;
  const hex = /[A-F]/i.test(m[2]) || /^P/i.test(m[1]); // LS/Mitsubishi style hex addresses
  const n = parseInt(m[2], hex ? 16 : 10) + 1;
  return m[1] + (hex ? n.toString(16).toUpperCase() : String(n)).padStart(m[2].length, '0');
}

// ---------------- attribute editing ----------------
export async function editAttributes(ed: Editor, e: InsertEnt): Promise<boolean> {
  const b = ed.d.blocks.get(e.name);
  const defs = b?.attdefs?.length ? b.attdefs : Object.keys(e.attrs ?? {}).map(tag => ({ tag, prompt: tag }));
  if (!defs.length) { ed.log('이 블록에는 편집할 속성이 없습니다.'); return false; }
  const v = await fieldsDialog(`속성 편집 - ${e.name.replace(/^EZ_/, '')}`, defs.map(a => ({ tag: a.tag, prompt: a.prompt, value: e.attrs?.[a.tag] ?? '' })));
  if (!v) return false;
  ed.d.checkpoint();
  e.attrs = { ...(e.attrs ?? {}), ...v };
  ed.modified();
  ed.redraw();
  return true;
}

async function ATTEDIT(ed: Editor) {
  for (;;) {
    const e = await ed.pickEntity('속성을 편집할 심볼/블록 선택');
    if (!e || typeof e === 'string') return;
    if (e.type !== 'insert') { ed.log('블록(심볼)이 아닙니다.'); continue; }
    await editAttributes(ed, e);
  }
}

// ---------------- wires ----------------
async function WIRE(ed: Editor) {
  ed.d.ensureLayer(WIRE_LAYER, 1);
  const ortho = ed.settings.ortho, snaps = new Set(ed.settings.snapModes);
  ed.settings.ortho = true;
  ed.settings.snapModes.add('end'); ed.settings.snapModes.add('int'); ed.settings.snapModes.add('nea');
  try {
    let a = await ed.getPoint('전선 시작점 지정 (심볼 단자에 자동 스냅, 직교 켜짐)');
    if (!a || typeof a === 'string') return;
    const start = a;
    for (;;) {
      const from: Pt = a;
      const b = await ed.getPoint('다음 점 지정 (Enter 끝)', from,
        p => [{ id: -1, type: 'line', layer: WIRE_LAYER, color: BYLAYER, p1: from, p2: p }], ['직교 끄기(O)', '닫기(C)']);
      if (!b) return;
      if (typeof b === 'string') {
        const k = b.trim().toUpperCase();
        if (k === 'O') { ed.settings.ortho = !ed.settings.ortho; ed.log(`직교 ${ed.settings.ortho ? '켜기' : '끄기'}`); continue; }
        if (k === 'C') { ed.d.checkpoint(); ed.d.add({ type: 'line', layer: WIRE_LAYER, color: BYLAYER, p1: from, p2: start }); ed.modified(); return; }
        continue;
      }
      ed.d.checkpoint();
      ed.d.add({ type: 'line', layer: WIRE_LAYER, color: BYLAYER, p1: from, p2: b });
      ed.modified();
      a = b;
    }
  } finally {
    ed.settings.ortho = ortho;
    ed.settings.snapModes = snaps;
  }
}

async function WIRENO(ed: Editor) {
  const v = await fieldsDialog('전선 번호 자동 부여', [
    { tag: 'prefix', prompt: '접두어 (예: 비워두기, W, L)', value: prefs.wirePrefix },
    { tag: 'start', prompt: '시작 번호', value: String(prefs.wireStart) },
    { tag: 'step', prompt: '증가', value: String(prefs.wireStep) },
    { tag: 'h', prompt: '문자 높이', value: String(prefs.wireH) },
  ], 'WIRE 도면층의 선을 연결 상태(네트)별로 묶어 위→아래, 왼쪽→오른쪽 순서로 번호를 붙입니다. 기존 자동 번호는 다시 매겨집니다.');
  if (!v) return;
  prefs.wirePrefix = v.prefix; prefs.wireStart = parseInt(v.start) || 1; prefs.wireStep = parseInt(v.step) || 1; prefs.wireH = parseFloat(v.h) || 2.5;
  savePrefs();
  ed.d.checkpoint();
  const n = numberWires(ed.d, { prefix: prefs.wirePrefix, start: prefs.wireStart, step: prefs.wireStep, h: prefs.wireH });
  const j = addJunctionDots(ed.d);
  ed.modified(); ed.redraw();
  ed.log(n ? `전선 ${n}개 네트에 번호를 붙였습니다. 접속점 ${j}개 추가.` : 'WIRE 도면층에 전선이 없습니다. WIRE(WI) 명령으로 전선을 그리세요.');
}

async function JUNCTION(ed: Editor) {
  ed.d.checkpoint();
  const j = addJunctionDots(ed.d);
  ed.modified(); ed.redraw();
  ed.log(`접속점 ${j}개를 추가했습니다.`);
}

async function LADDER(ed: Editor) {
  const p = await ed.getPoint('래더(모선) 왼쪽 위 시작점 지정');
  if (!p || typeof p === 'string') return;
  const v = await fieldsDialog('래더 도면', [
    { tag: 'w', prompt: '모선 간격(폭) mm', value: '200' },
    { tag: 'n', prompt: '라인(렁) 수', value: '20' },
    { tag: 'pitch', prompt: '라인 간격 mm', value: '12' },
    { tag: 'l', prompt: '왼쪽 모선 이름', value: 'P' },
    { tag: 'r', prompt: '오른쪽 모선 이름', value: 'N' },
    { tag: 's', prompt: '시작 라인 번호', value: '1' },
  ]);
  if (!v) return;
  ed.d.checkpoint();
  makeLadder(ed.d, p, parseFloat(v.w) || 200, parseInt(v.n) || 20, parseFloat(v.pitch) || 12, v.l, v.r, parseInt(v.s) || 1);
  ed.modified(); ed.redraw();
}

// ---------------- reports ----------------
async function tableOrCsv(ed: Editor, title: string, header: string[], rows: string[][], colW: number[], csv: () => string, file: string) {
  if (!rows.length) { ed.log(`${title}: 해당 항목이 없습니다.`); return; }
  const k = (await ed.getString(`${title} ${rows.length}행 [도면에 표 넣기(T)/CSV 엑셀 저장(C)/둘 다(B)]`, 'T'))?.trim().toUpperCase();
  if (!k) return;
  if (k === 'C' || k === 'B') {
    const p = await saveBinary(file, 'csv', 'CSV', new TextEncoder().encode(csv()));
    if (p) ed.log(`${title} CSV 저장됨: ${p}`);
  }
  if (k === 'T' || k === 'B') {
    const at = await ed.getPoint('표의 왼쪽 위 지정');
    if (!at || typeof at === 'string') return;
    ed.d.checkpoint();
    drawTable(ed.d, at, header, rows, colW);
    ed.modified(); ed.redraw();
  }
}

const base = (ed: Editor) => (ed.fileName ?? '도면').replace(/\.(dwg|dxf|pdf)$/i, '');

async function BOM(ed: Editor) {
  const rows = bom(ed.d).map((r, i) => [String(i + 1), r.ko, r.spec, String(r.qty), r.tags.join(', ')]);
  await tableOrCsv(ed, '부품표(BOM)', ['No', '품명', '사양', '수량', '태그'], rows, [12, 40, 45, 15, 70], () => bomCsv(ed.d), `${base(ed)}-부품표.csv`);
}

async function IOLIST(ed: Editor) {
  const rows = ioList(ed.d).map(r => [r.type === 'IN' ? '입력' : '출력', r.addr, r.tag, r.desc]);
  await tableOrCsv(ed, 'PLC I/O 리스트', ['구분', '주소', '태그', '설명'], rows, [18, 25, 25, 80], () => ioCsv(ed.d), `${base(ed)}-IO리스트.csv`);
}

async function CROSSREF(ed: Editor) {
  const x = crossRef(ed.d);
  const warn = x.filter(r => r.coil === 0 || r.coil > 1);
  for (const r of x) ed.log(`${r.tag}: 코일 ${r.coil}, a접점 ${r.no}, b접점 ${r.nc}${r.coil === 0 ? '  ⚠ 코일 없음' : r.coil > 1 ? '  ⚠ 코일 중복' : ''}`);
  ed.log(`교차 참조 ${x.length}개 태그${warn.length ? `, 확인 필요 ${warn.length}개` : ', 이상 없음'}.`);
  const rows = x.map(r => [r.tag, String(r.coil), String(r.no), String(r.nc), r.coil === 0 ? '코일 없음' : r.coil > 1 ? '코일 중복' : '']);
  const k = (await ed.getString('도면에 표로 넣을까요? [예(Y)/아니오(N)]', 'N'))?.trim().toUpperCase();
  if (k === 'Y' && rows.length) {
    const at = await ed.getPoint('표의 왼쪽 위 지정');
    if (!at || typeof at === 'string') return;
    ed.d.checkpoint();
    drawTable(ed.d, at, ['태그', '코일', 'a접점', 'b접점', '비고'], rows, [25, 15, 15, 15, 30]);
    ed.modified(); ed.redraw();
  }
}

async function TITLEBLOCK(ed: Editor) {
  const b = ensureTitleBlock(ed.d);
  const existing = ed.d.ents.find(e => e.type === 'insert' && e.name === b.name) as InsertEnt | undefined;
  if (existing) { ed.log('도곽이 이미 있습니다. 내용을 편집합니다.'); await editAttributes(ed, existing); return; }
  const p = await ed.getPoint('도곽(A3) 왼쪽 아래 지정 <0,0>');
  if (typeof p === 'string') return;
  const at = p ?? { x: 0, y: 0 };
  const today = new Date();
  const attrs: Record<string, string> = Object.fromEntries((b.attdefs ?? []).map(a => [a.tag, a.def]));
  attrs.DATE = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`;
  attrs.TITLE = base(ed);
  const v = await fieldsDialog('도곽 정보', (b.attdefs ?? []).map(a => ({ tag: a.tag, prompt: a.prompt, value: attrs[a.tag] ?? '' })));
  if (!v) return;
  ed.d.checkpoint();
  ed.d.ensureLayer('BORDER', 7);
  ed.d.add<InsertEnt>({ type: 'insert', layer: 'BORDER', color: BYLAYER, name: b.name, p: at, sx: 1, sy: 1, rot: 0, attrs: { ...attrs, ...v } });
  ed.modified();
  ed.view.zoomBox({ x1: at.x, y1: at.y, x2: at.x + 420, y2: at.y + 297 });
  ed.redraw();
}

async function SYMBOL(ed: Editor) {
  const list = SYMBOLS.filter(s => s.kind !== 'DOT');
  const r = await ed.getString(`심볼 종류 입력 [${list.map(s => s.kind).join('/')}]`, prefs.lastKind);
  if (!r) return;
  const s = symbolByKind(r.trim().toUpperCase());
  if (!s) { ed.log(`알 수 없는 심볼 "${r}"`); return; }
  await insertSymbol(ed, s);
}

export function registerElectricalCommands(openPalette: () => void) {
  registerCommand({ name: 'SYMBOL', ko: '전기 심볼', aliases: ['SYM'], fn: SYMBOL });
  registerCommand({ name: 'SYMPALETTE', ko: '심볼 팔레트', aliases: ['EP'], fn: async () => openPalette() });
  registerCommand({ name: 'WIRE', ko: '전선', aliases: ['WI'], fn: WIRE });
  registerCommand({ name: 'WIRENO', ko: '선번호', aliases: ['WN'], fn: WIRENO });
  registerCommand({ name: 'JUNCTION', ko: '접속점', aliases: ['JD'], fn: JUNCTION });
  registerCommand({ name: 'LADDER', ko: '래더', aliases: ['LAD'], fn: LADDER });
  registerCommand({ name: 'ATTEDIT', ko: '속성 편집', aliases: ['ATE', 'EATTEDIT'], fn: ATTEDIT });
  registerCommand({ name: 'BOM', ko: '부품표', aliases: [], fn: BOM });
  registerCommand({ name: 'IOLIST', ko: 'I/O 리스트', aliases: ['IO'], fn: IOLIST });
  registerCommand({ name: 'CROSSREF', ko: '교차 참조', aliases: ['XR'], fn: CROSSREF });
  registerCommand({ name: 'TITLEBLOCK', ko: '도곽', aliases: ['TB'], fn: TITLEBLOCK });
  // one command (and ribbon button with its own drawing) per symbol
  for (const s of SYMBOLS) {
    if (s.kind === 'DOT') continue;
    registerCommand({ name: symbolCmd(s.kind), ko: s.ko, aliases: [], fn: async ed => insertSymbol(ed, s) });
    registerIcon(symbolCmd(s.kind), symbolIcon(s));
  }
}

// ---------------- ribbon buttons for each symbol ----------------
/** Symbol drawing fitted into the 24×24 icon box. */
export function symbolIcon(s: SymbolDef): string {
  const segs: Pt[][] = [], fills: Pt[][] = [], texts: { p: Pt; h: number; t: string }[] = [];
  for (const e of s.ents) {
    switch (e.type) {
      case 'line': segs.push([e.p1, e.p2]); break;
      case 'circle': segs.push(arcPoints(e.c, e.r, 0, TAU, 32)); break;
      case 'arc': segs.push(arcPoints(e.c, e.r, e.a1, e.a2, 16)); break;
      case 'poly': segs.push(e.closed ? [...e.pts, e.pts[0]] : e.pts); break;
      case 'fill': for (const l of e.loops) fills.push(l); break;
      case 'text': texts.push({ p: e.p, h: e.h, t: e.text }); break;
      default: break;
    }
  }
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of [...segs.flat(), ...fills.flat()]) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
  const k = 20 / Math.max(x2 - x1, y2 - y1, 6), cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  const X = (p: Pt) => `${(12 + (p.x - cx) * k).toFixed(1)} ${(12 - (p.y - cy) * k).toFixed(1)}`;
  const d = (pts: Pt[]) => `M${pts.map(X).join('L')}`;
  return segs.map(p => `<path d="${d(p)}"/>`).join('') + fills.map(p => `<path d="${d(p)}Z" fill="currentColor"/>`).join('')
    + texts.map(t => { const [x, y] = X(t.p).split(' '); return `<text x="${x}" y="${y}" font-size="${(t.h * k * 1.15).toFixed(1)}" text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif">${t.t}</text>`; }).join('');
}
export const symbolCmd = (kind: string) => `S_${kind}`;

// ---------------- palette ----------------
/** Small SVG preview of a symbol. */
export function symbolSvg(s: SymbolDef): string {
  const out: string[] = [];
  const b = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  const add = (x: number, y: number) => { b.x1 = Math.min(b.x1, x); b.y1 = Math.min(b.y1, y); b.x2 = Math.max(b.x2, x); b.y2 = Math.max(b.y2, y); };
  const path = (pts: Pt[], close = false, fill = false) => {
    pts.forEach(p => add(p.x, p.y));
    out.push(`<path d="M${pts.map(p => `${p.x.toFixed(2)} ${(-p.y).toFixed(2)}`).join('L')}${close ? 'Z' : ''}" ${fill ? 'fill="currentColor"' : ''}/>`);
  };
  for (const e of s.ents) {
    switch (e.type) {
      case 'line': path([e.p1, e.p2]); break;
      case 'circle': path(arcPoints(e.c, e.r, 0, TAU, 32), true); break;
      case 'arc': path(arcPoints(e.c, e.r, e.a1, e.a2, 16)); break;
      case 'poly': path(e.pts, e.closed); break;
      case 'fill': for (const l of e.loops) path(l, true, true); break;
      case 'solid': for (const l of planPaths(e)) path(l); break;
      case 'text': add(e.p.x - e.h, e.p.y); add(e.p.x + e.h, e.p.y + e.h);
        out.push(`<text x="${e.p.x}" y="${-e.p.y}" font-size="${e.h * 1.1}" text-anchor="middle" fill="currentColor" stroke="none">${e.text}</text>`); break;
      default: break;
    }
  }
  const pad = 1.5, w = Math.max(b.x2 - b.x1, 6) + pad * 2, h = Math.max(b.y2 - b.y1, 6) + pad * 2;
  const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
  const S = Math.max(w, h);
  return `<svg viewBox="${(cx - S / 2).toFixed(2)} ${(-cy - S / 2).toFixed(2)} ${S.toFixed(2)} ${S.toFixed(2)}" fill="none" stroke="currentColor" stroke-width="${(S / 40).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round">${out.join('')}</svg>`;
}

export function buildPalette(el: HTMLElement, onPick: (s: SymbolDef) => void, onCmd: (name: string) => void) {
  const groups = [...new Set(SYMBOLS.map(s => s.group))];
  el.innerHTML = '';
  const tools = document.createElement('div');
  tools.className = 'symtools';
  for (const [c, label] of [['WIRE', '전선'], ['WIRENO', '선번호'], ['LADDER', '래더'], ['ATTEDIT', '속성편집'], ['BOM', '부품표'], ['IOLIST', 'I/O'], ['CROSSREF', '교차참조'], ['TITLEBLOCK', '도곽'], ['SYMNEW', '+ 새 심볼'], ['SYMEDIT', '심볼 편집'], ['SYMLIB', '내 심볼']]) {
    const b = document.createElement('button');
    b.textContent = label; b.title = c;
    b.onclick = () => onCmd(c);
    tools.appendChild(b);
  }
  el.appendChild(tools);
  for (const g of groups) {
    const h = document.createElement('div');
    h.className = 'symgroup';
    h.textContent = g;
    el.appendChild(h);
    const grid = document.createElement('div');
    grid.className = 'symgrid';
    for (const s of SYMBOLS.filter(x => x.group === g)) {
      const b = document.createElement('button');
      b.className = 'sym';
      b.title = `${s.ko} (${s.kind})${s.custom === 'mod' ? ' - 모양 변경됨' : s.custom === 'new' ? ' - 내 심볼' : ''}`;
      if (s.custom) b.classList.add('mine', s.custom);
      b.innerHTML = symbolSvg(s) + `<span>${s.ko}</span>`;
      b.onclick = () => onPick(s);
      grid.appendChild(b);
    }
    el.appendChild(grid);
  }
}

/** Double-click helper: the insert under a world point, if any. */
export function insertAt(ed: Editor, p: Pt): InsertEnt | null {
  const e = ed.pick(p);
  if (e?.type === 'insert') return e;
  // attribute text is outside the block geometry: also accept clicks inside the symbol's box
  for (const x of ed.d.ents) {
    if (x.type !== 'insert' || !x.attrs) continue;
    const b = entBox(ed.d, x);
    if (boxValid(b) && p.x >= b.x1 - 2 && p.x <= b.x2 + 12 && p.y >= b.y1 - 2 && p.y <= b.y2 + 2) return x;
  }
  return null;
}
