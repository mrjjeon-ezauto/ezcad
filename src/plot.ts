// PLOT: vector PDF output of the drawing (paper size, area, scale, monochrome).
import { ltPattern } from './styles';
import { insertAttrTexts } from './electrical';
import { jsPDF } from 'jspdf';
import type { Drawing, Entity, Pt } from './model';
import {
  vpMatrix, vpCorners,
  arcPoints, ellipsePoints, polySegs, insertMatrix, apply, matMul, IDENT, type Mat, matScaleFactor, matAngle, matDet,
  dimGeometry, entBox, emptyBox, boxAdd, boxValid, type Box, TAU, dist,
} from './geom';
import { aciToCss } from './aci';
import { planPaths } from './mesh';

export const PAPERS: Record<string, [number, number]> = {
  A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841], Letter: [279.4, 215.9],
};

export interface PlotOptions {
  paper: keyof typeof PAPERS | string;
  landscape: boolean;
  /** Exact paper size in mm (layouts); overrides paper/landscape. */
  size?: [number, number];
  /** world-space area to plot */
  area: Box;
  /** 'fit' or drawing units per paper mm divisor, e.g. 1 = 1:1, 50 = 1:50 */
  scale: 'fit' | number;
  mono: boolean;
  /** pen width in mm */
  lineWidth: number;
  margin: number;
  center: boolean;
  /** Plot offset from the lower-left corner in mm (when not centred). */
  offset?: [number, number];
  /** Plot style: monochrome (default), colour or grayscale. */
  style?: PlotStyle;
}
export type PlotStyle = 'mono' | 'color' | 'gray';

export interface FlatPath { pts: Pt[]; color: number; closed: boolean; fill: boolean; dash?: number[]; /** WIPEOUT: filled with paper white, no outline. */ white?: boolean }
export interface FlatText { p: Pt; h: number; rot: number; text: string; align: 0 | 1 | 2; color: number; mirrored: boolean; wf?: number }

/** Flatten the drawing into world-space polylines and texts (blocks and dimensions expanded). */
export function flatten(d: Drawing): { paths: FlatPath[]; texts: FlatText[] } {
  const L = d.layout(d.space);
  if (!L) return flattenEnts(d, d.ents, IDENT, false);
  // layout: paper entities, then the model seen through each viewport (clipped)
  const isDef = (e: Entity) => /^defpoints$/i.test(e.layer);
  const out = flattenEnts(d, d.ents.filter(e => e.type !== 'viewport' && !isDef(e)), IDENT, false);
  for (const vp of d.ents) {
    if (vp.type !== 'viewport' || !d.isVisible(vp)) continue;
    const box = { x1: vp.c.x - vp.w / 2, y1: vp.c.y - vp.h / 2, x2: vp.c.x + vp.w / 2, y2: vp.c.y + vp.h / 2 };
    const inner = flattenEnts(d, d.modelEnts, vpMatrix(vp), true);
    for (const p of inner.paths) {
      if (p.fill) { const poly = clipPoly(p.pts, box); if (poly.length >= 3) out.paths.push({ ...p, pts: poly }); }
      else for (const part of clipPolyline(p.closed ? [...p.pts, p.pts[0]] : p.pts, box)) out.paths.push({ ...p, pts: part, closed: false });
    }
    for (const t of inner.texts) if (t.p.x >= box.x1 && t.p.x <= box.x2 && t.p.y >= box.y1 && t.p.y <= box.y2) out.texts.push(t);
    if (!isDef(vp)) out.paths.push({ pts: vpCorners(vp), color: d.colorOf(vp, 7), closed: true, fill: false });
  }
  return out;
}

/** Clip a polyline to a box (Liang-Barsky per segment); returns the visible pieces. */
export function clipPolyline(pts: Pt[], b: Box): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i];
    const dx = c.x - a.x, dy = c.y - a.y;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, a.x - b.x1], [dx, b.x2 - a.x], [-dy, a.y - b.y1], [dy, b.y2 - a.y]]) {
      if (Math.abs(p) < 1e-12) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { if (cur.length > 1) out.push(cur); cur = []; continue; }
    const s = { x: a.x + dx * t0, y: a.y + dy * t0 }, e = { x: a.x + dx * t1, y: a.y + dy * t1 };
    if (!cur.length || t0 > 0) { if (cur.length > 1) out.push(cur); cur = [s]; }
    cur.push(e);
    if (t1 < 1) { out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** Sutherland-Hodgman polygon clip to a box (for fills). */
function clipPoly(pts: Pt[], b: Box): Pt[] {
  let poly = pts;
  const edges: [(p: Pt) => boolean, (a: Pt, c: Pt) => Pt][] = [
    [p => p.x >= b.x1, (a, c) => ({ x: b.x1, y: a.y + (c.y - a.y) * (b.x1 - a.x) / (c.x - a.x) })],
    [p => p.x <= b.x2, (a, c) => ({ x: b.x2, y: a.y + (c.y - a.y) * (b.x2 - a.x) / (c.x - a.x) })],
    [p => p.y >= b.y1, (a, c) => ({ x: a.x + (c.x - a.x) * (b.y1 - a.y) / (c.y - a.y), y: b.y1 })],
    [p => p.y <= b.y2, (a, c) => ({ x: a.x + (c.x - a.x) * (b.y2 - a.y) / (c.y - a.y), y: b.y2 })],
  ];
  for (const [inside, cut] of edges) {
    const res: Pt[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[(i + poly.length - 1) % poly.length], c = poly[i];
      if (inside(c)) { if (!inside(a)) res.push(cut(a, c)); res.push(c); }
      else if (inside(a)) res.push(cut(a, c));
    }
    poly = res;
    if (!poly.length) break;
  }
  return poly;
}

function flattenEnts(d: Drawing, ents: Entity[], M: Mat, paperLt: boolean): { paths: FlatPath[]; texts: FlatText[] } {
  const paths: FlatPath[] = [];
  const texts: FlatText[] = [];
  const walk = (e: Entity, m: Mat, parentColor: number, depth: number, parentLt = 'CONTINUOUS') => {
    const color = d.colorOf(e, parentColor);
    const ltName = d.ltOf(e, parentLt);
    const pat = ltPattern(ltName);
    const k = paperLt ? d.ltscale : d.ltscale * matScaleFactor(m);
    const dash = pat && pat.length && e.type !== 'dim' ? pat.map(v => Math.abs(v) * k) : undefined;
    const P = (pts: Pt[], closed = false, fill = false) => paths.push({ pts: pts.map(p => apply(m, p)), color, closed, fill, dash: fill ? undefined : dash });
    const T = (p: Pt, h: number, rot: number, text: string, align: 0 | 1 | 2, wf = 1) =>
      texts.push({ p: apply(m, p), h: h * matScaleFactor(m), rot: rot + matAngle(m), text, align, color, mirrored: matDet(m) < 0, wf });
    switch (e.type) {
      case 'line': P([e.p1, e.p2]); break;
      case 'circle': P(arcPoints(e.c, e.r, 0, TAU, 128), true); break;
      case 'arc': P(arcPoints(e.c, e.r, e.a1, e.a2)); break;
      case 'poly': {
        const pts: Pt[] = [];
        for (const s of polySegs(e.pts, e.bulges, e.closed)) {
          let q = s.kind === 'l' ? [s.p1, s.p2] : arcPoints(s.c, s.r, s.a1, s.a2);
          if (s.kind === 'a' && dist(q[0], s.p1) > dist(q[0], s.p2)) q = q.reverse();
          pts.push(...(pts.length ? q.slice(1) : q));
        }
        if (pts.length) P(pts);
        break;
      }
      case 'ellipse': P(ellipsePoints(e.c, e.major, e.ratio, e.t1, e.t2)); break;
      case 'point': P([e.p, { x: e.p.x + 1e-6, y: e.p.y }]); break;
      case 'text': T(e.p, e.h, e.rot, e.text, e.align, e.wf ?? (d.textStyle(e.style).width || 1)); break;
      case 'insert': {
        const b = d.blocks.get(e.name);
        if (!b || depth > 8) break;
        const mm = matMul(m, insertMatrix(e, b.base));
        for (const be of b.ents) walk(be, mm, color, depth + 1, ltName);
        if (e.attrs) for (const t of insertAttrTexts(d, e)) T(t.p, t.h, t.rot ?? 0, t.text, t.align);
        break;
      }
      case 'dim': {
        const g = dimGeometry(e, d.dimStyle(e.style));
        for (const l of g.lines) P(l);
        for (const a of g.arrows) P(a, true, true);
        T(g.textPos, g.h, g.rot, g.text, 1);
        break;
      }
      case 'solid': for (const l of planPaths(e)) P(l); break;
      case 'fill':
        for (const l of e.loops) { P(l, true, true); if (e.wipe) paths[paths.length - 1].white = true; }
        break;
    }
  };
  for (const e of ents) if (d.isVisible(e) && e.type !== 'viewport') walk(e, M, 7, 0);
  return { paths, texts };
}

export function extents(d: Drawing): Box {
  const L = d.layout(d.space);
  if (L) return { x1: 0, y1: 0, x2: L.pw, y2: L.ph };
  const b = emptyBox();
  for (const e of d.ents) {
    if (!d.isVisible(e)) continue;
    const eb = entBox(d, e);
    if (boxValid(eb)) { boxAdd(b, { x: eb.x1, y: eb.y1 }); boxAdd(b, { x: eb.x2, y: eb.y2 }); }
  }
  return boxValid(b) ? b : { x1: 0, y1: 0, x2: 420, y2: 297 };
}

function rgb(aci: number, mono: boolean, style?: PlotStyle): [number, number, number] {
  if (style === 'mono' || (mono && style !== 'color' && style !== 'gray') || aci === 7 || aci === 255) return [0, 0, 0];
  const css = aciToCss(aci);
  const n = parseInt(css.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  // darken very light colors (yellow, cyan) for white paper
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (lum > 180) { const f = 180 / lum; r *= f; g *= f; b *= f; }
  if (style === 'gray') { const v = Math.round(Math.min(0.299 * r + 0.587 * g + 0.114 * b, 150)); return [v, v, v]; }
  return [Math.round(r), Math.round(g), Math.round(b)];
}

let fontData: string | null = null;
async function loadFont(fontUrl: string): Promise<string> {
  if (fontData) return fontData;
  const buf = new Uint8Array(await (await fetch(fontUrl)).arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  fontData = btoa(s);
  return fontData;
}

/** Paper size and effective scale (mm per drawing unit). */
export function plotLayout(o: PlotOptions) {
  const [a, b] = PAPERS[o.paper] ?? PAPERS.A3;
  const pw = o.size ? o.size[0] : o.landscape ? Math.max(a, b) : Math.min(a, b);
  const ph = o.size ? o.size[1] : o.landscape ? Math.min(a, b) : Math.max(a, b);
  const aw = Math.max(o.area.x2 - o.area.x1, 1e-9), ah = Math.max(o.area.y2 - o.area.y1, 1e-9);
  const s = o.scale === 'fit' ? Math.min((pw - 2 * o.margin) / aw, (ph - 2 * o.margin) / ah) : 1 / o.scale;
  const ox = o.center ? (pw - aw * s) / 2 : o.margin + (o.offset?.[0] ?? 0);
  const oy = o.center ? (ph - ah * s) / 2 : o.margin + (o.offset?.[1] ?? 0);
  return { pw, ph, s, ox, oy };
}

/** One sheet of a plot job: a drawing (in the given space) and how to put it on paper. */
export interface PlotPage { d: Drawing; space?: string | null; o: PlotOptions }

/** Plot one sheet (compat wrapper). */
export async function plotPdf(d: Drawing, o: PlotOptions, fontUrl: string): Promise<Uint8Array> {
  return plotPages([{ d, o }], fontUrl);
}

/** Plot several sheets into one PDF (one page each; pages may have different paper sizes). */
export async function plotPages(pages: PlotPage[], fontUrl: string): Promise<Uint8Array> {
  let doc: jsPDF | null = null;
  let fontReady = false;
  const flatCache = new Map<string, ReturnType<typeof flatten>>();
  const keyOf = (pg: PlotPage) => `${pages.findIndex(x => x.d === pg.d)}|${pg.space ?? ''}`;
  for (const pg of pages) {
    const o = pg.o;
    const { pw, ph, s, ox, oy } = plotLayout(o);
    const orient = pw > ph ? 'landscape' : 'portrait';
    if (!doc) doc = new jsPDF({ orientation: orient, unit: 'mm', format: [pw, ph], compress: true });
    else doc.addPage([pw, ph], orient);
    const key = keyOf(pg);
    let flat = flatCache.get(key);
    if (!flat) {
      const d = pg.d, prev = d.space;
      if (pg.space !== undefined) d.setSpace(pg.space);
      try { flat = flatten(d); } finally { if (pg.space !== undefined) d.setSpace(prev); }
      flatCache.set(key, flat);
    }
    const { paths, texts } = flat;
    // only what lies in the plot area is printed (window / frame plots)
    const pad = Math.max(o.area.x2 - o.area.x1, o.area.y2 - o.area.y1) * 1e-6;
    const clip = { x1: o.area.x1 - pad, y1: o.area.y1 - pad, x2: o.area.x2 + pad, y2: o.area.y2 + pad };
    const X = (p: Pt) => ox + (p.x - o.area.x1) * s;
    const Y = (p: Pt) => ph - (oy + (p.y - o.area.y1) * s);
    doc.setLineCap('round');
    doc.setLineJoin('round');
    doc.setLineWidth(o.lineWidth);
    const inside = (p: Pt) => p.x >= clip.x1 && p.x <= clip.x2 && p.y >= clip.y1 && p.y <= clip.y2;
    for (const path of paths) {
      if (path.pts.length < 2) continue;
      let pieces: { pts: Pt[]; closed: boolean }[];
      if (path.pts.every(inside)) pieces = [{ pts: path.pts, closed: path.closed }];
      else if (path.fill) { const poly = clipPoly(path.pts, clip); pieces = poly.length >= 3 ? [{ pts: poly, closed: true }] : []; }
      else pieces = clipPolyline(path.closed ? [...path.pts, path.pts[0]] : path.pts, clip).map(pts => ({ pts, closed: false }));
      if (!pieces.length) continue;
      const [r, g, b] = rgb(path.color, o.mono, o.style);
      doc.setDrawColor(r, g, b);
      doc.setFillColor(r, g, b);
      if (path.white) doc.setFillColor(255, 255, 255);
      if (path.dash) doc.setLineDashPattern(path.dash.map(v => Math.max(v * s, 0.1)), 0);
      else doc.setLineDashPattern([], 0);
      for (const pc of pieces) {
        if (pc.pts.length < 2) continue;
        const start = pc.pts[0];
        const segs: [number, number][] = [];
        for (let i = 1; i < pc.pts.length; i++) segs.push([X(pc.pts[i]) - X(pc.pts[i - 1]), Y(pc.pts[i]) - Y(pc.pts[i - 1])]);
        doc.lines(segs, X(start), Y(start), [1, 1], path.fill ? 'F' : 'S', pc.closed);
      }
    }
    const shown = texts.filter(t => inside(t.p));
    if (shown.length) {
      if (!fontReady) {
        doc.addFileToVFS('NanumGothic.ttf', await loadFont(fontUrl));
        doc.addFont('NanumGothic.ttf', 'NanumGothic', 'normal');
        fontReady = true;
      }
      doc.setFont('NanumGothic', 'normal');
      for (const t of shown) {
        const hmm = t.h * s;
        if (hmm < 0.3) continue;
        const [r, g, b] = rgb(t.color, o.mono, o.style);
        doc.setTextColor(r, g, b);
        // cap height of NanumGothic ~ 0.72 em
        doc.setFontSize((hmm / 0.72) / 0.352778);
        const deg = (t.rot * 180) / Math.PI;
        const wf = t.wf ?? 1;
        const w = doc.getTextWidth(t.text) * wf;
        const shift = t.align === 1 ? -w / 2 : t.align === 2 ? -w : 0;
        const x = X(t.p) + shift * Math.cos(t.rot), y = Y(t.p) - shift * Math.sin(t.rot);
        doc.text(t.text, x, y, { angle: deg, baseline: 'alphabetic', ...(wf !== 1 ? { horizontalScale: wf } : {}) });
      }
    }
  }
  if (!doc) throw new Error('출력할 장이 없습니다.');
  return new Uint8Array(doc.output('arraybuffer'));
}

// ---------------- frames (도곽) for window / batch plots ----------------
export interface Frame { box: Box; paper: string; landscape: boolean; scale: number }
const STD_SCALES = [1, 2, 2.5, 5, 10, 20, 25, 30, 40, 50, 60, 75, 100, 150, 200, 250, 300, 400, 500, 1000];
/** Paper whose proportions match a box (ISO A series or Letter), with the drawing scale that makes the box fill it. */
export function paperForBox(b: Box): { paper: string; landscape: boolean; scale: number } | null {
  const w = b.x2 - b.x1, h = b.y2 - b.y1;
  if (w <= 0 || h <= 0) return null;
  const landscape = w >= h;
  const r = Math.max(w, h) / Math.min(w, h);
  let best: { paper: string; scale: number; err: number } | null = null;
  for (const [name, [a, c]] of Object.entries(PAPERS)) {
    const pr = Math.max(a, c) / Math.min(a, c);
    if (Math.abs(r - pr) / pr > 0.06) continue;
    const k = Math.max(w, h) / Math.max(a, c); // drawing units per paper mm
    const std = STD_SCALES.reduce((x, y) => (Math.abs(Math.log(y / k)) < Math.abs(Math.log(x / k)) ? y : x));
    const err = Math.abs(Math.log(std / k));
    if (!best || err < best.err) best = { paper: name, scale: std, err };
  }
  return best && best.err < 0.12 ? { paper: best.paper, landscape, scale: best.scale } : null;
}

/** Find drawing frames (도곽): paper-proportioned rectangles and title-block inserts, outermost only, in reading order. */
export function findFrames(d: Drawing): Frame[] {
  const cands: Box[] = [];
  const ext = extents(d);
  const minSize = Math.max(ext.x2 - ext.x1, ext.y2 - ext.y1) * 0.05;
  for (const e of d.ents) {
    if (!d.isVisible(e)) continue;
    let b: Box | null = null;
    if (e.type === 'poly' && e.closed && e.pts.length === 4 && e.bulges.every(v => !v)) {
      const xs = e.pts.map(p => p.x), ys = e.pts.map(p => p.y);
      const axis = e.pts.every((p, i) => { const q = e.pts[(i + 1) % 4]; return Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.y - q.y) < 1e-6; });
      if (axis) b = { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
    } else if (e.type === 'insert' && /TITLE|FRAME|BORDER|도곽|표제|EZ_TB/i.test(e.name)) {
      const eb = entBox(d, e); if (boxValid(eb)) b = eb;
    }
    if (!b || Math.max(b.x2 - b.x1, b.y2 - b.y1) < minSize) continue;
    if (!paperForBox(b)) continue;
    cands.push(b);
  }
  // DRAWFRAME groups: the outer rectangle of a group is already a closed poly; keep outermost boxes only
  const contains = (a: Box, b: Box) => a !== b && a.x1 <= b.x1 + 1e-6 && a.y1 <= b.y1 + 1e-6 && a.x2 >= b.x2 - 1e-6 && a.y2 >= b.y2 - 1e-6;
  const outer = cands.filter((b, i) => !cands.some((a, j) => j !== i && contains(a, b) && !(contains(b, a))) && cands.findIndex(c => c.x1 === b.x1 && c.y1 === b.y1 && c.x2 === b.x2 && c.y2 === b.y2) === i);
  // reading order: rows top to bottom, then left to right
  const rowTol = Math.max(...outer.map(b => b.y2 - b.y1), 1) * 0.5;
  outer.sort((a, b) => (Math.abs(a.y2 - b.y2) > rowTol ? b.y2 - a.y2 : a.x1 - b.x1));
  return outer.map(box => ({ box, ...paperForBox(box)! }));
}
