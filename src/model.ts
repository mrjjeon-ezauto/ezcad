// EZCAD drawing model: entities, layers, blocks, and the document that holds them.
import { DEFAULT_TEXTSTYLE, DEFAULT_DIMSTYLE, type TextStyle, type DimStyle } from './styles';
import { meta, metaOf, undoJson, parseUndoJson } from './meta';

export interface Pt { x: number; y: number }

/** Color: 256 = ByLayer, 0 = ByBlock, 1..255 = AutoCAD Color Index (ACI). */
export type Aci = number;
export const BYLAYER = 256;
export const BYBLOCK = 0;

interface Base {
  id: number;
  layer: string;
  color: Aci;
  /** Linetype name; undefined = ByLayer. */
  lt?: string;
  /** Group name (GROUP); picking one member selects the whole group. */
  grp?: string;
}

export interface LineEnt extends Base { type: 'line'; p1: Pt; p2: Pt }
export interface CircleEnt extends Base { type: 'circle'; c: Pt; r: number }
/** Angles in radians, counter-clockwise from start to end. */
export interface ArcEnt extends Base { type: 'arc'; c: Pt; r: number; a1: number; a2: number }
/** Lightweight polyline; bulge on vertex i applies to segment i -> i+1. */
export interface PolyEnt extends Base { type: 'poly'; pts: Pt[]; bulges: number[]; closed: boolean }
export interface TextEnt extends Base {
  type: 'text'; p: Pt; h: number; rot: number; text: string;
  /** Width factor of this text (DWG/DXF group 41); overrides the style's width when set. */
  wf?: number;
  /** Marks generated text, e.g. 'wireno' for wire number labels. */
  role?: string;
  /** Text style name (default Standard). */
  style?: string;
  /** Attribute definition (role 'attdef'): tag is shown, prompt/def are used by BLOCK. */
  tag?: string; prompt?: string; def?: string; hidden?: boolean;
  /** 0 left, 1 center, 2 right (horizontal alignment). */
  align: 0 | 1 | 2;
}
export interface InsertEnt extends Base {
  type: 'insert'; name: string; p: Pt; sx: number; sy: number; rot: number;
  /** Attribute values by tag (e.g. TAG, SPEC). */
  attrs?: Record<string, string>;
  /** Where each attribute value sits, in block coordinates (attributes read from DWG/DXF files). */
  atts?: AttGeom[];
}
/** Placement of one attribute of an insert, relative to the block (moves, rotates and scales with the insert). */
export interface AttGeom { tag: string; p: Pt; h: number; rot: number; align: 0 | 1 | 2; hidden?: boolean; style?: string }
export interface PointEnt extends Base { type: 'point'; p: Pt }
/** Ellipse: center, major axis vector, ratio minor/major, param range. */
export interface EllipseEnt extends Base { type: 'ellipse'; c: Pt; major: Pt; ratio: number; t1: number; t2: number }
/** Linear dimension (aligned or rotated): measured points p1,p2, dimension line through dp. */
export interface DimEnt extends Base {
  type: 'dim'; p1: Pt; p2: Pt; dp: Pt;
  /** Dimension line direction angle in radians (0 = horizontal, PI/2 = vertical); null = aligned. */
  angle: number | null;
  h: number; text?: string;
  /** Dimension style name; geometry follows the style when set. */
  style?: string;
}
/** Filled triangle/quad (SOLID) or hatch boundary rendered as fill. */
export interface FillEnt extends Base { type: 'fill'; loops: Pt[][]; /** WIPEOUT: painted with the background colour. */ wipe?: boolean }

/** Layout viewport (paper space): rectangle c±w/2,h/2 on paper showing model space around vc at `scale` paper units per model unit. */
export interface ViewportEnt extends Base { type: 'viewport'; c: Pt; w: number; h: number; vc: Pt; scale: number; locked?: boolean }

/** 3D solid as a closed triangle mesh: v = x,y,z,…; f = vertex indices, 3 per triangle. */
export interface SolidEnt extends Base { type: 'solid'; v: number[]; f: number[]; /** face group per triangle (edges between groups are drawn) */ g?: number[]; kind?: string }

export type Entity =
  | LineEnt | CircleEnt | ArcEnt | PolyEnt | TextEnt | InsertEnt | PointEnt | EllipseEnt | DimEnt | FillEnt | ViewportEnt | SolidEnt;

/** A paper-space layout (배치) with its own entities and paper size in mm. */
export interface Layout { name: string; paper: string; pw: number; ph: number; ents: Entity[] }

/** Entity without id (distributes over the union). */
export type NewEnt<T extends Entity = Entity> = T extends unknown ? Omit<T, 'id'> & { id?: number } : never;

export interface Layer {
  name: string;
  color: Aci;
  on: boolean;
  locked: boolean;
  linetype: string;
}

export interface AttDef {
  tag: string;
  prompt: string;
  /** Position in block coordinates. */
  p: Pt;
  h: number;
  align: 0 | 1 | 2;
  def: string;
  /** Hidden attributes are stored but not drawn. */
  hidden?: boolean;
}

export interface Block {
  name: string;
  base: Pt;
  ents: Entity[];
  attdefs?: AttDef[];
  /** Connection points (wire snap) in block coordinates. */
  conns?: Pt[];
  /** External reference: drawing file this block mirrors. */
  xref?: { path: string; status: 'loaded' | 'unloaded' | 'notfound' };
  /** Leader drawn by this (anonymous) block: its parts are rebuilt when the dimension style or the text changes. */
  leader?: LeaderInfo;
}
/** What a leader is made from. */
export interface LeaderInfo {
  pts: Pt[]; text: string;
  /** Text above the landing line, or at its end. */
  pos: 'above' | 'end';
  style: string;
  /** Fixed text height; unset = the dimension style's text height x scale. */
  h?: number;
}

export class Drawing {
  ents: Entity[] = [];
  layers: Layer[] = [{ name: '0', color: 7, on: true, locked: false, linetype: 'CONTINUOUS' }];
  blocks = new Map<string, Block>();
  currentLayer = '0';
  currentColor: Aci = BYLAYER;
  textHeight = 2.5;
  dimHeight = 2.5;
  /** $INSUNITS: 4 = mm (default), 5 = cm, 6 = m, 1 = inch. */
  insunits = 4;
  /** Global linetype scale (LTSCALE). */
  ltscale = 1;
  /** Last plot settings of this drawing (saved in the file, like an AutoCAD page setup). */
  plotSet: Record<string, unknown> | null = null;
  /** Linetype for new objects: BYLAYER, BYBLOCK or a name. */
  currentLt = 'BYLAYER';
  textStyles: TextStyle[] = [{ ...DEFAULT_TEXTSTYLE }];
  currentTextStyle = 'Standard';
  dimStyles: DimStyle[] = [{ ...DEFAULT_DIMSTYLE }];
  currentDimStyle = 'ISO-25';

  textStyle(name?: string): TextStyle {
    return this.textStyles.find(s => s.name.toUpperCase() === (name ?? 'Standard').toUpperCase()) ?? this.textStyles[0];
  }
  /** Text height for new dimensions/leaders from the current dimension style. */
  get dimH(): number { const s = this.dimStyle(this.currentDimStyle); return s ? s.txt * s.scale : this.dimHeight; }
  dimStyle(name?: string): DimStyle | undefined {
    return name ? this.dimStyles.find(s => s.name.toUpperCase() === name.toUpperCase()) : undefined;
  }
  /** Resolve an entity's linetype to a dash pattern name (ByLayer / ByBlock resolved). */
  ltOf(e: Entity, parentLt = 'CONTINUOUS'): string {
    const lt = (e.lt ?? 'BYLAYER').toUpperCase();
    if (lt === 'BYLAYER') return (this.layer(e.layer)?.linetype ?? 'CONTINUOUS').toUpperCase();
    if (lt === 'BYBLOCK') return parentLt;
    return lt;
  }
  private nextId = 1;
  /** Bumped on every change (and every full redraw): render/box caches compare against it. */
  rev = 0;
  private layerIdx: { rev: number; arr: Layer[]; len: number; map: Map<string, Layer | undefined> } | null = null;

  // ---- layouts (paper space) ----
  layouts: Layout[] = [{ name: '배치1', paper: 'A3', pw: 420, ph: 297, ents: [] }];
  /** null = model space; otherwise the active layout's name. `ents` always holds the active space. */
  space: string | null = null;
  private modelStash: Entity[] | null = null;
  get modelEnts(): Entity[] { return this.space ? this.modelStash! : this.ents; }
  set modelEnts(v: Entity[]) { if (this.space) this.modelStash = v; else this.ents = v; }
  layout(name: string | null): Layout | undefined { return name ? this.layouts.find(l => l.name === name) : undefined; }
  /** Keep the active layout's entity list in step with `ents` (commands may replace the array). */
  syncLayout() { const L = this.layout(this.space); if (L) L.ents = this.ents; }
  setSpace(name: string | null) {
    if (name && !this.layout(name)) name = null;
    if (this.space === name) return;
    if (this.space) { this.syncLayout(); this.ents = this.modelStash!; this.modelStash = null; }
    if (name) { this.modelStash = this.ents; this.ents = this.layout(name)!.ents; }
    this.space = name;
    this.markAll();
  }
  /** All entities in every space (for id allocation and searches). */
  allEnts(): Entity[] { this.syncLayout(); return [...this.modelEnts, ...this.layouts.flatMap(l => l.ents)]; }

  newId(): number { return this.nextId++; }

  add<T extends Entity = Entity>(e: NewEnt<T>): T {
    const ent = { ...e, id: this.newId() } as unknown as T;
    this.ents.push(ent);
    this.rev++;
    if (this.editDepth > 0) this.cur.add(ent); else this.epoch++;
    return ent;
  }

  /** Add or replace a block definition during an edit (the undo text of the blocks is made again). */
  setBlock(b: Block) { this.blocks.set(b.name, b); this.blocksJson = null; }

  layer(name: string): Layer | undefined {
    // called for every entity on every redraw: cache the case-insensitive lookup per revision
    let ix = this.layerIdx;
    if (!ix || ix.rev !== this.rev || ix.arr !== this.layers || ix.len !== this.layers.length) {
      ix = this.layerIdx = { rev: this.rev, arr: this.layers, len: this.layers.length, map: new Map() };
    }
    if (ix.map.has(name)) return ix.map.get(name);
    const up = name.toUpperCase();
    const l = this.layers.find(x => x.name.toUpperCase() === up);
    ix.map.set(name, l);
    return l;
  }

  ensureLayer(name: string, color: Aci = 7): Layer {
    let l = this.layer(name);
    if (!l) {
      l = { name, color, on: true, locked: false, linetype: 'CONTINUOUS' };
      this.layers.push(l);
    }
    return l;
  }

  /** Resolve the display color index of an entity (ByLayer -> layer color). */
  colorOf(e: Entity, parentColor: Aci = 7): Aci {
    if (e.color === BYLAYER) return this.layer(e.layer)?.color ?? 7;
    if (e.color === BYBLOCK) return parentColor;
    return e.color;
  }

  isEditable(e: Entity): boolean {
    const l = this.layer(e.layer);
    return !l || (l.on && !l.locked);
  }

  isVisible(e: Entity): boolean {
    const l = this.layer(e.layer);
    return !l || l.on;
  }

  // ---- change tracking ----
  // Big drawings (hundreds of thousands of entities) cannot be re-serialised or re-drawn from scratch on every edit.
  // Edits made by "tracked" commands only change entities they touched (picked, selected, added, removed), so undo
  // snapshots and the display list only redo those. Anything else marks the whole drawing changed (epoch++).
  /** Bumped when anything may have changed: cached boxes, undo texts and display lists are all dropped. */
  epoch = 0;
  private cur = new Set<Entity>();
  private prevUndo = new Set<Entity>();
  /** Touched entities the display list has not seen yet, and entities removed since. */
  prevCache = new Set<Entity>();
  removedCache: Entity[] = [];
  /** Entities changed by tracked edits that the spatial index (spatial.ts) has not re-filed yet. */
  spatialChanged = new Set<Entity>();
  /** The entity array the display list was built from (other code replacing the array means: rebuild all). */
  trackedEnts: Entity[] | null = null;
  private tracked = false;
  /** Inside an edit limited to touched entities? */
  get inTrackedEdit() { return this.editDepth > 0 && this.tracked; }
  private editDepth = 0;
  /** Entities the editor has selected (they count as touched). */
  selected: () => Iterable<Entity> = () => [];
  /** An entity a tracked edit may change. */
  touch(e: Entity) { this.cur.add(e); }
  /** Is `e` part of the edit in progress (its cached geometry may be out of date)? */
  isTouched(e: Entity) { return this.cur.has(e); }
  /** Entities the edit in progress may be changing. */
  touched(): Iterable<Entity> { return this.cur; }
  /** Everything may have changed. */
  markAll() { this.epoch++; this.rev++; this.prevCache.clear(); this.prevUndo.clear(); this.removedCache = []; this.spatialChanged.clear(); }
  /** Start an edit; `trackedEdit` = its changes are limited to touched entities. Pair with endEdit(). */
  beginEdit(trackedEdit: boolean) {
    if (this.editDepth++ === 0) this.tracked = trackedEdit;
    else if (!trackedEdit) this.tracked = false;
    if (!this.tracked) this.markAll();
  }
  endEdit() {
    for (const e of this.cur) { this.prevUndo.add(e); this.prevCache.add(e); this.spatialChanged.add(e); }
    this.cur.clear();
    if (--this.editDepth <= 0) { this.editDepth = 0; this.tracked = false; }
  }
  /** Entities whose display may be out of date (for the display list). */
  changedForDisplay(): Set<Entity> {
    const s = new Set<Entity>(this.prevCache);
    for (const e of this.cur) s.add(e);
    for (const e of this.selected()) s.add(e);
    return s;
  }
  /** The display list has caught up with prevCache / removedCache. */
  displayCaughtUp() { this.prevCache.clear(); this.removedCache = []; }

  // ---- undo/redo via snapshots (one JSON text per entity; unchanged texts are shared between steps) ----
  private undoStack: Snap[] = [];
  private redoStack: Snap[] = [];
  private blocksJson: { epoch: number; s: string } | null = null;

  undoCount(): number { return this.undoStack.length; }

  private snap(): Snap {
    this.syncLayout();
    const fresh = new Set<Entity>(this.prevUndo);
    for (const e of this.cur) fresh.add(e);
    for (const e of this.selected()) fresh.add(e);
    this.prevUndo.clear();
    const ep = this.epoch;
    let chars = 0;
    const ents = this.modelEnts.map(e => {
      const c = metaOf(e);
      if (c && c.sEp === ep && c.s !== null && !fresh.has(e)) return c.s;
      const s = undoJson(e);
      chars += s.length;
      const m = c ?? meta(e);
      m.sEp = ep; m.s = s;
      return s;
    });
    if (!this.blocksJson || this.blocksJson.epoch !== ep) this.blocksJson = { epoch: ep, s: undoJson([...this.blocks.values()]) };
    const rest = undoJson({ layouts: this.layouts, space: this.space, layers: this.layers, cl: this.currentLayer, ts: this.textStyles, ds: this.dimStyles, lts: this.ltscale });
    chars += rest.length + ents.length * 4;
    return { ents, blocks: this.blocksJson.s, rest, chars };
  }
  private joinSnap(sn: Snap) { return `{"ents":[${sn.ents.join(',')}],"blocks":${sn.blocks},${sn.rest.slice(1)}`; }

  /** Prepare undo texts ahead of the first edit, a slice at a time (call when idle). Returns true when done. */
  warmUndo(budgetMs = 12): boolean {
    if (this.editDepth > 0) return false;
    const ep = this.epoch, t0 = performance.now();
    const ents = this.modelEnts;
    for (let i = this.warmAt; i < ents.length; i++) {
      const e = ents[i];
      const c = metaOf(e);
      if (!(c && c.sEp === ep) && !this.cur.has(e) && !this.prevUndo.has(e)) {
        const m = c ?? meta(e);
        m.sEp = ep; m.s = undoJson(e);
      }
      if ((i & 255) === 0 && performance.now() - t0 > budgetMs) { this.warmAt = i; return false; }
    }
    this.warmAt = 0;
    return true;
  }
  private warmAt = 0;

  /** Full drawing state as one undo text (meta.ts undoJson; read it back with restore()). */
  snapshot(): string { return this.joinSnap(this.snap()); }

  /** Restore `sn` while the drawing is in state `now` (just captured): entities whose text did not change are
   *  kept as they are (display list and caches stay valid), only the others are rebuilt. */
  private restoreSnap(sn: Snap, now: Snap) {
    if (!this.space && sn.blocks === now.blocks && sn.rest === now.rest && this.modelEnts.length === now.ents.length) {
      // unchanged texts are the same string objects: match the common head and tail by identity, the rest by text
      const a = sn.ents, b = now.ents, cur = this.ents;
      let h = 0;
      while (h < a.length && h < b.length && a[h] === b[h]) h++;
      let t = 0;
      while (t < a.length - h && t < b.length - h && a[a.length - 1 - t] === b[b.length - 1 - t]) t++;
      const byText = new Map<string, Entity>();
      for (let i = h; i < b.length - t; i++) byText.set(b[i], cur[i]);
      const ep = this.epoch, kept = new Set<Entity>();
      const ents: Entity[] = new Array(a.length);
      for (let i = 0; i < h; i++) ents[i] = cur[i];
      for (let i = 0; i < t; i++) ents[a.length - 1 - i] = cur[b.length - 1 - i];
      for (let i = h; i < a.length - t; i++) {
        const s = a[i], e = byText.get(s);
        if (e && !kept.has(e)) { kept.add(e); ents[i] = e; continue; }
        const n = parseUndoJson(s) as Entity;
        const m = meta(n); m.sEp = ep; m.s = s;
        ents[i] = n;
      }
      for (let i = h; i < b.length - t; i++) if (!kept.has(cur[i])) this.removedCache.push(cur[i]);
      const known = this.ents === this.trackedEnts;
      this.ents = ents;
      if (known) this.trackedEnts = ents;
      for (let i = h; i < a.length - t; i++) if (ents[i].id >= this.nextId) this.nextId = ents[i].id + 1;
      this.rev++;
      return;
    }
    this.restore(this.joinSnap(sn));
    // the restored entities match their texts: keep them for the next snapshot
    const ep = this.epoch;
    this.modelEnts.forEach((e, i) => { const m = meta(e); m.sEp = ep; m.s = sn.ents[i]; });
  }

  restore(s: string) {
    const o = parseUndoJson(s);
    this.ents = o.ents;
    this.space = null; this.modelStash = null;
    if (o.layouts) this.layouts = o.layouts;
    if (o.space) this.setSpace(o.space);
    this.layers = o.layers;
    this.blocks = new Map((o.blocks as Block[]).map(b => [b.name, b]));
    this.currentLayer = o.cl;
    if (o.ts) this.textStyles = o.ts;
    if (o.ds) this.dimStyles = o.ds;
    if (o.lts) this.ltscale = o.lts;
    this.nextId = this.allEnts().reduce((m, e) => Math.max(m, e.id), 0) + 1;
    this.markAll();
  }

  /** Call before every modifying operation. */
  checkpoint() {
    this.rev++;
    if (!this.tracked) this.markAll();
    this.push(this.undoStack, this.snap());
    // keep undo memory bounded; the budget is shared by all open drawings
    while (this.undoStack.length > 200 || (this.undoStack.length > 3 && undoChars > UNDO_BUDGET)) this.drop(this.undoStack.shift()!);
    this.redoStack.forEach(s => this.drop(s));
    this.redoStack = [];
  }
  private push(st: Snap[], s: Snap) { st.push(s); undoChars += s.chars; }
  private drop(s: Snap) { undoChars -= s.chars; }

  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.drop(s);
    const now = this.snap();
    this.push(this.redoStack, now);
    this.restoreSnap(s, now);
    return true;
  }

  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.drop(s);
    const now = this.snap();
    this.push(this.undoStack, now);
    this.restoreSnap(s, now);
    return true;
  }

  /** Forget undo/redo (also call when a drawing is closed, to free its share of the undo budget). */
  clearHistory() { [...this.undoStack, ...this.redoStack].forEach(s => this.drop(s)); this.undoStack = []; this.redoStack = []; }

  remove(ids: Set<number>) {
    this.rev++;
    const known = this.ents === this.trackedEnts;
    this.ents = this.ents.filter(e => { if (!ids.has(e.id)) return true; this.removedCache.push(e); return false; });
    if (known) this.trackedEnts = this.ents;
  }
}

/** Characters of undo snapshots kept over all open drawings: big drawings keep fewer undo steps (at least 3)
 *  instead of filling memory. */
const UNDO_BUDGET = 200e6;
let undoChars = 0;
interface Snap { ents: string[]; blocks: string; rest: string; chars: number }

/** Deep copy an entity and give it a fresh id. */
export function cloneEnt<T extends Entity>(d: Drawing, e: T): T {
  const c = JSON.parse(JSON.stringify(e)) as T;
  c.id = d.newId();
  return c;
}
