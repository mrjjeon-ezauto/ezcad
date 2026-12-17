// Spatial index (uniform grid of entity boxes) for picking and object snap.
// Without it every mouse move looked at every entity: 25 ms per move on a 270k-entity drawing, ~185 ms at 2.7M.
// The grid is built once per drawing epoch into flat typed arrays (a few bytes per entity: millions of entities
// must not cost hundreds of megabytes). Entities changed by tracked edits are filed again in a small overflow
// list; their old entries stay behind and are filtered out by the box test every query does anyway.
// Anything the change tracking cannot explain (array replaced, entities pushed without add()) rebuilds it.
import type { Drawing, Entity } from './model';
import { entBoxCached, type Box } from './geom';

/** Entities whose box covers more cells than this are kept in a short list checked on every query. */
const MAX_CELLS = 256;

interface Range { i1: number; i2: number; j1: number; j2: number }
interface Index {
  d: Drawing; epoch: number; arr: Entity[]; len: number;
  x1: number; y1: number; cw: number; ch: number; nx: number; ny: number;
  /** Cell k holds arr indices items[start[k] .. start[k+1]). */
  start: Int32Array; items: Int32Array;
  /** Always-checked entities (huge or without extent). */
  big: Entity[];
  /** Entities filed again after edits, by cell. */
  extra: Map<number, Entity[]>;
  extraBig: Set<Entity>;
  extraCount: number;
}

const indexes = new WeakMap<Drawing, Index>();

function cellRange(ix: Index, b: Box): Range {
  const cx = (v: number) => Math.min(ix.nx - 1, Math.max(0, Math.floor((v - ix.x1) / ix.cw)));
  const cy = (v: number) => Math.min(ix.ny - 1, Math.max(0, Math.floor((v - ix.y1) / ix.ch)));
  return { i1: cx(b.x1), i2: cx(b.x2), j1: cy(b.y1), j2: cy(b.y2) };
}
const tooBig = (r: Range) => (r.i2 - r.i1 + 1) * (r.j2 - r.j1 + 1) > MAX_CELLS;

function build(d: Drawing): Index {
  const ents = d.ents, n = ents.length;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < n; i++) {
    const b = entBoxCached(d, ents[i]);
    if (!(b.x1 <= b.x2)) continue;
    if (b.x1 < x1) x1 = b.x1;
    if (b.y1 < y1) y1 = b.y1;
    if (b.x2 > x2) x2 = b.x2;
    if (b.y2 > y2) y2 = b.y2;
  }
  if (!(x1 <= x2)) { x1 = y1 = 0; x2 = y2 = 1; }
  const w = Math.max(x2 - x1, 1e-9), h = Math.max(y2 - y1, 1e-9);
  // about 4 entities per cell, cells roughly square
  const cellsWanted = Math.min(2_000_000, Math.max(256, n / 4));
  const cs = Math.sqrt((w * h) / cellsWanted) || 1;
  const nx = Math.max(1, Math.min(2048, Math.ceil(w / cs))), ny = Math.max(1, Math.min(2048, Math.ceil(h / cs)));
  const ix: Index = {
    d, epoch: d.epoch, arr: ents, len: n, x1, y1, cw: w / nx, ch: h / ny, nx, ny,
    start: new Int32Array(nx * ny + 1), items: new Int32Array(0), big: [], extra: new Map(), extraBig: new Set(), extraCount: 0,
  };
  // two passes over the boxes: count per cell, then fill the compressed rows
  const start = ix.start;
  const rangeOf = (i: number): Range | null => {
    const b = entBoxCached(d, ents[i]);
    if (!(b.x1 <= b.x2)) return null;
    const r = cellRange(ix, b);
    return tooBig(r) ? null : r;
  };
  for (let i = 0; i < n; i++) {
    const r = rangeOf(i);
    if (!r) { ix.big.push(ents[i]); continue; }
    for (let j = r.j1; j <= r.j2; j++) for (let k = r.i1; k <= r.i2; k++) start[j * nx + k + 1]++;
  }
  for (let k = 1; k < start.length; k++) start[k] += start[k - 1];
  const items = ix.items = new Int32Array(start[start.length - 1]);
  const next = start.slice(0, start.length - 1);
  for (let i = 0; i < n; i++) {
    const r = rangeOf(i);
    if (!r) continue;
    for (let j = r.j1; j <= r.j2; j++) for (let k = r.i1; k <= r.i2; k++) items[next[j * nx + k]++] = i;
  }
  d.spatialChanged.clear();
  return ix;
}

function fileAgain(ix: Index, e: Entity) {
  const b = entBoxCached(ix.d, e);
  const r = b.x1 <= b.x2 ? cellRange(ix, b) : null;
  ix.extraCount++;
  if (!r || tooBig(r)) { ix.extraBig.add(e); return; }
  for (let j = r.j1; j <= r.j2; j++) for (let k = r.i1; k <= r.i2; k++) {
    const key = j * ix.nx + k;
    let c = ix.extra.get(key);
    if (!c) ix.extra.set(key, c = []);
    if (!c.includes(e)) c.push(e);
  }
}

/** The index for the drawing's current entity list, brought up to date. */
function current(d: Drawing): Index {
  let ix = indexes.get(d);
  const changed = d.spatialChanged;
  for (const e of d.touched()) changed.add(e);
  if (ix && (ix.epoch !== d.epoch || ix.arr !== d.ents || ix.extraCount > Math.max(50000, ix.len / 8))) ix = undefined;
  if (ix && d.ents.length !== ix.len) {
    // entities appended by add() inside tracked edits are in `changed`; anything else appended means: rebuild
    let ok = d.ents.length > ix.len;
    for (let i = ix.len; ok && i < d.ents.length; i++) ok = changed.has(d.ents[i]);
    if (ok) ix.len = d.ents.length; else ix = undefined;
  }
  if (!ix) { ix = build(d); indexes.set(d, ix); return ix; }
  if (changed.size) {
    for (const e of changed) fileAgain(ix, e);
    // touched entities may still be moving (edit in progress): keep them for the next query
    for (const e of [...changed]) if (!d.isTouched(e)) changed.delete(e);
  }
  return ix;
}

/** Entities whose box comes within `tol` of box `b`, in drawing order (by id). */
export function entsNear(d: Drawing, b: Box, tol = 0): Entity[] {
  const ix = current(d);
  const q: Box = { x1: b.x1 - tol, y1: b.y1 - tol, x2: b.x2 + tol, y2: b.y2 + tol };
  const { i1, i2, j1, j2 } = cellRange(ix, q);
  const seen = new Set<Entity>();
  const out: Entity[] = [];
  const take = (e: Entity) => {
    if (seen.has(e)) return;
    seen.add(e);
    const eb = entBoxCached(d, e);
    if (eb.x1 <= eb.x2 && (q.x1 > eb.x2 || q.x2 < eb.x1 || q.y1 > eb.y2 || q.y2 < eb.y1)) return;
    out.push(e);
  };
  const { start, items, arr } = ix;
  for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) {
    const k = j * ix.nx + i;
    for (let p = start[k], end = start[k + 1]; p < end; p++) take(arr[items[p]]);
    ix.extra.get(k)?.forEach(take);
  }
  ix.big.forEach(take);
  ix.extraBig.forEach(take);
  out.sort((a, c) => a.id - c.id);
  return out;
}
