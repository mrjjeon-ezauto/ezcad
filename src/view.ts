// Canvas viewport: world <-> screen mapping and rendering.
import { SNAP_LABELS } from './snap';
import { ltPattern, fontCss, type TextStyle } from './styles';
import { insertAttrTexts } from './electrical';
import { buildWorldCache, drawWorldCache, updateWorldCache, countWorldTiles, type WorldCache } from './worldcache';
import type { Drawing, Entity, Pt } from './model';
import { aciToCss } from './aci';
import { planPaths, bounds } from './mesh';
import {
  arcPoints, ellipsePoints, polySegs, insertMatrix, apply, matMul, IDENT, type Mat, matScaleFactor, matAngle,
  matDet, dimGeometry, vpCorners, vpMatrix, entBoxCached, emptyBox, boxAdd, boxValid, type Box, TAU, textWidth,
} from './geom';

export interface Overlay {
  /** Temporary geometry drawn during a command (rubber band). */
  preview: Entity[];
  selection: Set<number>;
  hover: number | null;
  /** The hovered entity itself and the drawing revision it was picked at (saves a search of the whole drawing). */
  hoverEnt?: Entity | null;
  hoverRev?: number;
  snap: { p: Pt; kind: string } | null;
  window: { a: Pt; b: Pt } | null;
  cursor: Pt | null;
  ortho: boolean;
  /** Pick box only (no crosshair) while selecting. */
  picking: boolean;
  /** Layout viewport being panned/zoomed (double-click inside a viewport). */
  activeVp?: number | null;
  /** Polar / object-snap tracking guide lines and their tooltip. */
  guides?: { a: Pt; b: Pt }[];
  tip?: string | null;
  /** Points acquired for object snap tracking. */
  tracked?: Pt[];
}

export class View {
  scale = 4; // pixels per drawing unit
  ox = 0; // screen x of world origin
  oy = 0;
  grid = true;
  gridSpacing = 10;
  bg = '#212830';
  /** WIPEOUT frames visible (WIPEOUT F). */
  showWipeFrame = true;
  /** Display options (OPTIONS): crosshair size in % of the view, colours, pick box and grip sizes in px. */
  crossPct = 5;
  crossColor = '#ffffff';
  pickbox = 4.5;
  gripSize = 4;
  gripColor = '#3c78ff';
  selColor = '#4da3ff';
  markerColor = '#2dff6a';
  markerSize = 7;
  hoverHighlight = true;
  private ctx: CanvasRenderingContext2D;
  private screenCtx: CanvasRenderingContext2D;
  dpr = 1;
  /** Cached picture of the drawing (everything except cursor, selection, hover and other overlays). */
  private scene: HTMLCanvasElement | null = null;
  private sceneD: Drawing | null = null;
  private sceneKey = '';
  private sceneView = { ox: 0, oy: 0, scale: 1 };
  /** World-coordinate display list of the drawing (rebuilt when the drawing changes). */
  /** Display list used for the last picture (diagnostics). */
  wc: WorldCache | null = null;
  private wcs = new WeakMap<Drawing, WorldCache>();
  /** How long the last full picture took (ms): fast drawings rebuild at once while panning. */
  private buildMs = 0;
  private rebuildTimer = 0;
  private last: { d: Drawing; ov: Overlay } | null = null;
  /** Number of entities drawn in the last full picture (for diagnostics). */
  drawnCount = 0;

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = this.screenCtx = canvas.getContext('2d')!;
  }

  get w() { return this.canvas.clientWidth; }
  get h() { return this.canvas.clientHeight; }

  /**
   * Match the canvas pixels to its size on screen. The pixels are always set again, even at the same size:
   * that gives the screen a fresh surface (the Mac web view can otherwise keep showing stale pixels after a
   * dialog or a layout change). The cached picture is only thrown away when the size really changed,
   * so this is cheap to call often.
   */
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(this.w * dpr), H = Math.round(this.h * dpr);
    if (W !== this.canvas.width || H !== this.canvas.height || dpr !== this.dpr) this.sceneKey = '';
    this.dpr = dpr;
    this.canvas.width = W;
    this.canvas.height = H;
  }

  /** Forget the cached picture (next render draws everything again). */
  invalidate() { this.sceneKey = ''; }

  toScreen(p: Pt): Pt { return { x: this.ox + p.x * this.scale, y: this.oy - p.y * this.scale }; }
  toWorld(sx: number, sy: number): Pt { return { x: (sx - this.ox) / this.scale, y: (this.oy - sy) / this.scale }; }

  zoomAt(sx: number, sy: number, f: number) {
    const w = this.toWorld(sx, sy);
    this.scale = Math.min(1e7, Math.max(1e-7, this.scale * f));
    this.ox = sx - w.x * this.scale;
    this.oy = sy + w.y * this.scale;
  }

  zoomBox(b: Box, margin = 0.08) {
    if (!boxValid(b)) return;
    const bw = Math.max(b.x2 - b.x1, 1e-6), bh = Math.max(b.y2 - b.y1, 1e-6);
    this.scale = Math.min(this.w / bw, this.h / bh) * (1 - 2 * margin);
    const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
    this.ox = this.w / 2 - cx * this.scale;
    this.oy = this.h / 2 + cy * this.scale;
  }

  zoomExtents(d: Drawing) {
    const L = d.layout(d.space);
    if (L) { this.zoomBox({ x1: -L.pw * 0.03, y1: -L.ph * 0.03, x2: L.pw * 1.03, y2: L.ph * 1.03 }); return; }
    const b = emptyBox();
    for (const e of d.ents) {
      if (!d.isVisible(e)) continue;
      const eb = entBoxCached(d, e);
      if (boxValid(eb)) { boxAdd(b, { x: eb.x1, y: eb.y1 }); boxAdd(b, { x: eb.x2, y: eb.y2 }); }
    }
    if (!boxValid(b)) { this.zoomBox({ x1: 0, y1: 0, x2: 420, y2: 297 }); return; }
    this.zoomBox(b);
  }

  /** World size of n screen pixels. */
  px(n: number) { return n / this.scale; }

  render(d: Drawing, ov: Overlay) {
    this.last = { d, ov };
    const c = this.ctx = this.screenCtx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.setLineDash([]); c.globalAlpha = 1; c.lineWidth = 1;
    const key = [d.rev, this.w, this.h, this.dpr, this.bg, this.grid, this.gridSpacing, this.showWipeFrame, d.space, ov.activeVp ?? '', d.ltscale].join('|');
    const sameData = this.scene && this.sceneD === d && this.sceneKey === key;
    const sv = this.sceneView;
    const sameView = sv.ox === this.ox && sv.oy === this.oy && sv.scale === this.scale;
    if (sameData && !sameView && this.expectedBuildMs(d) > 30) {
      // pan/zoom of a heavy drawing: move the old picture now, redraw it properly once the motion stops
      const k = this.scale / sv.scale;
      c.fillStyle = this.bg;
      c.fillRect(0, 0, this.w, this.h);
      c.drawImage(this.scene!, this.ox - sv.ox * k, this.oy - sv.oy * k, this.w * k, this.h * k);
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = window.setTimeout(() => {
        if (!this.last) return;
        this.sceneKey = '';
        this.render(this.last.d, this.last.ov);
      }, 90);
    } else {
      const tb = performance.now();
      const full = !sameData || !sameView ? this.buildScene(d, ov, key) : false;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.drawImage(this.scene!, 0, 0); // the canvas may do the actual drawing only now: count it in
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      if (full) {
        this.buildMs = performance.now() - tb;
        this.msPerTile = this.wc && !d.space && this.drawnCount > 0 ? this.buildMs / this.drawnCount : 0;
      }
    }
    this.drawAxes();

    // selection and hover highlight are drawn over the cached picture
    const hovE = this.hoverHighlight && ov.hover != null && ov.hoverEnt?.id === ov.hover && ov.hoverRev === d.rev ? ov.hoverEnt : null;
    if (!ov.selection.size && hovE) { if (d.isVisible(hovE)) this.drawEnt(d, hovE, IDENT, 7, 'hover'); }
    else if (ov.selection.size || (this.hoverHighlight && ov.hover != null)) {
      let n = 0;
      for (const e of d.ents) {
        const sel = ov.selection.has(e.id), hov = this.hoverHighlight && ov.hover === e.id;
        if (!sel && !hov) continue;
        if (!d.isVisible(e)) continue;
        if (sel && !hov && ++n > 4000) continue;
        this.drawEnt(d, e, IDENT, 7, sel ? 'sel' : 'hover');
      }
    }
    for (const e of ov.preview) this.drawEnt(d, e, IDENT, 7, 'preview');
    if (ov.selection.size) this.drawGrips(d, ov.selection);

    if (ov.window) {
      const a = this.toScreen(ov.window.a), b = this.toScreen(ov.window.b);
      const crossing = b.x < a.x;
      c.save();
      c.fillStyle = crossing ? 'rgba(60,200,90,0.15)' : 'rgba(60,120,255,0.15)';
      c.strokeStyle = crossing ? '#5cdc7a' : '#6ea0ff';
      c.setLineDash(crossing ? [6, 4] : []);
      c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      c.restore();
    }
    if (ov.tracked?.length || ov.guides?.length) this.drawGuides(ov);
    if (ov.snap) this.drawSnap(ov.snap);
    if (ov.cursor) this.drawCursor(ov.cursor, ov.picking);
    this.onRender?.();
  }
  /** Called after every frame (e.g. to keep the in-place text editor on its text while zooming). */
  onRender: (() => void) | null = null;

  /** Time of the last full picture per display-list tile drawn (to guess the cost of another view). */
  private msPerTile = 0;
  /**
   * How long a full picture of the current view would take. The last build alone misleads: after a picture of a
   * small zoomed-in area, a pan at full extents of a huge drawing would redraw everything on every mouse move.
   */
  private expectedBuildMs(d: Drawing): number {
    const wc = this.wcs.get(d);
    if (!wc || !this.msPerTile || d.space) return this.buildMs;
    const lo = this.toWorld(0, this.h), hi = this.toWorld(this.w, 0);
    return this.msPerTile * countWorldTiles(wc, lo, hi, this.scale);
  }

  /** Draw the drawing itself (background, grid/paper, entities) into the cached picture. */
  /** Returns true when the whole picture was drawn (false: only the part that changed). */
  private buildScene(d: Drawing, ov: Overlay, key: string): boolean {
    if (!this.scene) this.scene = document.createElement('canvas');
    const W = Math.max(1, Math.round(this.w * this.dpr)), H = Math.max(1, Math.round(this.h * this.dpr));
    const resized = this.scene.width !== W || this.scene.height !== H;
    if (resized) { this.scene.width = W; this.scene.height = H; }
    const c = this.ctx = this.scene.getContext('2d')!;
    const L = d.layout(d.space);
    // display list first: after a tracked edit it tells which part of the picture changed
    let wc: WorldCache | null = null, dirty: Box | null = null;
    if (!L) {
      // one display list per open drawing; after a tracked edit only the changed tiles are redone
      const old = this.wcs.get(d);
      if (old && old.epoch === d.epoch && updateWorldCache(old, d.changedForDisplay(), d.removedCache)) { wc = old; dirty = old.lastDirty; }
      else { wc = buildWorldCache(d); if (wc) this.wcs.set(d, wc); else this.wcs.delete(d); }
      d.displayCaughtUp();
      this.wc = wc;
    }
    // same view, same settings, only some entities changed: repaint just that part of the picture
    const sv = this.sceneView;
    const restKey = key.slice(key.indexOf('|'));
    let clip: { x: number; y: number; w: number; h: number } | null = null;
    if (wc && dirty && !resized && this.sceneD === d && this.sceneKey && this.sceneKey.slice(this.sceneKey.indexOf('|')) === restKey
      && sv.ox === this.ox && sv.oy === this.oy && sv.scale === this.scale) {
      if (!(dirty.x1 <= dirty.x2)) clip = { x: 0, y: 0, w: 0, h: 0 }; // nothing visible changed
      else {
        const a = this.toScreen({ x: dirty.x1, y: dirty.y2 }), b = this.toScreen({ x: dirty.x2, y: dirty.y1 });
        const x = Math.max(0, Math.floor(a.x - 4)), y = Math.max(0, Math.floor(a.y - 4));
        const x2 = Math.min(this.w, Math.ceil(b.x + 4)), y2 = Math.min(this.h, Math.ceil(b.y + 4));
        if ((x2 - x) * (y2 - y) < this.w * this.h * 0.5) clip = { x, y, w: Math.max(0, x2 - x), h: Math.max(0, y2 - y) };
      }
    }
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.globalAlpha = 1;
    let lo = this.toWorld(0, this.h), hi = this.toWorld(this.w, 0);
    if (clip) {
      if (!clip.w || !clip.h) { this.sceneKey = key; return false; }
      c.save();
      c.beginPath(); c.rect(clip.x, clip.y, clip.w, clip.h); c.clip();
      // look further out than the clip: texts can be drawn a little outside their tiles' boxes
      const m = 40;
      lo = this.toWorld(clip.x - m, clip.y + clip.h + m); hi = this.toWorld(clip.x + clip.w + m, clip.y - m);
    }
    c.fillStyle = this.bg;
    if (clip) c.fillRect(clip.x, clip.y, clip.w, clip.h); else c.fillRect(0, 0, this.w, this.h);
    if (L) this.drawPaper(d, L.pw, L.ph, ov);
    else if (this.grid) this.drawGrid();
    if (!L && wc) {
      const n = drawWorldCache(wc, {
        ctx: c, dpr: this.dpr, scale: this.scale, ox: this.ox, oy: this.oy,
        drawItem: it => this.drawEnt(d, it.e, it.m, it.pc, null, 0, it.lt), images: true,
      }, lo, hi);
      if (!clip) this.drawnCount = n;
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    } else this.drawnCount = this.drawVisible(d, d.ents, IDENT, lo, hi);
    if (clip) c.restore();
    this.ctx = this.screenCtx;
    this.sceneD = d;
    this.sceneKey = key;
    this.sceneView = { ox: this.ox, oy: this.oy, scale: this.scale };
    // a partial repaint says nothing about how long the whole picture takes (pan/zoom decide on that)
    return !clip;
  }

  /**
   * Draw the entities that can be seen in the world window lo..hi: the rest are skipped,
   * and entities smaller than a pixel become a dot.
   */
  private drawVisible(d: Drawing, ents: Entity[], m: Mat, lo: Pt, hi: Pt): number {
    const c = this.ctx;
    const k = this.scale * matScaleFactor(m);
    const pad = 4 / k;
    let n = 0;
    this.batch = new Map();
    for (const e of ents) {
      if (!d.isVisible(e)) continue;
      if (e.type !== 'insert' || !e.attrs) {
        const b = entBoxCached(d, e);
        if (b.x1 > b.x2) { this.drawEnt(d, e, m, 7, null); n++; continue; }
        const tw = e.type === 'text' ? b.x2 - b.x1 + b.y2 - b.y1 : 0;
        if (b.x1 - tw > hi.x + pad || b.x2 + tw < lo.x - pad || b.y1 - tw > hi.y + pad || b.y2 + tw < lo.y - pad) continue;
        if (e.type !== 'point' && e.type !== 'fill' && (b.x2 - b.x1) * k < 0.6 && (b.y2 - b.y1) * k < 0.6) {
          const s = this.toScreen(apply(m, { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 }));
          c.fillStyle = aciToCss(d.colorOf(e, 7));
          c.fillRect(s.x - 0.5, s.y - 0.5, 1, 1);
          n++;
          continue;
        }
      }
      this.drawEnt(d, e, m, 7, null);
      n++;
    }
    this.flushBatch();
    this.batch = null;
    return n;
  }

  /** Paper sheet plus the model seen through each viewport (paper space). */
  private drawPaper(d: Drawing, pw: number, ph: number, ov: Overlay) {
    const c = this.ctx;
    c.fillStyle = '#0d1014';
    c.fillRect(0, 0, this.w, this.h);
    const a = this.toScreen({ x: 0, y: ph }), b = this.toScreen({ x: pw, y: 0 });
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.fillRect(a.x + 5, a.y + 5, b.x - a.x, b.y - a.y);
    c.fillStyle = this.bg;
    c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    c.strokeStyle = '#59636e'; c.lineWidth = 1; c.setLineDash([]);
    c.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y);
    for (const vp of d.ents) {
      if (vp.type !== 'viewport' || !d.isVisible(vp)) continue;
      const q = vpCorners(vp).map(p => this.toScreen(p));
      const x1 = Math.min(...q.map(p => p.x)), x2 = Math.max(...q.map(p => p.x)), y1 = Math.min(...q.map(p => p.y)), y2 = Math.max(...q.map(p => p.y));
      if (x2 < 0 || y2 < 0 || x1 > this.w || y1 > this.h) continue;
      c.save();
      c.beginPath(); c.rect(x1, y1, x2 - x1, y2 - y1); c.clip();
      const m = vpMatrix(vp);
      this.paperLt = true;
      // world window of the model seen through this viewport
      const inv = (sx: number, sy: number) => { const w = this.toWorld(sx, sy); return { x: (w.x - vp.c.x) / vp.scale + vp.vc.x, y: (w.y - vp.c.y) / vp.scale + vp.vc.y }; };
      const qa = inv(Math.max(0, x1), Math.min(this.h, y2)), qb = inv(Math.min(this.w, x2), Math.max(0, y1));
      this.drawVisible(d, d.modelEnts, m, { x: Math.min(qa.x, qb.x), y: Math.min(qa.y, qb.y) }, { x: Math.max(qa.x, qb.x), y: Math.max(qa.y, qb.y) });
      this.paperLt = false;
      c.restore();
      if (ov.activeVp === vp.id) {
        c.save(); c.strokeStyle = '#ffd24d'; c.lineWidth = 3; c.setLineDash([]); c.strokeRect(x1, y1, x2 - x1, y2 - y1); c.restore();
      }
    }
  }
  /** Inside a layout viewport linetype dashes stay paper-sized (PSLTSCALE = 1). */
  private paperLt = false;

  private drawGrid() {
    const c = this.ctx;
    let sp = this.gridSpacing;
    while (sp * this.scale < 12) sp *= 5;
    while (sp * this.scale > 120) sp /= 5;
    const w0 = this.toWorld(0, this.h), w1 = this.toWorld(this.w, 0);
    c.lineWidth = 1;
    const major = sp * 5;
    for (const [step, col] of [[sp, '#2a323c'], [major, '#333d49']] as [number, string][]) {
      c.strokeStyle = col;
      c.beginPath();
      for (let x = Math.floor(w0.x / step) * step; x <= w1.x; x += step) {
        const s = Math.round(this.toScreen({ x, y: 0 }).x) + 0.5;
        c.moveTo(s, 0); c.lineTo(s, this.h);
      }
      for (let y = Math.floor(w0.y / step) * step; y <= w1.y; y += step) {
        const s = Math.round(this.toScreen({ x: 0, y }).y) + 0.5;
        c.moveTo(0, s); c.lineTo(this.w, s);
      }
      c.stroke();
    }
  }

  private drawAxes() {
    // UCS icon at lower-left
    const c = this.ctx, x = 24, y = this.h - 24;
    c.save();
    c.lineWidth = 2;
    c.strokeStyle = '#e05050'; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 36, y); c.stroke();
    c.strokeStyle = '#50c050'; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - 36); c.stroke();
    c.fillStyle = '#9aa5b1'; c.font = '11px sans-serif';
    c.fillText('X', x + 40, y + 4); c.fillText('Y', x - 3, y - 40);
    c.restore();
  }

  private style(color: string, mode: string | null) {
    const c = this.ctx;
    c.setLineDash([]);
    c.lineWidth = 1;
    if (mode === 'sel') { c.strokeStyle = this.selColor; c.fillStyle = this.selColor; c.setLineDash([6, 3]); c.lineWidth = 1.5; }
    else if (mode === 'hover') { c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 2.5; }
    else if (mode === 'preview') { c.strokeStyle = '#ffd24d'; c.fillStyle = '#ffd24d'; c.setLineDash([4, 3]); }
    else { c.strokeStyle = color; c.fillStyle = color; }
  }

  private path(pts: Pt[], m: Mat, close = false) {
    const c = this.ctx;
    c.beginPath();
    pts.forEach((p, i) => {
      const s = this.toScreen(apply(m, p));
      if (i) c.lineTo(s.x, s.y); else c.moveTo(s.x, s.y);
    });
    if (close) c.closePath();
  }

  drawEnt(d: Drawing, e: Entity, m: Mat, parentColor: number, mode: string | null, depth = 0, parentLt = 'CONTINUOUS') {
    const c = this.ctx;
    const aci = d.colorOf(e, parentColor);
    const ltName = d.ltOf(e, parentLt);
    if (this.batch && !mode) {
      // plain strokes are collected per colour + dash pattern and stroked together (much faster for big drawings)
      const sp = this.strokePts(e, m);
      if (sp) {
        const dash = this.dashFor(ltName, this.paperLt ? d.ltscale : d.ltscale * matScaleFactor(m));
        const key = aciToCss(aci) + '|' + (dash ? dash.join(',') : '');
        let b = this.batch.get(key);
        if (!b) { b = { path: new Path2D(), dash, n: 0 }; this.batch.set(key, b); }
        sp.pts.forEach((p, i) => { const s = this.toScreen(apply(m, p)); if (i) b!.path.lineTo(s.x, s.y); else b!.path.moveTo(s.x, s.y); });
        if (sp.close) b.path.closePath();
        // very long paths stroke slowly: hand them over in pieces
        if ((b.n += sp.pts.length) > 512) { this.strokeBatch(key, b); this.batch.delete(key); }
        return;
      }
      if (e.type === 'fill') this.flushBatch(); // fills and wipeouts cover what was drawn before them
    }
    this.style(aciToCss(aci), mode);
    if (!mode || mode === 'hover') this.lineDash(ltName, this.paperLt ? d.ltscale : d.ltscale * matScaleFactor(m));
    switch (e.type) {
      case 'line': this.path([e.p1, e.p2], m); c.stroke(); break;
      case 'circle': this.path(arcPoints(e.c, e.r, 0, TAU, this.circleSegs(e.r * matScaleFactor(m))), m, true); c.stroke(); break;
      case 'arc': this.path(arcPoints(e.c, e.r, e.a1, e.a2), m); c.stroke(); break;
      case 'poly': {
        const pts: Pt[] = [];
        for (const s of polySegs(e.pts, e.bulges, e.closed)) {
          let p = s.kind === 'l' ? [s.p1, s.p2] : arcPoints(s.c, s.r, s.a1, s.a2);
          if (s.kind === 'a' && Math.hypot(p[0].x - s.p1.x, p[0].y - s.p1.y) > Math.hypot(p[0].x - s.p2.x, p[0].y - s.p2.y)) p = p.reverse();
          pts.push(...(pts.length ? p.slice(1) : p));
        }
        if (pts.length) { this.path(pts, m); c.stroke(); }
        break;
      }
      case 'ellipse': this.path(ellipsePoints(e.c, e.major, e.ratio, e.t1, e.t2), m); c.stroke(); break;
      case 'point': {
        const s = this.toScreen(apply(m, e.p));
        c.fillRect(s.x - 1.5, s.y - 1.5, 3, 3);
        break;
      }
      case 'text': this.drawText(e.p, e.h, e.rot, e.text, e.align, m, d.textStyle(e.style), e.wf); break;
      case 'insert': {
        const b = d.blocks.get(e.name);
        if (!b || depth > 8) break;
        const mm = matMul(m, insertMatrix(e, b.base));
        for (const be of b.ents) this.drawEnt(d, be, mm, aci, mode, depth + 1, ltName);
        c.setLineDash([]);
        if (e.attrs) for (const t of insertAttrTexts(d, e)) this.drawText(t.p, t.h, t.rot ?? 0, t.text, t.align, m, t.style ? d.textStyle(t.style) : undefined);
        break;
      }
      case 'dim': {
        const g = dimGeometry(e, d.dimStyle(e.style));
        c.setLineDash([]);
        for (const l of g.lines) { this.path(l, m); c.stroke(); }
        for (const a of g.arrows) { this.path(a, m, true); c.fill(); }
        this.drawText(g.textPos, g.h, g.rot, g.text, 1, m);
        break;
      }
      case 'solid':
        for (const p of planPaths(e)) { this.path(p, m); c.stroke(); }
        break;
      case 'viewport': {
        c.setLineDash([]);
        this.path(vpCorners(e), m, true); c.stroke();
        break;
      }
      case 'fill': {
        c.beginPath();
        for (const loop of e.loops) {
          loop.forEach((p, i) => { const s = this.toScreen(apply(m, p)); if (i) c.lineTo(s.x, s.y); else c.moveTo(s.x, s.y); });
          c.closePath();
        }
        if (mode) c.stroke();
        else if (e.wipe) { const fs = c.fillStyle; c.fillStyle = this.bg; c.fill('evenodd'); c.fillStyle = fs; if (this.showWipeFrame) c.stroke(); }
        else { c.globalAlpha = 0.85; c.fill('evenodd'); c.globalAlpha = 1; }
        break;
      }
    }
  }

  /** Apply a linetype dash pattern (drawing units scaled by LTSCALE) to the canvas. */
  private lineDash(name: string, k: number) {
    const px = this.dashFor(name, k);
    if (px) this.ctx.setLineDash(px);
  }

  private ltCache = new Map<string, number[]>();
  /** Screen dash pattern for a linetype, or null for a solid line. */
  private dashFor(name: string, k: number): number[] | null {
    let pat = this.ltCache.get(name);
    if (!pat) { pat = ltPattern(name); this.ltCache.set(name, pat); }
    if (!pat.length) return null;
    const px = pat.map(v => Math.max(Math.abs(v) * k * this.scale, v === 0 ? 0.8 : 0));
    const period = px.reduce((a, b) => a + b, 0);
    if (period < 4 || period > 1e5) return null; // too dense or too sparse: draw solid
    return px;
  }

  /** Points of an entity that is drawn as one plain stroke (line, circle, arc, polyline, ellipse). */
  private strokePts(e: Entity, m: Mat): { pts: Pt[]; close: boolean } | null {
    switch (e.type) {
      case 'line': return { pts: [e.p1, e.p2], close: false };
      case 'circle': return { pts: arcPoints(e.c, e.r, 0, TAU, this.circleSegs(e.r * matScaleFactor(m))), close: true };
      case 'arc': return { pts: arcPoints(e.c, e.r, e.a1, e.a2), close: false };
      case 'ellipse': return { pts: ellipsePoints(e.c, e.major, e.ratio, e.t1, e.t2), close: false };
      case 'poly': {
        const pts: Pt[] = [];
        for (const s of polySegs(e.pts, e.bulges, e.closed)) {
          let p = s.kind === 'l' ? [s.p1, s.p2] : arcPoints(s.c, s.r, s.a1, s.a2);
          if (s.kind === 'a' && Math.hypot(p[0].x - s.p1.x, p[0].y - s.p1.y) > Math.hypot(p[0].x - s.p2.x, p[0].y - s.p2.y)) p = p.reverse();
          pts.push(...(pts.length ? p.slice(1) : p));
        }
        return pts.length ? { pts, close: false } : null;
      }
    }
    return null;
  }

  private batch: Map<string, { path: Path2D; dash: number[] | null; n: number }> | null = null;
  private strokeBatch(key: string, b: { path: Path2D; dash: number[] | null }) {
    const c = this.ctx;
    c.lineWidth = 1;
    c.strokeStyle = key.slice(0, key.indexOf('|'));
    c.setLineDash(b.dash ?? []);
    c.stroke(b.path);
  }
  private flushBatch() {
    if (!this.batch) return;
    for (const [key, b] of this.batch) this.strokeBatch(key, b);
    this.ctx.setLineDash([]);
    this.batch.clear();
  }

  private circleSegs(rWorld: number) {
    return Math.min(256, Math.max(24, Math.ceil(rWorld * this.scale / 3)));
  }

  private drawText(p: Pt, h: number, rot: number, text: string, align: 0 | 1 | 2, m: Mat, ts?: TextStyle, wf?: number) {
    const c = this.ctx;
    const sp = this.toScreen(apply(m, p));
    const hs = h * matScaleFactor(m) * this.scale;
    if (hs < 1.5) {
      // too small: draw a bar
      const w = textWidth(text, h) * (wf ?? ts?.width ?? 1) * matScaleFactor(m) * this.scale;
      c.save(); c.translate(sp.x, sp.y); c.rotate(-(rot + matAngle(m)));
      c.globalAlpha = 0.5; c.fillRect(align === 1 ? -w / 2 : align === 2 ? -w : 0, -hs, Math.max(w, 1), Math.max(hs, 1)); c.restore();
      return;
    }
    c.save();
    c.translate(sp.x, sp.y);
    c.rotate(-(rot + matAngle(m)));
    if (matDet(m) < 0) c.scale(1, -1);
    const xw = wf ?? ts?.width ?? 1;
    if (xw !== 1 || ts?.oblique) c.transform(xw || 1, 0, -Math.tan((ts?.oblique || 0) * Math.PI / 180), 1, 0, 0);
    c.font = `${hs * 1.3}px ${fontCss(ts?.font ?? '')}`;
    c.textAlign = align === 1 ? 'center' : align === 2 ? 'right' : 'left';
    c.textBaseline = 'alphabetic';
    c.fillText(text, 0, 0);
    c.restore();
  }

  private drawGrips(d: Drawing, sel: Set<number>) {
    const c = this.ctx;
    c.setLineDash([]);
    c.fillStyle = this.gripColor;
    c.strokeStyle = '#ffffff';
    const g2 = this.gripSize;
    let n = 0;
    for (const e of d.ents) {
      if (!sel.has(e.id)) continue;
      if (++n > 300) break;
      for (const g of gripPoints(e)) {
        const s = this.toScreen(g);
        c.fillRect(s.x - g2, s.y - g2, g2 * 2, g2 * 2);
        c.strokeRect(s.x - g2, s.y - g2, g2 * 2, g2 * 2);
      }
    }
  }

  private drawGuides(ov: Overlay) {
    const c = this.ctx;
    c.save();
    c.strokeStyle = '#2dff6a'; c.lineWidth = 1;
    for (const t of ov.tracked ?? []) {
      const s = this.toScreen(t);
      c.beginPath(); c.moveTo(s.x - 5, s.y); c.lineTo(s.x + 5, s.y); c.moveTo(s.x, s.y - 5); c.lineTo(s.x, s.y + 5); c.stroke();
    }
    c.setLineDash([4, 4]);
    let last: { x: number; y: number } | null = null;
    for (const g of ov.guides ?? []) {
      const a = this.toScreen(g.a), b = this.toScreen(g.b);
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      const ext = Math.max(this.w, this.h) * 2;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x + (dx / l) * ext, b.y + (dy / l) * ext); c.stroke();
      last = b;
    }
    if (!last && ov.tip && ov.cursor) last = this.toScreen(ov.cursor);
    if (ov.tip && last) {
      c.setLineDash([]);
      c.font = '12px sans-serif';
      const w = c.measureText(ov.tip).width + 10;
      c.fillStyle = 'rgba(20,24,28,0.9)'; c.fillRect(last.x + 14, last.y + 14, w, 18);
      c.fillStyle = '#d7f7df'; c.fillText(ov.tip, last.x + 19, last.y + 27);
    }
    c.restore();
  }

  private drawSnap(sn: { p: Pt; kind: string }) {
    const c = this.ctx, s = this.toScreen(sn.p), r = this.markerSize;
    c.save();
    c.strokeStyle = this.markerColor; c.lineWidth = 2; c.setLineDash([]);
    c.beginPath();
    switch (sn.kind) {
      case 'end': c.rect(s.x - r, s.y - r, 2 * r, 2 * r); break;
      case 'mid': c.moveTo(s.x, s.y - r); c.lineTo(s.x + r, s.y + r); c.lineTo(s.x - r, s.y + r); c.closePath(); break;
      case 'cen': c.arc(s.x, s.y, r, 0, TAU); break;
      case 'quad': c.moveTo(s.x, s.y - r); c.lineTo(s.x + r, s.y); c.lineTo(s.x, s.y + r); c.lineTo(s.x - r, s.y); c.closePath(); break;
      case 'int': c.moveTo(s.x - r, s.y - r); c.lineTo(s.x + r, s.y + r); c.moveTo(s.x + r, s.y - r); c.lineTo(s.x - r, s.y + r); break;
      case 'per': c.moveTo(s.x - r, s.y + r); c.lineTo(s.x + r, s.y + r); c.moveTo(s.x - r, s.y + r); c.lineTo(s.x - r, s.y - r); c.moveTo(s.x - r, s.y); c.lineTo(s.x, s.y); c.lineTo(s.x, s.y + r); break;
      case 'tan': c.arc(s.x, s.y, r * 0.8, 0, TAU); c.moveTo(s.x - r, s.y - r); c.lineTo(s.x + r, s.y - r); break;
      case 'nea': c.moveTo(s.x - r, s.y - r); c.lineTo(s.x + r, s.y - r); c.lineTo(s.x - r, s.y + r); c.lineTo(s.x + r, s.y + r); c.closePath(); break;
      case 'ins': c.rect(s.x - r, s.y - r, r, r); c.rect(s.x, s.y, r, r); break;
      default: c.rect(s.x - r, s.y - r, 2 * r, 2 * r);
    }
    c.stroke();
    c.font = '11px sans-serif'; c.fillStyle = this.markerColor;
    const label: Record<string, string> = SNAP_LABELS;
    c.fillText(label[sn.kind] ?? sn.kind, s.x + 10, s.y + 18);
    c.restore();
  }

  private drawCursor(p: Pt, picking: boolean) {
    const c = this.ctx, s = this.toScreen(p);
    c.save();
    c.strokeStyle = this.crossColor; c.lineWidth = 1; c.setLineDash([]);
    c.beginPath();
    if (!picking) {
      const L = this.crossPct >= 100 ? Math.max(this.w, this.h) * 2 : Math.max(8, (Math.max(this.w, this.h) * this.crossPct) / 200);
      c.moveTo(s.x - L, s.y + 0.5); c.lineTo(s.x + L, s.y + 0.5);
      c.moveTo(s.x + 0.5, s.y - L); c.lineTo(s.x + 0.5, s.y + L);
    }
    c.rect(s.x - this.pickbox, s.y - this.pickbox, this.pickbox * 2, this.pickbox * 2);
    c.stroke();
    c.restore();
  }
}

export function gripPoints(e: Entity): Pt[] {
  switch (e.type) {
    case 'line': return [e.p1, e.p2, { x: (e.p1.x + e.p2.x) / 2, y: (e.p1.y + e.p2.y) / 2 }];
    case 'circle': return [e.c, { x: e.c.x + e.r, y: e.c.y }, { x: e.c.x, y: e.c.y + e.r }, { x: e.c.x - e.r, y: e.c.y }, { x: e.c.x, y: e.c.y - e.r }];
    case 'arc': {
      const am = e.a1 + (((e.a2 - e.a1) % TAU) + TAU) % TAU / 2;
      return [e.c, { x: e.c.x + e.r * Math.cos(e.a1), y: e.c.y + e.r * Math.sin(e.a1) }, { x: e.c.x + e.r * Math.cos(e.a2), y: e.c.y + e.r * Math.sin(e.a2) }, { x: e.c.x + e.r * Math.cos(am), y: e.c.y + e.r * Math.sin(am) }];
    }
    case 'poly': return e.pts;
    case 'text': case 'insert': case 'point': return [e.p];
    case 'ellipse': return [e.c];
    case 'dim': return [e.p1, e.p2, e.dp];
    case 'fill': return e.loops.flat().slice(0, 50);
    case 'viewport': return [...vpCorners(e), e.c];
    case 'solid': { const b = bounds(e.v); return [{ x: (b.min[0] + b.max[0]) / 2, y: (b.min[1] + b.max[1]) / 2 }]; }
  }
}
