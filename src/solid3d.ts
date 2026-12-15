// "쉬운 3D" commands: primitives (BOX, CYLINDER, CONE, SPHERE, TORUS, WEDGE), EXTRUDE, REVOLVE,
// UNION / SUBTRACT / INTERSECT, 3DMOVE, ROTATE3D, MASSPROP, 3D view (3DORBIT, VSCURRENT, PLAN),
// and 2D drawings from the model (VIEWBASE multiview, FLATSHOT).
import type { Editor } from './editor';
import type { Entity, Pt, SolidEnt, Drawing, PolyEnt } from './model';
import { registerCommand, type Cmd } from './commands';
import { outline } from './commands2';
import { dist, fmtNum } from './geom';
import { bounds, volume, area, centroid, applyM4, rotAxisM4, projectView, VIEWS, type V3 } from './mesh';
import { modal } from './dialogs';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import type { Viewer3D, VStyle } from './view3d';

type Engine = typeof import('./solid3d-engine');
let engine: Promise<Engine> | null = null;
function eng(): Promise<Engine> {
  if (!engine) engine = import('./solid3d-engine').then(async m => { await m.loadManifold(wasmUrl); return m; });
  return engine;
}

// ---------- 3D view host (set up by main.ts) ----------
let viewer: Viewer3D | null = null;
let viewerP: Promise<Viewer3D> | null = null;
let hostEl: HTMLElement | null = null;
let edRef: (() => Editor) | null = null;
export function setup3d(host: HTMLElement, ed: () => Editor) {
  hostEl = host; edRef = ed;
  ed().onAsk = req => { if (viewer?.open && !req.textOnly) viewer.close(); };
}
export function is3dOpen() { return !!viewer?.open; }
/** Refresh the 3D view after a change (no-op when closed). */
export function refresh3d() {
  if (!viewer?.open || !edRef) return;
  const ed = edRef();
  viewer.sync(ed.d, ed.ov.selection, ed.view.bg);
}
async function getViewer(): Promise<Viewer3D> {
  if (viewer) return viewer;
  if (!viewerP) viewerP = import('./view3d').then(m => {
    const v = new m.Viewer3D(hostEl!);
    v.onPick = (id, shift) => {
      const ed = edRef!();
      if (id === null) { if (!shift) ed.ov.selection.clear(); }
      else if (shift && ed.ov.selection.has(id)) ed.ov.selection.delete(id);
      else { const e = ed.d.ents.find(x => x.id === id); if (e) ed.selectHit(e, true); }
      ed.onChange(); ed.redraw();
      refresh3d();
    };
    v.onClose = () => { const ed = edRef!(); ed.redraw(); ed.log('2D 평면 작업으로 돌아왔습니다. 3D 보기는 3DO.'); };
    viewer = v;
    return v;
  });
  return viewerP;
}
export async function open3d(view?: string) {
  const ed = edRef!();
  if (ed.d.space) { ed.log('3D 보기는 모형 공간에서 사용합니다. 모형 탭으로 전환하세요.'); return; }
  const v = await getViewer();
  v.sync(ed.d, ed.ov.selection, ed.view.bg);
  v.show();
  if (view) v.setView(view);
}

// ---------- helpers ----------
const isPt = (p: Pt | string | null): p is Pt => !!p && typeof p !== 'string';
const base = (ed: Editor) => ({ layer: ed.d.currentLayer, color: ed.d.currentColor, ...(ed.d.currentLt !== 'BYLAYER' ? { lt: ed.d.currentLt } : {}) });
const G = (e: Record<string, unknown>) => ({ id: -1, layer: '0', color: 7, ...e }) as unknown as Entity;
const rectPrev = (a: Pt, b: Pt) => [G({ type: 'poly', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], bulges: [0, 0, 0, 0], closed: true })];
const circPrev = (c: Pt, r: number) => [G({ type: 'circle', c, r })];
let lastH = 50;

function addSolid(ed: Editor, m: { v: number[]; f: number[]; g: number[] }, kind: string): SolidEnt {
  return ed.d.add<SolidEnt>({ type: 'solid', ...base(ed), v: m.v, f: m.f, g: m.g, kind });
}
async function height(ed: Editor, from?: Pt): Promise<number | null> {
  const h = await ed.getNumber('높이 지정 (음수 = 아래로)', lastH, from);
  if (h === null || !isFinite(h) || h === 0) return null;
  lastH = h;
  return h;
}
const solids = (ed: Editor, ids: Set<number>) => ed.d.ents.filter((e): e is SolidEnt => ids.has(e.id) && e.type === 'solid');

// ---------- primitives ----------
const BOX: Cmd = async ed => {
  const p1 = await ed.getPoint('첫 번째 구석 지정');
  if (!isPt(p1)) return;
  const r = await ed.getPoint('다른 구석 지정 또는 [정육면체(C)]', p1, p => rectPrev(p1, p), ['정육면체(C)']);
  if (!r) return;
  let p2: Pt, h: number | null;
  if (typeof r === 'string') {
    const L = await ed.getNumber('길이 지정', 100, p1);
    if (!L) return;
    p2 = { x: p1.x + L, y: p1.y + L }; h = L;
  } else { p2 = r; h = await height(ed, p2); }
  if (!h || p1.x === p2.x || p1.y === p2.y) return;
  const E = await eng();
  const m = await E.box(Math.min(p1.x, p2.x), Math.min(p1.y, p2.y), 0, Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y), h);
  ed.d.checkpoint(); addSolid(ed, m, '상자'); ed.modified();
  ed.log(`상자 ${fmtNum(Math.abs(p2.x - p1.x), 2)} × ${fmtNum(Math.abs(p2.y - p1.y), 2)} × ${fmtNum(h, 2)}. 3D로 보려면 3DO.`);
};

const WEDGE: Cmd = async ed => {
  const p1 = await ed.getPoint('첫 번째 구석 지정');
  if (!isPt(p1)) return;
  const p2 = await ed.getPoint('다른 구석 지정', p1, p => rectPrev(p1, p));
  if (!isPt(p2)) return;
  const h = await height(ed, p2);
  if (!h) return;
  const E = await eng();
  const m = await E.wedge(Math.min(p1.x, p2.x), Math.min(p1.y, p2.y), 0, Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y), h);
  ed.d.checkpoint(); addSolid(ed, m, '쐐기'); ed.modified();
};

async function centerRadius(ed: Editor, what: string): Promise<{ c: Pt; r: number } | null> {
  const c = await ed.getPoint(`${what} 중심점 지정`);
  if (!isPt(c)) return null;
  const r = await ed.ask({ prompt: '반지름 지정 또는 [지름(D)]', base: c, preview: p => circPrev(c, dist(c, p)), allowEnter: false });
  if (r.kind === 'point') return { c, r: dist(c, r.p) };
  if (r.kind === 'text') {
    if (/^D|지름/i.test(r.text)) { const d = await ed.getNumber('지름 지정', undefined, c); return d ? { c, r: d / 2 } : null; }
    const v = parseFloat(r.text); return v > 0 ? { c, r: v } : null;
  }
  return null;
}

const CYLINDER: Cmd = async ed => {
  const cr = await centerRadius(ed, '밑면');
  if (!cr) return;
  const h = await height(ed);
  if (!h) return;
  const m = await (await eng()).cylinder(cr.c, 0, cr.r, h);
  ed.d.checkpoint(); addSolid(ed, m, '원통'); ed.modified();
};

const CONE: Cmd = async ed => {
  const cr = await centerRadius(ed, '밑면');
  if (!cr) return;
  const rt = await ed.getNumber('윗면 반지름 지정 (0 = 뾰족)', 0);
  if (rt === null) return;
  const h = await height(ed);
  if (!h) return;
  const m = await (await eng()).cylinder(cr.c, 0, cr.r, h, Math.max(0, rt));
  ed.d.checkpoint(); addSolid(ed, m, rt > 0 ? '원뿔대' : '원뿔'); ed.modified();
};

const SPHERE: Cmd = async ed => {
  const cr = await centerRadius(ed, '구');
  if (!cr) return;
  const m = await (await eng()).sphere(cr.c, 0, cr.r);
  ed.d.checkpoint(); addSolid(ed, m, '구'); ed.modified();
};

const TORUS: Cmd = async ed => {
  const cr = await centerRadius(ed, '토러스');
  if (!cr) return;
  const t = await ed.getNumber('튜브 반지름 지정', Math.round(cr.r / 4 * 100) / 100);
  if (!t || t <= 0) return;
  const m = await (await eng()).torus(cr.c, 0, cr.r, t);
  ed.d.checkpoint(); addSolid(ed, m, '토러스'); ed.modified();
};

// ---------- profiles ----------
function profileLoops(ed: Editor, ids: Set<number>): { loops: Pt[][]; used: number[] } {
  const loops: Pt[][] = [], used: number[] = [];
  for (const e of ed.d.ents) {
    if (!ids.has(e.id)) continue;
    if (e.type === 'fill') { for (const l of e.loops) loops.push(l); used.push(e.id); continue; }
    const o = outline(e);
    if (o?.closed && o.pts.length >= 3) { loops.push(o.pts); used.push(e.id); }
  }
  return { loops, used };
}

const EXTRUDE: Cmd = async ed => {
  const s = await ed.getSelection('돌출할 닫힌 객체 선택 (폴리선, 원, 직사각형…)');
  ed.ov.selection.clear();
  const { loops, used } = profileLoops(ed, s);
  if (!loops.length) { ed.log('닫힌 객체가 없습니다. 닫힌 폴리선·원·타원을 고르세요. (열린 경계는 BO로 닫힌 폴리선을 만드세요)'); return; }
  const h = await height(ed);
  if (!h) return;
  const ms = await (await eng()).extrude(loops, 0, h);
  ed.d.checkpoint();
  for (const m of ms) addSolid(ed, m, '돌출');
  ed.d.ents = ed.d.ents.filter(e => !used.includes(e.id));
  ed.modified();
  ed.log(`돌출 솔리드 ${ms.length}개 (안쪽 윤곽은 구멍).`);
};

const REVOLVE: Cmd = async ed => {
  const s = await ed.getSelection('회전할 닫힌 단면 선택');
  ed.ov.selection.clear();
  const { loops, used } = profileLoops(ed, s);
  if (!loops.length) { ed.log('닫힌 단면이 필요합니다.'); return; }
  const r = await ed.getPoint('축 시작점 지정 또는 [X축(X)/Y축(Y)]', undefined, undefined, ['X축(X)', 'Y축(Y)']);
  if (!r) return;
  let a: Pt, b: Pt;
  if (typeof r === 'string') { a = { x: 0, y: 0 }; b = /^X/i.test(r) ? { x: 1, y: 0 } : { x: 0, y: 1 }; }
  else {
    const q = await ed.getPoint('축 끝점 지정', r, p => [G({ type: 'line', p1: r, p2: p })]);
    if (!isPt(q) || dist(r, q) < 1e-9) return;
    a = r; b = q;
  }
  const ang = await ed.getNumber('회전 각도 지정', 360);
  if (!ang) return;
  const E = await eng();
  ed.d.checkpoint();
  for (const l of loops) addSolid(ed, await E.revolve(l, a, b, Math.max(-360, Math.min(360, ang))), '회전');
  ed.d.ents = ed.d.ents.filter(e => !used.includes(e.id));
  ed.modified();
};

// ---------- Booleans ----------
async function boolCmd(ed: Editor, op: 'union' | 'subtract' | 'intersect') {
  let first: SolidEnt[], rest: SolidEnt[];
  if (op === 'subtract') {
    first = solids(ed, await ed.getSelection('빼기 대상 솔리드 선택 (남길 것)'));
    ed.ov.selection.clear(); ed.redraw();
    if (!first.length) { ed.log('솔리드를 선택하세요.'); return; }
    rest = solids(ed, await ed.getSelection('뺄 솔리드 선택'));
    ed.ov.selection.clear();
    rest = rest.filter(e => !first.includes(e));
    if (!rest.length) return;
  } else {
    const all = solids(ed, await ed.getSelection(op === 'union' ? '합칠 솔리드 선택' : '교차할 솔리드 선택'));
    ed.ov.selection.clear();
    if (all.length < 2) { ed.log('솔리드를 두 개 이상 선택하세요.'); return; }
    first = [all[0]]; rest = all.slice(1);
  }
  const E = await eng();
  let base = first[0] as { v: number[]; f: number[]; g: number[] };
  const fixG = (e: SolidEnt) => ({ v: e.v, f: e.f, g: e.g ?? new Array(e.f.length / 3).fill(0) });
  base = fixG(first[0]);
  if (first.length > 1) base = await E.boolean('union', base, first.slice(1).map(fixG));
  const res = await E.boolean(op, base, rest.map(fixG));
  ed.d.checkpoint();
  const gone = new Set([...first, ...rest].map(e => e.id));
  const keep = first[0];
  ed.d.ents = ed.d.ents.filter(e => !gone.has(e.id) || e === keep);
  if (!res.f.length) { ed.d.ents = ed.d.ents.filter(e => e !== keep); ed.log('결과가 비어 있습니다 (겹치는 부분이 없음).'); }
  else { keep.v = res.v; keep.f = res.f; keep.g = res.g; keep.kind = op === 'union' ? '합집합' : op === 'subtract' ? '차집합' : '교집합'; }
  ed.modified();
  ed.log(`${{ union: '합치기', subtract: '빼기', intersect: '교차' }[op]} 완료: 부피 ${fmtNum(Math.abs(volume(res.v, res.f)), 2)}`);
}

// ---------- 3D move / rotate / mass properties ----------
const parse3 = (s: string): V3 | null => {
  const m = s.trim().match(/^@?\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:,\s*(-?[\d.]+))?$/);
  return m ? [parseFloat(m[1]), parseFloat(m[2]), m[3] ? parseFloat(m[3]) : 0] : null;
};
const MOVE3D: Cmd = async ed => {
  const ss = solids(ed, await ed.getSelection('이동할 솔리드 선택'));
  ed.ov.selection.clear();
  if (!ss.length) { ed.log('솔리드를 선택하세요. (2D 객체는 MOVE)'); return; }
  const t = await ed.getString('이동 거리 X,Y,Z 입력 (예: 0,0,50 = 위로 50)', '0,0,0');
  const v = t ? parse3(t) : null;
  if (!v) return;
  ed.d.checkpoint();
  for (const e of ss) applyM4(e, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, v[0], v[1], v[2], 1]);
  ed.modified();
};

const ROTATE3D: Cmd = async ed => {
  const ss = solids(ed, await ed.getSelection('회전할 솔리드 선택'));
  ed.ov.selection.clear();
  if (!ss.length) return;
  const ax = ((await ed.getString('회전축 [X/Y/Z]', 'X')) ?? 'X').toUpperCase().replace(/[^XYZ]/g, '') || 'X';
  const b = bounds(ss[0].v);
  const c: V3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const bp = await ed.getPoint('축이 지나는 점 지정 (Enter = 솔리드 중심)');
  const p: V3 = isPt(bp) ? [bp.x, bp.y, c[2]] : c;
  const ang = await ed.getNumber('회전 각도 지정', 90);
  if (!ang) return;
  ed.d.checkpoint();
  for (const e of ss) {
    applyM4(e, rotAxisM4(ax[0] as 'X' | 'Y' | 'Z', p, (ang * Math.PI) / 180));
  }
  ed.modified();
};

const MASSPROP: Cmd = async ed => {
  const ss = solids(ed, await ed.getSelection('솔리드 선택'));
  ed.ov.selection.clear();
  if (!ss.length) { ed.log('솔리드를 선택하세요.'); return; }
  let V = 0, A = 0; const C = [0, 0, 0];
  const bb = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const e of ss) {
    const v = Math.abs(volume(e.v, e.f)), c = centroid(e.v, e.f), b = bounds(e.v);
    V += v; A += area(e.v, e.f);
    for (let k = 0; k < 3; k++) { C[k] += c[k] * v; bb.min[k] = Math.min(bb.min[k], b.min[k]); bb.max[k] = Math.max(bb.max[k], b.max[k]); }
  }
  const f = (n: number) => fmtNum(n, 3);
  const steel = V * 7.85e-6; // kg, mm units
  const dlg = modal(`<h3>질량 특성 (MASSPROP)</h3>
    <table class="lttable">
      <tr><td>솔리드</td><td>${ss.length}개</td></tr>
      <tr><td>부피</td><td>${f(V)}</td></tr>
      <tr><td>표면적</td><td>${f(A)}</td></tr>
      <tr><td>무게중심</td><td>${V ? [0, 1, 2].map(k => f(C[k] / V)).join(', ') : '-'}</td></tr>
      <tr><td>경계 상자</td><td>X ${f(bb.min[0])} ~ ${f(bb.max[0])}<br>Y ${f(bb.min[1])} ~ ${f(bb.max[1])}<br>Z ${f(bb.min[2])} ~ ${f(bb.max[2])}</td></tr>
      <tr><td>무게 (강철, mm 기준)</td><td>${fmtNum(steel, 3)} kg</td></tr>
    </table>
    <div class="row"><button class="primary" data-a="ok">닫기</button></div>`, 420);
  dlg.box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => dlg.close();
  ed.log(`부피 ${f(V)}, 표면적 ${f(A)}`);
};

// ---------- 3D view ----------
const ORBIT: Cmd = async () => { await open3d(); };
const PLAN: Cmd = async ed => { viewer?.close(); ed.redraw(); };
const VSCURRENT: Cmd = async ed => {
  const names: Record<string, VStyle> = { W: 'wire', H: 'hidden', S: 'shaded', E: 'edges', X: 'xray' };
  const t = await ed.getString('비주얼 스타일 [와이어(W)/숨김(H)/음영(S)/모서리 음영(E)/X레이(X)]', 'E');
  const k = (t ?? 'E').toUpperCase()[0];
  const st = names[k] ?? 'edges';
  await open3d();
  viewer?.setStyle(st);
};
const viewCmd = (name: string): Cmd => async () => { await open3d(name); };

// ---------- 2D drawings from 3D ----------
function ensureHiddenLayer(d: Drawing) {
  const l = d.ensureLayer('숨은선', 8);
  l.linetype = 'HIDDEN';
  return l.name;
}
function placeView(ed: Editor, res: { visible: Pt[][]; hidden: Pt[][] }, at: Pt, scale: number, ref: Pt, grp: string, hiddenOn: boolean) {
  const hl = hiddenOn ? ensureHiddenLayer(ed.d) : '';
  const T = (p: Pt) => ({ x: at.x + (p.x - ref.x) * scale, y: at.y + (p.y - ref.y) * scale });
  for (const p of res.visible) ed.d.add({ type: 'poly', layer: ed.d.currentLayer, color: 256, pts: p.map(T), bulges: p.map(() => 0), closed: false, grp } as Omit<PolyEnt, 'id'>);
  if (hiddenOn) for (const p of res.hidden) ed.d.add({ type: 'poly', layer: hl, color: 256, pts: p.map(T), bulges: p.map(() => 0), closed: false, grp } as Omit<PolyEnt, 'id'>);
}
const boxOf = (paths: Pt[][]) => {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of paths) for (const q of p) { x1 = Math.min(x1, q.x); y1 = Math.min(y1, q.y); x2 = Math.max(x2, q.x); y2 = Math.max(y2, q.y); }
  return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
};

const VIEWBASE: Cmd = async ed => {
  const all = ed.d.ents.filter((e): e is SolidEnt => e.type === 'solid');
  if (!all.length) { ed.log('3D 솔리드가 없습니다. BOX, EXTRUDE 등으로 먼저 만드세요.'); return; }
  let src = solids(ed, ed.ov.selection);
  if (!src.length) src = all;
  ed.ov.selection.clear();
  const opts = await new Promise<{ views: string[]; scale: number; hidden: boolean; third: boolean } | null>(resolve => {
    let done = false;
    const fin = (x: { views: string[]; scale: number; hidden: boolean; third: boolean } | null) => { if (!done) { done = true; resolve(x); } };
    const { box, close } = modal(`
      <h3>도면 뷰 만들기 (VIEWBASE)</h3>
      <p class="hint">${src.length}개 솔리드로 2D 투상도를 만듭니다. 숨은선은 '숨은선' 도면층(HIDDEN 선종류)에 그립니다.</p>
      <div class="form">
        <label><input type="checkbox" name="front" checked> 정면도</label>
        <label><input type="checkbox" name="top" checked> 평면도</label>
        <label><input type="checkbox" name="right" checked> 우측면도</label>
        <label><input type="checkbox" name="left"> 좌측면도</label>
        <label><input type="checkbox" name="iso" checked> 등각도</label>
        <label>투상법 <select name="method"><option value="3">제3각법 (KS 기본)</option><option value="1">제1각법</option></select></label>
        <label>축척 (예 1, 0.5 = 1:2)<input name="scale" value="1"></label>
        <label><input type="checkbox" name="hidden" checked> 숨은선 표시</label>
      </div>
      <div class="row"><button class="primary" data-a="ok">위치 지정</button><button data-a="cancel">취소</button></div>`, 420, () => fin(null));
    box.querySelectorAll('input').forEach(i => i.addEventListener('keydown', ev => ev.stopPropagation()));
    const q = (n: string) => box.querySelector(`[name=${n}]`) as HTMLInputElement;
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
      const views = ['front', 'top', 'right', 'left', 'iso'].filter(n => q(n).checked);
      const sc = q('scale').value.includes(':') ? (() => { const [a, b] = q('scale').value.split(':').map(Number); return a / b; })() : parseFloat(q('scale').value);
      fin({ views, scale: sc > 0 ? sc : 1, hidden: q('hidden').checked, third: (box.querySelector('[name=method]') as HTMLSelectElement).value === '3' });
      close();
    };
  });
  if (!opts || !opts.views.length) return;
  const meshes = src.map(e => ({ v: e.v, f: e.f, g: e.g }));
  const res: Record<string, { visible: Pt[][]; hidden: Pt[][] }> = {};
  for (const n of opts.views) res[n] = projectView(meshes, VIEWS[n].right, VIEWS[n].up);
  const bx: Record<string, ReturnType<typeof boxOf>> = {};
  for (const n of opts.views) bx[n] = boxOf([...res[n].visible, ...res[n].hidden]);
  const s = opts.scale;
  const F = bx.front ?? bx.top ?? bx.right ?? bx.left ?? bx.iso;
  const gap = Math.max(F.w, F.h) * s * 0.35 + 10;
  // layout offsets (lower-left corner of each view) relative to the front view's lower-left
  const pos = (n: string, at: Pt): Pt => {
    const f = { w: (bx.front?.w ?? F.w) * s, h: (bx.front?.h ?? F.h) * s };
    const b = bx[n];
    const up = opts.third ? 1 : -1;
    switch (n) {
      case 'front': return at;
      case 'top': return { x: at.x, y: up > 0 ? at.y + f.h + gap : at.y - gap - b.h * s };
      case 'right': return { x: opts.third ? at.x + f.w + gap : at.x - gap - b.w * s, y: at.y };
      case 'left': return { x: opts.third ? at.x - gap - b.w * s : at.x + f.w + gap, y: at.y };
      case 'iso': return { x: at.x + f.w + gap + (bx.right && opts.third ? bx.right.w * s + gap : 0), y: at.y + f.h + gap };
    }
    return at;
  };
  const preview = (at: Pt): Entity[] => opts.views.map(n => { const p = pos(n, at), b = bx[n]; return G({ type: 'poly', pts: [p, { x: p.x + b.w * s, y: p.y }, { x: p.x + b.w * s, y: p.y + b.h * s }, { x: p.x, y: p.y + b.h * s }], bulges: [0, 0, 0, 0], closed: true }); });
  const at = await ed.getPoint('정면도 왼쪽 아래 위치 지정', undefined, preview);
  if (!isPt(at)) return;
  ed.d.checkpoint();
  const stamp = Date.now().toString(36);
  for (const n of opts.views) placeView(ed, res[n], pos(n, at), s, { x: bx[n].x1, y: bx[n].y1 }, `*V${stamp}${n}`, opts.hidden);
  ed.modified();
  ed.log(`도면 뷰 ${opts.views.map(n => VIEWS[n].ko).join(', ')}를 만들었습니다 (각 뷰는 그룹).`);
};

const FLATSHOT: Cmd = async ed => {
  const all = ed.d.ents.filter((e): e is SolidEnt => e.type === 'solid');
  if (!all.length) { ed.log('3D 솔리드가 없습니다.'); return; }
  if (!viewer) { ed.log('먼저 3DO로 원하는 방향을 잡은 뒤 FLATSHOT을 실행하세요.'); return; }
  const { right, up } = viewer.basis();
  const r = projectView(all.map(e => ({ v: e.v, f: e.f, g: e.g })), right, up);
  const b = boxOf([...r.visible, ...r.hidden]);
  const at = await ed.getPoint('삽입점 지정 (왼쪽 아래)', undefined, p => [G({ type: 'poly', pts: [p, { x: p.x + b.w, y: p.y }, { x: p.x + b.w, y: p.y + b.h }, { x: p.x, y: p.y + b.h }], bulges: [0, 0, 0, 0], closed: true })]);
  if (!isPt(at)) return;
  ed.d.checkpoint();
  placeView(ed, r, at, 1, { x: b.x1, y: b.y1 }, `*F${Date.now().toString(36)}`, true);
  ed.modified();
};

export function registerSolidCommands() {
  const defs: [string, string, Cmd, string[]][] = [
    ['BOX', '상자', BOX, []],
    ['WEDGE', '쐐기', WEDGE, ['WE']],
    ['CYLINDER', '원통', CYLINDER, ['CYL']],
    ['CONE', '원뿔', CONE, []],
    ['SPHERE', '구', SPHERE, []],
    ['TORUS', '토러스', TORUS, ['TOR']],
    ['EXTRUDE', '돌출', EXTRUDE, ['EXT']],
    ['REVOLVE', '회전 솔리드', REVOLVE, ['REV']],
    ['UNION', '합집합', async ed => boolCmd(ed, 'union'), ['UNI']],
    ['SUBTRACT', '차집합', async ed => boolCmd(ed, 'subtract'), ['SU']],
    ['INTERSECT', '교집합', async ed => boolCmd(ed, 'intersect'), ['IN']],
    ['3DMOVE', '3D 이동', MOVE3D, ['3M']],
    ['ROTATE3D', '3D 회전', ROTATE3D, ['3R', '3DROTATE']],
    ['MASSPROP', '질량 특성', MASSPROP, []],
    ['3DORBIT', '3D 궤도', ORBIT, ['3DO', 'ORBIT', '3D']],
    ['PLAN', '평면 2D', PLAN, []],
    ['VSCURRENT', '비주얼 스타일', VSCURRENT, ['VS']],
    ['VIEWSW', '남서 등각 보기', viewCmd('sw'), []],
    ['VIEWFRONT', '정면 보기', viewCmd('front'), []],
    ['VIEWBASE', '도면 뷰 만들기', VIEWBASE, ['VB']],
    ['FLATSHOT', '평면 투영', FLATSHOT, ['FSHOT']],
  ];
  for (const [name, ko, fn, aliases] of defs) registerCommand({ name, ko, fn, aliases });
}

