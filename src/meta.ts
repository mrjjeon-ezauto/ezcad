// One hidden slot per entity for every per-entity cache (box, display-list tiles, undo text).
// Three separate symbol slots cost about 110 bytes more per entity than one small object: 300 MB on a
// 2.7-million-entity drawing. The slot is not enumerable, so spread copies and JSON leave it out.
import type { Entity } from './model';

export class EntMeta {
  /** entBoxCached: drawing epoch, drawing and box. */
  bEp = -1; bD: object | null = null; b: unknown = null;
  /** worldcache: display list and tiles holding the entity. */
  tWc: object | null = null; tiles: unknown[] | null = null;
  /** undo: drawing epoch and JSON text of the entity. */
  sEp = -1; s: string | null = null;
}

const META = Symbol('meta');
type WithMeta = { [META]?: EntMeta };

/** The entity's slot, if it has one. */
export function metaOf(e: Entity): EntMeta | undefined { return (e as unknown as WithMeta)[META]; }

/** The entity's slot, made on first use. */
export function meta(e: Entity): EntMeta {
  let m = (e as unknown as WithMeta)[META];
  if (!m) {
    m = new EntMeta();
    Object.defineProperty(e, META, { value: m, writable: true, enumerable: false, configurable: true });
  }
  return m;
}

// Undo text: non-ASCII strings (and any \x01) go into the JSON as \x01 + 4 hex digits, which JSON.stringify
// writes as "\u0001XXXX". Every piece stays ASCII, so V8 keeps the text one byte per character (one Korean
// layer name made every undo text of the drawing two bytes per character; escaping afterwards with
// String.replace keeps the two-byte form). parseUndoJson turns each unescaped "\u0001" back into "\u" first;
// that is done on reading, which is rarer than writing.
const NON_ASCII = /[^\x00-\x7f]|\x01/;
const escCache = new Map<string, { s: string; n: number }>();
/** `v` with its non-ASCII characters (and \x01) as \x01 + 4 hex digits; n = how many. */
function escStr(v: string): { s: string; n: number } {
  let r = escCache.get(v);
  if (r === undefined) {
    let s = '', n = 0;
    for (let i = 0; i < v.length; i++) {
      const c = v.charCodeAt(i);
      if (c > 0x7f || c === 1) { s += '\x01' + c.toString(16).padStart(4, '0'); n++; } else s += v[i];
    }
    if (escCache.size > 20000) escCache.clear();
    escCache.set(v, r = { s, n });
  }
  return r;
}
const replacer = (_k: string, v: unknown) => typeof v === 'string' && NON_ASCII.test(v) ? escStr(v).s : v;
const RAW = /[^\x00-\x7f]/;

function count(s: string, sub: string): number {
  let n = 0;
  for (let i = s.indexOf(sub); i >= 0; i = s.indexOf(sub, i + sub.length)) n++;
  return n;
}

/** Undo text of a value: JSON in one byte per character (read it back with parseUndoJson). */
export function undoJson(v: unknown): string {
  // Fast path (a JSON.stringify replacer is several times slower in Chrome): escape the object's own string
  // fields (layer, text, style, name) on a shallow copy. Use the replacer when anything deeper needs it.
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    let o = v as Record<string, unknown>, marks = 0;
    for (const k in o) {
      const x = (v as Record<string, unknown>)[k];
      if (typeof x === 'string' && NON_ASCII.test(x)) {
        if (o === v) o = { ...o };
        const e = escStr(x); o[k] = e.s; marks += e.n;
      }
    }
    const s = JSON.stringify(o);
    if (!RAW.test(s) && (s.indexOf('\\u0001') < 0 ? marks === 0 : count(s, '\\u0001') === marks)) return s;
  }
  return JSON.stringify(v, replacer);
}

/** Read text written by undoJson (or plain JSON without \u0001 escapes). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseUndoJson(s: string): any {
  // a run of backslashes before u0001: an even number means the backslash of "\u0001" itself is unescaped
  return JSON.parse(s.includes('\\u0001') ? s.replace(/(\\*)\\u0001/g, (m, b: string) => b.length % 2 === 0 ? b + '\\u' : m) : s);
}
