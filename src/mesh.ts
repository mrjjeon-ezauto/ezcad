// 3D solids as triangle meshes (v1.0 "쉬운 3D"). Pure math, no three.js: used by the 2D view,
// selection, plot and DXF. Mesh building and booleans live in solid3d-engine.ts (loaded on demand).
import type { Pt, SolidEnt } from './model';
import type { Mat } from './geom';

export type V3 = [number, number, number];

/** Merge coincident vertices and drop degenerate triangles. */
export function weld(pos: ArrayLike<number>, index?: ArrayLike<number> | null, tol = 1e-7): { v: number[]; f: number[] } {
  const map = new Map<string, number>();
  const v: number[] = [], f: number[] = [];
  const remap: number[] = [];
  const n = pos.length / 3;
  const r = (x: number) => Math.round(x / tol);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const k = `${r(x)},${r(y)},${r(z)}`;
    let j = map.get(k);
    if (j === undefined) { j = v.length / 3; map.set(k, j); v.push(x, y, z); }
    remap[i] = j;
  }
  const idx = index ? Array.from(index) : Array.from({ length: n }, (_, i) => i);
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    f.push(a, b, c);
  }
  return { v, f };
}

/** Signed volume (positive when triangles wind outward). */
export function volume(v: number[], f: number[]): number {
  let s = 0;
  for (let t = 0; t < f.length; t += 3) {
    const a = f[t] * 3, b = f[t + 1] * 3, c = f[t + 2] * 3;
    s += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1])
      - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c])
      + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);
  }
  return s / 6;
}

/** Make the triangles face outward (positive volume). */
export function orientOutward(m: { v: number[]; f: number[] }) {
  if (volume(m.v, m.f) < 0) for (let t = 0; t < m.f.length; t += 3) { const x = m.f[t + 1]; m.f[t + 1] = m.f[t + 2]; m.f[t + 2] = x; }
  return m;
}

export function area(v: number[], f: number[]): number {
  let s = 0;
  for (let t = 0; t < f.length; t += 3) {
    const n = triNormal(v, f[t], f[t + 1], f[t + 2], false);
    s += Math.hypot(n[0], n[1], n[2]) / 2;
  }
  return s;
}

export function centroid(v: number[], f: number[]): V3 {
  let cx = 0, cy = 0, cz = 0, vol = 0;
  for (let t = 0; t < f.length; t += 3) {
    const a = f[t] * 3, b = f[t + 1] * 3, c = f[t + 2] * 3;
    const dv = (v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c])) / 6;
    vol += dv;
    cx += dv * (v[a] + v[b] + v[c]) / 4; cy += dv * (v[a + 1] + v[b + 1] + v[c + 1]) / 4; cz += dv * (v[a + 2] + v[b + 2] + v[c + 2]) / 4;
  }
  return vol ? [cx / vol, cy / vol, cz / vol] : [0, 0, 0];
}

function triNormal(v: number[], i: number, j: number, k: number, unit = true): V3 {
  const a = i * 3, b = j * 3, c = k * 3;
  const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
  const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
  const n: V3 = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
  if (!unit) return n;
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

/** Edge adjacency: for each undirected edge, the triangles on either side. */
export interface EdgeInfo { a: number; b: number; n1: V3; n2: V3 | null; t1: number; t2: number }
const edgeCache = new WeakMap<number[], { f: number[]; e: EdgeInfo[] }>();
export function edges(v: number[], f: number[]): EdgeInfo[] {
  const hit = edgeCache.get(v);
  if (hit && hit.f === f) return hit.e;
  const m = new Map<string, EdgeInfo>();
  for (let t = 0; t < f.length; t += 3) {
    const n = triNormal(v, f[t], f[t + 1], f[t + 2]);
    for (let s = 0; s < 3; s++) {
      const a = f[t + s], b = f[t + (s + 1) % 3];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      const e = m.get(k);
      if (e) { if (!e.n2) { e.n2 = n; e.t2 = t / 3; } } else m.set(k, { a: Math.min(a, b), b: Math.max(a, b), n1: n, n2: null, t1: t / 3, t2: -1 });
    }
  }
  const out = [...m.values()];
  edgeCache.set(v, { f, e: out });
  return out;
}

const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Sharp (feature) edges: boundaries and creases above `deg` degrees. */
export function featureEdges(v: number[], f: number[], g?: number[], deg = 25): [number, number][] {
  const c = Math.cos((deg * Math.PI) / 180);
  const sharp = (e: EdgeInfo) => !e.n2 || (g ? g[e.t1] !== g[e.t2] : dot3(e.n1, e.n2) < c);
  return edges(v, f).filter(sharp).map(e => [e.a, e.b] as [number, number]);
}

/** Group triangles into faces: flood fill across edges flatter than `deg` (planes, cylinders, spheres…). */
export function groupFaces(v: number[], f: number[], deg = 25): number[] {
  const c = Math.cos((deg * Math.PI) / 180);
  return flood(v, f, e => dot3(e.n1, e.n2!) >= c);
}

/** After a Boolean: keep the input faces apart, but merge coplanar pieces (two boxes unioned side by side). */
export function regroupAfterBoolean(v: number[], f: number[], ids: number[]): number[] {
  const c = Math.cos((0.5 * Math.PI) / 180);
  return flood(v, f, e => ids[e.t1] === ids[e.t2] || dot3(e.n1, e.n2!) >= c);
}

function flood(v: number[], f: number[], join: (e: EdgeInfo) => boolean): number[] {
  const nt = f.length / 3;
  const parent = Array.from({ length: nt }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (const e of edges(v, f)) if (e.n2 && e.t2 >= 0 && join(e)) { const a = find(e.t1), b = find(e.t2); if (a !== b) parent[a] = b; }
  const map = new Map<number, number>();
  return parent.map((_, i) => { const r = find(i); let id = map.get(r); if (id === undefined) { id = map.size; map.set(r, id); } return id; });
}

/** Feature edges plus the silhouette seen along `dir` (where a front face meets a back face). */
export function viewEdges(v: number[], f: number[], dir: V3, g?: number[], deg = 25): [number, number][] {
  const c = Math.cos((deg * Math.PI) / 180);
  const out: [number, number][] = [];
  for (const e of edges(v, f)) {
    if (!e.n2 || (g ? g[e.t1] !== g[e.t2] : dot3(e.n1, e.n2) < c)) { out.push([e.a, e.b]); continue; }
    const s1 = dot3(e.n1, dir), s2 = dot3(e.n2, dir);
    if ((s1 > 1e-9 && s2 < -1e-9) || (s1 < -1e-9 && s2 > 1e-9)) out.push([e.a, e.b]);
  }
  return out;
}

/** What the solid looks like in plan (top view): edges projected to XY, cached per mesh. */
const planCache = new WeakMap<number[], Pt[][]>();
export function planPaths(e: SolidEnt): Pt[][] {
  const hit = planCache.get(e.v);
  if (hit && (hit as unknown as { f: number[] }).f === e.f) return hit;
  const segs = viewEdges(e.v, e.f, [0, 0, 1], e.g);
  const out = chain(segs).map(ix => ix.map(i => ({ x: e.v[i * 3], y: e.v[i * 3 + 1] })));
  (out as unknown as { f: number[] }).f = e.f;
  planCache.set(e.v, out);
  return out;
}

/** Join edge pairs into polylines (fewer paths to draw). */
export function chain(segs: [number, number][]): number[][] {
  const adj = new Map<number, number[]>();
  segs.forEach(([a, b], i) => { (adj.get(a) ?? adj.set(a, []).get(a)!).push(i); (adj.get(b) ?? adj.set(b, []).get(b)!).push(i); });
  const used = new Uint8Array(segs.length);
  const out: number[][] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line = [segs[i][0], segs[i][1]];
    for (const dirEnd of [1, 0]) {
      for (;;) {
        const end = dirEnd ? line[line.length - 1] : line[0];
        const next = (adj.get(end) ?? []).find(j => !used[j]);
        if (next === undefined || (adj.get(end)?.length ?? 0) !== 2) break;
        used[next] = 1;
        const o = segs[next][0] === end ? segs[next][1] : segs[next][0];
        if (dirEnd) line.push(o); else line.unshift(o);
      }
    }
    out.push(line);
  }
  return out;
}

export function bounds(v: number[]): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[i + k]); max[k] = Math.max(max[k], v[i + k]); }
  return { min, max };
}

/** Apply a 2D affine transform (MOVE, ROTATE, SCALE, MIRROR in plan) to a solid; Z scales with the uniform factor. */
export function transformSolid(e: SolidEnt, m: Mat) {
  const s = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const v = e.v.slice();
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1];
    v[i] = m[0] * x + m[2] * y + m[4];
    v[i + 1] = m[1] * x + m[3] * y + m[5];
    v[i + 2] *= s;
  }
  e.v = v;
  if (m[0] * m[3] - m[1] * m[2] < 0) { const f = e.f.slice(); for (let t = 0; t < f.length; t += 3) { const x = f[t + 1]; f[t + 1] = f[t + 2]; f[t + 2] = x; } e.f = f; }
}

/** 4x4 column-major matrix (same layout as three.js Matrix4.elements). */
export type M4 = number[];
export function applyM4(e: SolidEnt, m: M4) {
  const v = e.v.slice();
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    v[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    v[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    v[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  e.v = v;
}

/** Rotation about an axis through point `p` (axis 'X' | 'Y' | 'Z'). */
export function rotAxisM4(axis: 'X' | 'Y' | 'Z', p: V3, ang: number): M4 {
  const c = Math.cos(ang), s = Math.sin(ang);
  // column-major
  const R: M4 = axis === 'X' ? [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]
    : axis === 'Y' ? [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]
      : [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // T(p) * R * T(-p)
  const t = [p[0] - (R[0] * p[0] + R[4] * p[1] + R[8] * p[2]), p[1] - (R[1] * p[0] + R[5] * p[1] + R[9] * p[2]), p[2] - (R[2] * p[0] + R[6] * p[1] + R[10] * p[2])];
  R[12] = t[0]; R[13] = t[1]; R[14] = t[2];
  return R;
}

/** Projection basis for a named view: [right, up, toward viewer]. */
export const VIEWS: Record<string, { ko: string; right: V3; up: V3 }> = {
  top: { ko: '평면도', right: [1, 0, 0], up: [0, 1, 0] },
  front: { ko: '정면도', right: [1, 0, 0], up: [0, 0, 1] },
  right: { ko: '우측면도', right: [0, 1, 0], up: [0, 0, 1] },
  left: { ko: '좌측면도', right: [0, -1, 0], up: [0, 0, 1] },
  back: { ko: '배면도', right: [-1, 0, 0], up: [0, 0, 1] },
  bottom: { ko: '저면도', right: [1, 0, 0], up: [0, -1, 0] },
  iso: { ko: '등각도', right: [Math.SQRT1_2, Math.SQRT1_2, 0], up: [-1 / Math.sqrt(6), 1 / Math.sqrt(6), 2 / Math.sqrt(6)] },
};
export function viewDir(right: V3, up: V3): V3 {
  // toward the viewer = right × up
  return [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
}

/** Ray–triangle test against a mesh, used for hidden lines. Returns true if anything blocks the ray within (eps, ∞). */
export type Occluder = (o: V3, d: V3, eps: number) => boolean;

/** Simple uniform-grid occluder over all triangles projected onto the view plane. */
export function makeOccluder(meshes: { v: number[]; f: number[] }[], right: V3, up: V3): Occluder {
  const tris: number[] = []; // 9 per triangle, world coords
  for (const m of meshes) for (let t = 0; t < m.f.length; t += 3) for (let s = 0; s < 3; s++) { const i = m.f[t + s] * 3; tris.push(m.v[i], m.v[i + 1], m.v[i + 2]); }
  const n = tris.length / 9;
  const pu = (i: number) => tris[i] * right[0] + tris[i + 1] * right[1] + tris[i + 2] * right[2];
  const pv = (i: number) => tris[i] * up[0] + tris[i + 1] * up[1] + tris[i + 2] * up[2];
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < n * 3; i++) { const u = pu(i * 3), v = pv(i * 3); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const G = Math.max(1, Math.min(96, Math.ceil(Math.sqrt(n / 2))));
  const cw = (u1 - u0) / G || 1, ch = (v1 - v0) / G || 1;
  const cells: number[][] = Array.from({ length: G * G }, () => []);
  for (let t = 0; t < n; t++) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let s = 0; s < 3; s++) { const u = pu(t * 9 + s * 3), v = pv(t * 9 + s * 3); a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
    const i0 = Math.max(0, Math.floor((a0 - u0) / cw)), i1 = Math.min(G - 1, Math.floor((a1 - u0) / cw));
    const j0 = Math.max(0, Math.floor((b0 - v0) / ch)), j1 = Math.min(G - 1, Math.floor((b1 - v0) / ch));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cells[j * G + i].push(t);
  }
  return (o, d, eps) => {
    const u = o[0] * right[0] + o[1] * right[1] + o[2] * right[2], v = o[0] * up[0] + o[1] * up[1] + o[2] * up[2];
    const i = Math.floor((u - u0) / cw), j = Math.floor((v - v0) / ch);
    if (i < 0 || j < 0 || i >= G || j >= G) return false;
    for (const t of cells[j * G + i]) {
      const k = t * 9;
      const e1 = [tris[k + 3] - tris[k], tris[k + 4] - tris[k + 1], tris[k + 5] - tris[k + 2]];
      const e2 = [tris[k + 6] - tris[k], tris[k + 7] - tris[k + 1], tris[k + 8] - tris[k + 2]];
      const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const s = [o[0] - tris[k], o[1] - tris[k + 1], o[2] - tris[k + 2]];
      const bu = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * inv;
      if (bu < -1e-9 || bu > 1 + 1e-9) continue;
      const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
      const bv = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
      if (bv < -1e-9 || bu + bv > 1 + 1e-9) continue;
      const tt = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
      if (tt > eps) return true;
    }
    return false;
  };
}

/**
 * Project solids into a 2D drawing view with hidden-line removal.
 * Returns visible and hidden polylines in view coordinates (u = right, v = up).
 */
export function projectView(meshes: { v: number[]; f: number[]; g?: number[] }[], right: V3, up: V3): { visible: Pt[][]; hidden: Pt[][] } {
  const dir = viewDir(right, up);
  const occ = makeOccluder(meshes, right, up);
  let diag = 0;
  for (const m of meshes) { const b = bounds(m.v); diag = Math.max(diag, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])); }
  const eps = diag * 1e-5 + 1e-9;
  const step = diag / 160 || 1;
  const visible: Pt[][] = [], hidden: Pt[][] = [];
  const P = (p: V3): Pt => ({ x: p[0] * right[0] + p[1] * right[1] + p[2] * right[2], y: p[0] * up[0] + p[1] * up[1] + p[2] * up[2] });
  const seen = new Set<string>();
  const items: { key: string; anyVis: boolean; lv: Pt[][]; lh: Pt[][] }[] = [];
  for (const m of meshes) {
    for (const [a, b] of viewEdges(m.v, m.f, dir, m.g)) {
      const A: V3 = [m.v[a * 3], m.v[a * 3 + 1], m.v[a * 3 + 2]], B: V3 = [m.v[b * 3], m.v[b * 3 + 1], m.v[b * 3 + 2]];
      const pa = P(A), pb = P(B);
      if (Math.hypot(pa.x - pb.x, pa.y - pb.y) < eps) continue; // edge seen end-on
      // skip edges that project onto an already emitted one (front and back edges of a box)
      const r = (n: number) => Math.round(n / (eps * 10));
      const key = [`${r(pa.x)},${r(pa.y)}`, `${r(pb.x)},${r(pb.y)}`].sort().join('|');
      const len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
      const k = Math.max(1, Math.min(64, Math.ceil(len / step)));
      let cur: Pt[] = [], curVis: boolean | null = null;
      const lv: Pt[][] = [], lh: Pt[][] = [];
      const flush = () => { if (cur.length > 1) (curVis ? lv : lh).push(cur); cur = []; };
      let anyVis = false;
      for (let i = 0; i < k; i++) {
        const t = (i + 0.5) / k;
        const M: V3 = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
        const vis = !occ(M, dir, eps * 20);
        anyVis ||= vis;
        const p0 = P([A[0] + (B[0] - A[0]) * (i / k), A[1] + (B[1] - A[1]) * (i / k), A[2] + (B[2] - A[2]) * (i / k)]);
        const p1 = P([A[0] + (B[0] - A[0]) * ((i + 1) / k), A[1] + (B[1] - A[1]) * ((i + 1) / k), A[2] + (B[2] - A[2]) * ((i + 1) / k)]);
        if (vis !== curVis) { flush(); curVis = vis; cur = [p0]; }
        cur.push(p1);
      }
      flush();
      items.push({ key, anyVis, lv, lh });
    }
  }
  const visKeys = new Set(items.filter(i => i.anyVis).map(i => i.key));
  for (const it of items) {
    if (!it.anyVis && visKeys.has(it.key)) continue; // a visible edge covers this hidden one
    const sk = it.key + (it.anyVis ? 'v' : 'h');
    if (seen.has(sk)) continue;
    seen.add(sk);
    visible.push(...it.lv); hidden.push(...it.lh);
  }
  return { visible: mergeColinear(visible), hidden: mergeColinear(hidden) };
}

/** Join consecutive collinear points so straight edges are single lines. */
function mergeColinear(paths: Pt[][]): Pt[][] {
  return paths.map(p => {
    if (p.length <= 2) return p;
    const out = [p[0]];
    for (let i = 1; i < p.length - 1; i++) {
      const a = out[out.length - 1], b = p[i], c = p[i + 1];
      const cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(cr) > 1e-9 * (1 + Math.hypot(c.x - a.x, c.y - a.y) ** 2)) out.push(b);
    }
    out.push(p[p.length - 1]);
    return out;
  });
}

