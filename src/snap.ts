// Object snap (OSNAP): endpoint, midpoint, center, quadrant, intersection, perpendicular, nearest, insertion.
import type { Drawing, Entity, Pt } from './model';
import { insertConns } from './electrical';
import { planPaths } from './mesh';
import { entsNear } from './spatial';
import {
  dist, mid, polar, polySegs, arcEnds, entIntersections, entBoxCached, entPrims, add, mul, sub, dot, angleOf, angleOnArc,
  segDist, dimGeometry,
} from './geom';

export type SnapKind = 'end' | 'mid' | 'cen' | 'quad' | 'int' | 'per' | 'tan' | 'nea' | 'ins';
export const ALL_SNAPS: SnapKind[] = ['end', 'mid', 'cen', 'quad', 'int', 'per', 'tan', 'nea', 'ins'];
export const SNAP_LABELS: Record<SnapKind, string> = { end: '끝점', mid: '중간점', cen: '중심', quad: '사분점', int: '교차점', per: '수직', tan: '접점', nea: '근처점', ins: '삽입점' };

export interface SnapHit { p: Pt; kind: SnapKind }

function keyPoints(e: Entity, d?: Drawing): SnapHit[] {
  const out: SnapHit[] = [];
  const quads = (c: Pt, r: number, a1 = 0, a2 = Math.PI * 2, full = true) => {
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      if (full || angleOnArc(a, a1, a2)) out.push({ p: polar(c, r, a), kind: 'quad' });
    }
  };
  switch (e.type) {
    case 'line':
      out.push({ p: e.p1, kind: 'end' }, { p: e.p2, kind: 'end' }, { p: mid(e.p1, e.p2), kind: 'mid' });
      break;
    case 'circle':
      out.push({ p: e.c, kind: 'cen' }); quads(e.c, e.r);
      break;
    case 'arc': {
      const [a, b] = arcEnds(e);
      const sw = ((e.a2 - e.a1) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      out.push({ p: a, kind: 'end' }, { p: b, kind: 'end' }, { p: e.c, kind: 'cen' }, { p: polar(e.c, e.r, e.a1 + sw / 2), kind: 'mid' });
      quads(e.c, e.r, e.a1, e.a2, false);
      break;
    }
    case 'poly':
      for (const p of e.pts) out.push({ p, kind: 'end' });
      for (const s of polySegs(e.pts, e.bulges, e.closed)) {
        if (s.kind === 'l') out.push({ p: mid(s.p1, s.p2), kind: 'mid' });
        else {
          const sw = ((s.a2 - s.a1) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          out.push({ p: polar(s.c, s.r, s.a1 + sw / 2), kind: 'mid' }, { p: s.c, kind: 'cen' });
        }
      }
      break;
    case 'text': out.push({ p: e.p, kind: 'ins' }); break;
    case 'insert':
      out.push({ p: e.p, kind: 'ins' });
      // electrical symbol terminals snap like endpoints, so wires connect exactly
      if (d) for (const p of insertConns(d, e)) out.push({ p, kind: 'end' });
      break;
    case 'point': out.push({ p: e.p, kind: 'end' }); break;
    case 'ellipse': out.push({ p: e.c, kind: 'cen' }); break;
    case 'dim': { const g = dimGeometry(e, d?.dimStyle(e.style)); out.push({ p: e.p1, kind: 'end' }, { p: e.p2, kind: 'end' }, { p: g.q1, kind: 'end' }, { p: g.q2, kind: 'end' }); break; }
    case 'fill': for (const l of e.loops) for (const p of l) out.push({ p, kind: 'end' }); break;
    case 'solid': { let n = 0; for (const l of planPaths(e)) for (const p of l) if (n++ < 3000) out.push({ p, kind: 'end' }); break; }
  }
  return out;
}

/** Nearest point on entity to p. */
function nearestOn(d: Drawing, e: Entity, p: Pt): Pt | null {
  let best: Pt | null = null, bd = Infinity;
  for (const q of entPrims(d, e)) {
    let c: Pt;
    if (q.kind === 'l') {
      const ab = sub(q.p2, q.p1), l2 = dot(ab, ab);
      const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(p, q.p1), ab) / l2));
      c = add(q.p1, mul(ab, t));
    } else {
      const a = angleOf(q.c, p);
      if (!q.full && !angleOnArc(a, q.a1, q.a2)) continue;
      c = polar(q.c, q.r, a);
    }
    const dd = dist(c, p);
    if (dd < bd) { bd = dd; best = c; }
  }
  return best;
}

/** Perpendicular foot from `from` onto entity, if near cursor. */
function perpOn(d: Drawing, e: Entity, from: Pt): Pt[] {
  const out: Pt[] = [];
  for (const q of entPrims(d, e)) {
    if (q.kind === 'l') {
      const ab = sub(q.p2, q.p1), l2 = dot(ab, ab);
      if (l2 < 1e-12) continue;
      const t = dot(sub(from, q.p1), ab) / l2;
      if (t >= 0 && t <= 1) out.push(add(q.p1, mul(ab, t)));
    } else {
      const a = angleOf(q.c, from);
      for (const aa of [a, a + Math.PI]) if (q.full || angleOnArc(aa, q.a1, q.a2)) out.push(polar(q.c, q.r, aa));
    }
  }
  return out;
}

/** Tangent points on circles/arcs as seen from `from`. */
function tanOn(d: Drawing, e: Entity, from: Pt): Pt[] {
  const out: Pt[] = [];
  for (const q of entPrims(d, e)) {
    if (q.kind !== 'c') continue;
    const dd = dist(from, q.c);
    if (dd <= q.r + 1e-9) continue;
    const base = angleOf(q.c, from), al = Math.acos(q.r / dd);
    for (const a of [base + al, base - al]) if (q.full || angleOnArc(a, q.a1, q.a2)) out.push(polar(q.c, q.r, a));
  }
  return out;
}

export function findSnap(d: Drawing, cursor: Pt, tol: number, modes: Set<SnapKind>, from: Pt | null, exclude?: Set<number>): SnapHit | null {
  // candidate entities near cursor
  const near: Entity[] = [];
  for (const e of entsNear(d, { x1: cursor.x, y1: cursor.y, x2: cursor.x, y2: cursor.y }, tol)) {
    if (!d.isVisible(e) || exclude?.has(e.id)) continue;
    const b = entBoxCached(d, e);
    if (cursor.x < b.x1 - tol || cursor.x > b.x2 + tol || cursor.y < b.y1 - tol || cursor.y > b.y2 + tol) continue;
    near.push(e);
    if (near.length > 400) break;
  }
  let best: SnapHit | null = null, bd = tol;
  const consider = (h: SnapHit, bias = 0) => {
    const dd = dist(h.p, cursor) + bias;
    if (dd <= bd) { bd = dd; best = h; }
  };
  for (const e of near) for (const h of keyPoints(e, d)) if (modes.has(h.kind)) consider(h);
  if (modes.has('int')) {
    const close = near.filter(e => {
      // only entities actually passing near the cursor
      for (const q of entPrims(d, e)) {
        if (q.kind === 'l' ? segDist(cursor, q.p1, q.p2) < tol : Math.abs(dist(cursor, q.c) - q.r) < tol) return true;
      }
      return false;
    }).slice(0, 40);
    for (let i = 0; i < close.length; i++)
      for (let j = i + 1; j < close.length; j++)
        for (const p of entIntersections(d, close[i], close[j])) consider({ p, kind: 'int' });
  }
  if (modes.has('per') && from) for (const e of near) for (const p of perpOn(d, e, from)) consider({ p, kind: 'per' }, tol * 0.3);
  if (modes.has('tan') && from) for (const e of near) for (const p of tanOn(d, e, from)) consider({ p, kind: 'tan' }, tol * 0.3);
  if (!best && modes.has('nea')) {
    for (const e of near) {
      const p = nearestOn(d, e, cursor);
      if (p) consider({ p, kind: 'nea' }, tol * 0.5);
    }
  }
  return best;
}
