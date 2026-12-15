// More AutoCAD commands: drawing (ELLIPSE, SPLINE, HATCH, DONUT, MTEXT, REVCLOUD, XLINE, RAY),
// modify (STRETCH, BREAK, JOIN, CHAMFER, ARRAY, MATCHPROP, LENGTHEN, DRAWORDER),
// annotation (DIMRADIUS, DIMDIAMETER, DIMANGULAR, DIMCONTINUE, DIMBASELINE, LEADER, TEXTEDIT),
// layer tools (LAYOFF, LAYISO, LAYON, LAYLCK, LAYULK, LAYCUR, LAYMCUR, LAYMCH) and inquiry (AREA, LIST, DIVIDE, MEASURE, PAN).
import type { Editor } from './editor';
import {
  BYLAYER, cloneEnt, type Entity, type Pt, type LineEnt, type ArcEnt, type PolyEnt, type DimEnt, type TextEnt, type EllipseEnt, type Drawing,
} from './model';
import {
  dist, angleOf, polar, sub, add, mul, dot, len, normAng, TAU, matTranslate, matRotate, transformEnt, entIntersections, lineLine,
  arcSweep, arcEnds, polySegs, bulgeArc, arcPoints, ellipsePoints, fmtNum, mid, pointInPoly, entPaths, entInBox, entBox, boxValid,
} from './geom';
import { registerCommand, type CmdDef } from './commands';
import { fieldsDialog, modal } from './dialogs';
import { findBoundary } from './commands3';

type Cmd = (ed: Editor) => Promise<void>;
const base = (ed: Editor) => ({ layer: ed.d.currentLayer, color: ed.d.currentColor, ...(ed.d.currentLt !== 'BYLAYER' ? { lt: ed.d.currentLt } : {}) });
const tstyle = (ed: Editor) => (/^standard$/i.test(ed.d.currentTextStyle) ? {} : { style: ed.d.currentTextStyle });
const G = (e: Record<string, unknown>) => ({ id: -1, layer: '0', color: 7, ...e }) as unknown as Entity;
const isPt = (p: Pt | string | null): p is Pt => !!p && typeof p !== 'string';

/** Put entities into a new anonymous block (*E…) and insert it, so they act as one object (like AutoCAD dims/hatches). */
function addGroup(d: Drawing, ents: Entity[], layer: string, color: number): void {
  let n = 1;
  while (d.blocks.has(`*E${n}`)) n++;
  const name = `*E${n}`;
  d.blocks.set(name, { name, base: { x: 0, y: 0 }, ents: ents.map(e => ({ ...e, id: d.newId(), layer: '0', color: e.color === BYLAYER ? 0 : e.color })) });
  d.add({ type: 'insert', layer, color, name, p: { x: 0, y: 0 }, sx: 1, sy: 1, rot: 0 });
}

/** Polyline points (arcs sampled) of an entity, for area / divide / hatch. */
export function outline(e: Entity): { pts: Pt[]; closed: boolean } | null {
  switch (e.type) {
    case 'line': return { pts: [e.p1, e.p2], closed: false };
    case 'circle': return { pts: arcPoints(e.c, e.r, 0, TAU, 96).slice(0, -1), closed: true };
    case 'arc': return { pts: arcPoints(e.c, e.r, e.a1, e.a2, 64), closed: false };
    case 'ellipse': return { pts: ellipsePoints(e.c, e.major, e.ratio, e.t1, e.t2), closed: Math.abs(e.t2 - e.t1 - TAU) < 1e-6 };
    case 'poly': {
      const pts: Pt[] = [];
      for (const s of polySegs(e.pts, e.bulges, e.closed)) {
        let q = s.kind === 'l' ? [s.p1, s.p2] : arcPoints(s.c, s.r, s.a1, s.a2, 24);
        if (s.kind === 'a' && dist(q[0], s.p1) > dist(q[0], s.p2)) q = q.reverse();
        pts.push(...(pts.length ? q.slice(1) : q));
      }
      if (e.closed && pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9) pts.pop();
      return { pts, closed: e.closed };
    }
    default: return null;
  }
}
const polyLength = (pts: Pt[], closed: boolean) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : s), 0) + (closed && pts.length > 1 ? dist(pts[pts.length - 1], pts[0]) : 0);
const polyArea = (pts: Pt[]) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

/** Point and direction at distance s along a polyline. */
function along(pts: Pt[], closed: boolean, s: number): { p: Pt; a: number } {
  const P = closed ? [...pts, pts[0]] : pts;
  for (let i = 1; i < P.length; i++) {
    const l = dist(P[i - 1], P[i]);
    if (s <= l || i === P.length - 1) { const t = l ? Math.min(1, s / l) : 0; return { p: add(P[i - 1], mul(sub(P[i], P[i - 1]), t)), a: angleOf(P[i - 1], P[i]) }; }
    s -= l;
  }
  return { p: P[0], a: 0 };
}

// ======================= draw =======================
const ELLIPSE: Cmd = async ed => {
  const c = await ed.getPoint('타원의 중심 지정');
  if (!isPt(c)) return;
  const a = await ed.getPoint('축의 끝점 지정', c);
  if (!isPt(a)) return;
  const major = sub(a, c);
  const mk = (p: Pt): EllipseEnt => {
    const r = Math.max(1e-9, dist(c, p)); // AutoCAD: distance from the center
    return { id: -1, type: 'ellipse', ...base(ed), c, major, ratio: Math.min(1, r / len(major)), t1: 0, t2: TAU };
  };
  const b = await ed.getPoint('다른 축의 거리 지정', c, p => [mk(p)]);
  if (b === null) return;
  let e: EllipseEnt;
  if (typeof b === 'string') { const r = parseFloat(b); if (!(r > 0)) return; e = { ...mk(c), ratio: Math.min(1, r / len(major)) }; }
  else e = mk(b);
  if (e.ratio > 1) e.ratio = 1;
  ed.d.checkpoint();
  ed.d.add<EllipseEnt>({ ...e });
  ed.modified();
};

/** Catmull-Rom curve through the fit points, sampled into a polyline. */
function splinePts(pts: Pt[], closed: boolean): Pt[] {
  if (pts.length < 3) return pts;
  const P = closed ? [pts[pts.length - 1], ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts[pts.length - 1]];
  const out: Pt[] = [];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let k = 0; k < 12; k++) {
      const t = k / 12, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  if (!closed) out.push(pts[pts.length - 1]);
  return out;
}

const SPLINE: Cmd = async ed => {
  const pts: Pt[] = [];
  const f = await ed.getPoint('첫 번째 점 지정');
  if (!isPt(f)) return;
  pts.push(f);
  let closed = false;
  for (;;) {
    const r = await ed.getPoint('다음 점 입력 (Enter 끝)', pts[pts.length - 1], p => [G({ type: 'poly', pts: splinePts([...pts, p], false), bulges: [], closed: false })], pts.length >= 3 ? ['닫기(C)'] : []);
    if (r === null) break;
    if (typeof r === 'string') { if (/^C|닫기/i.test(r)) { closed = true; break; } continue; }
    pts.push(r);
  }
  if (pts.length < 2) return;
  const sp = splinePts(pts, closed);
  ed.d.checkpoint();
  ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts: sp, bulges: sp.map(() => 0), closed });
  ed.modified();
};

const DONUT: Cmd = async ed => {
  const di = await ed.getNumber('도넛의 내부 지름 지정', 0.5);
  if (di === null) return;
  const dout = await ed.getNumber('도넛의 외부 지름 지정', 1);
  if (dout === null || dout <= di) return;
  for (;;) {
    const mk = (c: Pt) => G({ type: 'fill', loops: di > 0 ? [arcPoints(c, dout / 2, 0, TAU, 48), arcPoints(c, di / 2, 0, TAU, 48)] : [arcPoints(c, dout / 2, 0, TAU, 48)] });
    const c = await ed.getPoint('도넛의 중심 지정 (Enter 끝)', undefined, p => [mk(p)]);
    if (!isPt(c)) return;
    ed.d.checkpoint();
    const g = mk(c) as Entity & { type: 'fill' };
    ed.d.add({ type: 'fill', ...base(ed), loops: g.loops });
    ed.modified();
  }
};

function infLine(ed: Editor, ray: boolean): Cmd {
  return async () => {
    const a = await ed.getPoint(ray ? '시작점 지정' : '점 지정');
    if (!isPt(a)) return;
    const BIG = 1e6;
    for (;;) {
      const mk = (p: Pt): LineEnt => { const u = mul(sub(p, a), 1 / Math.max(1e-12, dist(a, p))); return { id: -1, type: 'line', ...base(ed), p1: ray ? a : sub(a, mul(u, BIG)), p2: add(a, mul(u, BIG)) }; };
      const b = await ed.getPoint('통과점 지정 (Enter 끝)', a, p => (dist(a, p) > 1e-9 ? [mk(p)] : []));
      if (!isPt(b) || dist(a, b) < 1e-9) return;
      ed.d.checkpoint();
      ed.d.add<LineEnt>({ ...mk(b) });
      ed.modified();
    }
  };
}

const REVCLOUD: Cmd = async ed => {
  const a = await ed.getPoint('구름형 수정기호의 첫 번째 구석 지정');
  if (!isPt(a)) return;
  const arcLen = Math.max(ed.view.px(25), 1e-6);
  const mk = (b: Pt): PolyEnt => {
    const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    const pts: Pt[] = [];
    for (let i = 0; i < 4; i++) {
      const p = corners[i], q = corners[(i + 1) % 4];
      const n = Math.max(1, Math.round(dist(p, q) / arcLen));
      for (let k = 0; k < n; k++) pts.push(add(p, mul(sub(q, p), k / n)));
    }
    // bulge sign so the arcs bulge outward
    const cw = (b.x - a.x) * (b.y - a.y) > 0;
    return { id: -1, type: 'poly', ...base(ed), pts, bulges: pts.map(() => (cw ? -0.6 : 0.6)), closed: true };
  };
  const b = await ed.getPoint('반대 구석 지정', a, p => [mk(p)]);
  if (!isPt(b)) return;
  ed.d.checkpoint();
  ed.d.add<PolyEnt>({ ...mk(b) });
  ed.modified();
};

function textDialog(title: string, value = ''): Promise<string | null> {
  return new Promise(resolve => {
    let done = false;
    const fin = (v: string | null) => { if (!done) { done = true; resolve(v); } };
    const { box, close } = modal(`<h3>${title}</h3><textarea rows="6" style="width:100%;background:#1f252c;color:#d6dde5;border:1px solid #4a5868;font:14px inherit;padding:6px"></textarea>
      <div class="row"><button class="primary" data-a="ok">확인</button><button data-a="cancel">취소</button></div>`, 460, () => fin(null));
    const ta = box.querySelector('textarea')!;
    ta.value = value;
    setTimeout(() => ta.focus(), 0);
    box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => { fin(ta.value); close(); };
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    ta.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { fin(ta.value); close(); } });
  });
}

const MTEXT: Cmd = async ed => {
  const a = await ed.getPoint('여러 줄 문자의 첫 번째 구석 지정');
  if (!isPt(a)) return;
  const b = await ed.getPoint('반대 구석 지정', a, p => [G({ type: 'poly', pts: [a, { x: p.x, y: a.y }, p, { x: a.x, y: p.y }], bulges: [0, 0, 0, 0], closed: true })]);
  if (!isPt(b)) return;
  const h = await ed.getNumber('문자 높이', ed.d.textHeight);
  if (h === null) return;
  ed.d.textHeight = h;
  const txt = await textDialog('여러 줄 문자 (Ctrl+Enter 확인)');
  if (!txt?.trim()) return;
  const width = Math.abs(b.x - a.x);
  const lines: string[] = [];
  // wrap long lines to the box width
  for (const raw of txt.split(/\r?\n/)) {
    let line = '';
    for (const ch of raw) {
      const w = [...(line + ch)].reduce((s, c) => s + (c.charCodeAt(0) > 0x2e80 ? 1 : 0.62), 0) * h;
      if (width > h && w > width && line) { lines.push(line); line = ch; } else line += ch;
    }
    lines.push(line);
  }
  const top = Math.max(a.y, b.y), left = Math.min(a.x, b.x);
  ed.d.checkpoint();
  lines.forEach((t, i) => { if (t) ed.d.add<TextEnt>({ type: 'text', ...base(ed), ...tstyle(ed), p: { x: left, y: top - h - i * h * 1.667 }, h, rot: 0, text: t, align: 0 }); });
  ed.modified();
};

// ---------------- hatch ----------------
/** ANSI31-style line pattern clipped to the boundary loops (even-odd). */
function hatchLines(loops: Pt[][], angle: number, spacing: number): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  const ca = Math.cos(-angle), sa = Math.sin(-angle);
  const rot = (p: Pt) => ({ x: p.x * ca - p.y * sa, y: p.x * sa + p.y * ca });
  const unrot = (p: Pt) => ({ x: p.x * ca + p.y * sa, y: -p.x * sa + p.y * ca });
  const R = loops.map(l => l.map(rot));
  let y1 = Infinity, y2 = -Infinity;
  for (const l of R) for (const p of l) { y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y); }
  for (let y = Math.ceil(y1 / spacing) * spacing; y <= y2; y += spacing) {
    const xs: number[] = [];
    for (const l of R) for (let i = 0; i < l.length; i++) {
      const a = l[i], b = l[(i + 1) % l.length];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) out.push([unrot({ x: xs[i], y }), unrot({ x: xs[i + 1], y })]);
  }
  return out;
}

let hatchPat = 'ANSI31', hatchScale = 1, hatchAng = 0;
const HATCH: Cmd = async ed => {
  const v = await fieldsDialog('해치', [
    { tag: 'pat', prompt: '패턴 (ANSI31 = 사선, SOLID = 채우기, NET = 격자)', value: hatchPat },
    { tag: 'scale', prompt: '축척 (간격 = 3.175 × 축척)', value: String(hatchScale) },
    { tag: 'ang', prompt: '각도 (도)', value: String(hatchAng) },
  ]);
  if (!v) return;
  hatchPat = v.pat.toUpperCase() || 'ANSI31'; hatchScale = parseFloat(v.scale) || 1; hatchAng = parseFloat(v.ang) || 0;
  const loops: Pt[][] = [];
  for (;;) {
    const r = await ed.getPoint(`내부 점 선택 또는 [객체 선택(S)] (${loops.length}개 경계, Enter 완료)`, undefined, undefined, ['객체 선택(S)']);
    if (r === null) break;
    if (typeof r === 'string') {
      if (/^S|객체/i.test(r)) {
        const s = await ed.getSelection('닫힌 경계 선택');
        for (const e of ed.d.ents) if (s.has(e.id)) { const o = outline(e); if (o?.closed) loops.push(o.pts); }
        ed.ov.selection.clear();
      }
      continue;
    }
    // smallest closed object around the picked point
    let best: Pt[] | null = null, bestA = Infinity;
    for (const e of ed.d.ents) {
      if (!ed.d.isVisible(e)) continue;
      const o = outline(e);
      if (!o?.closed || !pointInPoly(r, o.pts)) continue;
      const A = polyArea(o.pts);
      if (A < bestA) { bestA = A; best = o.pts; }
    }
    if (!best) { const b = findBoundary(ed.d, r, ed.view); if (b) { best = b; bestA = polyArea(b); } }
    if (!best) { ed.log('닫힌 경계를 찾지 못했습니다. 닫힌 폴리선, 원, 직사각형 안쪽을 누르거나 S로 객체를 고르세요.'); continue; }
    // islands: closed objects fully inside the boundary
    loops.push(best);
    for (const e of ed.d.ents) {
      const o = outline(e);
      if (o?.closed && o.pts !== best && polyArea(o.pts) < bestA && o.pts.every(p => pointInPoly(p, best!)) && !o.pts.some(p => pointInPoly(r, o.pts) && false)) {
        if (!pointInPoly(r, o.pts)) loops.push(o.pts);
      }
    }
    ed.ov.preview = [G({ type: 'fill', loops })];
    ed.redraw();
  }
  ed.ov.preview = [];
  if (!loops.length) return;
  const ents: Entity[] = [];
  const sp = 3.175 * hatchScale, ang = (hatchAng * Math.PI) / 180;
  if (hatchPat === 'SOLID') ents.push(G({ type: 'fill', loops, color: 0 }));
  else {
    const sets = hatchPat === 'NET' ? [ang, ang + Math.PI / 2] : hatchPat === 'ANSI31' ? [ang + Math.PI / 4] : [ang];
    for (const a of sets) for (const [p, q] of hatchLines(loops, a, sp)) ents.push(G({ type: 'line', p1: p, p2: q, color: 0 }));
  }
  if (!ents.length) { ed.log('해치 간격이 너무 큽니다. 축척을 줄이세요.'); return; }
  ed.d.checkpoint();
  addGroup(ed.d, ents, ed.d.currentLayer, ed.d.currentColor);
  ed.modified();
  ed.log(`해치 ${hatchPat}: 경계 ${loops.length}개`);
};

// ======================= modify =======================
const STRETCH: Cmd = async ed => {
  ed.log('걸치기 윈도우로 늘릴 부분을 선택하세요.');
  const a = await ed.getPoint('걸치기 윈도우 첫 번째 구석', undefined, undefined);
  if (!isPt(a)) return;
  const b = await ed.getPoint('반대 구석', a, p => [G({ type: 'poly', pts: [a, { x: p.x, y: a.y }, p, { x: a.x, y: p.y }], bulges: [0, 0, 0, 0], closed: true })]);
  if (!isPt(b)) return;
  const box = { x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) };
  const inside = (p: Pt) => p.x >= box.x1 && p.x <= box.x2 && p.y >= box.y1 && p.y <= box.y2;
  const ents = ed.d.ents.filter(e => ed.d.isEditable(e) && entInBox(ed.d, e, box, true));
  if (!ents.length) { ed.log('선택된 객체가 없습니다.'); return; }
  const apply = (e: Entity, dx: number, dy: number) => {
    const mv = (p: Pt) => (inside(p) ? { x: p.x + dx, y: p.y + dy } : p);
    if (entInBox(ed.d, e, box, false)) { transformEnt(e, matTranslate(dx, dy)); return; }
    if (e.type === 'line') { e.p1 = mv(e.p1); e.p2 = mv(e.p2); }
    else if (e.type === 'poly') e.pts = e.pts.map(mv);
    else if (e.type === 'dim') { e.p1 = mv(e.p1); e.p2 = mv(e.p2); e.dp = mv(e.dp); }
  };
  const bp = await ed.getPoint('기준점 지정');
  if (!isPt(bp)) return;
  const tp = await ed.getPoint('두 번째 점 지정', bp, p => ents.map(e => { const c = JSON.parse(JSON.stringify(e)) as Entity; apply(c, p.x - bp.x, p.y - bp.y); c.id = -1; return c; }));
  if (!isPt(tp)) return;
  ed.d.checkpoint();
  for (const e of ents) apply(e, tp.x - bp.x, tp.y - bp.y);
  ed.modified();
};

/** Parameter of point p on a line (0..1). */
const tOnLine = (e: LineEnt, p: Pt) => { const u = sub(e.p2, e.p1); return dot(sub(p, e.p1), u) / dot(u, u); };

function breakCmd(atPoint: boolean): Cmd {
  return async ed => {
    const e = await ed.pickEntity('끊을 객체 선택');
    if (!e || typeof e === 'string') return;
    let p1 = ed.lastPick;
    const r = await ed.getPoint(atPoint ? '끊을 점 지정' : '두 번째 끊기점 지정 또는 [첫 번째 점(F)]', undefined, undefined, atPoint ? [] : ['첫 번째 점(F)']);
    if (r === null) return;
    let p2: Pt;
    if (typeof r === 'string') {
      const f = await ed.getPoint('첫 번째 끊기점 지정');
      if (!isPt(f)) return;
      p1 = f;
      const s = await ed.getPoint('두 번째 끊기점 지정');
      if (!isPt(s)) return;
      p2 = s;
    } else p2 = r;
    if (atPoint) p1 = p2;
    const out: Entity[] = [];
    if (e.type === 'line') {
      let t1 = Math.max(0, Math.min(1, tOnLine(e, p1))), t2 = Math.max(0, Math.min(1, tOnLine(e, p2)));
      if (t1 > t2) [t1, t2] = [t2, t1];
      const at = (t: number) => add(e.p1, mul(sub(e.p2, e.p1), t));
      if (t1 > 1e-9) out.push({ ...e, p2: at(t1) });
      if (t2 < 1 - 1e-9) out.push({ ...e, p1: at(t2) });
    } else if (e.type === 'arc' || e.type === 'circle') {
      let a1 = angleOf(e.c, p1), a2 = angleOf(e.c, p2);
      if (e.type === 'circle') {
        if (atPoint) { ed.log('원은 한 점에서 끊을 수 없습니다.'); return; }
        out.push({ id: 0, type: 'arc', layer: e.layer, color: e.color, c: e.c, r: e.r, a1: a2, a2: a1 } as ArcEnt);
      } else {
        const rel = (a: number) => normAng(a - e.a1);
        if (rel(a1) > rel(a2)) [a1, a2] = [a2, a1];
        if (rel(a1) > 1e-9) out.push({ ...e, a2: a1 });
        if (rel(a2) < arcSweep(e) - 1e-9) out.push({ ...e, a1: a2 });
      }
    } else { ed.log('선, 호, 원만 끊을 수 있습니다.'); return; }
    ed.d.checkpoint();
    ed.d.remove(new Set([e.id]));
    for (const o of out) { o.id = ed.d.newId(); ed.d.ents.push(o); }
    ed.modified();
  };
}

const JOIN: Cmd = async ed => {
  const s = await ed.getSelection('결합할 선, 호, 폴리선 선택');
  const ents = ed.d.ents.filter(e => s.has(e.id) && (e.type === 'line' || e.type === 'arc' || e.type === 'poly'));
  if (ents.length < 2) { ed.log('두 개 이상의 연결된 객체를 선택하세요.'); return; }
  // segments as (p1, p2, bulge)
  type S = { a: Pt; b: Pt; bulge: number };
  const segs: S[] = [];
  for (const e of ents) {
    if (e.type === 'line') segs.push({ a: e.p1, b: e.p2, bulge: 0 });
    else if (e.type === 'arc') { const [a, b] = arcEnds(e); segs.push({ a, b, bulge: Math.tan(arcSweep(e) / 4) }); }
    else if (e.type === 'poly') { const n = e.pts.length; for (let i = 0; i < (e.closed ? n : n - 1); i++) segs.push({ a: e.pts[i], b: e.pts[(i + 1) % n], bulge: e.bulges[i] || 0 }); }
  }
  const tol = 1e-6 + ed.view.px(0.5);
  const chain: S[] = [segs.shift()!];
  let grew = true;
  while (grew && segs.length) {
    grew = false;
    for (let i = 0; i < segs.length; i++) {
      const s0 = segs[i], head = chain[0], tail = chain[chain.length - 1];
      const rev = (x: S): S => ({ a: x.b, b: x.a, bulge: -x.bulge });
      if (dist(tail.b, s0.a) < tol) chain.push(s0);
      else if (dist(tail.b, s0.b) < tol) chain.push(rev(s0));
      else if (dist(head.a, s0.b) < tol) chain.unshift(s0);
      else if (dist(head.a, s0.a) < tol) chain.unshift(rev(s0));
      else continue;
      segs.splice(i, 1); grew = true; break;
    }
  }
  const closed = dist(chain[0].a, chain[chain.length - 1].b) < tol;
  const pts = chain.map(c => c.a);
  if (!closed) pts.push(chain[chain.length - 1].b);
  const bulges = chain.map(c => c.bulge);
  if (!closed) bulges.push(0);
  ed.d.checkpoint();
  const first = ents[0];
  ed.d.remove(new Set(ents.map(e => e.id)));
  ed.d.add<PolyEnt>({ type: 'poly', layer: first.layer, color: first.color, pts, bulges, closed });
  ed.ov.selection.clear();
  ed.modified();
  ed.log(`${chain.length}개 세그먼트를 폴리선으로 결합했습니다${segs.length ? ` (연결되지 않은 ${segs.length}개 제외)` : ''}.`);
};

let chaD1 = 0, chaD2 = 0;
const CHAMFER: Cmd = async ed => {
  let e1: Entity | string | null;
  for (;;) {
    e1 = await ed.pickEntity(`첫 번째 선 선택 (거리1=${chaD1}, 거리2=${chaD2})`, ['거리(D)']);
    if (typeof e1 === 'string') {
      const a = await ed.getNumber('첫 번째 모따기 거리', chaD1); if (a !== null) chaD1 = a;
      const b = await ed.getNumber('두 번째 모따기 거리', chaD1); if (b !== null) chaD2 = b;
      continue;
    }
    break;
  }
  if (!e1) return;
  const p1 = ed.lastPick;
  const e2 = await ed.pickEntity('두 번째 선 선택');
  if (!e2 || typeof e2 === 'string') return;
  const p2 = ed.lastPick;
  if (e1.type !== 'line' || e2.type !== 'line') { ed.log('선(LINE)끼리만 모따기할 수 있습니다.'); return; }
  const X = lineLine(e1.p1, e1.p2, e2.p1, e2.p2);
  if (!X) { ed.log('평행한 선입니다.'); return; }
  const far = (e: LineEnt, p: Pt) => (dot(sub(p, X), sub(e.p2, X)) > 0 && dist(e.p2, X) > 1e-9 ? e.p2 : dot(sub(p, X), sub(e.p1, X)) > 0 ? e.p1 : (dist(e.p1, X) > dist(e.p2, X) ? e.p1 : e.p2));
  const k1 = far(e1, p1), k2 = far(e2, p2);
  const u1 = mul(sub(k1, X), 1 / dist(k1, X)), u2 = mul(sub(k2, X), 1 / dist(k2, X));
  const T1 = add(X, mul(u1, chaD1)), T2 = add(X, mul(u2, chaD2));
  ed.d.checkpoint();
  e1.p1 = k1; e1.p2 = T1; e2.p1 = k2; e2.p2 = T2;
  if (chaD1 > 0 || chaD2 > 0) ed.d.add<LineEnt>({ type: 'line', layer: e1.layer, color: e1.color, p1: T1, p2: T2 });
  ed.modified();
};

const ARRAY: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  const ents = ed.d.ents.filter(e => s.has(e.id));
  const kind = ((await ed.getString('배열 유형 [직사각형(R)/원형(P)/경로(PA)]', 'R')) || 'R').toUpperCase();
  const copies: Entity[] = [];
  if (kind.startsWith('PA')) {
    const path = await ed.pickEntity('경로 곡선 선택');
    if (!path || typeof path === 'string') return;
    const o = outline(path);
    if (!o) return;
    const n = await ed.getNumber('항목 수', 5);
    if (!n || n < 2) return;
    const L = polyLength(o.pts, o.closed);
    const start = along(o.pts, o.closed, 0).p;
    for (let i = 1; i < n; i++) { const q = along(o.pts, o.closed, (L * i) / (o.closed ? n : n - 1)).p; for (const e of ents) { const c = cloneEnt(ed.d, e); transformEnt(c, matTranslate(q.x - start.x, q.y - start.y)); copies.push(c); } }
  } else if (kind.startsWith('P')) {
    const c = await ed.getPoint('배열의 중심점 지정');
    if (!isPt(c)) return;
    const n = await ed.getNumber('항목 수', 6);
    if (!n || n < 2) return;
    const fill = await ed.getNumber('채울 각도 (360 = 한 바퀴)', 360);
    if (fill === null) return;
    const full = Math.abs(fill) >= 360;
    const step = ((fill * Math.PI) / 180) / (full ? n : n - 1);
    for (let i = 1; i < n; i++) for (const e of ents) { const k = cloneEnt(ed.d, e); transformEnt(k, matRotate(step * i, c)); copies.push(k); }
  } else {
    const v = await fieldsDialog('직사각형 배열', [
      { tag: 'rows', prompt: '행 수', value: '3' }, { tag: 'cols', prompt: '열 수', value: '4' },
      { tag: 'dy', prompt: '행 간격 (위쪽 +)', value: '20' }, { tag: 'dx', prompt: '열 간격 (오른쪽 +)', value: '20' },
    ]);
    if (!v) return;
    const R = Math.max(1, parseInt(v.rows) || 1), C = Math.max(1, parseInt(v.cols) || 1), dy = parseFloat(v.dy) || 0, dx = parseFloat(v.dx) || 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      if (!r && !c) continue;
      for (const e of ents) { const k = cloneEnt(ed.d, e); transformEnt(k, matTranslate(c * dx, r * dy)); copies.push(k); }
    }
  }
  ed.d.checkpoint();
  ed.d.ents.push(...copies);
  ed.ov.selection.clear();
  ed.modified();
  ed.log(`${copies.length}개 객체를 배열했습니다.`);
};

const MATCHPROP: Cmd = async ed => {
  const src = await ed.pickEntity('원본 객체 선택');
  if (!src || typeof src === 'string') return;
  ed.log(`원본: 도면층 ${src.layer}, 색상 ${src.color === BYLAYER ? 'ByLayer' : src.color}`);
  for (;;) {
    const t = await ed.pickEntity('대상 객체 선택 (Enter 끝)');
    if (!t || typeof t === 'string') return;
    ed.d.checkpoint();
    t.layer = src.layer; t.color = src.color;
    if (t.type === 'text' && src.type === 'text') t.h = src.h;
    ed.modified(); ed.redraw();
  }
};

const LENGTHEN: Cmd = async ed => {
  const v = await ed.getNumber('증분 길이 입력 (음수 = 줄이기)', 10);
  if (v === null) return;
  for (;;) {
    const e = await ed.pickEntity('변경할 객체의 끝 쪽 선택 (Enter 끝)');
    if (!e || typeof e === 'string') return;
    const p = ed.lastPick;
    ed.d.checkpoint();
    if (e.type === 'line') {
      const atEnd = dist(p, e.p2) < dist(p, e.p1);
      const u = mul(sub(e.p2, e.p1), 1 / dist(e.p1, e.p2));
      if (atEnd) e.p2 = add(e.p2, mul(u, v)); else e.p1 = sub(e.p1, mul(u, v));
    } else if (e.type === 'arc') {
      const [a, b] = arcEnds(e);
      const da = v / e.r;
      if (dist(p, b) < dist(p, a)) e.a2 += da; else e.a1 -= da;
    } else { ed.log('선과 호만 길이를 바꿀 수 있습니다.'); continue; }
    ed.modified(); ed.redraw();
  }
};

const DRAWORDER: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  const k = ((await ed.getString('[맨 앞으로(F)/맨 뒤로(B)]', 'F')) || 'F').toUpperCase();
  ed.d.checkpoint();
  const sel = ed.d.ents.filter(e => s.has(e.id)), rest = ed.d.ents.filter(e => !s.has(e.id));
  ed.d.ents = k.startsWith('B') ? [...sel, ...rest] : [...rest, ...sel];
  ed.ov.selection.clear();
  ed.modified();
};

// ======================= annotation =======================
function arrow(tip: Pt, ang: number, size: number): Entity {
  const a = polar(tip, size, ang + 0.2), b = polar(tip, size, ang - 0.2);
  return G({ type: 'fill', loops: [[tip, a, b]], color: 0 });
}

function radialDim(diameter: boolean): Cmd {
  return async ed => {
    const e = await ed.pickEntity(diameter ? '지름 치수를 기입할 원/호 선택' : '반지름 치수를 기입할 원/호 선택');
    if (!e || typeof e === 'string') return;
    if (e.type !== 'circle' && e.type !== 'arc') { ed.log('원이나 호를 선택하세요.'); return; }
    const h = ed.d.dimH, asz = h * 1.2;
    const mk = (p: Pt): Entity[] => {
      const a = angleOf(e.c, p);
      const P = polar(e.c, e.r, a), Q = diameter ? polar(e.c, e.r, a + Math.PI) : e.c;
      const out = dist(e.c, p) > e.r ? p : P;
      const txt = (diameter ? '%%c' : 'R') + fmtNum(diameter ? e.r * 2 : e.r, 2);
      const label = txt.replace('%%c', 'Ø');
      const ents: Entity[] = [G({ type: 'line', p1: Q, p2: out, color: 0 }), arrow(P, a + Math.PI, asz)];
      if (diameter) ents.push(arrow(Q, a, asz));
      const right = Math.cos(a) >= 0;
      const tp = add(out, { x: right ? h * 0.4 : -h * 0.4, y: h * 0.3 });
      ents.push(G({ type: 'text', p: tp, h, rot: 0, text: label, align: right ? 0 : 2, color: 0 }));
      return ents;
    };
    const p = await ed.getPoint('치수선 위치 지정', undefined, mk);
    if (!isPt(p)) return;
    ed.d.checkpoint();
    addGroup(ed.d, mk(p), ed.d.currentLayer, ed.d.currentColor);
    ed.modified();
  };
}

const DIMANGULAR: Cmd = async ed => {
  const l1 = await ed.pickEntity('첫 번째 선 선택');
  if (!l1 || typeof l1 === 'string' || l1.type !== 'line') { if (l1) ed.log('선을 선택하세요.'); return; }
  const l2 = await ed.pickEntity('두 번째 선 선택');
  if (!l2 || typeof l2 === 'string' || l2.type !== 'line') { if (l2) ed.log('선을 선택하세요.'); return; }
  const C = lineLine(l1.p1, l1.p2, l2.p1, l2.p2);
  if (!C) { ed.log('평행한 선입니다.'); return; }
  const h = ed.d.dimH;
  const dirs = [angleOf(C, dist(C, l1.p1) > dist(C, l1.p2) ? l1.p1 : l1.p2), angleOf(C, dist(C, l2.p1) > dist(C, l2.p2) ? l2.p1 : l2.p2)];
  const mk = (p: Pt): Entity[] => {
    const r = Math.max(dist(C, p), h);
    const ap = angleOf(C, p);
    // choose the pair of rays (each line or its extension) whose sector contains the cursor
    const cands = [dirs[0], dirs[0] + Math.PI].flatMap(a => [dirs[1], dirs[1] + Math.PI].map(b => [a, b]));
    let a1 = 0, a2 = 0;
    for (const [x, y] of cands) {
      let s = normAng(x), t = normAng(y);
      if (normAng(t - s) > Math.PI) [s, t] = [t, s];
      if (normAng(ap - s) <= normAng(t - s)) { a1 = s; a2 = t; break; }
    }
    const sweep = normAng(a2 - a1);
    const deg = (sweep * 180) / Math.PI;
    const P1 = polar(C, r, a1), P2 = polar(C, r, a2);
    const ents: Entity[] = [G({ type: 'arc', c: C, r, a1, a2, color: 0 }), arrow(P1, a1 + Math.PI / 2, h * 1.2), arrow(P2, a2 - Math.PI / 2, h * 1.2)];
    const am = a1 + sweep / 2;
    ents.push(G({ type: 'text', p: polar(C, r + h * 0.6, am), h, rot: 0, text: `${fmtNum(deg, 1)}°`, align: 1, color: 0 }));
    return ents;
  };
  const p = await ed.getPoint('치수 호 위치 지정', undefined, mk);
  if (!isPt(p)) return;
  ed.d.checkpoint();
  addGroup(ed.d, mk(p), ed.d.currentLayer, ed.d.currentColor);
  ed.modified();
};

function chainDim(baseline: boolean): Cmd {
  return async ed => {
    let prev = [...ed.d.ents].reverse().find(e => e.type === 'dim') as DimEnt | undefined;
    if (!prev) { ed.log('먼저 선형 치수를 하나 기입하세요.'); return; }
    const first = prev;
    for (;;) {
      const from = baseline ? first.p1 : prev.p2;
      const mk = (p: Pt): DimEnt => {
        let dp = prev!.dp;
        if (baseline) {
          const off = ed.d.dimH * 3;
          const n = prev!.angle === null ? { x: -(prev!.p2.y - prev!.p1.y), y: prev!.p2.x - prev!.p1.x } : prev!.angle === 0 ? { x: 0, y: 1 } : { x: 1, y: 0 };
          const nl = len(n) || 1, side = dot(sub(prev!.dp, prev!.p1), n) >= 0 ? 1 : -1;
          dp = add(prev!.dp, mul(n, (side * off) / nl));
        }
        return { id: -1, type: 'dim', layer: ed.d.currentLayer, color: ed.d.currentColor, p1: from, p2: p, dp, angle: prev!.angle, h: ed.d.dimH, style: ed.d.currentDimStyle };
      };
      const p = await ed.getPoint('다음 치수보조선 원점 지정 (Enter 끝)', from, q => [mk(q)]);
      if (!isPt(p)) return;
      ed.d.checkpoint();
      prev = ed.d.add<DimEnt>({ ...mk(p) });
      ed.modified();
    }
  };
}

const LEADER: Cmd = async ed => {
  const pts: Pt[] = [];
  const a = await ed.getPoint('지시선 화살표 위치 지정');
  if (!isPt(a)) return;
  pts.push(a);
  for (;;) {
    const r = await ed.getPoint('다음 점 지정 (Enter로 문자 입력)', pts[pts.length - 1], p => [G({ type: 'poly', pts: [...pts, p], bulges: [], closed: false })]);
    if (!isPt(r)) break;
    pts.push(r);
  }
  if (pts.length < 2) return;
  const text = await ed.getString('주석 문자 입력');
  const h = ed.d.dimH;
  const last = pts[pts.length - 1], prevP = pts[pts.length - 2];
  const right = last.x >= prevP.x;
  const ents: Entity[] = [G({ type: 'poly', pts, bulges: pts.map(() => 0), closed: false, color: 0 }), arrow(pts[0], angleOf(pts[0], pts[1]), h * 1.2)];
  if (text) ents.push(G({ type: 'text', p: { x: last.x + (right ? h * 0.5 : -h * 0.5), y: last.y - h / 2 }, h, rot: 0, text, align: right ? 0 : 2, color: 0 }));
  ed.d.checkpoint();
  addGroup(ed.d, ents, ed.d.currentLayer, ed.d.currentColor);
  ed.modified();
};

const TEXTEDIT: Cmd = async ed => {
  for (;;) {
    const e = await ed.pickEntity('편집할 문자 선택 (Enter 끝)');
    if (!e || typeof e === 'string') return;
    if (e.type === 'text') {
      const v = await fieldsDialog('문자 편집', [{ tag: 't', prompt: '내용', value: e.text }, { tag: 'h', prompt: '높이', value: String(e.h) }]);
      if (!v) continue;
      ed.d.checkpoint();
      e.text = v.t; e.h = parseFloat(v.h) || e.h;
      ed.modified(); ed.redraw();
    } else if (e.type === 'dim') {
      const v = await fieldsDialog('치수 문자 편집', [{ tag: 't', prompt: '문자 (비우면 실제 값)', value: e.text ?? '' }]);
      if (!v) continue;
      ed.d.checkpoint();
      e.text = v.t || undefined;
      ed.modified(); ed.redraw();
    } else ed.log('문자나 치수를 선택하세요. 심볼 속성은 더블클릭으로 편집합니다.');
  }
};

// ======================= layers =======================
async function pickLayers(ed: Editor, prompt: string): Promise<Set<string>> {
  const s = await ed.getSelection(prompt);
  const names = new Set(ed.d.ents.filter(e => s.has(e.id)).map(e => e.layer));
  ed.ov.selection.clear();
  return names;
}
const LAYOFF: Cmd = async ed => {
  const L = await pickLayers(ed, '끌 도면층의 객체 선택');
  if (!L.size) return;
  ed.d.checkpoint();
  for (const l of ed.d.layers) if (L.has(l.name) && l.name !== ed.d.currentLayer) l.on = false;
  ed.modified(); ed.redraw();
  ed.log(`도면층 끄기: ${[...L].join(', ')}${L.has(ed.d.currentLayer) ? ' (현재 도면층은 끌 수 없음)' : ''}`);
};
const LAYISO: Cmd = async ed => {
  const L = await pickLayers(ed, '남길 도면층의 객체 선택');
  if (!L.size) return;
  ed.d.checkpoint();
  for (const l of ed.d.layers) l.on = L.has(l.name);
  if (!L.has(ed.d.currentLayer)) ed.d.currentLayer = [...L][0];
  ed.modified(); ed.redraw();
  ed.log(`도면층 분리: ${[...L].join(', ')} 만 표시. LAYON 으로 모두 켭니다.`);
};
const LAYON: Cmd = async ed => { ed.d.checkpoint(); for (const l of ed.d.layers) l.on = true; ed.modified(); ed.redraw(); ed.log('모든 도면층을 켰습니다.'); };
const LAYLCK: Cmd = async ed => {
  const e = await ed.pickEntity('잠글 도면층의 객체 선택');
  if (!e || typeof e === 'string') return;
  ed.d.checkpoint(); const l = ed.d.layer(e.layer); if (l) l.locked = true; ed.modified(); ed.log(`도면층 ${e.layer} 잠금`);
};
const LAYULK: Cmd = async ed => { ed.d.checkpoint(); for (const l of ed.d.layers) l.locked = false; ed.modified(); ed.log('모든 도면층 잠금 해제'); };
const LAYCUR: Cmd = async ed => {
  const s = await ed.getSelection('현재 도면층으로 옮길 객체 선택');
  if (!s.size) return;
  ed.d.checkpoint(); for (const e of ed.d.ents) if (s.has(e.id)) e.layer = ed.d.currentLayer;
  ed.ov.selection.clear(); ed.modified();
};
const LAYMCUR: Cmd = async ed => {
  const e = await ed.pickEntity('현재로 만들 도면층의 객체 선택');
  if (!e || typeof e === 'string') return;
  ed.d.currentLayer = e.layer; ed.onChange(); ed.log(`현재 도면층: ${e.layer}`);
};
const LAYMCH: Cmd = async ed => {
  const s = await ed.getSelection('도면층을 바꿀 객체 선택');
  if (!s.size) return;
  const t = await ed.pickEntity('대상 도면층의 객체 선택');
  if (!t || typeof t === 'string') return;
  ed.d.checkpoint(); for (const e of ed.d.ents) if (s.has(e.id)) e.layer = t.layer;
  ed.ov.selection.clear(); ed.modified();
};

// ======================= inquiry =======================
const AREA: Cmd = async ed => {
  const pts: Pt[] = [];
  const f = await ed.getPoint('첫 번째 구석점 지정 또는 [객체(O)]', undefined, undefined, ['객체(O)']);
  if (f === null) return;
  if (typeof f === 'string') {
    const e = await ed.pickEntity('객체 선택');
    if (!e || typeof e === 'string') return;
    const o = outline(e);
    if (!o) { ed.log('면적을 계산할 수 없는 객체입니다.'); return; }
    const A = o.closed ? polyArea(o.pts) : 0;
    ed.log(`면적 = ${fmtNum(A, 4)}, ${o.closed ? '둘레' : '길이'} = ${fmtNum(polyLength(o.pts, o.closed), 4)}`);
    return;
  }
  pts.push(f);
  for (;;) {
    const r = await ed.getPoint('다음 점 지정 (Enter 계산)', pts[pts.length - 1], p => [G({ type: 'poly', pts: [...pts, p], bulges: [], closed: true })]);
    if (!isPt(r)) break;
    pts.push(r);
  }
  if (pts.length < 3) return;
  ed.log(`면적 = ${fmtNum(polyArea(pts), 4)}, 둘레 = ${fmtNum(polyLength(pts, true), 4)}`);
};

const LIST: Cmd = async ed => {
  const s = await ed.getSelection();
  for (const e of ed.d.ents) {
    if (!s.has(e.id)) continue;
    const head = `${e.type.toUpperCase()}  도면층: ${e.layer}  색상: ${e.color === BYLAYER ? 'ByLayer' : e.color}`;
    let info = '';
    switch (e.type) {
      case 'line': info = `시작 ${fmtNum(e.p1.x)},${fmtNum(e.p1.y)}  끝 ${fmtNum(e.p2.x)},${fmtNum(e.p2.y)}  길이 ${fmtNum(dist(e.p1, e.p2), 4)}  각도 ${fmtNum((normAng(angleOf(e.p1, e.p2)) * 180) / Math.PI, 2)}°`; break;
      case 'circle': info = `중심 ${fmtNum(e.c.x)},${fmtNum(e.c.y)}  반지름 ${fmtNum(e.r, 4)}  둘레 ${fmtNum(TAU * e.r, 4)}  면적 ${fmtNum(Math.PI * e.r * e.r, 4)}`; break;
      case 'arc': info = `중심 ${fmtNum(e.c.x)},${fmtNum(e.c.y)}  반지름 ${fmtNum(e.r, 4)}  호 길이 ${fmtNum(e.r * arcSweep(e), 4)}`; break;
      case 'poly': { const o = outline(e)!; info = `정점 ${e.pts.length}  ${e.closed ? '닫힘' : '열림'}  길이 ${fmtNum(polyLength(o.pts, o.closed), 4)}${e.closed ? '  면적 ' + fmtNum(polyArea(o.pts), 4) : ''}`; break; }
      case 'text': info = `"${e.text}"  높이 ${e.h}  위치 ${fmtNum(e.p.x)},${fmtNum(e.p.y)}`; break;
      case 'insert': info = `블록 ${e.name}  위치 ${fmtNum(e.p.x)},${fmtNum(e.p.y)}${e.attrs ? '  ' + Object.entries(e.attrs).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(' ') : ''}`; break;
      default: break;
    }
    ed.log(head + (info ? '  ' + info : ''));
  }
  ed.ov.selection.clear();
};

function divideCmd(measure: boolean): Cmd {
  return async ed => {
    const e = await ed.pickEntity(measure ? '길이 분할할 객체 선택' : '등분할할 객체 선택');
    if (!e || typeof e === 'string') return;
    const o = outline(e);
    if (!o) { ed.log('선, 호, 원, 폴리선을 선택하세요.'); return; }
    const L = polyLength(o.pts, o.closed);
    const v = await ed.getNumber(measure ? '세그먼트 길이 입력' : '세그먼트 수 입력', measure ? Math.round(L / 5) || 1 : 5);
    if (!v || v <= 0) return;
    const ss: number[] = [];
    if (measure) for (let s = v; s < L - 1e-9; s += v) ss.push(s);
    else for (let i = 1; i < v; i++) ss.push((L * i) / v);
    ed.d.checkpoint();
    for (const s of ss) ed.d.add({ type: 'point', ...base(ed), p: along(o.pts, o.closed, s).p });
    ed.modified();
    ed.log(`점 ${ss.length}개를 놓았습니다.`);
  };
}

const PAN: Cmd = async ed => {
  const a = await ed.getPoint('기준점 지정');
  if (!isPt(a)) return;
  const sa = ed.view.toScreen(a);
  const b = await ed.getPoint('이동할 위치 지정', a);
  if (!isPt(b)) return;
  const sb = ed.view.toScreen(b);
  ed.view.ox += sb.x - sa.x; ed.view.oy += sb.y - sa.y;
  ed.redraw();
};

const REGEN: Cmd = async ed => { ed.redraw(); ed.log('도면을 다시 그렸습니다.'); };

// box helpers used by STRETCH preview
void entBox; void boxValid; void entPaths; void entIntersections; void bulgeArc; void mid;

export const MORE_COMMANDS: CmdDef[] = [
  { name: 'ELLIPSE', ko: '타원', fn: ELLIPSE, aliases: ['EL'] },
  { name: 'SPLINE', ko: '스플라인', fn: SPLINE, aliases: ['SPL'] },
  { name: 'DONUT', ko: '도넛', fn: DONUT, aliases: ['DO'] },
  { name: 'XLINE', ko: '구성선', fn: ed => infLine(ed, false)(ed), aliases: ['XL'] },
  { name: 'RAY', ko: '광선', fn: ed => infLine(ed, true)(ed), aliases: [] },
  { name: 'REVCLOUD', ko: '구름형 수정기호', fn: REVCLOUD, aliases: [] },
  { name: 'MTEXT', ko: '여러 줄 문자', fn: MTEXT, aliases: ['MT'] },
  { name: 'HATCH', ko: '해치', fn: HATCH, aliases: ['H', 'BH'] },
  { name: 'STRETCH', ko: '신축', fn: STRETCH, aliases: ['S'] },
  { name: 'BREAK', ko: '끊기', fn: breakCmd(false), aliases: ['BR'] },
  { name: 'BREAKATPOINT', ko: '점에서 끊기', fn: breakCmd(true), aliases: [] },
  { name: 'JOIN', ko: '결합', fn: JOIN, aliases: ['J'] },
  { name: 'CHAMFER', ko: '모따기', fn: CHAMFER, aliases: ['CHA'] },
  { name: 'ARRAY', ko: '배열', fn: ARRAY, aliases: ['AR'] },
  { name: 'MATCHPROP', ko: '특성 일치', fn: MATCHPROP, aliases: ['MA'] },
  { name: 'LENGTHEN', ko: '길이 조정', fn: LENGTHEN, aliases: ['LEN'] },
  { name: 'DRAWORDER', ko: '그리기 순서', fn: DRAWORDER, aliases: ['DR'] },
  { name: 'DIMRADIUS', ko: '반지름 치수', fn: radialDim(false), aliases: ['DRA', 'DIMRAD'] },
  { name: 'DIMDIAMETER', ko: '지름 치수', fn: radialDim(true), aliases: ['DDI', 'DIMDIA'] },
  { name: 'DIMANGULAR', ko: '각도 치수', fn: DIMANGULAR, aliases: ['DAN', 'DIMANG'] },
  { name: 'DIMCONTINUE', ko: '연속 치수', fn: chainDim(false), aliases: ['DCO', 'DIMCONT'] },
  { name: 'DIMBASELINE', ko: '기준선 치수', fn: chainDim(true), aliases: ['DBA', 'DIMBASE'] },
  { name: 'LEADER', ko: '지시선', fn: LEADER, aliases: ['LE', 'QLEADER', 'MLEADER', 'MLD'] },
  { name: 'TEXTEDIT', ko: '문자 편집', fn: TEXTEDIT, aliases: ['ED', 'DDEDIT'] },
  { name: 'LAYOFF', ko: '도면층 끄기', fn: LAYOFF, aliases: [] },
  { name: 'LAYISO', ko: '도면층 분리', fn: LAYISO, aliases: [] },
  { name: 'LAYON', ko: '모든 도면층 켜기', fn: LAYON, aliases: ['LAYUNISO'] },
  { name: 'LAYLCK', ko: '도면층 잠금', fn: LAYLCK, aliases: [] },
  { name: 'LAYULK', ko: '도면층 잠금 해제', fn: LAYULK, aliases: [] },
  { name: 'LAYCUR', ko: '현재 도면층으로', fn: LAYCUR, aliases: [] },
  { name: 'LAYMCUR', ko: '객체의 도면층을 현재로', fn: LAYMCUR, aliases: [] },
  { name: 'LAYMCH', ko: '도면층 일치', fn: LAYMCH, aliases: [] },
  { name: 'AREA', ko: '면적', fn: AREA, aliases: ['AA'] },
  { name: 'LIST', ko: '객체 정보', fn: LIST, aliases: ['LI', 'LS'] },
  { name: 'DIVIDE', ko: '등분할', fn: divideCmd(false), aliases: ['DIV'] },
  { name: 'MEASURE', ko: '길이 분할', fn: divideCmd(true), aliases: ['ME'] },
  { name: 'PAN', ko: '초점 이동', fn: PAN, aliases: ['P'] },
  { name: 'REGEN', ko: '재생성', fn: REGEN, aliases: ['RE'] },
];

export function registerMoreCommands() {
  for (const c of MORE_COMMANDS) registerCommand(c);
}
