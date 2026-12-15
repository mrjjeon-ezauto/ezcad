// EZCAD drawing model: entities, layers, blocks, and the document that holds them.

export interface Pt { x: number; y: number }

/** Color: 256 = ByLayer, 0 = ByBlock, 1..255 = AutoCAD Color Index (ACI). */
export type Aci = number;
export const BYLAYER = 256;
export const BYBLOCK = 0;

interface Base {
  id: number;
  layer: string;
  color: Aci;
}

export interface LineEnt extends Base { type: 'line'; p1: Pt; p2: Pt }
export interface CircleEnt extends Base { type: 'circle'; c: Pt; r: number }
/** Angles in radians, counter-clockwise from start to end. */
export interface ArcEnt extends Base { type: 'arc'; c: Pt; r: number; a1: number; a2: number }
/** Lightweight polyline; bulge on vertex i applies to segment i -> i+1. */
export interface PolyEnt extends Base { type: 'poly'; pts: Pt[]; bulges: number[]; closed: boolean }
export interface TextEnt extends Base {
  type: 'text'; p: Pt; h: number; rot: number; text: string;
  /** Marks generated text, e.g. 'wireno' for wire number labels. */
  role?: string;
  /** 0 left, 1 center, 2 right (horizontal alignment). */
  align: 0 | 1 | 2;
}
export interface InsertEnt extends Base {
  type: 'insert'; name: string; p: Pt; sx: number; sy: number; rot: number;
  /** Attribute values by tag (e.g. TAG, SPEC). */
  attrs?: Record<string, string>;
}
export interface PointEnt extends Base { type: 'point'; p: Pt }
/** Ellipse: center, major axis vector, ratio minor/major, param range. */
export interface EllipseEnt extends Base { type: 'ellipse'; c: Pt; major: Pt; ratio: number; t1: number; t2: number }
/** Linear dimension (aligned or rotated): measured points p1,p2, dimension line through dp. */
export interface DimEnt extends Base {
  type: 'dim'; p1: Pt; p2: Pt; dp: Pt;
  /** Dimension line direction angle in radians (0 = horizontal, PI/2 = vertical); null = aligned. */
  angle: number | null;
  h: number; text?: string;
}
/** Filled triangle/quad (SOLID) or hatch boundary rendered as fill. */
export interface FillEnt extends Base { type: 'fill'; loops: Pt[][] }

export type Entity =
  | LineEnt | CircleEnt | ArcEnt | PolyEnt | TextEnt | InsertEnt | PointEnt | EllipseEnt | DimEnt | FillEnt;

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
}

export class Drawing {
  ents: Entity[] = [];
  layers: Layer[] = [{ name: '0', color: 7, on: true, locked: false, linetype: 'CONTINUOUS' }];
  blocks = new Map<string, Block>();
  currentLayer = '0';
  currentColor: Aci = BYLAYER;
  textHeight = 2.5;
  dimHeight = 2.5;
  private nextId = 1;

  newId(): number { return this.nextId++; }

  add<T extends Entity = Entity>(e: NewEnt<T>): T {
    const ent = { ...e, id: this.newId() } as unknown as T;
    this.ents.push(ent);
    return ent;
  }

  layer(name: string): Layer | undefined {
    return this.layers.find(l => l.name.toUpperCase() === name.toUpperCase());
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

  // ---- undo/redo via snapshots ----
  private undoStack: string[] = [];
  private redoStack: string[] = [];

  undoCount(): number { return this.undoStack.length; }

  snapshot(): string {
    return JSON.stringify({ ents: this.ents, layers: this.layers, blocks: [...this.blocks.values()], cl: this.currentLayer });
  }

  restore(s: string) {
    const o = JSON.parse(s);
    this.ents = o.ents;
    this.layers = o.layers;
    this.blocks = new Map((o.blocks as Block[]).map(b => [b.name, b]));
    this.currentLayer = o.cl;
    this.nextId = Math.max(0, ...this.ents.map(e => e.id)) + 1;
  }

  /** Call before every modifying operation. */
  checkpoint() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.redoStack.push(this.snapshot());
    this.restore(s);
    return true;
  }

  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.undoStack.push(this.snapshot());
    this.restore(s);
    return true;
  }

  clearHistory() { this.undoStack = []; this.redoStack = []; }

  remove(ids: Set<number>) {
    this.ents = this.ents.filter(e => !ids.has(e.id));
  }
}

/** Deep copy an entity and give it a fresh id. */
export function cloneEnt<T extends Entity>(d: Drawing, e: T): T {
  const c = JSON.parse(JSON.stringify(e)) as T;
  c.id = d.newId();
  return c;
}
