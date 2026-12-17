// Spatial index (uniform grid of entity boxes) for picking and object snap.
// Without it every mouse move looked at every entity: 25 ms per move on a 270k-entity drawing, ~185 ms at 2.7M.
// The grid is built once per drawing epoch and updated with the entities a tracked edit touched; anything the
// change tracking cannot explain (array replaced, entities pushed without add()) rebuilds it.
import type { Drawing, Entity } from './model';
import { entBoxCached, type Box } from './geom';

/** Entities whose box covers more cells than this are kept in a short list checked on every query. */
const MAX_CELLS = 256;

interface Slot { idx: Index; seq: number; cells: number[] | null }
const SLOT = Symbol('spatial');
const slotOf = (e: Entity) => (e as unknown as Record<symbol, Slot | undefined>)[SLOT];

interface Index {
  d: Drawing; epoch: number; arr: Entity[]; len: number;
  x1: number; y1: number; cw: number; ch: number; nx: number; ny: number;
  cells: Map<number, Entity[]>;
  big: Set<Entity>;
  seq: number;
}

const indexes = new WeakMap<Drawing, Index>();

function cellRange(ix: Index, b: Box) {
  const clampX = (v: number) => Math.min(ix.nx - 1, Math.max(0, Math.floor((v - ix.x1) / ix.cw)));
  const clampY = (v: number) => Math.min(ix.ny - 1, Math.max(0, Math.floor((v - ix.y1) / ix.ch)));
  return { i1: clampX(b.x1), i2: clampX(b.x2), j1: clampY(b.y1), j2: clampY(b.y2) };
}

function insert(ix: Index, e: Entity, seq = ix.seq++) {
  const b = entBoxCached(ix.d, e);
  const slot: Slot = { idx: ix, seq, cells: null };
  Object.defineProperty(e, SLOT, { value: slot, writable: true, enumerable: false, configurable: true });
  if (!(b.x1 <= b.x2)) { ix.big.add(e); return; } // no extent (empty text...): always checked by its box test
  const { i1, i2, j1, j2 } = cellRange(ix, b);
  if ((i2 - i1 + 1) * (j2 - j1 + 1) > MAX_CELLS) { ix.big.add(e); return; }
  const cells: number[] = [];
  for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) {
    const k = j * ix.nx + i;
    let c = ix.cells.get(k);
    if (!c) ix.cells.set(k, c = []);
    c.push(e);
    cells.push(k);
  }
  slot.cells = cells;
}

function unlink(ix: Index, e: Entity) {
  const s = slotOf(e);
  if (!s || s.idx !== ix) return;
  if (!s.cells) ix.big.delete(e);
  else for (const k of s.cells) {
    const c = ix.cells.get(k);
    if (!c) continue;
    const i = c.indexOf(e);
    if (i >= 0) c.splice(i, 1);
  }
  s.idx = null as unknown as Index;
}

function build(d: Drawing): Index {
  const ents = d.ents;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const e of ents) {
    const b = entBoxCached(d, e);
    if (!(b.x1 <= b.x2)) continue;
    if (b.x1 < x1) x1 = b.x1; if (b.y1 < y1) y1 = b.y1;
    if (b.x2 > x2) x2 = b.x2; if (b.y2 > y2) y2 = b.y2;
  }
  if (!(x1 <= x2)) { x1 = y1 = 0; x2 = y2 = 1; }
  const w = Math.max(x2 - x1, 1e-9), h = Math.max(y2 - y1, 1e-9);
  // about 4 entities per cell, cells roughly square
  const cellsWanted = Math.min(4_000_000, Math.max(256, ents.length / 4));
  const cs = Math.sqrt((w * h) / cellsWanted) || 1;
  const nx = Math.max(1, Math.min(4096, Math.ceil(w / cs))), ny = Math.max(1, Math.min(4096, Math.ceil(h / cs)));
  const ix: Index = { d, epoch: d.epoch, arr: ents, len: ents.length, x1, y1, cw: w / nx, ch: h / ny, nx, ny, cells: new Map(), big: new Set(), seq: 0 };
  for (const e of ents) insert(ix, e);
  d.spatialChanged.clear();
  return ix;
}

/** The index for the drawing's current entity list, brought up to date. */
function current(d: Drawing): Index {
  let ix = indexes.get(d);
  const changed = d.spatialChanged;
  for (const e of d.touched()) changed.add(e);
  if (ix && ix.epoch === d.epoch && ix.arr === d.ents) {
    // entities added by add() inside a tracked edit are in `changed`; anything else appended means: rebuild
    let added = 0;
    for (const e of changed) { const s = slotOf(e); if (!s || s.idx !== ix) added++; }
    if (d.ents.length !== ix.len + added) ix = undefined;
  } else ix = undefined;
  if (!ix) { ix = build(d); indexes.set(d, ix); return ix; }
  if (changed.size) {
    for (const e of changed) {
      const s = slotOf(e), known = s && s.idx === ix;
      unlink(ix, e);
      insert(ix, e, known ? s.seq : ix.seq++); // edited entities keep their place in drawing order
    }
    ix.len = d.ents.length;
    // touched entities may still be moving (edit in progress): keep them for the next query
    for (const e of [...changed]) if (!d.isTouched(e)) changed.delete(e);
  }
  return ix;
}

/** Entities whose box comes within `tol` of box `b`, in drawing order. */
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
  if ((i2 - i1 + 1) * (j2 - j1 + 1) > ix.cells.size) { for (const c of ix.cells.values()) c.forEach(take); }
  else for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) ix.cells.get(j * ix.nx + i)?.forEach(take);
  ix.big.forEach(take);
  out.sort((a, c) => slotOf(a)!.seq - slotOf(c)!.seq);
  return out;
}
