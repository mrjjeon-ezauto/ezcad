// Geometry of rounded corners (FILLET / CHAMFER), tangent circles and offsets. No UI here, so it can be tested alone.
import type { Entity, Pt, LineEnt, ArcEnt, CircleEnt, PolyEnt } from './model';
import { dist, angleOf, sub, add, mul, dot, cross, polar, normAng, lineLine, lineCircleT, circleCircle, bulgeArc, polySegs, segDist, arcPoints, pathDist, pt } from './geom';

/** What a corner operation did, or why it could not. */
export type CornerError = 'parallel' | 'toobig' | 'notadjacent' | 'arcseg' | 'middle' | 'closed' | 'unsupported' | 'nofit';
export const CORNER_MSG: Record<CornerError, string> = {
  parallel: '평행한 선이라 모서리를 만들 수 없습니다.',
  toobig: '반지름(거리)이 너무 큽니다. 더 작은 값을 넣으세요.',
  notadjacent: '폴리선에서는 서로 이웃한 두 변을 고르세요.',
  arcseg: '폴리선의 호 부분은 모깎기할 수 없습니다. 곧은 변을 고르세요.',
  middle: '다른 객체와 이을 때는 폴리선의 맨 끝 변을 고르세요.',
  closed: '닫힌 폴리선은 다른 객체와 이을 수 없습니다.',
  unsupported: '이 객체는 모깎기를 지원하지 않습니다. (선, 폴리선, 호, 원 가능)',
  nofit: '이 반지름으로는 두 객체에 접하는 호를 만들 수 없습니다.',
};

/** How the corner is cut: a rounding radius, or two chamfer distances. */
export type Cut = { r: number } | { d1: number; d2: number };
const setback = (cut: Cut, u1: Pt, u2: Pt): [number, number] => {
  if (!('r' in cut)) return [cut.d1, cut.d2];
  if (cut.r <= 0) return [0, 0];
  const half = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2)))) / 2;
  const t = cut.r / Math.tan(half);
  return [t, t];
};
/** Bulge of the arc that rounds the corner when walking in along u1 (reversed) and out along u2. */
const cornerBulge = (cut: Cut, u1: Pt, u2: Pt) => {
  if (!('r' in cut) || cut.r <= 0) return 0;
  const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(u1, u2))));
  return Math.tan(turn / 4) * (cross(mul(u1, -1), u2) > 0 ? 1 : -1);
};
const unit = (a: Pt, b: Pt) => mul(sub(b, a), 1 / dist(a, b));
const EPSL = 1e-7;

/** End of segment a-b that stays when the segment is cut or extended to X, picked at p. */
function keepEnd(a: Pt, b: Pt, X: Pt, p: Pt): Pt {
  const d = sub(b, a), side = dot(sub(p, X), d) >= 0 ? 1 : -1;
  return dot(sub(b, X), d) * side >= dot(sub(a, X), d) * side ? b : a;
}

export interface CornerPts { X: Pt; keep1: Pt; keep2: Pt; T1: Pt; T2: Pt; bulge: number }
/** Corner of two straight segments picked at p1 / p2. */
export function corner(a1: Pt, a2: Pt, p1: Pt, b1: Pt, b2: Pt, p2: Pt, cut: Cut): CornerPts | CornerError {
  const X = lineLine(a1, a2, b1, b2);
  if (!X || Math.abs(cross(unit(a1, a2), unit(b1, b2))) < 1e-9) return 'parallel';
  const keep1 = keepEnd(a1, a2, X, p1), keep2 = keepEnd(b1, b2, X, p2);
  const l1 = dist(keep1, X), l2 = dist(keep2, X);
  if (l1 < EPSL || l2 < EPSL) return 'toobig';
  const u1 = unit(X, keep1), u2 = unit(X, keep2);
  const [t1, t2] = setback(cut, u1, u2);
  if (t1 > l1 - EPSL || t2 > l2 - EPSL) return 'toobig';
  return { X, keep1, keep2, T1: add(X, mul(u1, t1)), T2: add(X, mul(u2, t2)), bulge: cornerBulge(cut, u1, u2) };
}

/** Index of the polyline segment nearest to p. */
export function polySegAt(e: PolyEnt, p: Pt): number {
  let best = 0, bd = Infinity;
  polySegs(e.pts, e.bulges, e.closed).forEach((s, i) => {
    const d = s.kind === 'l' ? segDist(p, s.p1, s.p2) : pathDist(p, arcPoints(s.c, s.r, s.a1, s.a2));
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
const bul = (e: PolyEnt, i: number) => e.bulges[i] || 0;
const straight = (e: PolyEnt, i: number) => Math.abs(bul(e, i)) < 1e-9;

/** Cut the corner between two segments of one polyline (neighbours, or already joined by one arc / chamfer).
 *  Returns the new vertices, or why not. */
export function polyCorner(e: PolyEnt, i: number, pi: Pt, j: number, pj: Pt, cut: Cut): Pick<PolyEnt, 'pts' | 'bulges' | 'closed'> | CornerError {
  const n = e.pts.length, cnt = e.closed ? n : n - 1;
  if (i === j) return 'notadjacent';
  if (!straight(e, i) || !straight(e, j)) return 'arcseg';
  const V = (k: number) => e.pts[((k % n) + n) % n];
  const fwd = (a: number, b: number) => (e.closed ? (b - a + cnt) % cnt : b - a);
  // put the earlier segment first
  let gap = fwd(i, j);
  if (gap < 0 || (e.closed && fwd(j, i) < gap)) { [i, j] = [j, i]; [pi, pj] = [pj, pi]; if (!('r' in cut)) cut = { d1: cut.d2, d2: cut.d1 }; gap = fwd(i, j); }
  const bridged = gap === 2 && !straight(e, (i + 1) % cnt); // an earlier fillet arc between them: replace it
  if (gap !== 1 && !bridged) {
    if (e.closed || i !== 0 || j !== cnt - 1) return 'notadjacent';
    // first and last side of an open polyline: close it with this corner
    const c = corner(V(cnt - 1), V(cnt), pj, V(0), V(1), pi, 'r' in cut ? cut : { d1: cut.d2, d2: cut.d1 });
    if (typeof c === 'string') return c;
    if (c.keep1 !== V(cnt - 1) || c.keep2 !== V(1)) return 'notadjacent';
    const pts = [c.T2, ...e.pts.slice(1, n - 1), c.T1], bulges = Array.from({ length: n }, (_, k) => bul(e, k));
    bulges[n - 1] = c.bulge;
    if (dist(c.T1, c.T2) < EPSL) { pts.pop(); bulges.pop(); }
    return { pts, bulges, closed: true };
  }
  // the kept ends are always the far ends: the corner itself is shared
  const A = V(i), B = V(j + 1), X = bridged ? lineLine(V(i), V(i + 1), V(j), V(j + 1)) : V(i + 1);
  if (!X) return 'parallel';
  if (Math.abs(cross(unit(A, X), unit(X, B))) < 1e-9) return 'parallel';
  const u1 = unit(X, A), u2 = unit(X, B);
  if (bridged && (dot(u1, sub(A, V(i + 1))) < 0 || dot(u2, sub(B, V(j))) < 0)) return 'notadjacent';
  const [t1, t2] = setback(cut, u1, u2);
  if (t1 > dist(X, A) + EPSL || t2 > dist(X, B) + EPSL) return 'toobig';
  const T1 = add(X, mul(u1, t1)), T2 = add(X, mul(u2, t2));
  const drop = new Set(bridged ? [(i + 1) % n, (i + 2) % n] : [(i + 1) % n]);
  const pts: Pt[] = [], bulges: number[] = [];
  for (let k = 0; k < n; k++) {
    if (!drop.has(k)) { pts.push(e.pts[k]); bulges.push(bul(e, k)); continue; }
    if (k !== (i + 1) % n) continue;
    if (dist(T1, T2) < EPSL) { pts.push(T1); bulges.push(0); } else { pts.push(T1, T2); bulges.push(cornerBulge(cut, u1, u2), 0); }
  }
  return { ...dedupe(pts, bulges, e.closed), closed: e.closed };
}

/** Drop zero-length segments (a cut that uses up a whole side). */
function dedupe(pts: Pt[], bulges: number[], closed: boolean) {
  const P: Pt[] = [], B: number[] = [];
  const n = pts.length;
  for (let k = 0; k < n; k++) {
    const last = k === n - 1;
    if ((!last || closed) && n > 2 && dist(pts[k], pts[(k + 1) % n]) < EPSL) continue;
    P.push(pts[k]); B.push(bulges[k]);
  }
  return { pts: P, bulges: B };
}

/** Cut every corner between straight sides of a polyline. `skipped` counts corners whose sides are too short. */
export function polyAllCorners(e: PolyEnt, cut: Cut): { pts: Pt[]; bulges: number[]; done: number; skipped: number } {
  const n = e.pts.length, cnt = e.closed ? n : n - 1;
  const cs = e.pts.map((X, k) => {
    if (!e.closed && (k === 0 || k === n - 1)) return null;
    const p = (k - 1 + n) % n;
    if (!straight(e, p) || !straight(e, k % cnt)) return null;
    const A = e.pts[p], B = e.pts[(k + 1) % n];
    if (dist(A, X) < EPSL || dist(B, X) < EPSL) return null;
    const u1 = unit(X, A), u2 = unit(X, B);
    if (Math.abs(cross(u1, u2)) < 1e-9) return null;
    const [t1, t2] = setback(cut, u1, u2);
    return { u1, u2, t1, t2 };
  });
  let done = 0, skipped = 0;
  // left to right: a corner is cut when both sides still have room for it and for the cut before it
  const ok: boolean[] = cs.map(() => false);
  for (let k = 0; k < n; k++) {
    const c = cs[k];
    if (!c) continue;
    const p = (k - 1 + n) % n, q = (k + 1) % n;
    const room1 = dist(e.pts[p], e.pts[k]) - (ok[p] && cs[p] ? cs[p]!.t2 : 0), room2 = dist(e.pts[k], e.pts[q]) - (ok[q] && cs[q] ? cs[q]!.t1 : 0);
    if (c.t1 <= room1 + EPSL && c.t2 <= room2 + EPSL) { ok[k] = true; done++; } else skipped++;
  }
  const pts: Pt[] = [], bulges: number[] = [];
  e.pts.forEach((X, k) => {
    const c = cs[k];
    if (!ok[k] || !c || (c.t1 <= 0 && c.t2 <= 0)) { pts.push(X); bulges.push(bul(e, k)); return; }
    pts.push(add(X, mul(c.u1, c.t1)), add(X, mul(c.u2, c.t2)));
    bulges.push(cornerBulge(cut, c.u1, c.u2), 0);
  });
  return { ...dedupe(pts, bulges, e.closed), done, skipped };
}

/** Vertices from the far end up to (not including) the cut end, for joining a line or an open polyline to something else. */
type Chain = { pts: Pt[]; bulges: number[]; a: Pt; b: Pt };
function chainOf(e: LineEnt | PolyEnt, p: Pt, keep: Pt | null): Chain | CornerError {
  if (e.type === 'line') {
    const k = keep ?? e.p1, o = k === e.p1 ? e.p2 : e.p1;
    return { pts: [k], bulges: [], a: k, b: o };
  }
  if (e.closed) return 'closed';
  const i = polySegAt(e, p), last = e.pts.length - 2;
  if (!straight(e, i)) return 'arcseg';
  if (i !== 0 && i !== last) return 'middle';
  const fwd = { pts: e.pts.slice(0, -1), bulges: e.pts.slice(0, -2).map((_, k) => bul(e, k)), a: e.pts[last], b: e.pts[last + 1] };
  const R = [...e.pts].reverse(), rb = R.slice(0, -1).map((_, k) => -bul(e, last - k));
  const rev = { pts: R.slice(0, -1), bulges: rb.slice(0, -1), a: R[last], b: R[last + 1] };
  if (last === 0) return !keep || keep === fwd.a ? fwd : rev;
  return i === last ? fwd : rev;
}

/** Join two different lines / open polylines (at least one polyline) with a corner into one polyline. */
export function joinCorner(e1: LineEnt | PolyEnt, p1: Pt, e2: LineEnt | PolyEnt, p2: Pt, cut: Cut): Pick<PolyEnt, 'pts' | 'bulges' | 'closed'> | CornerError {
  const first = [chainOf(e1, p1, null), chainOf(e2, p2, null)];
  for (const f of first) if (typeof f === 'string') return f;
  const [c1, c2] = first as Chain[];
  const c = corner(c1.a, c1.b, p1, c2.a, c2.b, p2, cut);
  if (typeof c === 'string') return c;
  const a = chainOf(e1, p1, c.keep1) as Chain, b = chainOf(e2, p2, c.keep2) as Chain;
  if (a.a !== c.keep1 || b.a !== c.keep2) return 'middle'; // the side that would be cut off still has more of the polyline
  const pts = [...a.pts], bulges = [...a.bulges];
  bulges.push(0);
  if (dist(c.T1, c.T2) < EPSL) { pts.push(c.T1); } else { pts.push(c.T1, c.T2); bulges.push(c.bulge); }
  bulges.push(0);
  const B = [...b.pts].reverse(), Bb = [...b.bulges].reverse().map(v => -v);
  pts.push(...B);
  bulges.push(...Bb, 0);
  return { pts, bulges: bulges.slice(0, pts.length), closed: false };
}

// ---------------- tangent circles ----------------
type Curve = LineEnt | ArcEnt | CircleEnt;
const isCurve = (e: Entity): e is Curve => e.type === 'line' || e.type === 'arc' || e.type === 'circle';
/** Nearest point of the full line / circle to c. */
const foot = (e: Curve, c: Pt): Pt => {
  if (e.type === 'line') { const u = unit(e.p1, e.p2); return add(e.p1, mul(u, dot(sub(c, e.p1), u))); }
  return dist(c, e.c) < 1e-12 ? polar(e.c, e.r, 0) : polar(e.c, e.r, angleOf(e.c, c));
};
/** Point where a circle around c with radius r touches the curve. */
const touch = (e: Curve, c: Pt, r: number): Pt => {
  const f = foot(e, c);
  if (e.type === 'line' || Math.abs(dist(f, c) - r) < 1e-6 * Math.max(1, r)) return f;
  return polar(e.c, e.r, angleOf(e.c, c) + Math.PI); // a big circle enclosing this one touches on the far side
};
type Locus = { line: [Pt, Pt] } | { c: Pt; r: number };
/** Where the centers of circles of radius r tangent to the curve lie. */
const loci = (e: Curve, r: number): Locus[] => {
  if (e.type === 'line') {
    const u = unit(e.p1, e.p2), n = mul(pt(-u.y, u.x), r);
    return [{ line: [add(e.p1, n), add(e.p2, n)] }, { line: [sub(e.p1, n), sub(e.p2, n)] }];
  }
  return [{ c: e.c, r: e.r + r }, ...(Math.abs(e.r - r) > 1e-9 ? [{ c: e.c, r: Math.abs(e.r - r) }] : [])];
};
const meet = (a: Locus, b: Locus): Pt[] => {
  if ('line' in a) {
    if ('line' in b) { const X = lineLine(a.line[0], a.line[1], b.line[0], b.line[1]); return X ? [X] : []; }
    return lineCircleT(a.line[0], a.line[1], b.c, b.r).map(t => add(a.line[0], mul(sub(a.line[1], a.line[0]), t)));
  }
  return 'line' in b ? meet(b, a) : circleCircle(a.c, a.r, b.c, b.r);
};

/** Circle of radius r tangent to both curves, touching nearest to the picked points. */
export function tangentCircle(e1: Entity, p1: Pt, e2: Entity, p2: Pt, r: number): { c: Pt; t1: Pt; t2: Pt } | null {
  if (!isCurve(e1) || !isCurve(e2) || !(r > 0)) return null;
  let best: { c: Pt; t1: Pt; t2: Pt } | null = null, bd = Infinity;
  for (const a of loci(e1, r)) for (const b of loci(e2, r)) for (const c of meet(a, b)) {
    const t1 = touch(e1, c, r), t2 = touch(e2, c, r);
    const d = dist(t1, p1) + dist(t2, p2);
    if (d < bd) { bd = d; best = { c, t1, t2 }; }
  }
  return best;
}

/** Circle tangent to three curves near the picked points (Newton iteration from the circle through the picks). */
export function tangentCircle3(es: Entity[], ps: Pt[]): { c: Pt; r: number } | null {
  if (es.length !== 3 || !es.every(isCurve)) return null;
  const E = es as Curve[];
  let best: { c: Pt; r: number } | null = null, bd = Infinity;
  const cen = mul(add(add(ps[0], ps[1]), ps[2]), 1 / 3);
  const r0 = ps.reduce((s, p) => s + dist(p, cen), 0) / 3 || 1;
  // each circle can be touched from outside (+) or from inside (-)
  for (let mask = 0; mask < 8; mask++) {
    if (E.some((e, i) => e.type === 'line' && mask & (1 << i))) continue;
    let x = cen.x, y = cen.y, r = r0;
    const f = E.map((e, i) => {
      if (e.type === 'line') {
        const u = unit(e.p1, e.p2), n = pt(-u.y, u.x), s = dot(sub(cen, e.p1), n) >= 0 ? 1 : -1;
        return () => ({ v: s * dot(sub(pt(x, y), e.p1), n) - r, g: [s * n.x, s * n.y, -1] });
      }
      const s = mask & (1 << i) ? -1 : 1;
      return () => { const d = Math.max(1e-12, dist(pt(x, y), e.c)); return { v: d - e.r - s * r, g: [(x - e.c.x) / d, (y - e.c.y) / d, -s] }; };
    });
    for (let k = 0; k < 60; k++) {
      const F = f.map(g => g());
      const [a, b, c] = F.map(q => q.g);
      const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
      if (Math.abs(det) < 1e-14) break;
      const v = F.map(q => -q.v);
      const D = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const col = (j: number) => [a, b, c].map((row, q) => row.map((w, z) => (z === j ? v[q] : w)));
      const dx = D(col(0)) / det, dy = D(col(1)) / det, dr = D(col(2)) / det;
      x += dx; y += dy; r += dr;
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dr) < 1e-12 * Math.max(1, Math.abs(r))) break;
    }
    if (!(r > 1e-9) || !isFinite(x + y + r) || f.some(g => Math.abs(g().v) > 1e-6 * Math.max(1, r))) continue;
    const c = pt(x, y), d = E.reduce((s, e, i) => s + dist(touch(e, c, r), ps[i]), 0);
    if (d < bd) { bd = d; best = { c, r }; }
  }
  return best;
}

/** Trim a line or arc to the tangent point T, keeping the part that was picked. */
export function trimToTangent(e: LineEnt | ArcEnt, T: Pt, pick: Pt) {
  if (e.type === 'line') {
    const k = keepEnd(e.p1, e.p2, T, pick);
    if (k === e.p2) e.p1 = T; else e.p2 = T;
    return;
  }
  const at = angleOf(e.c, T), ap = angleOf(e.c, pick);
  // the picked point stays: it lies either between start and T or between T and end
  const relT = normAng(at - e.a1), relP = normAng(ap - e.a1);
  if (relP <= relT) e.a2 = at; else e.a1 = at;
}

// ---------------- offset ----------------
/** Copy of a line, arc, circle or polyline moved sideways by d toward `side`; null when nothing is left. */
export function offsetEnt(e: Entity, d: number, side: Pt): Entity | null {
  const c = JSON.parse(JSON.stringify(e)) as Entity;
  switch (c.type) {
    case 'line': {
      const l = dist(c.p1, c.p2);
      if (l < 1e-12) return null;
      const u = mul(sub(c.p2, c.p1), 1 / l), n = pt(-u.y, u.x);
      const s = dot(sub(side, c.p1), n) > 0 ? 1 : -1;
      c.p1 = add(c.p1, mul(n, d * s)); c.p2 = add(c.p2, mul(n, d * s));
      return c;
    }
    case 'circle': case 'arc': {
      const nr = c.r + (dist(side, c.c) > c.r ? d : -d);
      if (nr <= 1e-9) return null;
      c.r = nr; return c;
    }
    case 'poly': {
      const o = offsetPoly(c, d, side);
      if (!o) return null;
      c.pts = o.pts; c.bulges = o.bulges;
      return c;
    }
  }
  return null;
}

function offsetPoly(e: PolyEnt, d: number, side: Pt): { pts: Pt[]; bulges: number[] } | null {
  const src: { pts: Pt[]; bulges: number[] } = { pts: [], bulges: [] };
  e.pts.forEach((p, k) => {
    const q = e.pts[(k + 1) % e.pts.length], end = k === e.pts.length - 1;
    if ((!end || e.closed) && dist(p, q) < 1e-9) return;
    src.pts.push(p); src.bulges.push(bul(e, k));
  });
  const n = src.pts.length;
  if (n < 2) return null;
  const P = { ...e, ...src } as PolyEnt;
  const segs = polySegs(P.pts, P.bulges, P.closed);
  const near = polySegAt(P, side);
  // which side (left of travel = +1) the picked point is on, seen from the nearest segment
  const sg = segs[near];
  let s: number;
  if (sg.kind === 'l') s = cross(sub(sg.p2, sg.p1), sub(side, sg.p1)) > 0 ? 1 : -1;
  else s = (dist(side, sg.c) < sg.r) === (P.bulges[near] > 0) ? 1 : -1;
  type O = { a: Pt; b: Pt; arc: { c: Pt; r: number; ccw: boolean } | null };
  const off: O[] = [];
  for (let i = 0; i < segs.length; i++) {
    const q = segs[i];
    if (q.kind === 'l') { const u = unit(q.p1, q.p2), v = mul(pt(-u.y, u.x), d * s); off.push({ a: add(q.p1, v), b: add(q.p2, v), arc: null }); continue; }
    const ccw = P.bulges[i] > 0, r = q.r + (ccw ? -d : d) * s;
    if (r <= 1e-9) return null;
    off.push({ a: polar(q.c, r, angleOf(q.c, q.p1)), b: polar(q.c, r, angleOf(q.c, q.p2)), arc: { c: q.c, r, ccw } });
  }
  const joint = (x: O, y: O): Pt => {
    if (dist(x.b, y.a) < 1e-7) return x.b;
    const m = mul(add(x.b, y.a), 0.5);
    const L = (o: O): Locus => (o.arc ? { c: o.arc.c, r: o.arc.r } : { line: [o.a, o.b] });
    const c = meet(L(x), L(y)).sort((p, q) => dist(p, m) - dist(q, m))[0];
    return c ?? m;
  };
  const m = off.length;
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (!P.closed && i === 0) pts.push(off[0].a);
    else if (!P.closed && i === n - 1) pts.push(off[m - 1].b);
    else pts.push(joint(off[(i - 1 + m) % m], off[i % m]));
  }
  // every side must keep its direction, otherwise the offset is larger than the shape allows
  const bulges = pts.map((p, i) => {
    const o = off[i];
    if (!o?.arc) return 0;
    const q = pts[(i + 1) % n];
    const sw = o.arc.ccw ? normAng(angleOf(o.arc.c, q) - angleOf(o.arc.c, p)) : normAng(angleOf(o.arc.c, p) - angleOf(o.arc.c, q));
    return Math.tan(sw / 4) * (o.arc.ccw ? 1 : -1);
  });
  for (let i = 0; i < m; i++) if (!off[i].arc && dot(sub(pts[(i + 1) % n], pts[i]), sub(off[i].b, off[i].a)) < 0) return null;
  return { pts, bulges };
}

// ---------------- arcs from other data ----------------
export interface ArcGeo { c: Pt; r: number; a1: number; a2: number }
/** Arc from start to end with an included angle (radians, + = counter-clockwise). */
export function arcByAngle(s: Pt, e: Pt, ang: number): ArcGeo | null {
  if (dist(s, e) < 1e-9 || Math.abs(ang) < 1e-9 || Math.abs(ang) >= 2 * Math.PI - 1e-9) return null;
  const g = bulgeArc(s, e, Math.tan(ang / 4));
  return { c: g.c, r: g.r, a1: g.a1, a2: g.a2 };
}
/** Arc from start to end, leaving the start in direction `dir`. */
export function arcByDirection(s: Pt, e: Pt, dir: number): ArcGeo | null {
  const half = normAng(angleOf(s, e) - dir + Math.PI) - Math.PI;
  return arcByAngle(s, e, 2 * half);
}
/** Counter-clockwise arc from start to end with a radius (negative = the long way round). */
export function arcByRadius(s: Pt, e: Pt, r: number): ArcGeo | null {
  const h = dist(s, e) / 2, R = Math.abs(r);
  if (h < 1e-9 || R < h - 1e-9) return null;
  const a = 2 * Math.asin(Math.min(1, h / R));
  return arcByAngle(s, e, r > 0 ? a : 2 * Math.PI - a);
}
