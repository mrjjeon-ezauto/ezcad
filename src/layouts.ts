// Layouts (paper space) and viewports: model/layout tabs, LAYOUT, MVIEW, VPSCALE, PAGESETUP, MSPACE/PSPACE.
import { registerCommand, type Cmd } from './commands';
import type { Editor } from './editor';
import type { Drawing, Entity, Layout, Pt, ViewportEnt } from './model';
import { entBox, emptyBox, boxAdd, boxValid, type Box } from './geom';
import { PAPERS } from './plot';
import { modal } from './dialogs';

/** Standard viewport scales (paper mm per model unit). */
export const STD_SCALES: [string, number][] = [
  ['10:1', 10], ['5:1', 5], ['2:1', 2], ['1:1', 1], ['1:2', 1 / 2], ['1:5', 1 / 5], ['1:10', 1 / 10], ['1:20', 1 / 20], ['1:25', 1 / 25],
  ['1:30', 1 / 30], ['1:50', 1 / 50], ['1:100', 1 / 100], ['1:200', 1 / 200], ['1:250', 1 / 250], ['1:500', 1 / 500], ['1:1000', 1 / 1000],
];

export function scaleLabel(s: number): string {
  const std = STD_SCALES.find(([, v]) => Math.abs(v - s) / v < 1e-6);
  if (std) return std[0];
  return s >= 1 ? `${+s.toFixed(3)}:1` : `1:${+(1 / s).toFixed(3)}`;
}

/** Parse "1:50", "2:1", "50" (=1:50) or "0.02". */
export function parseScale(t: string): number | null {
  const m = /^\s*([\d.]+)\s*[:/]\s*([\d.]+)\s*$/.exec(t);
  if (m) { const a = parseFloat(m[1]), b = parseFloat(m[2]); return a > 0 && b > 0 ? a / b : null; }
  const m2 = /^\s*([\d.]+)\s*xp\s*$/i.exec(t);
  if (m2) { const v = parseFloat(m2[1]); return v > 0 ? v : null; }
  const v = parseFloat(t);
  if (!(v > 0)) return null;
  return v >= 1 ? 1 / v : v;
}

function modelBox(d: Drawing): Box | null {
  const b = emptyBox();
  for (const e of d.modelEnts) {
    if (!d.isVisible(e)) continue;
    const eb = entBox(d, e);
    if (boxValid(eb)) { boxAdd(b, { x: eb.x1, y: eb.y1 }); boxAdd(b, { x: eb.x2, y: eb.y2 }); }
  }
  return boxValid(b) ? b : null;
}

/** Largest standard scale at which the model extents fit in w × h. */
function fitScale(d: Drawing, w: number, h: number): { scale: number; vc: Pt } {
  const b = modelBox(d);
  if (!b) return { scale: 1, vc: { x: w / 2, y: h / 2 } };
  const fit = Math.min(w / Math.max(b.x2 - b.x1, 1e-9), h / Math.max(b.y2 - b.y1, 1e-9)) * 0.95;
  const std = STD_SCALES.map(s => s[1]).filter(v => v <= fit).sort((a, c) => c - a)[0];
  return { scale: std ?? fit, vc: { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 } };
}

function ensureVpLayer(d: Drawing): string {
  d.ensureLayer('VIEWPORT', 8);
  return 'VIEWPORT';
}

export function makeViewport(d: Drawing, a: Pt, b: Pt): ViewportEnt {
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  const { scale, vc } = fitScale(d, w, h);
  return d.add<ViewportEnt>({ type: 'viewport', layer: ensureVpLayer(d), color: 256, c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, w, h, vc, scale });
}

export interface LayoutUi {
  ed: () => Editor;
  /** Called after the active space changed (tabs, view, palettes). */
  changed: () => void;
}

const views = new WeakMap<Drawing, Map<string, { scale: number; ox: number; oy: number }>>();

/** Switch between model space (null) and a layout, remembering each space's zoom. */
export function switchSpace(ed: Editor, name: string | null) {
  const d = ed.d;
  if (d.space === name) return;
  let vm = views.get(d);
  if (!vm) { vm = new Map(); views.set(d, vm); }
  vm.set(d.space ?? '', { scale: ed.view.scale, ox: ed.view.ox, oy: ed.view.oy });
  ed.ov.selection.clear(); ed.ov.activeVp = null; ed.ov.hover = null;
  d.setSpace(name);
  const L = d.layout(name);
  if (L && !L.ents.length) {
    // a new layout gets one viewport showing the whole model, like AutoCAD
    const m = 10;
    makeViewport(d, { x: m, y: m }, { x: L.pw - m, y: L.ph - m });
  }
  const v = vm.get(name ?? '');
  if (v) { ed.view.scale = v.scale; ed.view.ox = v.ox; ed.view.oy = v.oy; } else ed.view.zoomExtents(d);
  ed.redraw();
}

export function renderLayoutTabs(host: HTMLElement, ed: Editor, onSwitch: (name: string | null) => void) {
  const d = ed.d;
  host.innerHTML = '';
  const tab = (label: string, name: string | null) => {
    const b = document.createElement('button');
    b.className = 'ltab' + (d.space === name ? ' on' : '');
    b.textContent = label;
    b.title = name ? `${label} (더블클릭: 이름 바꾸기, 우클릭: 메뉴)` : '모형 공간';
    b.onclick = () => onSwitch(name);
    if (name) {
      b.ondblclick = () => renameLayout(ed, name, () => onSwitch(d.space));
      b.oncontextmenu = ev => { ev.preventDefault(); layoutMenu(ed, name, b, onSwitch); };
    }
    host.appendChild(b);
  };
  tab('모형', null);
  for (const L of d.layouts) tab(L.name, L.name);
  const add = document.createElement('button');
  add.className = 'ltab add'; add.textContent = '+'; add.title = '새 배치';
  add.onclick = () => { const n = newLayout(d); onSwitch(n.name); };
  host.appendChild(add);
}

function newLayout(d: Drawing, paper = 'A3'): Layout {
  let n = d.layouts.length + 1;
  while (d.layouts.some(l => l.name === `배치${n}`)) n++;
  const [a, b] = PAPERS[paper] ?? PAPERS.A3;
  const L: Layout = { name: `배치${n}`, paper, pw: Math.max(a, b), ph: Math.min(a, b), ents: [] };
  d.checkpoint();
  d.layouts.push(L);
  return L;
}

async function renameLayout(ed: Editor, name: string, done: () => void) {
  const d = ed.d;
  const L = d.layout(name);
  if (!L) return;
  const { fieldsDialog } = await import('./dialogs');
  const r = await fieldsDialog('배치 이름 바꾸기', [{ tag: 'NAME', prompt: '새 이름', value: L.name }]);
  const nn = r?.NAME?.trim();
  if (!nn || nn === L.name || d.layouts.some(l => l.name === nn) || /^(모형|model)$/i.test(nn)) return;
  d.checkpoint();
  if (d.space === L.name) d.space = nn;
  L.name = nn;
  ed.modified(); done();
}

function deleteLayout(ed: Editor, name: string, onSwitch: (n: string | null) => void) {
  const d = ed.d;
  if (d.layouts.length <= 1) { ed.log('배치는 하나 이상 있어야 합니다.'); return; }
  if (d.space === name) onSwitch(null);
  d.checkpoint();
  d.layouts = d.layouts.filter(l => l.name !== name);
  ed.modified(); onSwitch(d.space);
  ed.log(`배치 "${name}" 삭제됨 (U 로 되돌리기)`);
}

function layoutMenu(ed: Editor, name: string, anchor: HTMLElement, onSwitch: (n: string | null) => void) {
  document.querySelector('.rpopup')?.remove();
  const pop = document.createElement('div');
  pop.className = 'rpopup';
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${r.left}px`;
  pop.style.bottom = `${window.innerHeight - r.top + 2}px`;
  const items: [string, () => void][] = [
    ['새 배치', () => { const L = newLayout(ed.d); onSwitch(L.name); }],
    ['이름 바꾸기', () => renameLayout(ed, name, () => onSwitch(ed.d.space))],
    ['복사', () => {
      const d = ed.d, L = d.layout(name)!;
      d.syncLayout();
      const copy = newLayout(d, L.paper);
      copy.pw = L.pw; copy.ph = L.ph;
      copy.ents = L.ents.map(e => ({ ...JSON.parse(JSON.stringify(e)), id: d.newId() }));
      copy.name = `${L.name} (2)`;
      onSwitch(copy.name);
    }],
    ['페이지 설정 (용지)', () => { onSwitch(name); pageSetup(ed, () => onSwitch(ed.d.space)); }],
    ['삭제', () => deleteLayout(ed, name, onSwitch)],
  ];
  for (const [label, fn] of items) {
    const b = document.createElement('button');
    b.className = 'rbtn small';
    b.textContent = label;
    b.onclick = () => { pop.remove(); fn(); };
    pop.appendChild(b);
  }
  document.body.appendChild(pop);
  setTimeout(() => window.addEventListener('mousedown', function off(ev) { if (!pop.contains(ev.target as Node)) { pop.remove(); window.removeEventListener('mousedown', off); } }), 0);
}

function pageSetup(ed: Editor, done: () => void) {
  const d = ed.d;
  const L = d.layout(d.space);
  if (!L) { ed.log('배치 탭에서 사용하세요.'); return; }
  const { box, close } = modal(`
    <h3>페이지 설정 — ${L.name}</h3>
    <div class="form">
      <label>용지 크기<select name="paper">${Object.keys(PAPERS).map(p => `<option ${p === L.paper ? 'selected' : ''}>${p}</option>`).join('')}<option value="custom" ${PAPERS[L.paper] ? '' : 'selected'}>사용자 지정</option></select></label>
      <label>방향<select name="orient"><option value="L">가로</option><option value="P" ${L.pw < L.ph ? 'selected' : ''}>세로</option></select></label>
      <label>너비 (mm)<input name="pw" type="number" step="any" value="${L.pw}"/></label>
      <label>높이 (mm)<input name="ph" type="number" step="any" value="${L.ph}"/></label>
    </div>
    <div class="row"><button class="primary" data-a="ok">확인</button><button data-a="cancel">취소</button></div>`, 380);
  const q = <T extends HTMLElement>(n: string) => box.querySelector(`[name=${n}]`) as T;
  const sync = () => {
    const p = q<HTMLSelectElement>('paper').value;
    if (PAPERS[p]) {
      const [a, b] = PAPERS[p];
      const land = q<HTMLSelectElement>('orient').value === 'L';
      q<HTMLInputElement>('pw').value = String(land ? Math.max(a, b) : Math.min(a, b));
      q<HTMLInputElement>('ph').value = String(land ? Math.min(a, b) : Math.max(a, b));
    }
  };
  q<HTMLSelectElement>('paper').onchange = sync;
  q<HTMLSelectElement>('orient').onchange = sync;
  box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = close;
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
    const pw = parseFloat(q<HTMLInputElement>('pw').value), ph = parseFloat(q<HTMLInputElement>('ph').value);
    if (!(pw > 10 && ph > 10)) return;
    d.checkpoint();
    const p = q<HTMLSelectElement>('paper').value;
    L.paper = PAPERS[p] ? p : '사용자';
    L.pw = pw; L.ph = ph;
    close();
    ed.modified(); ed.view.zoomExtents(d); ed.redraw(); done();
  };
}

/** Viewport containing a paper point (topmost). */
export function viewportAt(d: Drawing, p: Pt): ViewportEnt | null {
  if (!d.space) return null;
  for (let i = d.ents.length - 1; i >= 0; i--) {
    const e = d.ents[i];
    if (e.type === 'viewport' && Math.abs(p.x - e.c.x) <= e.w / 2 && Math.abs(p.y - e.c.y) <= e.h / 2) return e;
  }
  return null;
}

/** Zoom a viewport's model view about a paper point. */
export function zoomViewport(vp: ViewportEnt, p: Pt, f: number) {
  const m = { x: vp.vc.x + (p.x - vp.c.x) / vp.scale, y: vp.vc.y + (p.y - vp.c.y) / vp.scale };
  vp.scale *= f;
  vp.vc = { x: m.x - (p.x - vp.c.x) / vp.scale, y: m.y - (p.y - vp.c.y) / vp.scale };
}

export function registerLayoutCommands(ui: LayoutUi) {
  const sw = (name: string | null) => { switchSpace(ui.ed(), name); ui.changed(); };
  const needLayout = (ed: Editor) => { if (!ed.d.space) { ed.log('배치 탭에서 사용하는 명령입니다. 아래 "배치1" 탭을 누르세요.'); return false; } return true; };

  const LAYOUT: Cmd = async ed => {
    const d = ed.d;
    const k = (await ed.getString('배치 옵션 [새로 만들기(N)/이름 바꾸기(R)/삭제(D)/복사(C)/페이지 설정(P)/목록(?)/전환(S)]', 'S'))?.toUpperCase();
    if (!k) return;
    if (k.startsWith('N')) { const L = newLayout(d); sw(L.name); }
    else if (k.startsWith('R')) { if (d.space) await renameLayout(ed, d.space, ui.changed); else ed.log('바꿀 배치 탭을 먼저 여세요.'); }
    else if (k.startsWith('D')) { if (d.space) deleteLayout(ed, d.space, sw); }
    else if (k.startsWith('P')) { if (needLayout(ed)) pageSetup(ed, ui.changed); }
    else if (k.startsWith('?')) ed.log('배치: ' + d.layouts.map(l => `${l.name} (${l.paper} ${l.pw}×${l.ph})`).join(', '));
    else if (k.startsWith('C') && d.space) {
      const L = d.layout(d.space)!; d.syncLayout();
      const c = newLayout(d, L.paper); c.pw = L.pw; c.ph = L.ph;
      c.ents = L.ents.map(e => ({ ...JSON.parse(JSON.stringify(e)), id: d.newId() })); sw(c.name);
    } else {
      const n = await ed.getString(`전환할 배치 이름 (모형 = M) [${d.layouts.map(l => l.name).join('/')}]`);
      if (!n) return;
      if (/^(m|모형|model)$/i.test(n)) sw(null);
      else if (d.layout(n)) sw(n);
      else ed.log(`배치 "${n}" 가 없습니다.`);
    }
  };

  const MVIEW: Cmd = async ed => {
    if (!needLayout(ed)) return;
    const d = ed.d, L = d.layout(d.space)!;
    const a = await ed.getPoint('뷰포트의 구석 지정 또는 [맞춤(F)]', undefined, undefined, ['F']);
    if (a === null) return;
    let p1: Pt, p2: Pt;
    if (typeof a === 'string') {
      if (!a.toUpperCase().startsWith('F')) return;
      p1 = { x: 10, y: 10 }; p2 = { x: L.pw - 10, y: L.ph - 10 };
    } else {
      const b = await ed.getPoint('반대 구석 지정', a, q => [{ id: -1, type: 'poly', layer: '0', color: 7, pts: [a, { x: q.x, y: a.y }, q, { x: a.x, y: q.y }], bulges: [0, 0, 0, 0], closed: true } as Entity]);
      if (!b || typeof b === 'string') return;
      p1 = a; p2 = b;
    }
    d.checkpoint();
    const vp = makeViewport(d, p1, p2);
    ed.modified(); ed.redraw();
    ed.log(`뷰포트 만듦: 축척 ${scaleLabel(vp.scale)}. 축척은 VPSCALE 또는 특성 팔레트(Ctrl+1)에서 바꿉니다. 뷰포트 안을 더블클릭하면 휠로 확대/이동할 수 있습니다.`);
  };

  const pickVp = async (ed: Editor): Promise<ViewportEnt | null> => {
    const sel = [...ed.ov.selection].map(id => ed.d.ents.find(e => e.id === id)).find(e => e?.type === 'viewport') as ViewportEnt | undefined;
    if (sel) return sel;
    const act = ed.d.ents.find(e => e.id === ed.ov.activeVp) as ViewportEnt | undefined;
    if (act) return act;
    const vps = ed.d.ents.filter(e => e.type === 'viewport') as ViewportEnt[];
    if (vps.length === 1) return vps[0];
    const r = await ed.getPoint('뷰포트 안의 점 지정');
    if (!r || typeof r === 'string') return null;
    return viewportAt(ed.d, r);
  };

  const VPSCALE: Cmd = async ed => {
    if (!needLayout(ed)) return;
    const vp = await pickVp(ed);
    if (!vp) { ed.log('뷰포트가 없습니다. MVIEW(MV)로 만드세요.'); return; }
    const t = await ed.getString(`뷰포트 축척 (예: 1:50, 1:100, 2:1) [${STD_SCALES.map(s => s[0]).join(' ')}]`, scaleLabel(vp.scale));
    if (!t) return;
    const s = parseScale(t);
    if (!s) { ed.log('축척 형식이 잘못됐습니다. 예: 1:50'); return; }
    ed.d.checkpoint(); vp.scale = s; ed.modified(); ed.redraw();
    ed.log(`뷰포트 축척 = ${scaleLabel(s)}`);
  };

  const MSPACE: Cmd = async ed => {
    if (!needLayout(ed)) return;
    const vp = await pickVp(ed);
    if (!vp) return;
    ed.ov.activeVp = vp.id; ed.redraw();
    ed.log('뷰포트 활성화: 마우스 휠로 확대/축소, 가운데 버튼 끌기로 이동. 뷰포트 밖을 더블클릭하거나 PS 를 입력하면 끝.');
  };
  const PSPACE: Cmd = async ed => { ed.ov.activeVp = null; ed.redraw(); };
  const VPMAX: Cmd = async ed => {
    // jump to model space centred on what the viewport shows
    if (!needLayout(ed)) return;
    const vp = await pickVp(ed);
    if (!vp) return;
    const w = vp.w / vp.scale, h = vp.h / vp.scale;
    sw(null);
    ed.view.zoomBox({ x1: vp.vc.x - w / 2, y1: vp.vc.y - h / 2, x2: vp.vc.x + w / 2, y2: vp.vc.y + h / 2 }, 0);
    ed.redraw();
  };

  registerCommand({ name: 'LAYOUT', ko: '배치', fn: LAYOUT, aliases: ['LO'] });
  registerCommand({ name: 'MODEL', ko: '모형 탭', fn: async () => sw(null), aliases: ['TILEMODE'] });
  registerCommand({ name: 'NEWLAYOUT', ko: '새 배치', fn: async ed => { const L = newLayout(ed.d); sw(L.name); }, aliases: [] });
  registerCommand({ name: 'PAGESETUP', ko: '페이지 설정', fn: async ed => { if (needLayout(ed)) pageSetup(ed, ui.changed); }, aliases: [] });
  registerCommand({ name: 'MVIEW', ko: '뷰포트 만들기', fn: MVIEW, aliases: ['MV', 'VPORTS'] });
  registerCommand({ name: 'VPSCALE', ko: '뷰포트 축척', fn: VPSCALE, aliases: [] });
  registerCommand({ name: 'MSPACE', ko: '뷰포트 활성화', fn: MSPACE, aliases: ['MS'] });
  registerCommand({ name: 'PSPACE', ko: '종이 공간', fn: PSPACE, aliases: ['PS'] });
  registerCommand({ name: 'VPMAX', ko: '뷰포트 최대화', fn: VPMAX, aliases: [] });
}
