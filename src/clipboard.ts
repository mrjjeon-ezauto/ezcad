// Clipboard shared by all open drawings (tabs): COPYCLIP / CUTCLIP / COPYBASE / PASTECLIP / PASTEORIG.
// Copies entities together with the layers and block definitions they use, so they can be pasted into another drawing.
import type { Block, Drawing, Entity, Layer, Pt } from './model';
import { entBox, emptyBox, boxAdd, boxValid, transformEnt, matTranslate } from './geom';
import type { Editor } from './editor';
import { registerCommand } from './commands';

interface Clip { ents: Entity[]; blocks: Block[]; layers: Layer[]; base: Pt; from: string }
let clip: Clip | null = null;

const deep = <T>(o: T): T => JSON.parse(JSON.stringify(o));

export function hasClip() { return !!clip; }

/** Collect the block definitions used by entities (nested blocks too). */
function usedBlocks(d: Drawing, ents: Entity[]): Block[] {
  const out = new Map<string, Block>();
  const visit = (list: Entity[]) => {
    for (const e of list) {
      if (e.type !== 'insert' || out.has(e.name)) continue;
      const b = d.blocks.get(e.name);
      if (!b) continue;
      out.set(e.name, b);
      visit(b.ents);
    }
  };
  visit(ents);
  return [...out.values()].map(deep);
}

export function copyToClip(d: Drawing, ids: Set<number>, base: Pt | null, from: string): number {
  const ents = d.ents.filter(e => ids.has(e.id)).map(deep);
  if (!ents.length) return 0;
  if (!base) {
    const b = emptyBox();
    for (const e of ents) { const eb = entBox(d, e); if (boxValid(eb)) { boxAdd(b, { x: eb.x1, y: eb.y1 }); boxAdd(b, { x: eb.x2, y: eb.y2 }); } }
    base = boxValid(b) ? { x: b.x1, y: b.y1 } : { x: 0, y: 0 };
  }
  const layerNames = new Set(ents.map(e => e.layer.toUpperCase()));
  const blocks = usedBlocks(d, ents);
  for (const b of blocks) for (const e of b.ents) layerNames.add(e.layer.toUpperCase());
  const layers = d.layers.filter(l => layerNames.has(l.name.toUpperCase())).map(deep);
  clip = { ents, blocks, layers, base, from };
  return ents.length;
}

/** Merge clip layers/blocks into the target drawing; returns block renames for anonymous name clashes. */
function mergeDefs(d: Drawing, c: Clip): Map<string, string> {
  for (const l of c.layers) if (!d.layer(l.name)) d.layers.push(deep(l));
  const rename = new Map<string, string>();
  for (const b of c.blocks) {
    const ex = d.blocks.get(b.name);
    if (!ex) continue;
    // Anonymous blocks (*D1, *U2 ...) are per-drawing: a clash means a different block.
    if (b.name.startsWith('*') && JSON.stringify(ex.ents) !== JSON.stringify(b.ents)) {
      let i = 1, n = '';
      do { n = `${b.name}_${i++}`; } while (d.blocks.has(n) || c.blocks.some(x => x.name === n));
      rename.set(b.name, n);
    }
  }
  const fix = (list: Entity[]) => { for (const e of list) if (e.type === 'insert' && rename.has(e.name)) e.name = rename.get(e.name)!; };
  for (const b of c.blocks) {
    const name = rename.get(b.name) ?? b.name;
    if (d.blocks.has(name)) continue; // same named block already there: keep the target's definition (AutoCAD behaviour)
    const nb = deep(b);
    nb.name = name;
    fix(nb.ents);
    d.blocks.set(name, nb);
  }
  return rename;
}

function pasteEnts(d: Drawing, c: Clip, rename: Map<string, string>, dx: number, dy: number): Entity[] {
  const m = matTranslate(dx, dy);
  return c.ents.map(e => {
    const n = deep(e);
    n.id = d.newId();
    if (n.type === 'insert' && rename.has(n.name)) n.name = rename.get(n.name)!;
    transformEnt(n, m);
    return n;
  });
}

async function copyCmd(ed: Editor, cut: boolean, askBase: boolean) {
  const s = await ed.getSelection();
  if (!s.size) return;
  let base: Pt | null = null;
  if (askBase) {
    const p = await ed.getPoint('기준점 지정');
    if (!p || typeof p === 'string') return;
    base = p;
  }
  const n = copyToClip(ed.d, s, base, ed.fileName ?? '도면');
  if (cut) { ed.d.checkpoint(); ed.d.remove(s); ed.modified(); }
  ed.ov.selection.clear();
  ed.log(`${n}개 객체를 클립보드에 ${cut ? '잘라냈' : '복사했'}습니다. 다른 도면 탭에서 Ctrl+V 로 붙여넣을 수 있습니다.`);
}

async function pasteCmd(ed: Editor, orig: boolean) {
  const c = clip;
  if (!c) { ed.log('클립보드가 비어 있습니다. 먼저 Ctrl+C 로 복사하세요.'); return; }
  const rename = mergeDefs(ed.d, c);
  let dx = 0, dy = 0;
  if (!orig) {
    const preview = (p: Pt) => pasteEnts(ed.d, c, rename, p.x - c.base.x, p.y - c.base.y).map(e => ({ ...e, id: -1 }) as Entity);
    const p = await ed.getPoint('삽입점 지정', undefined, preview);
    if (!p || typeof p === 'string') return;
    dx = p.x - c.base.x; dy = p.y - c.base.y;
  }
  ed.d.checkpoint();
  const ents = pasteEnts(ed.d, c, rename, dx, dy);
  ed.d.ents.push(...ents);
  ed.ov.selection = new Set(ents.map(e => e.id));
  ed.modified();
  ed.log(`${ents.length}개 객체를 붙여넣었습니다${c.from ? ` (원본: ${c.from})` : ''}.`);
}

export function registerClipboardCommands() {
  registerCommand({ name: 'COPYCLIP', ko: '클립 복사', aliases: [], fn: ed => copyCmd(ed, false, false) });
  registerCommand({ name: 'CUTCLIP', ko: '잘라내기', aliases: [], fn: ed => copyCmd(ed, true, false) });
  registerCommand({ name: 'COPYBASE', ko: '기준점 복사', aliases: [], fn: ed => copyCmd(ed, false, true) });
  registerCommand({ name: 'PASTECLIP', ko: '붙여넣기', aliases: [], fn: ed => pasteCmd(ed, false) });
  registerCommand({ name: 'PASTEORIG', ko: '원래 좌표에 붙여넣기', aliases: [], fn: ed => pasteCmd(ed, true) });
}
