// AutoCAD-style commands. Each command is an async function driven by Editor prompts.
import { Editor, Cancel } from './editor';
import { takeAttdefs } from './xref';
import { editAttributes } from './elecmds';
import { BYLAYER, cloneEnt, type InsertEnt, type Entity, type Pt, type LineEnt, type ArcEnt, type CircleEnt, type PolyEnt, type DimEnt } from './model';
import {
  dist, angleOf, polar, sub, add, mul, dot, len, cross, normAng, TAU, matTranslate, matRotate, matScale, matMirror,
  transformEnt, type Mat, entIntersections, rayHits, lineLine, arcSweep, insertMatrix, pt, fmtNum, mid,
} from './geom';
import { attrTextEnts } from './electrical';

export type Cmd = (ed: Editor) => Promise<void>;

const base = (ed: Editor) => ({ layer: ed.d.currentLayer, color: ed.d.currentColor, ...(ed.d.currentLt !== 'BYLAYER' ? { lt: ed.d.currentLt } : {}) });
const tstyle = (ed: Editor) => (/^standard$/i.test(ed.d.currentTextStyle) ? {} : { style: ed.d.currentTextStyle });
const ghost = (e: Partial<Entity> & { type: Entity['type'] }) => ({ id: -1, layer: '0', color: 7, ...e }) as Entity;

// ---------------- draw ----------------
const LINE: Cmd = async ed => {
  let first = await ed.getPoint('첫 번째 점 지정');
  if (!first || typeof first === 'string') return;
  const start = first;
  let prev = first;
  const made: number[] = [];
  for (;;) {
    const kws = made.length >= 2 ? ['닫기(C)', '명령취소(U)'] : made.length ? ['명령취소(U)'] : [];
    const r = await ed.getPoint('다음 점 지정', prev, undefined, kws);
    if (r === null) break;
    if (typeof r === 'string') {
      const k = r.toUpperCase();
      if (k.startsWith('C') || k.startsWith('닫기')) {
        if (made.length >= 2) { ed.d.checkpoint(); ed.d.add<LineEnt>({ type: 'line', ...base(ed), p1: prev, p2: start }); }
        break;
      }
      if (k.startsWith('U') || k.startsWith('명령취소')) {
        if (made.length) {
          const id = made.pop()!;
          const e = ed.d.ents.find(x => x.id === id) as LineEnt;
          prev = e.p1;
          ed.d.remove(new Set([id]));
          ed.redraw();
        }
        continue;
      }
      continue;
    }
    ed.d.checkpoint();
    const e = ed.d.add<LineEnt>({ type: 'line', ...base(ed), p1: prev, p2: r });
    made.push(e.id);
    ed.lastPoint = r;
    prev = r;
    ed.modified();
  }
};

const PLINE: Cmd = async ed => {
  const p0 = await ed.getPoint('시작점 지정');
  if (!p0 || typeof p0 === 'string') return;
  const pts: Pt[] = [p0];
  const bulges: number[] = [];
  let arcMode = false;
  let closed = false;
  const arcBulge = (a: Pt, b: Pt): number => {
    // tangent-continuous arc from a to b
    let dir: number;
    const n = pts.length;
    if (n >= 2) {
      const lb = bulges[n - 2] || 0;
      const chordAng = angleOf(pts[n - 2], pts[n - 1]);
      dir = chordAng + 2 * Math.atan(lb);
    } else dir = 0;
    const chord = angleOf(a, b);
    const delta = normAng(chord - dir + Math.PI) - Math.PI; // half the included angle
    return Math.tan(delta / 2);
  };
  for (;;) {
    const last = pts[pts.length - 1];
    const kws = arcMode ? ['선(L)', '닫기(C)', '명령취소(U)'] : ['호(A)', '닫기(C)', '명령취소(U)'];
    const r = await ed.getPoint('다음 점 지정', last, p => {
      const b = arcMode ? arcBulge(last, p) : 0;
      return [ghost({ type: 'poly', pts: [...pts, p], bulges: [...bulges, b], closed: false } as Partial<PolyEnt> & { type: 'poly' })];
    }, kws);
    if (r === null) break;
    if (typeof r === 'string') {
      const k = r.toUpperCase();
      if (k.startsWith('A') || k.startsWith('호')) arcMode = true;
      else if (k.startsWith('L') || k.startsWith('선')) arcMode = false;
      else if (k.startsWith('C') || k.startsWith('닫기')) { if (pts.length >= 2) { closed = true; bulges.push(0); } break; }
      else if (k.startsWith('U') || k.startsWith('명령취소')) { if (pts.length > 1) { pts.pop(); bulges.pop(); } }
      continue;
    }
    bulges.push(arcMode ? arcBulge(last, r) : 0);
    pts.push(r);
    ed.lastPoint = r;
  }
  if (pts.length < 2) return;
  if (!closed) bulges.push(0);
  ed.d.checkpoint();
  ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts, bulges, closed });
  ed.modified();
};

const CIRCLE: Cmd = async ed => {
  const c = await ed.getPoint('원의 중심점 지정', undefined, undefined, ['2P']);
  if (!c) return;
  if (typeof c === 'string') {
    const a = await ed.getPoint('지름의 첫 번째 끝점');
    if (!a || typeof a === 'string') return;
    const b = await ed.getPoint('지름의 두 번째 끝점', a, p => [ghost({ type: 'circle', c: mid(a, p), r: dist(a, p) / 2 } as Partial<CircleEnt> & { type: 'circle' })]);
    if (!b || typeof b === 'string') return;
    ed.d.checkpoint();
    ed.d.add<CircleEnt>({ type: 'circle', ...base(ed), c: mid(a, b), r: dist(a, b) / 2 });
    ed.modified();
    return;
  }
  let useDia = false;
  for (;;) {
    const r = await ed.getPoint(useDia ? '지름 지정' : '반지름 지정', c,
      p => [ghost({ type: 'circle', c, r: dist(c, p) / (useDia ? 2 : 1) } as Partial<CircleEnt> & { type: 'circle' })], useDia ? [] : ['지름(D)']);
    if (r === null) return;
    if (typeof r === 'string') {
      if (r.toUpperCase().startsWith('D') || r.startsWith('지름')) { useDia = true; continue; }
      const v = parseFloat(r);
      if (isNaN(v)) continue;
      ed.d.checkpoint();
      ed.d.add<CircleEnt>({ type: 'circle', ...base(ed), c, r: useDia ? v / 2 : v });
      ed.modified();
      return;
    }
    ed.d.checkpoint();
    ed.d.add<CircleEnt>({ type: 'circle', ...base(ed), c, r: dist(c, r) / (useDia ? 2 : 1) });
    ed.modified();
    return;
  }
};

/** Arc through 3 points. */
function arc3(a: Pt, b: Pt, c: Pt): { c: Pt; r: number; a1: number; a2: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const ux = ((a.x ** 2 + a.y ** 2) * (b.y - c.y) + (b.x ** 2 + b.y ** 2) * (c.y - a.y) + (c.x ** 2 + c.y ** 2) * (a.y - b.y)) / d;
  const uy = ((a.x ** 2 + a.y ** 2) * (c.x - b.x) + (b.x ** 2 + b.y ** 2) * (a.x - c.x) + (c.x ** 2 + c.y ** 2) * (b.x - a.x)) / d;
  const cen = pt(ux, uy);
  const r = dist(cen, a);
  let a1 = angleOf(cen, a), a2 = angleOf(cen, c);
  const ccw = cross(sub(b, a), sub(c, b)) > 0;
  if (!ccw) [a1, a2] = [a2, a1];
  return { c: cen, r, a1, a2 };
}

const ARC: Cmd = async ed => {
  const r0 = await ed.getPoint('호의 시작점 지정', undefined, undefined, ['중심(C)']);
  if (!r0) return;
  if (typeof r0 === 'string') {
    const c = await ed.getPoint('호의 중심점 지정');
    if (!c || typeof c === 'string') return;
    const s = await ed.getPoint('호의 시작점 지정', c);
    if (!s || typeof s === 'string') return;
    const rad = dist(c, s), a1 = angleOf(c, s);
    const e = await ed.getPoint('호의 끝점 지정 (반시계 방향)', c, p => [ghost({ type: 'arc', c, r: rad, a1, a2: angleOf(c, p) } as Partial<ArcEnt> & { type: 'arc' })]);
    if (!e || typeof e === 'string') return;
    ed.d.checkpoint();
    ed.d.add<ArcEnt>({ type: 'arc', ...base(ed), c, r: rad, a1, a2: angleOf(c, e) });
    ed.modified();
    return;
  }
  const a = r0;
  const b = await ed.getPoint('호의 두 번째 점 지정', a);
  if (!b || typeof b === 'string') return;
  const c = await ed.getPoint('호의 끝점 지정', b, p => { const g = arc3(a, b, p); return g ? [ghost({ type: 'arc', ...g } as Partial<ArcEnt> & { type: 'arc' })] : []; });
  if (!c || typeof c === 'string') return;
  const g = arc3(a, b, c);
  if (!g) { ed.log('세 점이 일직선입니다.'); return; }
  ed.d.checkpoint();
  ed.d.add<ArcEnt>({ type: 'arc', ...base(ed), ...g });
  ed.modified();
};

const rectPts = (a: Pt, b: Pt) => [a, pt(b.x, a.y), b, pt(a.x, b.y)];

const RECTANG: Cmd = async ed => {
  const a = await ed.getPoint('첫 번째 구석점 지정');
  if (!a || typeof a === 'string') return;
  const b = await ed.getPoint('다른 구석점 지정 (또는 @가로,세로)', a,
    p => [ghost({ type: 'poly', pts: rectPts(a, p), bulges: [0, 0, 0, 0], closed: true } as Partial<PolyEnt> & { type: 'poly' })]);
  if (!b || typeof b === 'string') return;
  ed.d.checkpoint();
  ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts: rectPts(a, b), bulges: [0, 0, 0, 0], closed: true });
  ed.modified();
};

const POLYGON: Cmd = async ed => {
  const n = await ed.getNumber('면의 수 입력', 6);
  if (!n || n < 3) return;
  const c = await ed.getPoint('다각형의 중심 지정');
  if (!c || typeof c === 'string') return;
  const mk = (p: Pt) => {
    const r = dist(c, p), a0 = angleOf(c, p);
    return Array.from({ length: n }, (_, i) => polar(c, r, a0 + (i * TAU) / n));
  };
  const p = await ed.getPoint('원에 내접하는 꼭짓점 지정', c, q => [ghost({ type: 'poly', pts: mk(q), bulges: new Array(n).fill(0), closed: true } as Partial<PolyEnt> & { type: 'poly' })]);
  if (!p || typeof p === 'string') return;
  ed.d.checkpoint();
  ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts: mk(p), bulges: new Array(n).fill(0), closed: true });
  ed.modified();
};

const TEXT: Cmd = async ed => {
  const p = await ed.getPoint('문자의 시작점 지정');
  if (!p || typeof p === 'string') return;
  const fixed = ed.d.textStyle(ed.d.currentTextStyle).height;
  const h = fixed > 0 ? fixed : await ed.getNumber('높이 지정', ed.d.textHeight, p);
  if (!h) return;
  if (!fixed) ed.d.textHeight = h;
  const rot = await ed.getNumber('회전 각도 지정', 0);
  let y = 0;
  for (;;) {
    const t = await ed.getString('문자 입력 (빈 줄 Enter로 끝)');
    if (!t) break;
    ed.d.checkpoint();
    const at = polar(p, y, ((rot ?? 0) * Math.PI) / 180 - Math.PI / 2);
    ed.d.add({ type: 'text', ...base(ed), ...tstyle(ed), p: at, h, rot: ((rot ?? 0) * Math.PI) / 180, text: t, align: 0 });
    y += h * 1.6;
    ed.modified();
  }
};

const POINT: Cmd = async ed => {
  for (;;) {
    const p = await ed.getPoint('점 지정');
    if (!p || typeof p === 'string') return;
    ed.d.checkpoint();
    ed.d.add({ type: 'point', ...base(ed), p });
    ed.modified();
  }
};

function dimCmd(kind: 'linear' | 'aligned'): Cmd {
  return async ed => {
    const a = await ed.getPoint('첫 번째 치수보조선 원점 지정');
    if (!a || typeof a === 'string') return;
    const b = await ed.getPoint('두 번째 치수보조선 원점 지정', a);
    if (!b || typeof b === 'string') return;
    const mk = (p: Pt): DimEnt => {
      let angle: number | null = null;
      if (kind === 'linear') {
        // horizontal if the cursor is above/below the points, vertical if left/right
        const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
        angle = p.x > minX && p.x < maxX ? 0 : (p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y) ? Math.PI / 2 : (Math.abs(p.y - (a.y + b.y) / 2) > Math.abs(p.x - (a.x + b.x) / 2) ? 0 : Math.PI / 2));
      }
      return { type: 'dim', id: -1, layer: ed.d.currentLayer, color: ed.d.currentColor, p1: a, p2: b, dp: p, angle, h: ed.d.dimH, style: ed.d.currentDimStyle };
    };
    const p = await ed.getPoint('치수선 위치 지정', undefined, q => [mk(q)]);
    if (!p || typeof p === 'string') return;
    ed.d.checkpoint();
    const e = mk(p);
    ed.d.add<DimEnt>({ ...e });
    ed.modified();
  };
}

// ---------------- modify ----------------
const ERASE: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  ed.d.checkpoint();
  ed.d.remove(s);
  ed.ov.selection.clear();
  ed.log(`${s.size}개 삭제됨`);
  ed.modified();
};

function transformCmd(kind: 'move' | 'copy' | 'rotate' | 'scale' | 'mirror'): Cmd {
  return async ed => {
    const s = await ed.getSelection();
    if (!s.size) return;
    const ents = ed.d.ents.filter(e => s.has(e.id));
    const previewWith = (m: Mat) => ents.map(e => { const c = JSON.parse(JSON.stringify(e)); transformEnt(c, m); c.id = -1; return c as Entity; });
    if (kind === 'mirror') {
      const a = await ed.getPoint('대칭선의 첫 번째 점 지정');
      if (!a || typeof a === 'string') return;
      const b = await ed.getPoint('대칭선의 두 번째 점 지정', a, p => dist(a, p) > 1e-9 ? previewWith(matMirror(a, p)) : []);
      if (!b || typeof b === 'string') return;
      const del = await ed.getString('원본 객체를 지우시겠습니까? [예(Y)/아니오(N)]', 'N');
      ed.d.checkpoint();
      const m = matMirror(a, b);
      for (const e of ents) { const c = cloneEnt(ed.d, e); transformEnt(c, m); ed.d.ents.push(c); }
      if (del && del.toUpperCase().startsWith('Y')) ed.d.remove(s);
      ed.ov.selection.clear();
      ed.modified();
      return;
    }
    const bp = await ed.getPoint('기준점 지정');
    if (!bp || typeof bp === 'string') return;
    if (kind === 'move' || kind === 'copy') {
      for (;;) {
        const tp = await ed.getPoint('두 번째 점 지정', bp, p => previewWith(matTranslate(p.x - bp.x, p.y - bp.y)));
        if (!tp || typeof tp === 'string') break;
        ed.d.checkpoint();
        const m = matTranslate(tp.x - bp.x, tp.y - bp.y);
        if (kind === 'move') { for (const e of ents) transformEnt(e, m); ed.modified(); break; }
        for (const e of ents) { const c = cloneEnt(ed.d, e); transformEnt(c, m); ed.d.ents.push(c); }
        ed.modified();
      }
      ed.ov.selection.clear();
      return;
    }
    if (kind === 'rotate') {
      const r = await ed.getPoint('회전 각도 지정', bp, p => previewWith(matRotate(angleOf(bp, p), bp)));
      if (r === null) return;
      const a = typeof r === 'string' ? (parseFloat(r) * Math.PI) / 180 : angleOf(bp, r);
      if (isNaN(a)) return;
      ed.d.checkpoint();
      for (const e of ents) transformEnt(e, matRotate(a, bp));
      ed.ov.selection.clear();
      ed.modified();
      return;
    }
    // scale
    const r = await ed.getPoint('축척 비율 지정', bp, p => { const f = dist(bp, p) / ed.view.px(100); return f > 1e-9 ? previewWith(matScale(f, f, bp)) : []; });
    if (r === null) return;
    const f = typeof r === 'string' ? parseFloat(r) : dist(bp, r) / ed.view.px(100);
    if (!(f > 0)) return;
    ed.d.checkpoint();
    for (const e of ents) transformEnt(e, matScale(f, f, bp));
    ed.ov.selection.clear();
    ed.modified();
  };
}

let offsetDist = 10;
const OFFSET: Cmd = async ed => {
  const r = await ed.getNumber('간격띄우기 거리 지정', offsetDist);
  if (!r) return;
  offsetDist = r;
  for (;;) {
    const e = await ed.pickEntity('간격띄우기할 객체 선택 (Enter로 끝)');
    if (!e || typeof e === 'string') return;
    const side = await ed.getPoint('간격띄울 쪽의 점 지정');
    if (!side || typeof side === 'string') return;
    const o = offsetEnt(e, r, side);
    if (!o) { ed.log('이 객체는 간격띄우기를 지원하지 않습니다.'); continue; }
    ed.d.checkpoint();
    o.id = ed.d.newId();
    ed.d.ents.push(o);
    ed.modified();
  }
};

function offsetEnt(e: Entity, d: number, side: Pt): Entity | null {
  const c = JSON.parse(JSON.stringify(e)) as Entity;
  switch (c.type) {
    case 'line': {
      const u = sub(c.p2, c.p1), l = len(u);
      const n = pt(-u.y / l, u.x / l);
      const s = dot(sub(side, c.p1), n) > 0 ? 1 : -1;
      c.p1 = add(c.p1, mul(n, d * s)); c.p2 = add(c.p2, mul(n, d * s));
      return c;
    }
    case 'circle': case 'arc': {
      const out = dist(side, c.c) > c.r;
      const nr = c.r + (out ? d : -d);
      if (nr <= 0) return null;
      c.r = nr; return c;
    }
    case 'poly': {
      if (c.bulges.some(b => Math.abs(b) > 1e-9)) return null;
      const n = c.pts.length;
      const segs: [Pt, Pt][] = [];
      // side via signed area & cross of nearest segment
      let best = 0, bd = Infinity;
      const cnt = c.closed ? n : n - 1;
      for (let i = 0; i < cnt; i++) {
        const a = c.pts[i], b = c.pts[(i + 1) % n];
        const dd = dist(side, mid(a, b));
        if (dd < bd) { bd = dd; best = i; }
      }
      const a0 = c.pts[best], b0 = c.pts[(best + 1) % n];
      const s = cross(sub(b0, a0), sub(side, a0)) > 0 ? 1 : -1;
      for (let i = 0; i < cnt; i++) {
        const a = c.pts[i], b = c.pts[(i + 1) % n];
        const u = sub(b, a), l = len(u);
        const nn = pt(-u.y / l * d * s, u.x / l * d * s);
        segs.push([add(a, nn), add(b, nn)]);
      }
      const pts: Pt[] = [];
      for (let i = 0; i < n; i++) {
        if (!c.closed && i === 0) { pts.push(segs[0][0]); continue; }
        if (!c.closed && i === n - 1) { pts.push(segs[cnt - 1][1]); continue; }
        const prev = segs[(i - 1 + cnt) % cnt], cur = segs[i % cnt];
        pts.push(lineLine(prev[0], prev[1], cur[0], cur[1]) ?? cur[0]);
      }
      c.pts = pts;
      return c;
    }
  }
  return null;
}

/** Quick TRIM: cutting edges are all other visible objects. */
const TRIM: Cmd = async ed => {
  ed.log('자를 객체 부분을 클릭하세요. (모든 객체가 자르기 경계)');
  for (;;) {
    const e = await ed.pickEntity('자를 객체 선택 (Enter로 끝)');
    if (!e || typeof e === 'string') return;
    const p = ed.lastPick;
    const others = ed.d.ents.filter(o => o.id !== e.id && ed.d.isVisible(o));
    const res = trimEnt(ed, e, p, others);
    if (res === null) { ed.log('자를 수 없는 객체입니다.'); continue; }
    ed.d.checkpoint();
    ed.d.remove(new Set([e.id]));
    for (const r of res) { r.id = ed.d.newId(); ed.d.ents.push(r); }
    ed.modified();
  }
};

function trimEnt(ed: Editor, e: Entity, p: Pt, others: Entity[]): Entity[] | null {
  const ints: Pt[] = [];
  for (const o of others) ints.push(...entIntersections(ed.d, e, o));
  if (e.type === 'line') {
    const u = sub(e.p2, e.p1), l2 = dot(u, u);
    const ts = ints.map(q => dot(sub(q, e.p1), u) / l2).filter(t => t > 1e-7 && t < 1 - 1e-7).sort((a, b) => a - b);
    const tp = dot(sub(p, e.p1), u) / l2;
    let lo = 0, hi = 1;
    for (const t of ts) { if (t < tp) lo = t; else { hi = t; break; } }
    const out: Entity[] = [];
    const at = (t: number) => add(e.p1, mul(u, t));
    if (lo > 0) out.push({ ...e, p2: at(lo) });
    if (hi < 1) out.push({ ...e, p1: at(hi) });
    return out;
  }
  if (e.type === 'circle') {
    const as = [...new Set(ints.map(q => normAng(angleOf(e.c, q))))].sort((a, b) => a - b);
    if (as.length < 2) return as.length === 0 ? [] : null;
    const ap = normAng(angleOf(e.c, p));
    // find the interval containing ap
    let k = as.findIndex(a => a > ap);
    if (k < 0) k = 0;
    const end = as[(k - 1 + as.length) % as.length]; // start of interval containing ap
    const start = as[k];
    // remaining arc goes from start (after ap) to end (before ap)
    return [{ type: 'arc', id: 0, layer: e.layer, color: e.color, c: e.c, r: e.r, a1: start, a2: end } as ArcEnt];
  }
  if (e.type === 'arc') {
    const sw = arcSweep(e);
    const rel = (a: number) => normAng(a - e.a1);
    const ts = ints.map(q => rel(angleOf(e.c, q))).filter(t => t > 1e-7 && t < sw - 1e-7).sort((a, b) => a - b);
    const tp = rel(angleOf(e.c, p));
    let lo = 0, hi = sw;
    for (const t of ts) { if (t < tp) lo = t; else { hi = t; break; } }
    const out: Entity[] = [];
    if (lo > 0) out.push({ ...e, a2: e.a1 + lo });
    if (hi < sw) out.push({ ...e, a1: e.a1 + hi });
    return out;
  }
  return null;
}

const EXTEND: Cmd = async ed => {
  ed.log('연장할 선의 끝 쪽을 클릭하세요. (모든 객체가 경계)');
  for (;;) {
    const e = await ed.pickEntity('연장할 객체 선택 (Enter로 끝)');
    if (!e || typeof e === 'string') return;
    if (e.type !== 'line') { ed.log('현재는 선(LINE)만 연장할 수 있습니다.'); continue; }
    const p = ed.lastPick;
    const fromEnd = dist(p, e.p2) < dist(p, e.p1);
    const origin = fromEnd ? e.p2 : e.p1;
    const dir = fromEnd ? sub(e.p2, e.p1) : sub(e.p1, e.p2);
    const l = len(dir);
    const u = mul(dir, 1 / l);
    let best = Infinity;
    for (const o of ed.d.ents) {
      if (o.id === e.id || !ed.d.isVisible(o)) continue;
      for (const t of rayHits(origin, u, ed.d, o)) if (t > 1e-7 && t < best) best = t;
    }
    if (!isFinite(best)) { ed.log('경계를 찾지 못했습니다.'); continue; }
    ed.d.checkpoint();
    const np = add(origin, mul(u, best));
    if (fromEnd) e.p2 = np; else e.p1 = np;
    ed.modified();
  }
};

let filletR = 0;
const FILLET: Cmd = async ed => {
  let e1: Entity | string | null;
  for (;;) {
    e1 = await ed.pickEntity(`첫 번째 선 선택 (현재 반지름=${filletR})`, ['반지름(R)']);
    if (typeof e1 === 'string') {
      const r = await ed.getNumber('모깎기 반지름 지정', filletR);
      if (r !== null) filletR = r;
      continue;
    }
    break;
  }
  if (!e1) return;
  const p1 = ed.lastPick;
  const e2 = await ed.pickEntity('두 번째 선 선택');
  if (!e2 || typeof e2 === 'string') return;
  const p2 = ed.lastPick;
  if (e1.type !== 'line' || e2.type !== 'line') { ed.log('현재는 선(LINE)끼리만 모깎기할 수 있습니다.'); return; }
  const X = lineLine(e1.p1, e1.p2, e2.p1, e2.p2);
  if (!X) { ed.log('평행한 선입니다.'); return; }
  // keep side of each line where it was picked
  const keep1 = dot(sub(p1, X), sub(e1.p2, e1.p1)) > 0 ? (dot(sub(e1.p2, X), sub(e1.p2, e1.p1)) > 0 ? e1.p2 : e1.p1) : (dot(sub(e1.p1, X), sub(e1.p2, e1.p1)) < 0 ? e1.p1 : e1.p2);
  const keep2 = dot(sub(p2, X), sub(e2.p2, e2.p1)) > 0 ? (dot(sub(e2.p2, X), sub(e2.p2, e2.p1)) > 0 ? e2.p2 : e2.p1) : (dot(sub(e2.p1, X), sub(e2.p2, e2.p1)) < 0 ? e2.p1 : e2.p2);
  const u1 = mul(sub(keep1, X), 1 / dist(keep1, X)), u2 = mul(sub(keep2, X), 1 / dist(keep2, X));
  ed.d.checkpoint();
  if (filletR <= 0) {
    e1.p1 = keep1; e1.p2 = X; e2.p1 = keep2; e2.p2 = X;
  } else {
    const half = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2)))) / 2;
    const t = filletR / Math.tan(half);
    const T1 = add(X, mul(u1, t)), T2 = add(X, mul(u2, t));
    const bis = mul(add(u1, u2), 1 / len(add(u1, u2)));
    const C = add(X, mul(bis, filletR / Math.sin(half)));
    e1.p1 = keep1; e1.p2 = T1; e2.p1 = keep2; e2.p2 = T2;
    let a1 = angleOf(C, T1), a2 = angleOf(C, T2);
    if (normAng(a2 - a1) > Math.PI) [a1, a2] = [a2, a1];
    ed.d.add<ArcEnt>({ type: 'arc', layer: e1.layer, color: e1.color, c: C, r: filletR, a1, a2 });
  }
  ed.modified();
};

const EXPLODE: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  ed.d.checkpoint();
  let n = 0;
  for (const e of ed.d.ents.filter(x => s.has(x.id))) {
    const parts = explodeEnt(ed, e);
    if (!parts) continue;
    ed.d.remove(new Set([e.id]));
    for (const p of parts) { p.id = ed.d.newId(); ed.d.ents.push(p); }
    n++;
  }
  ed.ov.selection.clear();
  ed.log(`${n}개 분해됨`);
  ed.modified();
};

export function explodeEnt(ed: Editor, e: Entity): Entity[] | null {
  if (e.type === 'poly') {
    const out: Entity[] = [];
    const n = e.pts.length, cnt = e.closed ? n : n - 1;
    for (let i = 0; i < cnt; i++) {
      const a = e.pts[i], b = e.pts[(i + 1) % n], bu = e.bulges[i] || 0;
      if (Math.abs(bu) < 1e-9) out.push({ type: 'line', id: 0, layer: e.layer, color: e.color, p1: a, p2: b });
      else {
        const theta = 4 * Math.atan(bu), d = dist(a, b), r = d / (2 * Math.sin(Math.abs(theta) / 2));
        const m = mid(a, b), h = Math.sqrt(Math.max(0, r * r - (d / 2) ** 2));
        const u = mul(sub(b, a), 1 / d), nn = pt(-u.y, u.x);
        const sgn = (bu > 0 ? 1 : -1) * (Math.abs(theta) < Math.PI ? 1 : -1);
        const c = add(m, mul(nn, h * sgn));
        let a1 = angleOf(c, a), a2 = angleOf(c, b);
        if (bu < 0) [a1, a2] = [a2, a1];
        out.push({ type: 'arc', id: 0, layer: e.layer, color: e.color, c, r, a1, a2 });
      }
    }
    return out;
  }
  if (e.type === 'insert') {
    const b = ed.d.blocks.get(e.name);
    if (!b) return null;
    const m = insertMatrix(e, b.base);
    return b.ents.map(be => {
      const c = JSON.parse(JSON.stringify(be)) as Entity;
      transformEnt(c, m);
      if (c.layer === '0') c.layer = e.layer;
      if (c.color === 0) c.color = e.color;
      return c;
    }).concat(attrTextEnts(ed.d, e));
  }
  return null;
}

// ---------------- blocks ----------------
const BLOCK: Cmd = async ed => {
  const name = await ed.getString('블록 이름 입력');
  if (!name) return;
  if (ed.d.blocks.has(name)) {
    const ow = await ed.getString(`"${name}" 블록이 이미 있습니다. 재정의할까요? [예(Y)/아니오(N)]`, 'N');
    if (!ow?.toUpperCase().startsWith('Y')) return;
  }
  const bp = await ed.getPoint('삽입 기준점 지정');
  if (!bp || typeof bp === 'string') return;
  ed.ov.selection.clear();
  const s = await ed.getSelection();
  if (!s.size) return;
  ed.d.checkpoint();
  const picked = ed.d.ents.filter(e => s.has(e.id)).map(e => JSON.parse(JSON.stringify(e)) as Entity);
  const { ents, attdefs } = takeAttdefs(picked);
  ed.d.blocks.set(name, { name, base: bp, ents, ...(attdefs.length ? { attdefs } : {}) });
  ed.d.remove(s);
  const ins = ed.d.add<InsertEnt>({ type: 'insert', ...base(ed), name, p: bp, sx: 1, sy: 1, rot: 0, ...(attdefs.length ? { attrs: Object.fromEntries(attdefs.map(a => [a.tag, a.def])) } : {}) });
  ed.ov.selection.clear();
  ed.log(`블록 "${name}" 생성 (${ents.length}개 객체${attdefs.length ? `, 속성 ${attdefs.length}개` : ''})`);
  ed.modified();
  if (attdefs.length) await editAttributes(ed, ins);
};

const INSERT: Cmd = async ed => {
  const names = [...ed.d.blocks.keys()].filter(n => !n.startsWith('*'));
  if (!names.length) { ed.log('정의된 블록이 없습니다.'); return; }
  ed.log('블록: ' + names.join(', '));
  const name = await ed.getString('삽입할 블록 이름', names[0]);
  if (!name || !ed.d.blocks.has(name)) { ed.log('블록을 찾을 수 없습니다.'); return; }
  const ghostIns = (p: Pt) => [ghost({ type: 'insert', name, p, sx: 1, sy: 1, rot: 0 } as Partial<Entity> & { type: 'insert' })];
  const p = await ed.getPoint('삽입점 지정', undefined, ghostIns);
  if (!p || typeof p === 'string') return;
  const sc = await ed.getNumber('축척', 1);
  const rot = await ed.getNumber('회전 각도', 0);
  ed.d.checkpoint();
  const defs = ed.d.blocks.get(name)?.attdefs;
  const ins = ed.d.add<InsertEnt>({ type: 'insert', ...base(ed), name, p, sx: sc ?? 1, sy: sc ?? 1, rot: ((rot ?? 0) * Math.PI) / 180, ...(defs?.length ? { attrs: Object.fromEntries(defs.map(a => [a.tag, a.def])) } : {}) });
  ed.modified();
  if (defs?.length) await editAttributes(ed, ins); // AutoCAD asks attribute values on insert
};

// ---------------- inquiry / view ----------------
const DIST: Cmd = async ed => {
  const a = await ed.getPoint('첫 번째 점 지정');
  if (!a || typeof a === 'string') return;
  const b = await ed.getPoint('두 번째 점 지정', a);
  if (!b || typeof b === 'string') return;
  const ang = (normAng(angleOf(a, b)) * 180) / Math.PI;
  ed.log(`거리 = ${fmtNum(dist(a, b), 4)}, 각도 = ${fmtNum(ang, 2)}°, X증분 = ${fmtNum(b.x - a.x, 4)}, Y증분 = ${fmtNum(b.y - a.y, 4)}`);
};

const ID: Cmd = async ed => {
  const a = await ed.getPoint('점 지정');
  if (!a || typeof a === 'string') return;
  ed.log(`X = ${fmtNum(a.x, 4)}  Y = ${fmtNum(a.y, 4)}`);
};

const ZOOM: Cmd = async ed => {
  const r = await ed.getPoint('창의 구석 지정 또는', undefined, undefined, ['범위(E)', '윈도우(W)']);
  if (r === null) return;
  if (typeof r === 'string') {
    if (r.toUpperCase().startsWith('E') || r.startsWith('범위')) { ed.view.zoomExtents(ed.d); ed.redrawView(); return; }
    const a = await ed.getPoint('첫 번째 구석');
    if (!a || typeof a === 'string') return;
    const b = await ed.getPoint('반대 구석', a);
    if (!b || typeof b === 'string') return;
    ed.view.zoomBox({ x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) }, 0);
    ed.redrawView();
    return;
  }
  const b = await ed.getPoint('반대 구석', r);
  if (!b || typeof b === 'string') return;
  ed.view.zoomBox({ x1: Math.min(r.x, b.x), y1: Math.min(r.y, b.y), x2: Math.max(r.x, b.x), y2: Math.max(r.y, b.y) }, 0);
  ed.redrawView();
};

const ZOOM_E: Cmd = async ed => { ed.view.zoomExtents(ed.d); ed.redrawView(); };
const UNDO: Cmd = async ed => { if (ed.d.undo()) { ed.ov.selection.clear(); ed.log('명령취소'); ed.modified(); } else ed.log('취소할 작업이 없습니다.'); };
const REDO: Cmd = async ed => { if (ed.d.redo()) { ed.ov.selection.clear(); ed.log('명령복구'); ed.modified(); } else ed.log('복구할 작업이 없습니다.'); };

/** Move selected objects to the current layer / change color. */
const CHPROP: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  const what = await ed.getString('변경할 특성 [도면층(LA)/색상(C)]', 'LA');
  if (!what) return;
  ed.d.checkpoint();
  if (what.toUpperCase().startsWith('C')) {
    const c = await ed.getString('색상 번호(1~255, BYLAYER=256)', '256');
    const ci = c?.toUpperCase() === 'BYLAYER' ? BYLAYER : parseInt(c ?? '256');
    for (const e of ed.d.ents) if (s.has(e.id)) e.color = ci;
  } else {
    const l = await ed.getString('도면층 이름', ed.d.currentLayer);
    if (!l) return;
    ed.d.ensureLayer(l);
    for (const e of ed.d.ents) if (s.has(e.id)) e.layer = l;
  }
  ed.ov.selection.clear();
  ed.modified();
};

// ---------------- registry ----------------
export interface CmdDef { name: string; ko: string; fn: Cmd; aliases: string[]; /** only changes the view (zoom, pan, inquiry): no full redraw afterwards */ viewOnly?: boolean }

export const COMMANDS: CmdDef[] = [
  { name: 'LINE', ko: '선', fn: LINE, aliases: ['L'] },
  { name: 'PLINE', ko: '폴리선', fn: PLINE, aliases: ['PL'] },
  { name: 'CIRCLE', ko: '원', fn: CIRCLE, aliases: ['C'] },
  { name: 'ARC', ko: '호', fn: ARC, aliases: ['A'] },
  { name: 'RECTANG', ko: '직사각형', fn: RECTANG, aliases: ['REC', 'RECTANGLE'] },
  { name: 'POLYGON', ko: '다각형', fn: POLYGON, aliases: ['POL'] },
  { name: 'TEXT', ko: '문자', fn: TEXT, aliases: ['T', 'DT', 'DTEXT', 'MT', 'MTEXT'] },
  { name: 'POINT', ko: '점', fn: POINT, aliases: ['PO'] },
  { name: 'DIMLINEAR', ko: '선형 치수', fn: dimCmd('linear'), aliases: ['DLI', 'DIM'] },
  { name: 'DIMALIGNED', ko: '정렬 치수', fn: dimCmd('aligned'), aliases: ['DAL'] },
  { name: 'ERASE', ko: '지우기', fn: ERASE, aliases: ['E', 'DEL'] },
  { name: 'MOVE', ko: '이동', fn: transformCmd('move'), aliases: ['M'] },
  { name: 'COPY', ko: '복사', fn: transformCmd('copy'), aliases: ['CO', 'CP'] },
  { name: 'ROTATE', ko: '회전', fn: transformCmd('rotate'), aliases: ['RO'] },
  { name: 'SCALE', ko: '축척', fn: transformCmd('scale'), aliases: ['SC'] },
  { name: 'MIRROR', ko: '대칭', fn: transformCmd('mirror'), aliases: ['MI'] },
  { name: 'OFFSET', ko: '간격띄우기', fn: OFFSET, aliases: ['O'] },
  { name: 'TRIM', ko: '자르기', fn: TRIM, aliases: ['TR'] },
  { name: 'EXTEND', ko: '연장', fn: EXTEND, aliases: ['EX'] },
  { name: 'FILLET', ko: '모깎기', fn: FILLET, aliases: ['F'] },
  { name: 'EXPLODE', ko: '분해', fn: EXPLODE, aliases: ['X'] },
  { name: 'BLOCK', ko: '블록 만들기', fn: BLOCK, aliases: ['B'] },
  { name: 'INSERT', ko: '블록 삽입', fn: INSERT, aliases: ['I'] },
  { name: 'CHPROP', ko: '특성 변경', fn: CHPROP, aliases: ['CH'] },
  { name: 'DIST', ko: '거리', fn: DIST, aliases: ['DI'] },
  { name: 'ID', ko: '좌표', fn: ID, aliases: [] },
  { name: 'ZOOM', ko: '줌', fn: ZOOM, aliases: ['Z'], viewOnly: true },
  { name: 'ZOOMEXTENTS', ko: '전체 보기', fn: ZOOM_E, aliases: ['ZE'], viewOnly: true },
  { name: 'UNDO', ko: '명령취소', fn: UNDO, aliases: ['U'] },
  { name: 'REDO', ko: '명령복구', fn: REDO, aliases: [] },
];

export function findCommand(s: string): CmdDef | undefined {
  const u = s.trim().toUpperCase();
  return COMMANDS.find(c => c.name === u || c.aliases.includes(u));
}

/** Extra commands registered by other modules (file ops, layers, electrical). */
export function registerCommand(def: CmdDef) {
  const i = COMMANDS.findIndex(c => c.name === def.name);
  if (i >= 0) COMMANDS[i] = def; else COMMANDS.push(def);
}

/** Commands whose changes are limited to the entities they pick, select, add or remove: their edits on big
 *  drawings only redo those entities (undo text, display list). Others mark the whole drawing changed. */
const TRACKED = new Set([
  'LINE', 'PLINE', 'CIRCLE', 'ARC', 'RECTANG', 'POLYGON', 'ELLIPSE', 'POINT', 'SPLINE', 'XLINE', 'RAY', 'DONUT',
  'TEXT', 'MTEXT', 'TEXTEDIT', 'MOVE', 'COPY', 'ROTATE', 'SCALE', 'MIRROR', 'STRETCH', 'ERASE', 'TRIM', 'EXTEND',
  'OFFSET', 'FILLET', 'CHAMFER', 'BREAK', 'BREAKATPOINT', 'LENGTHEN', 'EXPLODE', 'JOIN', 'GRIP', 'CHPROP', 'MATCHPROP',
  'DIMLINEAR', 'DIMALIGNED', 'DIMRADIUS', 'DIMDIAMETER', 'DIMANGULAR', 'DIMCONTINUE', 'DIMBASELINE', 'LEADER', 'QLEADER',
  'HATCH', 'WIPEOUT', 'REVCLOUD', 'DIST', 'ID', 'LIST', 'AREA', 'ZOOM', 'ZOOMEXTENTS', 'PAN', 'CENTERMARK', 'CENTERLINE',
  'UNDO', 'REDO',
]);

export async function runCommand(ed: Editor, def: CmdDef) {
  if (ed.cmdName) return;
  ed.cmdName = def.name;
  ed.log(`명령: ${def.name} (${def.ko})`);
  const d0 = ed.d;
  ed.bindSelection();
  d0.beginEdit(TRACKED.has(def.name));
  try {
    await def.fn(ed);
  } catch (e) {
    if (e instanceof Cancel) ed.log('*취소*');
    else { console.error(e); ed.log('오류: ' + (e as Error).message); }
  } finally {
    ed.cmdName = null;
    ed.ov.preview = [];
    ed.onPrompt('명령:');
    ed.onChange();
    const tracked = TRACKED.has(def.name) && ed.d === d0;
    d0.endEdit();
    if (def.viewOnly) ed.redrawView();
    else if (tracked) { d0.rev++; ed.redrawView(); } // only touched entities are redone
    else ed.redraw();
  }
}

