// Drawing-wide geometry cache for fast zoom and pan (model space).
// Every plain stroke (lines, circles, arcs, polylines, ellipses, also inside blocks and dimensions) is turned
// into world-coordinate paths once per drawing revision, grouped by colour + linetype and by map tile.
// Zooming and panning then only change the canvas transform: no per-entity work, like a CAD display list.
import type { Drawing, Entity, Pt } from './model';
import { aciToCss } from './aci';
import { ltPattern } from './styles';
import { attrTextEnts } from './electrical';
import {
  apply, arcPoints, polySegs, insertMatrix, matMul, IDENT, type Mat, matScaleFactor, entBox, entBoxCached,
  emptyBox, type Box, textWidth,
} from './geom';
import type { TextEnt } from './model';

interface Stroke { css: string; pat: number[] | null; paths: Path2D[]; n: number }
/** Entity drawn per frame (text, dimension, point, fill...) with its block matrix. */
export interface Item { e: Entity; m: Mat; pc: number; lt: string; b: Box }
/** Texts of similar height: drawn one by one when readable, as one batch of bars when too small to read. */
interface TextGroup { css: string; hmax: number; bars: Path2D; items: Item[] }
interface Tile { box: Box; strokes: Map<string, Stroke>; fills: Item[]; items: Item[]; texts: Map<string, TextGroup> }
export interface WorldCache { d: Drawing; rev: number; tiles: Tile[]; buildMs: number }

const G = 24; // tiles per side
const CHUNK = 1500; // segments per path before starting a new one (very long paths stroke slowly)

const boxOf = (m: Mat, b: Box): Box => {
  if (m === IDENT) return b;
  const q = [apply(m, { x: b.x1, y: b.y1 }), apply(m, { x: b.x2, y: b.y1 }), apply(m, { x: b.x1, y: b.y2 }), apply(m, { x: b.x2, y: b.y2 })];
  return { x1: Math.min(...q.map(p => p.x)), y1: Math.min(...q.map(p => p.y)), x2: Math.max(...q.map(p => p.x)), y2: Math.max(...q.map(p => p.y)) };
};

/** null when the drawing needs exact draw order (wipeouts) or is in paper space: the caller draws entity by entity. */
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
  const tiles: Tile[] = Array.from({ length: G * G }, () => ({ box: emptyBox(), strokes: new Map(), fills: [], items: [], texts: new Map() }));
  const tileFor = (b: Box): Tile => {
    const cx = b.x1 <= b.x2 ? (b.x1 + b.x2) / 2 : ext.x1, cy = b.x1 <= b.x2 ? (b.y1 + b.y2) / 2 : ext.y1;
    const i = Math.min(G - 1, Math.max(0, Math.floor((cx - ext.x1) / tw))), j = Math.min(G - 1, Math.max(0, Math.floor((cy - ext.y1) / th)));
    const t = tiles[j * G + i];
    if (b.x1 <= b.x2) { t.box.x1 = Math.min(t.box.x1, b.x1); t.box.y1 = Math.min(t.box.y1, b.y1); t.box.x2 = Math.max(t.box.x2, b.x2); t.box.y2 = Math.max(t.box.y2, b.y2); }
    return t;
  };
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
    const w = textWidth(t.text, t.h), x0 = t.align === 1 ? -w / 2 : t.align === 2 ? -w : 0;
    const cs = Math.cos(t.rot), sn = Math.sin(t.rot);
    const q = [[x0, 0], [x0 + w, 0], [x0 + w, t.h], [x0, t.h]].map(([x, y]) => apply(m, { x: t.p.x + x * cs - y * sn, y: t.p.y + x * sn + y * cs }));
    g.bars.moveTo(q[0].x, q[0].y); for (let i = 1; i < 4; i++) g.bars.lineTo(q[i].x, q[i].y); g.bars.closePath();
  };

  const emit = (e: Entity, m: Mat, pc: number, plt: string, depth: number, b: Box) => {
    const aci = d.colorOf(e, pc);
    const lt = d.ltOf(e, plt);
    switch (e.type) {
      case 'line': case 'circle': case 'arc': case 'poly': case 'ellipse': {
        const t = tileFor(b);
        const s = stroke(t, aciToCss(aci), lt, d.ltscale * matScaleFactor(m));
        if (e.type === 'line') poly(s, [e.p1, e.p2], m);
        else if (e.type === 'circle') {
          if (m === IDENT) { const p = s.paths[s.paths.length - 1]; p.moveTo(e.c.x + e.r, e.c.y); p.arc(e.c.x, e.c.y, e.r, 0, Math.PI * 2); s.n += 32; }
          else poly(s, arcPoints(e.c, e.r, 0, Math.PI * 2, 72), m, true);
        } else if (e.type === 'arc') poly(s, arcPoints(e.c, e.r, e.a1, e.a2), m);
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
          const pts: Pt[] = [];
          for (const sg of polySegs(e.pts, e.bulges, e.closed)) {
            let q = sg.kind === 'l' ? [sg.p1, sg.p2] : arcPoints(sg.c, sg.r, sg.a1, sg.a2);
            if (sg.kind === 'a' && Math.hypot(q[0].x - sg.p1.x, q[0].y - sg.p1.y) > Math.hypot(q[0].x - sg.p2.x, q[0].y - sg.p2.y)) q = q.reverse();
            pts.push(...(pts.length ? q.slice(1) : q));
          }
          if (pts.length) poly(s, pts, m);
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
        if (e.attrs) for (const t of attrTextEnts(d, e)) addText(tileFor(b), t, m, aci, lt, b);
        return;
      }
      default: {
        const tile = tileFor(b);
        const it = { e, m, pc, lt: plt, b };
        if (e.type === 'text') addText(tile, e, m, pc, plt, b);
        else if (e.type === 'fill') tile.fills.push(it);
        else tile.items.push(it);
      }
    }
  };
  for (const { e, b } of top) emit(e, IDENT, 7, 'CONTINUOUS', 0, b);
  return { d, rev: d.rev, tiles: tiles.filter(t => t.box.x1 <= t.box.x2), buildMs: performance.now() - t0 };
}

/** Screen-space hooks the cache needs from the view. */
export interface CacheTarget {
  ctx: CanvasRenderingContext2D; dpr: number; scale: number; ox: number; oy: number;
  drawItem(it: Item): void;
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
  // strokes: one transform for the whole drawing
  c.setTransform(v.dpr * s, 0, 0, -v.dpr * s, v.dpr * v.ox, v.dpr * v.oy);
  c.lineWidth = 1 / s;
  c.globalAlpha = 1;
  for (const t of vis) {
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
  }
  c.setLineDash([]);
  // texts too small to read: one batch of bars per group (still in world transform)
  c.globalAlpha = 0.5;
  for (const t of vis) for (const g of t.texts.values()) if (g.hmax * s < 1.5) { c.fillStyle = g.css; c.fill(g.bars); }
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
