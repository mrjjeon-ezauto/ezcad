// Solid modelling for "쉬운 3D": primitives, extrude/revolve and Booleans on the Manifold library
// (robust, always-closed meshes). Loaded on demand so the 2D app stays light.
import Module from 'manifold-3d';
import type { Manifold as ManifoldT, ManifoldToplevel } from 'manifold-3d';
import { groupFaces, regroupAfterBoolean } from './mesh';
import type { Pt } from './model';

export type Mesh = { v: number[]; f: number[]; g: number[] };

let lib: Promise<ManifoldToplevel> | null = null;
/** Load the WASM module once. In the browser pass the URL of manifold.wasm. */
export function loadManifold(wasmUrl?: string): Promise<ManifoldToplevel> {
  if (!lib) lib = (Module as unknown as (o?: object) => Promise<ManifoldToplevel>)(wasmUrl ? { locateFile: () => wasmUrl } : undefined).then(w => { w.setup(); return w; });
  return lib;
}

const SEG = 48;

function toMesh(m: ManifoldT, regroup?: boolean): Mesh {
  const g = m.getMesh64();
  const np = g.numProp;
  const v: number[] = new Array((g.vertProperties.length / np) * 3);
  for (let i = 0, j = 0; i < g.vertProperties.length; i += np, j += 3) { v[j] = g.vertProperties[i]; v[j + 1] = g.vertProperties[i + 1]; v[j + 2] = g.vertProperties[i + 2]; }
  const f = Array.from(g.triVerts);
  m.delete();
  const ids = g.faceID && g.faceID.length === f.length / 3 ? Array.from(g.faceID) : null;
  return { v, f, g: regroup && ids ? regroupAfterBoolean(v, f, ids) : groupFaces(v, f) };
}

async function W() { return loadManifold(); }

export async function box(x: number, y: number, z: number, w: number, d: number, h: number): Promise<Mesh> {
  const { Manifold } = await W();
  return toMesh(Manifold.cube([Math.abs(w), Math.abs(d), Math.abs(h)]).translate([Math.min(x, x + w), Math.min(y, y + d), Math.min(z, z + h)]));
}

export async function cylinder(c: Pt, z: number, r: number, h: number, rTop = r): Promise<Mesh> {
  const { Manifold } = await W();
  let m = Manifold.cylinder(Math.abs(h), r, rTop, SEG);
  if (h < 0) m = m.mirror([0, 0, 1]);
  return toMesh(m.translate([c.x, c.y, z]));
}

export async function sphere(c: Pt, z: number, r: number): Promise<Mesh> {
  const { Manifold } = await W();
  return toMesh(Manifold.sphere(r, SEG).translate([c.x, c.y, z]));
}

export async function torus(c: Pt, z: number, R: number, r: number): Promise<Mesh> {
  const { CrossSection } = await W();
  return toMesh(CrossSection.circle(r, 32).translate([R, 0]).revolve(64).translate([c.x, c.y, z]));
}

/** Wedge: rectangle base, full height along x = x0 sloping down to 0 at x0 + w. */
export async function wedge(x: number, y: number, z: number, w: number, d: number, h: number): Promise<Mesh> {
  const { Manifold } = await W();
  const P: [number, number, number][] = [[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z], [x, y, z + h], [x, y + d, z + h]];
  return toMesh(Manifold.hull(P));
}

const signedArea = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
const insidePoly = (p: Pt, poly: Pt[]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
const open = (l: Pt[]) => (l.length > 1 && Math.hypot(l[0].x - l[l.length - 1].x, l[0].y - l[l.length - 1].y) < 1e-9 ? l.slice(0, -1) : l);

/** Extrude closed outlines along Z by h. Loops inside other loops become holes; separate outlines give separate solids. */
export async function extrude(loops: Pt[][], z: number, h: number): Promise<Mesh[]> {
  const { CrossSection } = await W();
  const clean = loops.map(open).filter(l => l.length >= 3);
  const depth = clean.map((l, i) => clean.filter((o, j) => j !== i && insidePoly(l[0], o)).length);
  const out: Mesh[] = [];
  clean.forEach((l, i) => {
    if (depth[i] % 2) return;
    const contours: [number, number][][] = [(signedArea(l) < 0 ? [...l].reverse() : l).map(p => [p.x, p.y])];
    clean.forEach((hl, j) => {
      if (depth[j] === depth[i] + 1 && insidePoly(hl[0], l)) contours.push((signedArea(hl) > 0 ? [...hl].reverse() : hl).map(p => [p.x, p.y]));
    });
    let m = new CrossSection(contours).extrude(Math.abs(h));
    if (h < 0) m = m.translate([0, 0, h]);
    out.push(toMesh(m.translate([0, 0, z])));
  });
  return out;
}

/** Revolve a closed profile drawn in the XY plane around the axis a→b by `deg` degrees. */
export async function revolve(loop: Pt[], a: Pt, b: Pt, deg: number): Promise<Mesh> {
  const { CrossSection } = await W();
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const pts = open(loop);
  const side = Math.sign(pts.reduce((s, p) => s + (u.x * (p.y - a.y) - u.y * (p.x - a.x)), 0)) || 1;
  const n = { x: -u.y * side, y: u.x * side };
  // profile in (r along n, t along u)
  let prof = pts.map(p => [Math.max(0, (p.x - a.x) * n.x + (p.y - a.y) * n.y), (p.x - a.x) * u.x + (p.y - a.y) * u.y] as [number, number]);
  if (signedArea(prof.map(([x, y]) => ({ x, y }))) < 0) prof = prof.reverse();
  const m = new CrossSection([prof]).revolve(SEG, deg);
  // revolve frame: local X = n (start of the sweep), local Z = u (axis), local Y = Z × X (out of the drawing plane)
  const yz = u.x * n.y - u.y * n.x;
  const M: [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number] =
    [n.x, n.y, 0, 0, 0, 0, yz, 0, u.x, u.y, 0, 0, a.x, a.y, 0, 1];
  return toMesh(m.transform(M));
}

/** Union / subtract (first minus the rest) / intersect. */
export async function boolean(op: 'union' | 'subtract' | 'intersect', a: Mesh, others: Mesh[]): Promise<Mesh> {
  const w = await W();
  let off = 0;
  const mk = (m: Mesh) => {
    const ids = new Uint32Array(m.g.map(x => x + off));
    off += Math.max(0, ...m.g) + 1;
    const mesh = new w.Mesh64({ numProp: 3, vertProperties: new Float64Array(m.v), triVerts: new Uint32Array(m.f), faceID: ids });
    mesh.merge();
    return new w.Manifold(mesh);
  };
  let cur = mk(a);
  for (const o of others) {
    const b = mk(o);
    const r = op === 'union' ? cur.add(b) : op === 'subtract' ? cur.subtract(b) : cur.intersect(b);
    cur.delete(); b.delete();
    cur = r;
  }
  return toMesh(cur, true);
}
