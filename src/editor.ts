// Editor: holds drawing + view, routes mouse/keyboard input to the running command.
import { Drawing, type Entity, type Pt } from './model';
import { View, type Overlay } from './view';
import { findSnap, type SnapKind, type SnapHit } from './snap';
import { entDist, entInBox, angleOf, dist, polar, type Box } from './geom';

export class Cancel extends Error { constructor() { super('cancel'); } }

export type Input =
  | { kind: 'point'; p: Pt }
  | { kind: 'text'; text: string }
  | { kind: 'enter' };

interface PointReq {
  prompt: string;
  base?: Pt;
  preview?: (p: Pt) => Entity[];
  keywords?: string[];
  allowEnter?: boolean;
  /** pick mode: no snap/ortho, small pickbox. */
  pick?: boolean;
}

export interface Settings {
  ortho: boolean;
  osnap: boolean;
  snapModes: Set<SnapKind>;
  gridSnap: boolean;
}

export class Editor {
  d = new Drawing();
  view: View;
  settings: Settings = {
    ortho: false,
    osnap: true,
    snapModes: new Set<SnapKind>(['end', 'mid', 'cen', 'quad', 'int', 'per', 'ins']),
    gridSnap: false,
  };
  ov: Overlay = { preview: [], selection: new Set(), hover: null, snap: null, window: null, cursor: null, ortho: false, picking: false };
  fileName: string | null = null;
  dirty = false;

  /** Running command name (null when idle). */
  cmdName: string | null = null;
  private pending: { req: PointReq; resolve: (i: Input) => void; reject: (e: Error) => void } | null = null;
  private lastCursorWorld: Pt = { x: 0, y: 0 };
  private winStart: Pt | null = null;

  // UI callbacks
  onPrompt: (s: string) => void = () => {};
  onLog: (s: string) => void = () => {};
  onChange: () => void = () => {};
  onCursor: (p: Pt) => void = () => {};
  /** Idle click on a grip of the selection: return true when handled (grip editing). */
  onGripClick: (sx: number, sy: number) => boolean = () => false;

  constructor(canvas: HTMLCanvasElement) {
    this.view = new View(canvas);
  }

  redraw() {
    this.ov.ortho = this.settings.ortho;
    this.view.render(this.d, this.ov);
  }

  log(s: string) { this.onLog(s); }

  modified() { this.dirty = true; this.onChange(); }

  // ---------------- input requests used by commands ----------------
  /** Ask for a point (or keyword / text / Enter). Rejects with Cancel on Esc. */
  ask(req: PointReq): Promise<Input> {
    let prompt = req.prompt;
    if (req.keywords?.length) prompt += ` [${req.keywords.join('/')}]`;
    this.onPrompt(prompt + ':');
    this.ov.picking = !!req.pick;
    return new Promise((resolve, reject) => {
      this.pending = { req, resolve, reject };
      this.updatePreview();
    });
  }

  async getPoint(prompt: string, base?: Pt, preview?: (p: Pt) => Entity[], keywords?: string[]): Promise<Pt | string | null> {
    const r = await this.ask({ prompt, base, preview, keywords, allowEnter: true });
    if (r.kind === 'point') return r.p;
    if (r.kind === 'enter') return null;
    return r.text;
  }

  async getNumber(prompt: string, def?: number, base?: Pt): Promise<number | null> {
    const p = def !== undefined ? `${prompt} <${def}>` : prompt;
    for (;;) {
      const r = await this.ask({ prompt: p, base, allowEnter: true });
      if (r.kind === 'enter') return def ?? null;
      if (r.kind === 'point') {
        if (base) return dist(base, r.p);
        continue;
      }
      const v = parseFloat(r.text);
      if (!isNaN(v)) return v;
      this.log('숫자를 입력하세요.');
    }
  }

  async getString(prompt: string, def?: string): Promise<string | null> {
    const r = await this.ask({ prompt: def !== undefined ? `${prompt} <${def}>` : prompt, allowEnter: true });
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
      if (hit) { this.ov.selection.add(hit.id); this.redraw(); continue; }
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
      if (e) { this.lastPick = r.p; return e; }
    }
  }
  lastPick: Pt = { x: 0, y: 0 };

  pick(p: Pt): Entity | null {
    const tol = this.view.px(6);
    let best: Entity | null = null, bd = tol;
    for (let i = this.d.ents.length - 1; i >= 0; i--) {
      const e = this.d.ents[i];
      if (!this.d.isEditable(e)) continue;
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
    for (const e of this.d.ents) if (this.d.isEditable(e) && entInBox(this.d, e, box, crossing)) this.ov.selection.add(e.id);
    this.ov.window = null;
    this.redraw();
  }

  // ---------------- cursor resolution ----------------
  /** Apply grid snap, ortho and osnap to the raw cursor. */
  resolveCursor(raw: Pt): { p: Pt; snap: SnapHit | null } {
    const req = this.pending?.req;
    if (req?.pick || (!req && !this.cmdName)) return { p: raw, snap: null };
    const base = req?.base;
    if (this.settings.osnap) {
      const hit = findSnap(this.d, raw, this.view.px(12), this.settings.snapModes, base ?? null);
      if (hit) return { p: hit.p, snap: hit };
    }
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

  private updatePreview() {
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
    this.redraw();
  }

  // ---------------- raw events from UI ----------------
  mouseMove(sx: number, sy: number) {
    const raw = this.view.toWorld(sx, sy);
    this.lastCursorWorld = raw;
    const { p, snap } = this.resolveCursor(raw);
    this.ov.cursor = raw;
    this.ov.snap = snap;
    this.onCursor(p);
    const req = this.pending?.req;
    if (req?.pick && req.base) this.ov.window = { a: req.base, b: raw };
    else if (!this.pending && this.winStart) this.ov.window = { a: this.winStart, b: raw };
    // hover highlight when idle or picking
    if (!this.pending || req?.pick) {
      const h = this.pick(raw);
      this.ov.hover = h ? h.id : null;
    } else this.ov.hover = null;
    this.updatePreview();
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
      if (shift) this.ov.selection.delete(hit.id); else this.ov.selection.add(hit.id);
      this.onChange();
      this.redraw();
    } else {
      this.winStart = raw;
    }
  }

  feed(i: Input) {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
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
    const pt = this.parsePoint(txt, req.base);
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
