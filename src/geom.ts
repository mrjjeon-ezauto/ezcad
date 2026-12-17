// Geometry helpers: vectors, transforms, bounds, hit testing, intersections.
import { meta, metaOf } from './meta';
import type { Pt, Entity, ArcEnt, Drawing, DimEnt } from './model';
import { planPaths, transformSolid } from './mesh';

export const TAU = Math.PI * 2;
export const EPS = 1e-9;

export const pt = (x: number, y: number): Pt => ({ x, y });
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Pt, s: number): Pt => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
export const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
export const len = (a: Pt) => Math.hypot(a.x, a.y);
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const angleOf = (a: Pt, b: Pt) => Math.atan2(b.y - a.y, b.x - a.x);
export const polar = (c: Pt, r: number, a: number): Pt => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
export const normAng = (a: number) => ((a % TAU) + TAU) % TAU;
export const rotPt = (p: Pt, c: Pt, a: number): Pt => {
  const cs = Math.cos(a), sn = Math.sin(a), dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
};

/** Is angle a on the CCW sweep from a1 to a2? */
export function angleOnArc(a: number, a1: number, a2: number): boolean {
  const s = normAng(a2 - a1), t = normAng(a - a1);
  return t <= s + 1e-9;
}

export function arcSweep(e: { a1: number; a2: number }) {
  const s = normAng(e.a2 - e.a1);
  return s < EPS ? TAU : s;
}

export function arcEnds(e: ArcEnt): [Pt, Pt] {
  return [polar(e.c, e.r, e.a1), polar(e.c, e.r, e.a2)];
}

/** Arc through bulge segment p1->p2: returns center, radius, start/end angle (CCW). */
export function bulgeArc(p1: Pt, p2: Pt, b: number) {
  const theta = 4 * Math.atan(b);
  const d = dist(p1, p2);
  const r = d / (2 * Math.sin(Math.abs(theta) / 2));
  const m = mid(p1, p2);
  const h = Math.sqrt(Math.max(0, r * r - (d / 2) ** 2));
  const dir = mul(sub(p2, p1), 1 / d);
  const n = pt(-dir.y, dir.x);
  // center offset sign: for small ccw arcs (0<theta<PI) center is left of chord
  const s = (b > 0 ? 1 : -1) * (Math.abs(theta) < Math.PI ? 1 : -1);
  const c = add(m, mul(n, h * s));
  let a1 = angleOf(c, p1), a2 = angleOf(c, p2);
  if (b < 0) [a1, a2] = [a2, a1];
  return { c, r, a1, a2 };
}

/** Polyline segments as line or arc pieces. */
export type Seg = { kind: 'l'; p1: Pt; p2: Pt } | { kind: 'a'; c: Pt; r: number; a1: number; a2: number; p1: Pt; p2: Pt };

export function polySegs(pts: Pt[], bulges: number[], closed: boolean): Seg[] {
  const out: Seg[] = [];
  const n = pts.length;
  const cnt = closed ? n : n - 1;
  for (let i = 0; i < cnt; i++) {
    const p1 = pts[i], p2 = pts[(i + 1) % n], b = bulges[i] || 0;
    if (Math.abs(b) < 1e-9 || dist(p1, p2) < EPS) out.push({ kind: 'l', p1, p2 });
    else out.push({ kind: 'a', ...bulgeArc(p1, p2, b), p1, p2 });
  }
  return out;
}

/** Sample points along an arc (CCW from a1 to a2). */
export function arcPoints(c: Pt, r: number, a1: number, a2: number, segs?: number): Pt[] {
  const sw = arcSweep({ a1, a2 });
  const n = segs ?? Math.max(8, Math.ceil(sw / (Math.PI / 32)));
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) out.push(polar(c, r, a1 + (sw * i) / n));
  return out;
}

export function ellipsePoints(c: Pt, major: Pt, ratio: number, t1: number, t2: number): Pt[] {
  const sw = normAng(t2 - t1) || TAU;
  const n = Math.max(16, Math.ceil(sw / (Math.PI / 48)));
  const minor = pt(-major.y * ratio, major.x * ratio);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t1 + (sw * i) / n;
    out.push({ x: c.x + major.x * Math.cos(t) + minor.x * Math.sin(t), y: c.y + major.y * Math.cos(t) + minor.y * Math.sin(t) });
  }
  return out;
}

// ---------------- 2D affine transform ----------------
/** [a, b, c, d, e, f]: x' = a x + c y + e ; y' = b x + d y + f */
export type Mat = [number, number, number, number, number, number];
export const IDENT: Mat = [1, 0, 0, 1, 0, 0];
export function matMul(m: Mat, n: Mat): Mat {
  // m after n
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export const apply = (m: Mat, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const matTranslate = (dx: number, dy: number): Mat => [1, 0, 0, 1, dx, dy];
export const matRotate = (a: number, c: Pt = pt(0, 0)): Mat => {
  const cs = Math.cos(a), sn = Math.sin(a);
  return [cs, sn, -sn, cs, c.x - cs * c.x + sn * c.y, c.y - sn * c.x - cs * c.y];
};
export const matScale = (sx: number, sy: number, c: Pt = pt(0, 0)): Mat => [sx, 0, 0, sy, c.x - sx * c.x, c.y - sy * c.y];
export function matMirror(a: Pt, b: Pt): Mat {
  const ang = angleOf(a, b);
  const c2 = Math.cos(2 * ang), s2 = Math.sin(2 * ang);
  const m: Mat = [c2, s2, s2, -c2, 0, 0];
  const t = apply(m, a);
  m[4] = a.x - t.x; m[5] = a.y - t.y;
  return m;
}
export const matDet = (m: Mat) => m[0] * m[3] - m[1] * m[2];
export const matScaleFactor = (m: Mat) => Math.sqrt(Math.abs(matDet(m)));
export const matAngle = (m: Mat) => Math.atan2(m[1], m[0]);

/** Transform an entity in place (uniform scale assumed for curves). */
export function transformEnt(e: Entity, m: Mat) {
  const s = matScaleFactor(m);
  const flip = matDet(m) < 0;
  const rot = matAngle(m);
  const ang = (a: number) => {
    const v = apply([m[0], m[1], m[2], m[3], 0, 0], pt(Math.cos(a), Math.sin(a)));
    return Math.atan2(v.y, v.x);
  };
  switch (e.type) {
    case 'line': e.p1 = apply(m, e.p1); e.p2 = apply(m, e.p2); break;
    case 'circle': e.c = apply(m, e.c); e.r *= s; break;
    case 'arc': {
      e.c = apply(m, e.c); e.r *= s;
      let a1 = ang(e.a1), a2 = ang(e.a2);
      if (flip) [a1, a2] = [a2, a1];
      e.a1 = a1; e.a2 = a2; break;
    }
    case 'poly':
      e.pts = e.pts.map(p => apply(m, p));
      if (flip) e.bulges = e.bulges.map(b => -b);
      break;
    case 'text': e.p = apply(m, e.p); e.h *= s; e.rot = flip ? e.rot : e.rot + rot; break;
    case 'insert': e.p = apply(m, e.p); e.sx *= s; e.sy *= s; e.rot += rot; if (flip) e.sy = -e.sy; break;
    case 'point': e.p = apply(m, e.p); break;
    case 'ellipse': {
      e.c = apply(m, e.c);
      e.major = apply([m[0], m[1], m[2], m[3], 0, 0], e.major);
      if (flip) { const t1 = -e.t2, t2 = -e.t1; e.t1 = t1; e.t2 = t2; }
      break;
    }
    case 'dim':
      e.p1 = apply(m, e.p1); e.p2 = apply(m, e.p2); e.dp = apply(m, e.dp); e.h *= s;
      if (e.angle !== null) e.angle = ang(e.angle);
      break;
    case 'fill': e.loops = e.loops.map(l => l.map(p => apply(m, p))); break;
    case 'viewport': e.c = apply(m, e.c); e.w *= s; e.h *= s; e.scale *= s; break;
    case 'solid': transformSolid(e, m); break;
  }
}

// ---------------- bounds ----------------
export interface Box { x1: number; y1: number; x2: number; y2: number }
export const emptyBox = (): Box => ({ x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity });
export function boxAdd(b: Box, p: Pt) {
  if (p.x < b.x1) b.x1 = p.x; if (p.y < b.y1) b.y1 = p.y;
  if (p.x > b.x2) b.x2 = p.x; if (p.y > b.y2) b.y2 = p.y;
}
export const boxValid = (b: Box) => b.x1 <= b.x2 && b.y1 <= b.y2;

/** Representative polyline(s) for an entity, used for bounds, hit testing and selection. */
export function entPaths(d: Drawing, e: Entity, depth = 0): Pt[][] {
  switch (e.type) {
    case 'line': return [[e.p1, e.p2]];
    case 'circle': return [arcPoints(e.c, e.r, 0, TAU, 64)];
    case 'arc': return [arcPoints(e.c, e.r, e.a1, e.a2)];
    case 'poly': {
      const out: Pt[] = [];
      for (const s of polySegs(e.pts, e.bulges, e.closed)) {
        const p = s.kind === 'l' ? [s.p1, s.p2] : arcPoints(s.c, s.r, s.a1, s.a2);
        if (s.kind === 'a' && dist(p[0], s.p1) > dist(p[0], s.p2)) p.reverse();
        out.push(...(out.length ? p.slice(1) : p));
      }
      return [out];
    }
    case 'text': {
      const w = textWidth(e.text, e.h) * (e.wf ?? d.textStyle(e.style).width ?? 1);
      const ox = e.align === 1 ? -w / 2 : e.align === 2 ? -w : 0;
      const corners = [pt(ox, 0), pt(ox + w, 0), pt(ox + w, e.h), pt(ox, e.h), pt(ox, 0)];
      return [corners.map(c => add(e.p, rotPt(c, pt(0, 0), e.rot)))];
    }
    case 'insert': {
      const b = d.blocks.get(e.name);
      if (!b || depth > 8) return [[e.p]];
      const m = insertMatrix(e, b.base);
      const out: Pt[][] = [];
      for (const be of b.ents) for (const path of entPaths(d, be, depth + 1)) out.push(path.map(p => apply(m, p)));
      return out.length ? out : [[e.p]];
    }
    case 'point': return [[e.p]];
    case 'ellipse': return [ellipsePoints(e.c, e.major, e.ratio, e.t1, e.t2)];
    case 'dim': return dimGeometry(e, d.dimStyle(e.style)).lines;
    case 'fill': return e.loops.map(l => [...l, l[0]]);
    case 'viewport': { const c = vpCorners(e); return [[...c, c[0]]]; }
    case 'solid': return planPaths(e);
  }
}

/** Corners (LL, LR, UR, UL) of a layout viewport on paper. */
export function vpCorners(e: { c: Pt; w: number; h: number }): Pt[] {
  const hw = e.w / 2, hh = e.h / 2;
  return [pt(e.c.x - hw, e.c.y - hh), pt(e.c.x + hw, e.c.y - hh), pt(e.c.x + hw, e.c.y + hh), pt(e.c.x - hw, e.c.y + hh)];
}

/** Matrix mapping model coordinates into a viewport on paper. */
export function vpMatrix(e: { c: Pt; vc: Pt; scale: number }): Mat {
  return matMul(matTranslate(e.c.x, e.c.y), matMul(matScale(e.scale, e.scale), matTranslate(-e.vc.x, -e.vc.y)));
}

export function insertMatrix(e: { p: Pt; sx: number; sy: number; rot: number }, base: Pt): Mat {
  let m = matTranslate(-base.x, -base.y);
  m = matMul(matScale(e.sx, e.sy), m);
  m = matMul(matRotate(e.rot), m);
  m = matMul(matTranslate(e.p.x, e.p.y), m);
  return m;
}

/** Add an arc (CCW from a1 to a2) to a box: its ends and the quadrant points it passes. */
export function arcBoxAdd(b: Box, c: Pt, r: number, a1: number, a2: number) {
  const sw = arcSweep({ a1, a2 });
  if (sw >= TAU - 1e-9) { boxAdd(b, { x: c.x - r, y: c.y - r }); boxAdd(b, { x: c.x + r, y: c.y + r }); return; }
  boxAdd(b, polar(c, r, a1)); boxAdd(b, polar(c, r, a1 + sw));
  for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; if (normAng(a - a1) <= sw) boxAdd(b, polar(c, r, a)); }
}

// box of a block's own entities, in block coordinates (inserts transform its corners)
const blockBoxes = new WeakMap<object, { d: Drawing; ep: number; ents: Entity[]; n: number; b: Box | null }>();
function blockBox(d: Drawing, blk: { ents: Entity[] }, depth: number): Box | null {
  const c = blockBoxes.get(blk);
  if (c && c.d === d && c.ep === d.epoch && c.ents === blk.ents && c.n === blk.ents.length) return c.b;
  const rec = { d, ep: d.epoch, ents: blk.ents, n: blk.ents.length, b: null as Box | null };
  blockBoxes.set(blk, rec); // a block that inserts itself sees no box instead of recursing
  const b = emptyBox();
  for (const be of blk.ents) { const x = entBoxAt(d, be, depth + 1); if (boxValid(x)) { boxAdd(b, { x: x.x1, y: x.y1 }); boxAdd(b, { x: x.x2, y: x.y2 }); } }
  rec.b = boxValid(b) ? b : null;
  return rec.b;
}

function entBoxAt(d: Drawing, e: Entity, depth: number): Box {
  const b = emptyBox();
  switch (e.type) {
    case 'line': boxAdd(b, e.p1); boxAdd(b, e.p2); return b;
    case 'circle': boxAdd(b, { x: e.c.x - e.r, y: e.c.y - e.r }); boxAdd(b, { x: e.c.x + e.r, y: e.c.y + e.r }); return b;
    case 'arc': arcBoxAdd(b, e.c, e.r, e.a1, e.a2); return b;
    case 'poly': {
      const n = e.pts.length;
      for (const p of e.pts) boxAdd(b, p);
      const cnt = e.closed ? n : n - 1;
      for (let i = 0; i < cnt; i++) {
        const bu = e.bulges[i] || 0;
        if (Math.abs(bu) < 1e-9) continue;
        const p1 = e.pts[i], p2 = e.pts[(i + 1) % n];
        if (dist(p1, p2) < EPS) continue;
        const a = bulgeArc(p1, p2, bu);
        arcBoxAdd(b, a.c, a.r, a.a1, a.a2);
      }
      return b;
    }
    case 'text': {
      const w = textWidth(e.text, e.h) * (e.wf ?? d.textStyle(e.style).width ?? 1);
      const x0 = e.align === 1 ? -w / 2 : e.align === 2 ? -w : 0, cs = Math.cos(e.rot), sn = Math.sin(e.rot);
      for (const [x, y] of [[x0, 0], [x0 + w, 0], [x0 + w, e.h], [x0, e.h]]) boxAdd(b, { x: e.p.x + x * cs - y * sn, y: e.p.y + x * sn + y * cs });
      return b;
    }
    case 'insert': {
      const blk = d.blocks.get(e.name);
      const bb = blk && depth <= 8 ? blockBox(d, blk, depth) : null;
      if (!blk || !bb) { boxAdd(b, e.p); return b; }
      const m = insertMatrix(e, blk.base);
      for (const p of [{ x: bb.x1, y: bb.y1 }, { x: bb.x2, y: bb.y1 }, { x: bb.x2, y: bb.y2 }, { x: bb.x1, y: bb.y2 }]) boxAdd(b, apply(m, p));
      return b;
    }
  }
  for (const path of entPaths(d, e, depth)) for (const p of path) boxAdd(b, p);
  return b;
}

/** Bounding box of an entity (an insert's is its block's box carried over, a little loose when rotated). */
export function entBox(d: Drawing, e: Entity): Box {
  return entBoxAt(d, e, 0);
}

// cached boxes live in the entity's hidden slot (meta.ts; a WeakMap with hundreds of thousands of keys makes
// garbage collection slow in Safari/WebKit, the Mac app)
/** entBox, remembered until the entity is edited or the drawing changes as a whole (d.epoch):
 *  used by picking, snapping and culling on every mouse move. */
export function entBoxCached(d: Drawing, e: Entity): Box {
  const c = metaOf(e);
  if (c && c.bEp === d.epoch && c.bD === d && !d.isTouched(e)) return c.b as Box;
  const b = entBox(d, e);
  const m = c ?? meta(e);
  m.bEp = d.epoch; m.bD = d; m.b = b;
  return b;
}
/** Forget an entity's cached box (it was edited). */
export function dropBox(e: Entity) { const m = metaOf(e); if (m) m.bEp = -1; }

/** Approximate text width (monospace-ish factor; good enough for picking/bounds). */
export function textWidth(s: string, h: number) {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 0x2e80 ? 1.0 : 0.62;
  return w * h;
}

export function segDist(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a), l2 = dot(ab, ab);
  if (l2 < EPS) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return dist(p, add(a, mul(ab, t)));
}

export function pathDist(p: Pt, path: Pt[]): number {
  if (path.length === 1) return dist(p, path[0]);
  let m = Infinity;
  for (let i = 0; i < path.length - 1; i++) m = Math.min(m, segDist(p, path[i], path[i + 1]));
  return m;
}

export function entDist(d: Drawing, e: Entity, p: Pt): number {
  if (e.type === 'circle') return Math.abs(dist(p, e.c) - e.r);
  if (e.type === 'text') {
    const path = entPaths(d, e)[0];
    if (pointInPoly(p, path)) return 0;
  }
  let m = Infinity;
  for (const path of entPaths(d, e)) m = Math.min(m, pathDist(p, path));
  return m;
}

export function pointInPoly(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const inBox = (p: Pt, b: Box) => p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2;

function segIntersectsBox(a: Pt, c: Pt, b: Box): boolean {
  if (inBox(a, b) || inBox(c, b)) return true;
  const corners = [pt(b.x1, b.y1), pt(b.x2, b.y1), pt(b.x2, b.y2), pt(b.x1, b.y2)];
  for (let i = 0; i < 4; i++) if (segSegIntersect(a, c, corners[i], corners[(i + 1) % 4])) return true;
  return false;
}

/** Window selection (fully inside) or crossing (touches). */
export function entInBox(d: Drawing, e: Entity, b: Box, crossing: boolean): boolean {
  const paths = entPaths(d, e);
  if (!crossing) return paths.every(path => path.every(p => inBox(p, b)));
  for (const path of paths) {
    if (path.length === 1 && inBox(path[0], b)) return true;
    for (let i = 0; i < path.length - 1; i++) if (segIntersectsBox(path[i], path[i + 1], b)) return true;
  }
  if (e.type === 'fill' || e.type === 'text') {
    const c = pt((b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2);
    if (paths.some(path => pointInPoly(c, path))) return true;
  }
  return false;
}

// ---------------- intersections ----------------
export function segSegIntersect(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s);
  if (Math.abs(den) < EPS) return null;
  const t = cross(sub(c, a), s) / den, u = cross(sub(c, a), r) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return add(a, mul(r, t));
}

/** Infinite line-line intersection. */
export function lineLine(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s);
  if (Math.abs(den) < EPS) return null;
  const t = cross(sub(c, a), s) / den;
  return add(a, mul(r, t));
}

/** Infinite line through a,b with full circle; returns params t along a->b. */
export function lineCircleT(a: Pt, b: Pt, c: Pt, r: number): number[] {
  const dvec = sub(b, a), f = sub(a, c);
  const A = dot(dvec, dvec), B = 2 * dot(f, dvec), C = dot(f, f) - r * r;
  const disc = B * B - 4 * A * C;
  if (disc < -EPS || A < EPS) return [];
  if (Math.abs(disc) < EPS) return [-B / (2 * A)];
  const sq = Math.sqrt(Math.max(0, disc));
  return [(-B - sq) / (2 * A), (-B + sq) / (2 * A)];
}

export function circleCircle(c1: Pt, r1: number, c2: Pt, r2: number): Pt[] {
  const d = dist(c1, c2);
  if (d < EPS || d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const m = add(c1, mul(sub(c2, c1), a / d));
  const off = mul(pt(-(c2.y - c1.y) / d, (c2.x - c1.x) / d), h);
  return h < EPS ? [m] : [add(m, off), sub(m, off)];
}

/** Primitive curve used for intersections, trimming and snapping. */
export type Prim =
  | { kind: 'l'; p1: Pt; p2: Pt }
  | { kind: 'c'; c: Pt; r: number; a1: number; a2: number; full: boolean };

export function entPrims(d: Drawing, e: Entity): Prim[] {
  switch (e.type) {
    case 'line': return [{ kind: 'l', p1: e.p1, p2: e.p2 }];
    case 'circle': return [{ kind: 'c', c: e.c, r: e.r, a1: 0, a2: TAU, full: true }];
    case 'arc': return [{ kind: 'c', c: e.c, r: e.r, a1: e.a1, a2: e.a2, full: false }];
    case 'poly': return polySegs(e.pts, e.bulges, e.closed).map(s =>
      s.kind === 'l' ? { kind: 'l', p1: s.p1, p2: s.p2 } : { kind: 'c', c: s.c, r: s.r, a1: s.a1, a2: s.a2, full: false });
    default: {
      const out: Prim[] = [];
      for (const path of entPaths(d, e)) for (let i = 0; i < path.length - 1; i++) out.push({ kind: 'l', p1: path[i], p2: path[i + 1] });
      return out;
    }
  }
}

const onPrim = (p: Pt, q: Prim) => q.kind === 'l'
  ? segDist(p, q.p1, q.p2) < 1e-6 * Math.max(1, dist(q.p1, q.p2))
  : (q.full || angleOnArc(angleOf(q.c, p), q.a1, q.a2));

/** Intersection points of two primitives (bounded). */
export function primIntersect(a: Prim, b: Prim): Pt[] {
  let cand: Pt[] = [];
  if (a.kind === 'l' && b.kind === 'l') {
    const p = segSegIntersect(a.p1, a.p2, b.p1, b.p2);
    return p ? [p] : [];
  }
  if (a.kind === 'l' && b.kind === 'c') cand = lineCircleT(a.p1, a.p2, b.c, b.r).map(t => add(a.p1, mul(sub(a.p2, a.p1), t)));
  else if (a.kind === 'c' && b.kind === 'l') cand = lineCircleT(b.p1, b.p2, a.c, a.r).map(t => add(b.p1, mul(sub(b.p2, b.p1), t)));
  else if (a.kind === 'c' && b.kind === 'c') cand = circleCircle(a.c, a.r, b.c, b.r);
  return cand.filter(p => onPrim(p, a) && onPrim(p, b));
}

export function entIntersections(d: Drawing, e1: Entity, e2: Entity): Pt[] {
  const out: Pt[] = [];
  const p1 = entPrims(d, e1), p2 = entPrims(d, e2);
  for (const a of p1) for (const b of p2) out.push(...primIntersect(a, b));
  return out;
}

/** Unbounded intersection of prim with a "cutting" entity, used by EXTEND. */
export function rayHits(origin: Pt, dir: Pt, d: Drawing, e: Entity): number[] {
  const far = add(origin, dir);
  const ts: number[] = [];
  for (const q of entPrims(d, e)) {
    if (q.kind === 'l') {
      const r = sub(far, origin), s = sub(q.p2, q.p1), den = cross(r, s);
      if (Math.abs(den) < EPS) continue;
      const t = cross(sub(q.p1, origin), s) / den, u = cross(sub(q.p1, origin), r) / den;
      if (u >= -1e-9 && u <= 1 + 1e-9) ts.push(t);
    } else {
      for (const t of lineCircleT(origin, far, q.c, q.r)) {
        const p = add(origin, mul(dir, t));
        if (onPrim(p, q)) ts.push(t);
      }
    }
  }
  return ts;
}

// ---------------- dimensions ----------------


export function dimValue(e: DimEnt): number {
  const dir = e.angle ?? angleOf(e.p1, e.p2);
  const u = pt(Math.cos(dir), Math.sin(dir));
  return Math.abs(dot(sub(e.p2, e.p1), u));
}

export function fmtNum(v: number, prec = 2): string {
  const s = v.toFixed(prec);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Lines (extension + dimension line), arrowhead triangles and text placement. */
export function dimGeometry(e: DimEnt, st?: { txt: number; asz: number; exo: number; exe: number; gap: number; dec: number; scale: number; post: string }) {
  const dir = e.angle ?? angleOf(e.p1, e.p2);
  const u = pt(Math.cos(dir), Math.sin(dir));
  const n = pt(-u.y, u.x);
  const q1 = add(e.p1, mul(n, dot(sub(e.dp, e.p1), n)));
  const q2 = add(e.p2, mul(n, dot(sub(e.dp, e.p2), n)));
  const k = st ? st.scale : 1;
  const h = st ? st.txt * k : e.h;
  const exo = st ? st.exo * k : h * 0.25, exe = st ? st.exe * k : h * 0.5;
  const ext = (p: Pt, q: Pt): Pt[] => {
    const v = sub(q, p), l = len(v);
    if (l < EPS) return [p, q];
    const vu = mul(v, 1 / l);
    return [add(p, mul(vu, exo)), add(q, mul(vu, exe))];
  };
  const lines: Pt[][] = [ext(e.p1, q1), ext(e.p2, q2), [q1, q2]];
  const a = st ? st.asz * k : h * 0.8, w = a * 0.225;
  const dl = dist(q1, q2);
  const du = dl > EPS ? mul(sub(q2, q1), 1 / dl) : u;
  const dn = pt(-du.y, du.x);
  const arrow = (tip: Pt, back: Pt): Pt[] => [tip, add(add(tip, mul(back, a)), mul(dn, w)), add(add(tip, mul(back, a)), mul(dn, -w))];
  const arrows = [arrow(q1, du), arrow(q2, mul(du, -1))];
  let rot = Math.atan2(du.y, du.x);
  if (rot > Math.PI / 2 + 1e-6 || rot <= -Math.PI / 2 + 1e-6) rot += Math.PI;
  rot = Math.atan2(Math.sin(rot), Math.cos(rot));
  const up = pt(-Math.sin(rot), Math.cos(rot));
  const textPos = add(mid(q1, q2), mul(up, st ? st.gap * k : h * 0.4));
  const val = fmtNum(dimValue(e), st ? st.dec : 2) + (st?.post ?? '');
  const text = e.text && e.text !== '<>' ? e.text.replace('<>', val) : val;
  return { lines, arrows, textPos, rot, text, q1, q2, h };
}

/** Inverse of an affine matrix (identity if it cannot be inverted). */
export function matInvert(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-300) return [...IDENT] as Mat;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, dd = m[0] / det;
  return [a, b, c, dd, -(a * m[4] + c * m[5]), -(b * m[4] + dd * m[5])];
}
