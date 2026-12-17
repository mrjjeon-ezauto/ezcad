// Drawing-wide geometry cache for fast zoom and pan (model space).
// Every plain stroke (lines, circles, arcs, polylines, ellipses, also inside blocks and dimensions) is turned
// into world-coordinate paths once per drawing revision, grouped by colour + linetype and by map tile.
// Zooming and panning then only change the canvas transform: no per-entity work, like a CAD display list.
import type { Drawing, Entity, Pt } from './model';
import { meta, metaOf } from './meta';
import { aciToCss } from './aci';
import { ltPattern } from './styles';
import { attrTextEnts } from './electrical';
import {
  apply, arcPoints, polySegs, insertMatrix, matMul, IDENT, type Mat, matScaleFactor, entBox, entBoxCached, dropBox,
  emptyBox, type Box, textWidth, normAng, bulgeArc,
} from './geom';
import type { TextEnt } from './model';

interface Stroke { css: string; pat: number[] | null; paths: Path2D[]; n: number }
/** Entity drawn per frame (text, dimension, point, fill...) with its block matrix. */
export interface Item { e: Entity; m: Mat; pc: number; lt: string; b: Box }
/** Texts of similar height: drawn one by one when readable, as one batch of bars when too small to read. */
interface TextGroup { css: string; hmax: number; bars: Path2D; items: Item[] }
/** fillPaths: simple one-loop fills (SOLIDs, arrowheads) batched by colour, in world coordinates. */
interface Tile { box: Box; strokes: Map<string, Stroke>; fills: Item[]; fillPaths: Map<string, Path2D>; items: Item[]; texts: Map<string, TextGroup>; members: Set<Entity>; img?: TileImage }
export interface WorldCache {
  d: Drawing; epoch: number; tiles: Tile[]; buildMs: number;
  /** Re-emit some entities (or all of a tile's members) into the cache. */
  emitInto: (e: Entity, only: Tile | null, collect?: Set<Tile>) => void;
  ext: Box;
  /** Pictures of heavy tiles for zoomed-out views. */
  images: ImageStore;
  /** Entities of the drawing this cache has filed (each has a tile slot, possibly with no tiles). */
  count: number;
  /** World area whose picture the last updateWorldCache changed (empty box: nothing; null: unknown). */
  lastDirty: Box | null;
}
/** Which tiles hold each top-level entity (hidden slot). */
// which tiles hold each top-level entity: the entity's hidden slot (meta.ts) tWc + tiles
// An entity's tiles are kept as one Tile (the common case: no array per entity) or an array of them.
const NO_TILES: Tile[] = [];
const tilesOf = (e: Entity, wc: WorldCache): Tile[] | null => {
  const m = metaOf(e);
  if (!m || m.tWc !== wc) return null;
  return Array.isArray(m.tiles) ? m.tiles as Tile[] : m.tiles ? [m.tiles as Tile] : NO_TILES;
};
const setTiles = (e: Entity, wc: WorldCache | null, tiles: Tile[]) => {
  const m = meta(e); m.tWc = wc; m.tiles = tiles.length === 1 ? tiles[0] : tiles.length ? tiles : null;
};
/** Note that `e` has a piece in tile `t`. */
const addTile = (e: Entity, wc: WorldCache, t: Tile) => {
  const m = meta(e);
  if (m.tWc !== wc || !m.tiles) { m.tWc = wc; m.tiles = t; return; }
  const cur = m.tiles as Tile | Tile[];
  if (Array.isArray(cur)) { if (!cur.includes(t)) cur.push(t); } else if (cur !== t) m.tiles = [cur, t];
};

const G = 24; // tiles per side
const CHUNK = 1500; // segments per path before starting a new one (very long paths stroke slowly)

const boxOf = (m: Mat, b: Box): Box => {
  if (m === IDENT) return b;
  const q = [apply(m, { x: b.x1, y: b.y1 }), apply(m, { x: b.x2, y: b.y1 }), apply(m, { x: b.x1, y: b.y2 }), apply(m, { x: b.x2, y: b.y2 })];
  return { x1: Math.min(...q.map(p => p.x)), y1: Math.min(...q.map(p => p.y)), x2: Math.max(...q.map(p => p.x)), y2: Math.max(...q.map(p => p.y)) };
};

/** null when the drawing needs exact draw order (wipeouts) or is in paper space: the caller draws entity by entity. */
/** Scale factor of `m` when it keeps circles round (rotation, uniform scale, mirror), else 0. */
function similar(m: Mat): number {
  if (m === IDENT) return 1;
  const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
  return Math.abs(sx - sy) <= 1e-9 * Math.max(sx, sy) && Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * sx * sy ? sx : 0;
}

export function buildWorldCache(d: Drawing): WorldCache | null {
  if (d.space) return null;
  const t0 = performance.now();
  const hasWipe = (ents: Entity[]) => ents.some(e => e.type === 'fill' && e.wipe);
  if (hasWipe(d.ents) || [...d.blocks.values()].some(b => hasWipe(b.ents))) return null;

  // extents -> tile grid
  const ext = emptyBox();
  const top: { e: Entity; b: Box }[] = [];
  for (const e of d.ents) {
    if (!d.isVisible(e)) continue;
    const b = entBoxCached(d, e);
    top.push({ e, b });
    if (b.x1 <= b.x2) { ext.x1 = Math.min(ext.x1, b.x1); ext.y1 = Math.min(ext.y1, b.y1); ext.x2 = Math.max(ext.x2, b.x2); ext.y2 = Math.max(ext.y2, b.y2); }
  }
  if (!(ext.x1 <= ext.x2)) { ext.x1 = ext.y1 = 0; ext.x2 = ext.y2 = 1; }
  const tw = Math.max((ext.x2 - ext.x1) / G, 1e-9), th = Math.max((ext.y2 - ext.y1) / G, 1e-9);
  const tiles: Tile[] = Array.from({ length: G * G }, () => ({ box: emptyBox(), strokes: new Map(), fills: [], fillPaths: new Map(), items: [], texts: new Map(), members: new Set() }));
  // emitting one top-level entity: `only` = add just its pieces that fall in that tile; `collect` = only list its tiles
  let only: Tile | null = null, collect: Set<Tile> | null = null, topEnt: Entity | null = null;
  const tileAt = (b: Box): Tile => {
    const cx = b.x1 <= b.x2 ? (b.x1 + b.x2) / 2 : ext.x1, cy = b.x1 <= b.x2 ? (b.y1 + b.y2) / 2 : ext.y1;
    const i = Math.min(G - 1, Math.max(0, Math.floor((cx - ext.x1) / tw))), j = Math.min(G - 1, Math.max(0, Math.floor((cy - ext.y1) / th)));
    return tiles[j * G + i];
  };
  /** Tile for a piece, or null to skip it (not the tile being rebuilt, or only collecting). */
  const tileFor = (b: Box): Tile | null => {
    const t = tileAt(b);
    if (collect) { collect.add(t); return null; }
    if (only && t !== only) return null;
    if (b.x1 <= b.x2) { t.box.x1 = Math.min(t.box.x1, b.x1); t.box.y1 = Math.min(t.box.y1, b.y1); t.box.x2 = Math.max(t.box.x2, b.x2); t.box.y2 = Math.max(t.box.y2, b.y2); }
    if (topEnt && !only) {
      t.members.add(topEnt);
      addTile(topEnt, wc, t);
    }
    return t;
  };
  // filled in below (the closures above refer to it)
  // eslint-disable-next-line prefer-const
  let wc: WorldCache;
  const patCache = new Map<string, number[]>();
  const stroke = (t: Tile, css: string, lt: string, k: number): Stroke => {
    let pat = patCache.get(lt);
    if (!pat) { pat = ltPattern(lt); patCache.set(lt, pat); }
    const kk = pat.length ? +k.toPrecision(6) : 0;
    const key = css + '|' + (pat.length ? lt + '@' + kk : '');
    let s = t.strokes.get(key);
    if (!s) { s = { css, pat: pat.length ? pat.map(v => Math.abs(v) * kk) : null, paths: [new Path2D()], n: 0 }; t.strokes.set(key, s); }
    else if (s.n > CHUNK) { s.paths.push(new Path2D()); s.n = 0; }
    return s;
  };
  /** Arc of circle (c, r), CCW from a1 to a2 (reversed: drawn from a2 back to a1), as a true arc when `m` keeps
   *  circles round. `start` = begin a new subpath at the arc's first point. False when `m` is not a similarity. */
  const arcTo = (s: Stroke, m: Mat, c: Pt, r: number, a1: number, a2: number, reversed: boolean, start: boolean): boolean => {
    const k = similar(m);
    if (!k) return false;
    const p = s.paths[s.paths.length - 1];
    let sw = normAng(a2 - a1); if (sw < 1e-12) sw = Math.PI * 2;
    let from = reversed ? a1 + sw : a1, to = reversed ? a1 : a1 + sw, ccw = reversed;
    let cx = c.x, cy = c.y, rr = r;
    if (m !== IDENT) {
      const w = apply(m, c); cx = w.x; cy = w.y; rr = r * k;
      const ang = (a: number) => Math.atan2(m[1] * Math.cos(a) + m[3] * Math.sin(a), m[0] * Math.cos(a) + m[2] * Math.sin(a));
      const mirror = m[0] * m[3] - m[1] * m[2] < 0;
      const f = ang(from);
      to = mirror ? f + (from - to) : f + (to - from); from = f;
      if (mirror) ccw = !ccw;
    }
    if (start) p.moveTo(cx + rr * Math.cos(from), cy + rr * Math.sin(from));
    p.arc(cx, cy, rr, from, to, ccw);
    s.n += 16;
    return true;
  };
  const poly = (s: Stroke, pts: Pt[], m: Mat, close = false) => {
    const p = s.paths[s.paths.length - 1];
    pts.forEach((q, i) => { const w = m === IDENT ? q : apply(m, q); if (i) p.lineTo(w.x, w.y); else p.moveTo(w.x, w.y); });
    if (close) p.closePath();
    s.n += pts.length;
  };

  const addText = (tile: Tile, t: TextEnt, m: Mat, pc: number, lt: string, b: Box) => {
    const k = matScaleFactor(m), hw = t.h * k;
    const css = aciToCss(d.colorOf(t, pc));
    const key = Math.floor(Math.log2(Math.max(hw, 1e-9))) + '|' + css;
    let g = tile.texts.get(key);
    if (!g) { g = { css, hmax: 0, bars: new Path2D(), items: [] }; tile.texts.set(key, g); }
    g.hmax = Math.max(g.hmax, hw);
    g.items.push({ e: t, m, pc, lt, b });
    const w = textWidth(t.text, t.h) * (t.wf ?? d.textStyle(t.style).width ?? 1), x0 = t.align === 1 ? -w / 2 : t.align === 2 ? -w : 0;
    const cs = Math.cos(t.rot), sn = Math.sin(t.rot);
    const q = [[x0, 0], [x0 + w, 0], [x0 + w, t.h], [x0, t.h]].map(([x, y]) => apply(m, { x: t.p.x + x * cs - y * sn, y: t.p.y + x * sn + y * cs }));
    // filled only: fill() closes each quad itself (closePath on a big Path2D costs more than the lines)
    g.bars.moveTo(q[0].x, q[0].y); for (let i = 1; i < 4; i++) g.bars.lineTo(q[i].x, q[i].y);
  };

  const emit = (e: Entity, m: Mat, pc: number, plt: string, depth: number, b: Box) => {
    const aci = d.colorOf(e, pc);
    const lt = d.ltOf(e, plt);
    switch (e.type) {
      case 'line': case 'circle': case 'arc': case 'poly': case 'ellipse': {
        const t = tileFor(b);
        if (!t) return;
        const s = stroke(t, aciToCss(aci), lt, d.ltscale * matScaleFactor(m));
        if (e.type === 'line') poly(s, [e.p1, e.p2], m);
        else if (e.type === 'circle') {
          if (!arcTo(s, m, e.c, e.r, 0, Math.PI * 2, false, true)) poly(s, arcPoints(e.c, e.r, 0, Math.PI * 2, 72), m, true);
        } else if (e.type === 'arc') { if (!arcTo(s, m, e.c, e.r, e.a1, e.a2, false, true)) poly(s, arcPoints(e.c, e.r, e.a1, e.a2), m); }
        else if (e.type === 'ellipse') {
          const p = s.paths[s.paths.length - 1];
          const rx = Math.hypot(e.major.x, e.major.y), rot = Math.atan2(e.major.y, e.major.x);
          if (m === IDENT) {
            const st = { x: e.c.x + rx * Math.cos(e.t1) * Math.cos(rot) - rx * e.ratio * Math.sin(e.t1) * Math.sin(rot), y: e.c.y + rx * Math.cos(e.t1) * Math.sin(rot) + rx * e.ratio * Math.sin(e.t1) * Math.cos(rot) };
            p.moveTo(st.x, st.y); p.ellipse(e.c.x, e.c.y, rx, rx * e.ratio, rot, e.t1, e.t2); s.n += 32;
          } else {
            const q = new Path2D();
            const st = { x: e.c.x + rx * Math.cos(e.t1) * Math.cos(rot) - rx * e.ratio * Math.sin(e.t1) * Math.sin(rot), y: e.c.y + rx * Math.cos(e.t1) * Math.sin(rot) + rx * e.ratio * Math.sin(e.t1) * Math.cos(rot) };
            q.moveTo(st.x, st.y); q.ellipse(e.c.x, e.c.y, rx, rx * e.ratio, rot, e.t1, e.t2);
            p.addPath(q, new DOMMatrix([m[0], m[1], m[2], m[3], m[4], m[5]])); s.n += 32;
          }
        } else {
          const sim = similar(m);
          if (sim && !e.bulges.some(v => v)) poly(s, e.pts, m, e.closed && e.pts.length > 2);
          else if (sim) {
            // straight runs as lines, bulges as true arcs
            const p = s.paths[s.paths.length - 1];
            const n = e.pts.length, cnt = e.closed ? n : n - 1;
            if (n) { const w = m === IDENT ? e.pts[0] : apply(m, e.pts[0]); p.moveTo(w.x, w.y); }
            for (let i = 0; i < cnt; i++) {
              const p1 = e.pts[i], p2 = e.pts[(i + 1) % n], bu = e.bulges[i] || 0;
              const a = Math.abs(bu) < 1e-9 || (p1.x === p2.x && p1.y === p2.y) ? null : bulgeArc(p1, p2, bu);
              if (!a || !arcTo(s, m, a.c, a.r, a.a1, a.a2, bu < 0, false)) { const w = m === IDENT ? p2 : apply(m, p2); p.lineTo(w.x, w.y); }
            }
            s.n += n + 8;
          } else {
            const pts: Pt[] = [];
            for (const sg of polySegs(e.pts, e.bulges, e.closed)) {
              let q = sg.kind === 'l' ? [sg.p1, sg.p2] : arcPoints(sg.c, sg.r, sg.a1, sg.a2);
              if (sg.kind === 'a' && Math.hypot(q[0].x - sg.p1.x, q[0].y - sg.p1.y) > Math.hypot(q[0].x - sg.p2.x, q[0].y - sg.p2.y)) q = q.reverse();
              pts.push(...(pts.length ? q.slice(1) : q));
            }
            if (pts.length) poly(s, pts, m);
          }
        }
        return;
      }
      case 'insert': {
        const blk = d.blocks.get(e.name);
        if (!blk || depth > 8) return;
        const mm = matMul(m, insertMatrix(e, blk.base));
        // big blocks are split over tiles by their own entities; small ones stay with the insert
        const big = blk.ents.length > 200;
        for (const be of blk.ents) emit(be, mm, aci, lt, depth + 1, big ? boxOf(mm, entBox(d, be)) : b);
        if (e.attrs) for (const t of attrTextEnts(d, e)) { const tile = tileFor(b); if (tile) addText(tile, t, m, aci, lt, b); }
        return;
      }
      default: {
        const tile = tileFor(b);
        if (!tile) return;
        const it = { e, m, pc, lt: plt, b };
        if (e.type === 'text') addText(tile, e, m, pc, plt, b);
        else if (e.type === 'fill' && !e.wipe && e.loops.length === 1 && e.loops[0].length >= 3) {
          // tens of thousands of arrowheads/SOLIDs: one path per colour instead of one fill call each
          const css = aciToCss(d.colorOf(e, pc));
          let p = tile.fillPaths.get(css);
          if (!p) tile.fillPaths.set(css, p = new Path2D());
          // no closePath: fill() closes the loop, and closePath on a big Path2D is slow
          e.loops[0].forEach((q, i) => { const w = m === IDENT ? q : apply(m, q); if (i) p!.lineTo(w.x, w.y); else p!.moveTo(w.x, w.y); });
        } else if (e.type === 'fill') tile.fills.push(it);
        else tile.items.push(it);
      }
    }
  };
  const emitInto = (e: Entity, o: Tile | null, c?: Set<Tile>) => {
    if (!d.isVisible(e)) {
      // hidden (layer off): remember it was seen, so updates do not keep trying
      if (!o && !c) setTiles(e, wc, []);
      return;
    }
    only = o; collect = c ?? null; topEnt = e;
    try { emit(e, IDENT, 7, 'CONTINUOUS', 0, entBoxCached(d, e)); } finally { only = null; collect = null; topEnt = null; }
  };
  wc = { d, epoch: d.epoch, tiles, buildMs: 0, emitInto, ext, lastDirty: null, count: 0, images: { pixels: 0, clock: 0, tiles: new Set() } };
  for (const e of d.ents) emitInto(e, null);
  // every entity gets a slot (also those that draw nothing), so updates can tell new entities by count
  for (const e of d.ents) {
    if (!tilesOf(e, wc)) setTiles(e, wc, []);
  }
  wc.count = d.ents.length;
  d.trackedEnts = d.ents;
  wc.buildMs = performance.now() - t0;
  return wc;
}

/**
 * Bring the cache up to date after a tracked edit: only the tiles that held or now hold a changed entity are
 * rebuilt. Returns false when it is cheaper (or needed) to rebuild everything.
 */
export function updateWorldCache(wc: WorldCache, changed: Set<Entity>, removed: Entity[]): boolean {
  const d = wc.d;
  wc.lastDirty = null;
  if (d.ents !== d.trackedEnts) return false;
  const known = (e: Entity) => !!tilesOf(e, wc);
  // entities added without add() (copies pushed onto the array) have no tiles yet: when the count does not add up,
  // look at every entity (on big drawings that scan cost more than the rest of the update)
  const gone = new Set(removed);
  let added = 0, dropped = 0;
  for (const e of changed) if (!gone.has(e) && !known(e)) added++;
  for (const e of gone) if (known(e)) dropped++;
  let live: Set<Entity> | null = null;
  if (d.ents.length !== wc.count + added - dropped) {
    for (const e of d.ents) if (!known(e)) changed.add(e);
    live = new Set(d.ents);
  }
  if (!changed.size && !removed.length) { wc.lastDirty = emptyBox(); return true; }
  if (changed.size + removed.length > 20000) return false;
  const dirty = new Set<Tile>();
  for (const e of [...removed, ...changed]) {
    const ts = tilesOf(e, wc);
    if (ts) { for (const t of ts) { dirty.add(t); t.members.delete(e); } setTiles(e, gone.has(e) ? null : wc, []); }
  }
  for (const e of changed) {
    if (live ? !live.has(e) : gone.has(e)) continue;
    dropBox(e);
    const ts = new Set<Tile>();
    wc.emitInto(e, null, ts);
    const list: Tile[] = [];
    for (const t of ts) { t.members.add(e); dirty.add(t); list.push(t); }
    setTiles(e, wc, list);
  }
  // rebuild dirty tiles from their members, in drawing order; the area to repaint covers their old and new extents
  const area = emptyBox();
  const grow = (b: Box) => { if (b.x1 <= b.x2) { area.x1 = Math.min(area.x1, b.x1); area.y1 = Math.min(area.y1, b.y1); area.x2 = Math.max(area.x2, b.x2); area.y2 = Math.max(area.y2, b.y2); } };
  // texts and other per-entity items can be drawn a little outside their estimated boxes (as drawWorldCache allows)
  const growTile = (t: Tile) => {
    grow(t.box);
    const wide = (it: Item) => { const g = it.b.x2 - it.b.x1 + it.b.y2 - it.b.y1; grow({ x1: it.b.x1 - g, y1: it.b.y1 - g, x2: it.b.x2 + g, y2: it.b.y2 + g }); };
    for (const it of t.items) wide(it);
    for (const g of t.texts.values()) for (const it of g.items) wide(it);
    for (const it of t.fills) grow(it.b);
  };
  for (const t of dirty) {
    growTile(t);
    dropImage(wc.images, t);
    t.box = emptyBox(); t.strokes = new Map(); t.fills = []; t.fillPaths = new Map(); t.items = []; t.texts = new Map();
    const order = [...t.members];
    for (const e of order) wc.emitInto(e, t);
    growTile(t);
  }
  wc.lastDirty = area;
  wc.count = d.ents.length;
  return true;
}

/** Screen-space hooks the cache needs from the view. */
export interface CacheTarget {
  ctx: CanvasRenderingContext2D; dpr: number; scale: number; ox: number; oy: number;
  drawItem(it: Item): void;
  /** May heavy tiles be drawn from cached pictures (zoomed-out views of big drawings)? */
  images?: boolean;
}

/** Draw the cached drawing for the world window lo..hi. Returns the number of tiles drawn. */
/** Number of tiles a picture of lo..hi would draw. */
export function countWorldTiles(wc: WorldCache, lo: Pt, hi: Pt, scale: number): number {
  const pad = 4 / scale;
  let n = 0;
  for (const t of wc.tiles) if (!(t.box.x1 > hi.x + pad || t.box.x2 < lo.x - pad || t.box.y1 > hi.y + pad || t.box.y2 < lo.y - pad)) n++;
  return n;
}

/** Pictures of tiles at power-of-two zoom levels (see drawWorldCache). */
interface TileImage { lv: number; cv: HTMLCanvasElement; px: number; used: number }
const IMG_BUDGET = 16e6; // device pixels kept over all tiles (~64 MB)
const IMG_MAX_SIDE = 1024;
const IMG_MIN_SEGS = 3000; // light tiles are stroked directly
const PAD = 2;
/** Tile pictures of one display list (they go away with it). */
interface ImageStore { pixels: number; clock: number; tiles: Set<Tile> }
function dropImage(st: ImageStore, t: Tile) { if (t.img) { st.pixels -= t.img.px; t.img = undefined; st.tiles.delete(t); } }
function evictImages(st: ImageStore) {
  if (st.pixels <= IMG_BUDGET) return;
  const old = [...st.tiles].sort((a, b) => a.img!.used - b.img!.used);
  for (const t of old) { if (st.pixels <= IMG_BUDGET * 0.8) break; dropImage(st, t); }
}
const segs = (t: Tile) => { let n = 0; for (const st of t.strokes.values()) n += (st.paths.length - 1) * CHUNK + st.n; return n; };

/** Fill paths, strokes and unreadable-text bars of one tile, in the world transform already set on c. */
function strokeTile(c: CanvasRenderingContext2D, t: Tile, s: number, barsBelow: number) {
  c.globalAlpha = 0.85;
  for (const [css, p] of t.fillPaths) { c.fillStyle = css; c.fill(p); }
  c.lineWidth = 1 / s;
  c.globalAlpha = 1;
  for (const st of t.strokes.values()) {
    c.strokeStyle = st.css;
    let dash: number[] = [];
    if (st.pat) {
      const period = st.pat.reduce((a, b) => a + b, 0) * s;
      if (period >= 4 && period <= 1e5) dash = st.pat.map(x => Math.max(x, x === 0 ? 0.8 / s : 0));
    }
    c.setLineDash(dash);
    for (const p of st.paths) c.stroke(p);
  }
  c.setLineDash([]);
  // texts too small to read: one batch of bars per group
  c.globalAlpha = 0.5;
  for (const g of t.texts.values()) if (g.hmax * barsBelow < 1.5) { c.fillStyle = g.css; c.fill(g.bars); }
  c.globalAlpha = 1;
}

/**
 * Zoomed out, a big drawing has millions of path segments on screen and stroking them is what takes the time.
 * Heavy tiles are then drawn once into a picture at the next power-of-two zoom level and that picture is reused
 * (slightly reduced) for every redraw at that level: pan stops, edits elsewhere, window switches.
 */
function tileImage(st: ImageStore, t: Tile, s: number, dpr: number): TileImage | null {
  if (t.box.x1 > t.box.x2) return null;
  const lv = Math.ceil(Math.log2(s)), sl = 2 ** lv;
  const w = Math.ceil((t.box.x2 - t.box.x1) * sl * dpr) + 2 * PAD, h = Math.ceil((t.box.y2 - t.box.y1) * sl * dpr) + 2 * PAD;
  if (w > IMG_MAX_SIDE || h > IMG_MAX_SIDE) return null;
  if (t.img && t.img.lv === lv) { t.img.used = ++st.clock; return t.img; }
  if (segs(t) < IMG_MIN_SEGS) return null;
  dropImage(st, t);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d')!;
  c.setTransform(dpr * sl, 0, 0, -dpr * sl, PAD - t.box.x1 * sl * dpr, PAD + t.box.y2 * sl * dpr);
  strokeTile(c, t, sl, sl);
  t.img = { lv, cv, px: w * h, used: ++st.clock };
  st.pixels += w * h; st.tiles.add(t);
  evictImages(st);
  return t.img;
}

/** Draw the cached drawing for the world window lo..hi. Returns the number of tiles drawn. */
export function drawWorldCache(wc: WorldCache, v: CacheTarget, lo: Pt, hi: Pt): number {
  const c = v.ctx, s = v.scale, pad = 4 / s;
  const vis = wc.tiles.filter(t => !(t.box.x1 > hi.x + pad || t.box.x2 < lo.x - pad || t.box.y1 > hi.y + pad || t.box.y2 < lo.y - pad));
  const inView = (b: Box, grow = 0) => !(b.x1 - grow > hi.x + pad || b.x2 + grow < lo.x - pad || b.y1 - grow > hi.y + pad || b.y2 + grow < lo.y - pad);
  const screen = () => c.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  // fills under everything
  screen();
  for (const t of vis) for (const it of t.fills) if (inView(it.b)) v.drawItem(it);
  // heavy tiles from their pictures, the rest stroked in one world transform
  const imgs = new Map<Tile, TileImage>();
  if (v.images) for (const t of vis) { const im = tileImage(wc.images, t, s, v.dpr); if (im) imgs.set(t, im); }
  if (imgs.size) {
    for (const [t, im] of imgs) {
      const k = s / 2 ** im.lv; // < 1: the picture is reduced a little
      const x = v.ox + t.box.x1 * s - (PAD / v.dpr) * k, y = v.oy - t.box.y2 * s - (PAD / v.dpr) * k;
      c.drawImage(im.cv, x, y, (im.cv.width / v.dpr) * k, (im.cv.height / v.dpr) * k);
    }
  }
  c.setTransform(v.dpr * s, 0, 0, -v.dpr * s, v.dpr * v.ox, v.dpr * v.oy);
  for (const t of vis) if (!imgs.has(t)) strokeTile(c, t, s, s);
  // bars of texts that the pictures (made at a larger zoom) left out
  c.globalAlpha = 0.5;
  for (const [t, im] of imgs) for (const g of t.texts.values()) if (g.hmax * s < 1.5 && g.hmax * 2 ** im.lv >= 1.5) { c.fillStyle = g.css; c.fill(g.bars); }
  c.globalAlpha = 1;
  // texts, dimensions, points...: per entity, only where they can be seen
  screen();
  for (const t of vis) for (const g of t.texts.values()) {
    if (g.hmax * s < 1.5) continue;
    for (const it of g.items) if (inView(it.b, it.b.x2 - it.b.x1 + it.b.y2 - it.b.y1)) v.drawItem(it);
  }
  for (const t of vis) {
    for (const it of t.items) {
      const tw = it.e.type === 'text' ? it.b.x2 - it.b.x1 + it.b.y2 - it.b.y1 : 0;
      if (inView(it.b, tw)) v.drawItem(it);
    }
  }
  return vis.length;
}
