// Editor: holds drawing + view, routes mouse/keyboard input to the running command.
import { Drawing, type Entity, type Pt } from './model';
import { View, type Overlay } from './view';
import { entsNear } from './spatial';
import { findSnap, type SnapKind, type SnapHit } from './snap';
import { entDist, entInBox, entBoxCached, angleOf, dist, polar, type Box } from './geom';

export class Cancel extends Error { constructor() { super('cancel'); } }

export type Input =
  | { kind: 'point'; p: Pt }
  | { kind: 'text'; text: string }
  | { kind: 'enter' };

export interface PointReq {
  prompt: string;
  base?: Pt;
  preview?: (p: Pt) => Entity[];
  keywords?: string[];
  allowEnter?: boolean;
  /** pick mode: no snap/ortho, small pickbox. */
  pick?: boolean;
  /** Only typed input is expected (no point picking in the drawing). */
  textOnly?: boolean;
  /** A typed plain number is a value (angle, scale factor, radius…) and comes back as text; without this it is
   *  a distance from the base point toward the cursor. */
  numeric?: boolean;
  /** Free text is typed (Space is part of it, not Enter). */
  freeText?: boolean;
  /** Text shown beside the cursor (current angle, radius…). */
  tip?: (p: Pt) => string;
}

export interface Settings {
  ortho: boolean;
  osnap: boolean;
  snapModes: Set<SnapKind>;
  gridSnap: boolean;
  /** Polar tracking (F10) and its angle increment in degrees. */
  polar: boolean;
  polarInc: number;
  /** Object snap tracking (F11). */
  otrack: boolean;
  /** Object snap aperture in screen px (APERTURE). */
  aperture?: number;
  /** PICKADD: true = each pick adds to the selection; false = a pick replaces it (Shift adds). */
  pickadd?: boolean;
}

export class Editor {
  d = new Drawing();
  view: View;
  settings: Settings = {
    ortho: false,
    osnap: true,
    snapModes: new Set<SnapKind>(['end', 'mid', 'cen', 'quad', 'int', 'per', 'tan', 'ins']),
    gridSnap: false,
    polar: true,
    polarInc: 15,
    otrack: true,
  };
  ov: Overlay = { preview: [], selection: new Set(), hover: null, snap: null, window: null, cursor: null, ortho: false, picking: false };
  fileName: string | null = null;
  dirty = false;

  /** Running command name (null when idle). */
  cmdName: string | null = null;
  private pending: { req: PointReq; resolve: (i: Input) => void; reject: (e: Error) => void } | null = null;
  private lastCursorWorld: Pt = { x: 0, y: 0 };
  private winStart: Pt | null = null;
  /** One-shot object snap override from the right-click menu (cleared after the next point). */
  snapOverride: SnapKind | null = null;
  /** Keywords of the current prompt (for the right-click menu). */
  get keywords(): string[] { return this.pending?.req.keywords ?? []; }
  /** Free text is being typed: Space belongs to the text. */
  get wantsText(): boolean { return !!this.pending?.req.freeText; }
  /** Crossing window that made the current selection (STRETCH started with objects already selected uses it). */
  crossBox: Box | null = null;

  // UI callbacks
  onPrompt: (s: string) => void = () => {};
  onLog: (s: string) => void = () => {};
  onChange: () => void = () => {};
  /** Called before every input request (the 3D view steps aside when a point is needed). */
  onAsk: (req: PointReq) => void = () => {};
  onCursor: (p: Pt) => void = () => {};
  /** Idle click on a grip of the selection: return true when handled (grip editing). */
  onGripClick: (sx: number, sy: number) => boolean = () => false;

  constructor(canvas: HTMLCanvasElement) {
    this.view = new View(canvas);
  }

  /** Redraw after the drawing may have changed. Outside a tracked edit anything may have changed, so every cache
   *  is dropped; inside one only the touched entities are redone. */
  redraw() {
    this.bindSelection();
    if (this.d.inTrackedEdit) this.d.rev++; else this.d.markAll();
    this.redrawView();
  }

  /** Let the drawing see the selection (selected entities count as touched by edits). */
  bindSelection() {
    const d = this.d, sel = this.ov.selection;
    d.selected = () => (sel.size ? d.ents.filter(e => sel.has(e.id)) : []);
  }

  /** Redraw after only the view, cursor or overlay changed (mouse move, pan, zoom): reuses the cached picture. */
  redrawView() {
    this.bindSelection();
    this.ov.ortho = this.settings.ortho;
    this.view.render(this.d, this.ov);
  }

  log(s: string) { this.onLog(s); }

  modified() { this.dirty = true; this.onChange(); }

  // ---------------- input requests used by commands ----------------
  /** Ask for a point (or keyword / text / Enter). Rejects with Cancel on Esc. */
  ask(req: PointReq): Promise<Input> {
    this.onAsk(req);
    let prompt = req.prompt;
    if (req.keywords?.length) prompt += ` [${req.keywords.join('/')}]`;
    this.onPrompt(prompt + ':');
    this.ov.picking = !!req.pick;
    return new Promise((resolve, reject) => {
      this.pending = { req, resolve, reject };
      // the drawing's revision changes with every edit (checkpoint/add/remove), so prompts need no full redraw
      this.updatePreview(true);
    });
  }

  async getPoint(prompt: string, base?: Pt, preview?: (p: Pt) => Entity[], keywords?: string[], opts?: Pick<PointReq, 'numeric' | 'tip'>): Promise<Pt | string | null> {
    const r = await this.ask({ prompt, base, preview, keywords, allowEnter: true, ...opts });
    if (r.kind === 'point') return r.p;
    if (r.kind === 'enter') return null;
    return r.text;
  }

  async getNumber(prompt: string, def?: number, base?: Pt): Promise<number | null> {
    const p = def !== undefined ? `${prompt} <${def}>` : prompt;
    for (;;) {
      const r = await this.ask({ prompt: p, base, allowEnter: true, textOnly: !base });
      if (r.kind === 'enter') return def ?? null;
      if (r.kind === 'point') {
        if (base) return dist(base, r.p);
        this.log(def !== undefined ? `먼저 숫자를 입력하고 Enter 를 누르세요. (그냥 Enter = ${def})` : '먼저 숫자를 입력하고 Enter 를 누르세요.');
        continue;
      }
      const v = parseFloat(r.text);
      if (!isNaN(v)) return v;
      this.log('숫자를 입력하세요.');
    }
  }

  async getString(prompt: string, def?: string, freeText = false): Promise<string | null> {
    const r = await this.ask({ prompt: def !== undefined ? `${prompt} <${def}>` : prompt, allowEnter: true, textOnly: true, freeText });
    if (r.kind === 'text') return r.text;
    if (r.kind === 'enter') return def ?? null;
    return null;
  }

  /** Select objects (uses existing selection if any). Returns ids. */
  async getSelection(prompt = '객체 선택'): Promise<Set<number>> {
    if (this.ov.selection.size) {
      const s = new Set(this.ov.selection);
      this.log(`${s.size}개 선택됨`);
      return s;
    }
    for (;;) {
      const r = await this.ask({ prompt: `${prompt} (${this.ov.selection.size}개, Enter로 완료)`, allowEnter: true, pick: true });
      if (r.kind === 'enter') break;
      if (r.kind === 'text') {
        if (r.text.toUpperCase() === 'ALL') { for (const e of this.d.ents) if (this.d.isEditable(e)) this.ov.selection.add(e.id); continue; }
        break;
      }
      const hit = this.pick(r.p);
      if (hit) { this.selectHit(hit, true); this.redraw(); continue; }
      // start window
      const r2 = await this.ask({ prompt: '반대 구석 지정', pick: true, base: r.p });
      if (r2.kind !== 'point') continue;
      this.selectWindow(r.p, r2.p, true);
    }
    const s = new Set(this.ov.selection);
    return s;
  }

  /** Pick a single entity (for TRIM/OFFSET etc.). */
  async pickEntity(prompt: string, keywords?: string[]): Promise<Entity | string | null> {
    for (;;) {
      const r = await this.ask({ prompt, pick: true, allowEnter: true, keywords });
      if (r.kind === 'enter') return null;
      if (r.kind === 'text') return r.text;
      const e = this.pick(r.p);
      if (e) { this.lastPick = r.p; this.d.touch(e); return e; }
    }
  }
  lastPick: Pt = { x: 0, y: 0 };

  /** Add (or remove) a picked entity; group members (GROUP, TABLE) come along. */
  selectHit(hit: Entity, on: boolean) {
    this.d.touch(hit);
    const ids = hit.grp ? this.groupIds(hit.grp) : [hit.id];
    for (const id of ids) if (on) this.ov.selection.add(id); else this.ov.selection.delete(id);
  }

  /** Members of each group, rebuilt when the drawing changes (window selections pick many members at once). */
  private groupIndex: { rev: number; ents: Entity[]; map: Map<string, number[]> } | null = null;
  private groupIds(grp: string): number[] {
    let gi = this.groupIndex;
    if (!gi || gi.rev !== this.d.rev || gi.ents !== this.d.ents) {
      const map = new Map<string, number[]>();
      for (const e of this.d.ents) if (e.grp) { let a = map.get(e.grp); if (!a) map.set(e.grp, a = []); a.push(e.id); }
      gi = this.groupIndex = { rev: this.d.rev, ents: this.d.ents, map };
    }
    return gi.map.get(grp) ?? [];
  }

  pick(p: Pt): Entity | null {
    const tol = this.view.px(Math.max(3, this.view.pickbox + 1.5));
    let best: Entity | null = null, bd = tol;
    const near = entsNear(this.d, { x1: p.x, y1: p.y, x2: p.x, y2: p.y }, tol);
    for (let i = near.length - 1; i >= 0; i--) {
      const e = near[i];
      if (!this.d.isEditable(e)) continue;
      const b = entBoxCached(this.d, e);
      if (p.x < b.x1 - bd || p.x > b.x2 + bd || p.y < b.y1 - bd || p.y > b.y2 + bd) continue;
      const dd = entDist(this.d, e, p);
      if (dd <= bd) { bd = dd; best = e; }
    }
    return best;
  }

  selectWindow(a: Pt, b: Pt, add = true) {
    const screenA = this.view.toScreen(a), screenB = this.view.toScreen(b);
    const crossing = screenB.x < screenA.x;
    const box: Box = { x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) };
    if (!add) this.ov.selection.clear();
    for (const e of this.d.ents) if (this.d.isEditable(e) && entInBox(this.d, e, box, crossing)) this.selectHit(e, true);
    this.ov.window = null;
    this.crossBox = crossing ? box : null;
    this.redrawView(); // only the selection changed
  }

  // ---------------- cursor resolution ----------------
  /** Points acquired for object snap tracking (hover a snap point briefly). */
  tracked: Pt[] = [];
  private hoverSnap: { p: Pt; t: number } | null = null;
  /** Guide lines from the last cursor resolution (polar / tracking). */
  private lastGuides: { a: Pt; b: Pt }[] = [];
  private lastTip: string | null = null;

  /** Apply grid snap, ortho, osnap, polar and object snap tracking to the raw cursor. */
  resolveCursor(raw: Pt): { p: Pt; snap: SnapHit | null } {
    this.lastGuides = []; this.lastTip = null;
    const req = this.pending?.req;
    if (req?.pick || (!req && !this.cmdName)) return { p: raw, snap: null };
    const base = req?.base;
    if (this.settings.osnap || this.snapOverride) {
      const modes = this.snapOverride ? new Set([this.snapOverride]) : this.settings.snapModes;
      const hit = findSnap(this.d, raw, this.view.px(this.settings.aperture ?? 12), modes, base ?? null);
      if (hit) return { p: hit.p, snap: hit };
    }
    const tr = this.track(raw, base);
    if (tr) return { p: tr, snap: null };
    let p = raw;
    if (this.settings.gridSnap) {
      const g = this.view.gridSpacing;
      p = { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g };
    }
    if (this.settings.ortho && base) {
      if (Math.abs(p.x - base.x) >= Math.abs(p.y - base.y)) p = { x: p.x, y: base.y };
      else p = { x: base.x, y: p.y };
    }
    return { p, snap: null };
  }

  /** Polar tracking from the base point and object snap tracking from acquired points. */
  private track(raw: Pt, base?: Pt): Pt | null {
    const st = this.settings;
    const usePolar = st.polar && !st.ortho;
    if (!usePolar && !(st.otrack && this.tracked.length)) return null;
    const tol = this.view.px(9);
    const inc = Math.max(1, st.polarInc) * Math.PI / 180;
    type Cand = { o: Pt; a: number; off: number; src: 'polar' | 'track' };
    const cands: Cand[] = [];
    const alongAngles = (o: Pt, angles: number[], src: Cand['src']) => {
      const v = { x: raw.x - o.x, y: raw.y - o.y };
      const len = Math.hypot(v.x, v.y);
      if (len < tol * 2) return;
      for (const a of angles) {
        const ux = Math.cos(a), uy = Math.sin(a);
        const along = v.x * ux + v.y * uy;
        if (along <= 0) continue;
        const off = Math.abs(-v.x * uy + v.y * ux);
        if (off < tol) cands.push({ o, a, off, src });
      }
    };
    if (usePolar && base) {
      const n = Math.round((2 * Math.PI) / inc);
      alongAngles(base, Array.from({ length: n }, (_, i) => i * inc), 'polar');
    }
    if (st.otrack) {
      const angs = usePolar ? Array.from({ length: Math.round((2 * Math.PI) / inc) }, (_, i) => i * inc) : [0, Math.PI / 2, Math.PI, 1.5 * Math.PI];
      for (const t of this.tracked) alongAngles(t, angs, 'track');
    }
    if (!cands.length) return null;
    cands.sort((x, y) => x.off - y.off);
    const proj = (c: Cand) => { const ux = Math.cos(c.a), uy = Math.sin(c.a); const along = (raw.x - c.o.x) * ux + (raw.y - c.o.y) * uy; return { x: c.o.x + ux * along, y: c.o.y + uy * along }; };
    const deg = (a: number) => Math.round(((a * 180) / Math.PI + 360) % 360);
    // two non-parallel guides: snap to their intersection
    for (let i = 0; i < cands.length; i++) for (let j = i + 1; j < cands.length; j++) {
      const A = cands[i], B = cands[j];
      if (A.o === B.o) continue;
      const d1 = { x: Math.cos(A.a), y: Math.sin(A.a) }, d2 = { x: Math.cos(B.a), y: Math.sin(B.a) };
      const den = d1.x * d2.y - d1.y * d2.x;
      if (Math.abs(den) < 1e-6) continue;
      const t = ((B.o.x - A.o.x) * d2.y - (B.o.y - A.o.y) * d2.x) / den;
      const p = { x: A.o.x + d1.x * t, y: A.o.y + d1.y * t };
      if (Math.hypot(p.x - raw.x, p.y - raw.y) > tol * 1.5) continue;
      this.lastGuides = [{ a: A.o, b: p }, { a: B.o, b: p }];
      this.lastTip = `교차 추적: ${deg(A.a)}° / ${deg(B.a)}°`;
      return p;
    }
    const c = cands[0];
    const p = proj(c);
    this.lastGuides = [{ a: c.o, b: p }];
    const L = Math.hypot(p.x - c.o.x, p.y - c.o.y);
    this.lastTip = `${c.src === 'polar' ? '극좌표' : '객체 추적'}: ${L.toFixed(2)} < ${deg(c.a)}°`;
    return p;
  }

  private updatePreview(light = false) {
    const req = this.pending?.req;
    this.ov.preview = [];
    if (req?.preview) {
      try { this.ov.preview = req.preview(this.resolveCursor(this.lastCursorWorld).p); } catch { /* ignore */ }
    }
    if (req?.base && !req.pick && !req.preview) {
      // rubber band
      const p = this.resolveCursor(this.lastCursorWorld).p;
      this.ov.preview = [{ type: 'line', id: -1, layer: '0', color: 7, p1: req.base, p2: p }];
    }
    if (req?.tip) {
      try { this.ov.tip = req.tip(this.resolveCursor(this.lastCursorWorld).p); } catch { /* ignore */ }
    }
    if (light) this.redrawView(); else this.redraw();
  }

  // ---------------- raw events from UI ----------------
  mouseMove(sx: number, sy: number) {
    const raw = this.view.toWorld(sx, sy);
    this.lastCursorWorld = raw;
    const { p, snap } = this.resolveCursor(raw);
    this.ov.cursor = raw;
    this.ov.snap = snap;
    this.ov.guides = this.lastGuides; this.ov.tip = this.lastTip;
    // object snap tracking: hovering a snap point for a moment acquires it
    if (snap && this.settings.otrack && this.pending && !this.pending.req.pick) {
      const now = Date.now();
      if (this.hoverSnap && Math.hypot(this.hoverSnap.p.x - snap.p.x, this.hoverSnap.p.y - snap.p.y) < 1e-9) {
        if (now - this.hoverSnap.t > 400 && !this.tracked.some(t => Math.hypot(t.x - snap.p.x, t.y - snap.p.y) < 1e-9)) {
          this.tracked = [...this.tracked.slice(-4), snap.p];
        }
      } else {
        const hs = this.hoverSnap = { p: snap.p, t: now };
        // the mouse may rest without further events: acquire after a pause
        setTimeout(() => {
          if (this.hoverSnap !== hs || !this.pending) return;
          if (!this.tracked.some(t => Math.hypot(t.x - hs.p.x, t.y - hs.p.y) < 1e-9)) { this.tracked = [...this.tracked.slice(-4), hs.p]; this.ov.tracked = this.tracked; this.redraw(); }
        }, 450);
      }
    } else this.hoverSnap = null;
    this.ov.tracked = this.pending ? this.tracked : [];
    this.onCursor(p);
    const req = this.pending?.req;
    if (req?.pick && req.base) this.ov.window = { a: req.base, b: raw };
    else if (!this.pending && this.winStart) this.ov.window = { a: this.winStart, b: raw };
    // hover highlight when idle or picking
    if (!this.pending || req?.pick) {
      const h = this.pick(raw);
      this.ov.hover = h ? h.id : null;
      this.ov.hoverEnt = h; this.ov.hoverRev = this.d.rev;
    } else this.ov.hover = null;
    this.updatePreview(true);
  }

  click(sx: number, sy: number, shift: boolean) {
    const raw = this.view.toWorld(sx, sy);
    const { p } = this.resolveCursor(raw);
    if (this.pending) { this.feed({ kind: 'point', p }); return; }
    // idle: hot grip
    if (!this.winStart && this.ov.selection.size && this.onGripClick(sx, sy)) return;
    // idle: selection
    if (this.winStart) {
      this.selectWindow(this.winStart, raw, true);
      this.winStart = null;
      this.onChange();
      return;
    }
    const hit = this.pick(raw);
    if (hit) {
      if (!shift && this.settings.pickadd === false) this.ov.selection.clear();
      this.selectHit(hit, !(shift && this.settings.pickadd !== false));
      this.onChange();
      this.redrawView(); // only the selection changed
    } else {
      this.winStart = raw;
    }
  }

  feed(i: Input) {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    this.snapOverride = null;
    this.tracked = []; this.ov.tracked = []; this.ov.guides = []; this.ov.tip = null;
    this.ov.preview = [];
    this.ov.window = null;
    this.ov.picking = false;
    p.resolve(i);
  }

  /** Text typed into the command line while a prompt is pending. */
  feedText(t: string) {
    const req = this.pending?.req;
    if (!req) return;
    const txt = t.trim();
    if (!txt) {
      if (req.allowEnter) this.feed({ kind: 'enter' });
      return;
    }
    const plain = /^-?(\d+\.?\d*|\.\d+)$/.test(txt);
    const pt = req.textOnly || (req.numeric && plain) ? null : this.parsePoint(txt, req.base);
    if (pt && !req.pick) { this.feed({ kind: 'point', p: pt }); return; }
    // keyword abbreviations: match by uppercase prefix letters
    if (req.keywords) {
      const up = txt.toUpperCase();
      const kw = req.keywords.find(k => k.toUpperCase() === up) ?? req.keywords.find(k => k.toUpperCase().startsWith(up));
      if (kw) { this.feed({ kind: 'text', text: kw }); return; }
    }
    this.feed({ kind: 'text', text: txt });
  }

  /** Parse x,y | @dx,dy | @d<a | d<a | direct distance (number). */
  parsePoint(s: string, base?: Pt): Pt | null {
    let m = s.match(/^(@)?\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)$/);
    if (m) {
      const x = parseFloat(m[2]), y = parseFloat(m[3]);
      if (m[1]) { const b = base ?? this.lastPoint; return { x: b.x + x, y: b.y + y }; }
      return { x, y };
    }
    m = s.match(/^(@)?\s*(-?[\d.]+)\s*<\s*(-?[\d.]+)$/);
    if (m) {
      const r = parseFloat(m[2]), a = (parseFloat(m[3]) * Math.PI) / 180;
      const b = m[1] ? (base ?? this.lastPoint) : { x: 0, y: 0 };
      return polar(b, r, a);
    }
    m = s.match(/^(-?[\d.]+)$/);
    if (m && base) {
      // direct distance entry toward the cursor
      const cur = this.resolveCursor(this.lastCursorWorld).p;
      const a = angleOf(base, cur);
      return polar(base, parseFloat(m[1]), a);
    }
    return null;
  }
  lastPoint: Pt = { x: 0, y: 0 };

  escape() {
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      this.ov.preview = [];
      this.ov.tip = null; this.ov.guides = [];
      this.ov.window = null;
      this.ov.picking = false;
      p.reject(new Cancel());
    } else {
      this.winStart = null;
      this.ov.window = null;
      this.ov.selection.clear();
      this.onChange();
    }
    this.redraw();
  }

  get busy() { return !!this.cmdName; }
  /** Drop a half-started selection window (e.g. after a double-click). */
  cancelWindow() { this.winStart = null; this.ov.window = null; }
}
