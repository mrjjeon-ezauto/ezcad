// File import (DWG/DXF via LibreDWG WASM) and DXF export (AutoCAD R12 ASCII).
import { LINETYPES, LT_NAMES, DEFAULT_DIMSTYLE, type DimStyle } from './styles';
import { Drawing, BYLAYER, type Entity, type Pt, type Block, type Layout, type InsertEnt, type AttGeom, type TextEnt } from './model';
import { TAU, normAng, polar, dimGeometry, ellipsePoints, insertMatrix, transformEnt, apply, matInvert, textWidth } from './geom';
import { Dwg_File_Type, Dwg_Object_Type, LibreDwg } from '@mlightcad/libredwg-web';
import { insertAttrTexts, symbolByKind, ensureSymbolBlock, ensureTitleBlock } from './electrical';
import { weld, featureEdges, groupFaces } from './mesh';

import { PAPERS } from './plot';

let libPromise: Promise<LibreDwg> | null = null;
/** Lazily load the LibreDWG WASM module (served from /wasm/). */
export function loadLib(wasmDir = './wasm'): Promise<LibreDwg> {
  if (!libPromise) libPromise = LibreDwg.create(wasmDir);
  return libPromise;
}

export interface ImportReport { imported: number; skipped: Record<string, number> }

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const P = (p: Any): Pt => ({ x: +p?.x || 0, y: +p?.y || 0 });

/** Polyface mesh (POLYLINE flag 64) → 3D solid mesh. */
function pfaceToSolid(base: Any, e: Any): Entity[] {
  const vs = e.vertices || [];
  const pts = vs.filter((v: Any) => (v.flag & 192) === 192);
  const pos: number[] = [];
  for (const v of pts) pos.push(v.point?.x ?? v.x ?? 0, v.point?.y ?? v.y ?? 0, v.point?.z ?? v.z ?? 0);
  const idx: number[] = [];
  for (const v of vs) {
    if ((v.flag & 192) !== 128) continue;
    const q = [v.polyfaceIndex0, v.polyfaceIndex1, v.polyfaceIndex2, v.polyfaceIndex3].map((n: number) => Math.abs(n || 0) - 1).filter((n: number) => n >= 0 && n < pts.length);
    for (let j = 1; j + 1 < q.length; j++) idx.push(q[0], q[j], q[j + 1]);
  }
  const m = weld(pos, idx);
  return m.f.length ? [{ id: 0, ...base, type: 'solid', v: m.v, f: m.f, g: groupFaces(m.v, m.f), kind: '폴리면 메시' } as Entity] : [];
}

/** Convert AutoCAD text control codes. */
export function cleanText(s: string): string {
  return s
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%%/g, '%')
    .replace(/%%[uUoO]/g, '');
}

/** Strip MTEXT formatting; returns lines. */
export function mtextLines(s: string): string[] {
  let t = s.replace(/\\[Pp]/g, '\n');
  t = t.replace(/\\[fFcCHhTtQqWwAa][^;]*;/g, '');
  t = t.replace(/\\S([^;]*?)[#^/]([^;]*?);/g, '$1/$2');
  t = t.replace(/\\[LlOoKk]/g, '').replace(/\\~/g, ' ');
  t = t.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  t = t.replace(/\\\\/g, '\\').replace(/[{}]/g, '');
  return cleanText(t).split('\n');
}

/** Evaluate a B-spline (de Boor) or interpolate fit points into a polyline. */
function splinePoints(e: Any): Pt[] {
  const cps: Pt[] = (e.controlPoints || []).map(P);
  const knots: number[] = e.knots || [];
  const deg: number = e.degree || 3;
  if (cps.length > deg && knots.length === cps.length + deg + 1) {
    const out: Pt[] = [];
    const t0 = knots[deg], t1 = knots[knots.length - deg - 1];
    const N = Math.max(32, cps.length * 8);
    for (let i = 0; i <= N; i++) {
      const t = Math.min(t0 + ((t1 - t0) * i) / N, t1 - 1e-12 * Math.abs(t1 || 1));
      let k = deg;
      while (k < knots.length - deg - 2 && t >= knots[k + 1]) k++;
      const dpts = Array.from({ length: deg + 1 }, (_, j) => ({ ...cps[j + k - deg] }));
      for (let r = 1; r <= deg; r++)
        for (let j = deg; j >= r; j--) {
          const den = knots[j + 1 + k - r] - knots[j + k - deg];
          const a = den === 0 ? 0 : (t - knots[j + k - deg]) / den;
          dpts[j] = { x: (1 - a) * dpts[j - 1].x + a * dpts[j].x, y: (1 - a) * dpts[j - 1].y + a * dpts[j].y };
        }
      out.push(dpts[deg]);
    }
    return out;
  }
  const fp: Pt[] = (e.fitPoints || []).map(P);
  if (fp.length < 2) return cps;
  // Catmull-Rom through fit points
  const out: Pt[] = [];
  for (let i = 0; i < fp.length - 1; i++) {
    const p0 = fp[Math.max(0, i - 1)], p1 = fp[i], p2 = fp[i + 1], p3 = fp[Math.min(fp.length - 1, i + 2)];
    for (let s = 0; s < 12; s++) {
      const t = s / 12, t2 = t * t, t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  out.push(fp[fp.length - 1]);
  return out;
}

function textEnt(base: { layer: string; color: number; lt?: string }, t: Any): Entity | null {
  if (!t || typeof t.text !== 'string') return null;
  const h = t.textHeight || 2.5;
  const ha = t.halign ?? 0, va = t.valign ?? 0;
  const hasEnd = !!(t.endPoint && (t.endPoint.x || t.endPoint.y));
  const text = cleanText(t.text);
  let rot = t.rotation || 0, wf = t.xScale && t.xScale > 0 ? t.xScale : undefined;
  let align = (ha === 1 || ha === 4 ? 1 : ha === 2 ? 2 : 0) as 0 | 1 | 2;
  let p = (ha || va) && hasEnd ? P(t.endPoint) : P(t.startPoint);
  if ((ha === 3 || ha === 5) && hasEnd) {
    // aligned / fit: the text fills the line from the first to the second point
    const a = P(t.startPoint), b = P(t.endPoint), L = Math.hypot(b.x - a.x, b.y - a.y);
    rot = Math.atan2(b.y - a.y, b.x - a.x); align = 1; p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const w0 = textWidth(text, h);
    if (L > 0 && w0 > 0) wf = L / w0;
  }
  // we keep the baseline: move middle / top / bottom alignment points onto it
  const dy = ha === 4 || va === 2 ? -h / 2 : va === 3 ? -h : va === 1 ? h * 0.3 : 0;
  if (dy) p = { x: p.x - Math.sin(rot) * dy, y: p.y + Math.cos(rot) * dy };
  const te: Entity = { id: 0, ...base, type: 'text', p, h, rot, text, align };
  if (wf != null && Math.abs(wf - 1) > 1e-6) te.wf = wf;
  if (t.styleName && String(t.styleName).toUpperCase() !== 'STANDARD') te.style = String(t.styleName);
  return te;
}

function convertEnt(e: Any, rep: ImportReport): Entity[] {
  const ltIn = typeof e.lineType === 'string' ? e.lineType.toUpperCase() : '';
  const base: { layer: string; color: number; lt?: string } = { layer: e.layer || '0', color: e.colorIndex ?? BYLAYER };
  if (ltIn && ltIn !== 'BYLAYER') base.lt = ltIn;
  const flipZ = e.extrusionDirection && e.extrusionDirection.z < 0;
  const fx = (p: Pt): Pt => (flipZ ? { x: -p.x, y: p.y } : p);
  const skip = () => { rep.skipped[e.type] = (rep.skipped[e.type] || 0) + 1; return []; };
  switch (e.type) {
    case 'LINE': return [{ id: 0, ...base, type: 'line', p1: P(e.startPoint), p2: P(e.endPoint) }];
    case 'CIRCLE': return [{ id: 0, ...base, type: 'circle', c: fx(P(e.center)), r: e.radius }];
    case 'ARC': {
      let a1 = e.startAngle, a2 = e.endAngle;
      if (flipZ) [a1, a2] = [Math.PI - a2, Math.PI - a1];
      return [{ id: 0, ...base, type: 'arc', c: fx(P(e.center)), r: e.radius, a1: normAng(a1), a2: normAng(a2) }];
    }
    case 'LWPOLYLINE': {
      const vs = e.vertices || [];
      if (!vs.length) return [];
      const closed = !!(e.flag & 1) || !!(e.flag & 512);
      let pts = vs.map((v: Any) => fx(P(v)));
      let bulges = vs.map((v: Any) => (flipZ ? -(v.bulge || 0) : v.bulge || 0));
      if (!closed) bulges[bulges.length - 1] = 0;
      if (pts.length === 1) pts = [pts[0], pts[0]], bulges = [0, 0];
      return [{ id: 0, ...base, type: 'poly', pts, bulges, closed }];
    }
    case 'POLYLINE2D': {
      if (e.flag & 64) return pfaceToSolid(base, e);
      const vs = (e.vertices || []).filter((v: Any) => !(v.flag & 128) || (v.flag & 64));
      if (vs.length < 2) return [];
      return [{ id: 0, ...base, type: 'poly', pts: vs.map(P), bulges: vs.map((v: Any) => v.bulge || 0), closed: !!(e.flag & 1) }];
    }
    case 'POLYLINE3D': {
      const vs = e.vertices || [];
      if (vs.length < 2) return [];
      return [{ id: 0, ...base, type: 'poly', pts: vs.map(P), bulges: vs.map(() => 0), closed: !!(e.flag & 1) }];
    }
    case 'TEXT': { const t = textEnt(base, e); return t ? [t] : []; }
    case '3DFACE': {
      const c = [e.corner1, e.corner2, e.corner3, e.corner4 ?? e.corner3].map((p: Any) => [p.x, p.y, p.z ?? 0]);
      const pos = [...c[0], ...c[1], ...c[2], ...c[0], ...c[2], ...c[3]];
      const m = weld(pos);
      return m.f.length ? [{ id: 0, ...base, type: 'solid', v: m.v, f: m.f, kind: '3D 면' }] : [];
    }
    case 'MESH': {
      const pos = Array.from(e.vertices as ArrayLike<number>), fl = e.faces as ArrayLike<number>, idx: number[] = [];
      for (let i = 0; i < fl.length;) { const k = fl[i++]; if (!k || i + k > fl.length) break; for (let j = 1; j + 1 < k; j++) idx.push(fl[i], fl[i + j], fl[i + j + 1]); i += k; }
      const m = weld(pos, idx);
      return m.f.length ? [{ id: 0, ...base, type: 'solid', v: m.v, f: m.f, kind: '메시' }] : [];
    }
    case 'ATTRIB': { const t = textEnt(base, e.text); return t ? [t] : []; }
    case 'MTEXT': {
      const lines = mtextLines(e.text || '');
      const h = e.textHeight || 2.5;
      const rot = e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0;
      const ap = e.attachmentPoint || 1;
      const align = (((ap - 1) % 3) as 0 | 1 | 2);
      const vrow = Math.floor((ap - 1) / 3); // 0 top, 1 middle, 2 bottom
      const lh = h * 1.667 * (e.lineSpacing || 1);
      const total = (lines.length - 1) * lh + h;
      const yOff = vrow === 0 ? -h : vrow === 1 ? total / 2 - h : total - h;
      const ip = P(e.insertionPoint);
      return lines.map((text, i) => ({
        id: 0, ...base, type: 'text' as const, h, rot, text, align,
        p: polar(ip, yOff - i * lh, rot + Math.PI / 2),
      }));
    }
    case 'INSERT': {
      const ins: Entity = { id: 0, ...base, type: 'insert', name: e.name, p: fx(P(e.insertionPoint)), sx: (flipZ ? -1 : 1) * (e.xScale || 1), sy: e.yScale || 1, rot: flipZ ? Math.PI - (e.rotation || 0) : e.rotation || 0 };
      const out: Entity[] = [ins];
      const attrs: Record<string, string> = {};
      for (const a of e.attribs || []) if (a.tag) attrs[String(a.tag).toUpperCase()] = a.text?.text ?? '';
      if (Object.keys(attrs).length) (ins as Entity & { attrs?: Record<string, string> }).attrs = attrs;
      // EZCAD symbols draw their attributes from the block definition; other blocks keep where each value sits
      // (world placement here; made relative to the block once all blocks are read: localizeAtts)
      if (/^EZ_/i.test(e.name || '')) return out;
      const atts: AttGeom[] = [];
      for (const a of e.attribs || []) {
        if (!a.tag) continue;
        const t = textEnt({ layer: a.layer || base.layer, color: a.colorIndex ?? BYLAYER }, a.text);
        if (!t || t.type !== 'text') continue;
        atts.push({ tag: String(a.tag).toUpperCase(), p: fx(t.p), h: t.h, rot: t.rot, align: t.align, ...((a.flags ?? 0) & 1 ? { hidden: true } : {}), ...(t.style ? { style: t.style } : {}) });
      }
      if (atts.length) (ins as InsertEnt).atts = atts;
      return out;
    }
    case 'DIMENSION':
      if (!e.name) return skip();
      return [{ id: 0, ...base, type: 'insert', name: e.name, p: { x: 0, y: 0 }, sx: 1, sy: 1, rot: 0 }];
    case 'POINT': return [{ id: 0, ...base, type: 'point', p: P(e.position) }];
    case 'ELLIPSE': {
      let t1 = e.startAngle ?? 0, t2 = e.endAngle ?? TAU;
      const major = P(e.majorAxisEndPoint);
      const c = P(e.center);
      if (flipZ) return [{ id: 0, ...base, type: 'ellipse', c: fx(c), major: { x: -major.x, y: major.y }, ratio: e.axisRatio, t1: -t2, t2: -t1 }];
      if (Math.abs(t2 - t1 - TAU) < 1e-9) { t1 = 0; t2 = TAU; }
      return [{ id: 0, ...base, type: 'ellipse', c, major, ratio: e.axisRatio, t1, t2 }];
    }
    case 'SPLINE': {
      const pts = splinePoints(e);
      if (pts.length < 2) return skip();
      return [{ id: 0, ...base, type: 'poly', pts, bulges: pts.map(() => 0), closed: false }];
    }
    case 'SOLID': case 'TRACE': {
      const c = [P(e.corner1), P(e.corner2), P(e.corner4 ?? e.corner3), P(e.corner3)];
      return [{ id: 0, ...base, type: 'fill', loops: [c] }];
    }
    case 'HATCH': {
      const loops: Pt[][] = [];
      for (const bp of e.boundaryPaths || []) {
        const loop: Pt[] = [];
        if (bp.vertices) for (const v of bp.vertices) loop.push(P(v));
        for (const ed of bp.edges || []) {
          if (ed.type === 1) { loop.push(P(ed.start)); }
          else if (ed.type === 2) {
            const c = P(ed.center); let a1 = ed.startAngle, a2 = ed.endAngle;
            if (ed.isCCW === false || ed.isCCW === 0) [a1, a2] = [-a1, -a2];
            const n = 16, sw = ed.isCCW === false || ed.isCCW === 0 ? -normAng(a1 - a2) : normAng(a2 - a1) || TAU;
            for (let i = 0; i < n; i++) loop.push(polar(c, ed.radius, a1 + (sw * i) / n));
          } else if (ed.type === 3) {
            loop.push(...ellipsePoints(P(ed.center), P(ed.majorAxisEndPoint), ed.minorAxisRatio ?? ed.lengthOfMinorAxis ?? 1, ed.startAngle, ed.endAngle).slice(0, -1));
          } else if (ed.type === 4) loop.push(...splinePoints(ed).slice(0, -1));
        }
        if (loop.length >= 3) loops.push(loop);
      }
      if (!loops.length) return skip();
      if (!e.solidFill) {
        // pattern hatch: show the boundary only (pattern rendering comes later)
        rep.skipped['HATCH 패턴(외곽선만)'] = (rep.skipped['HATCH 패턴(외곽선만)'] || 0) + 1;
        return loops.map(l => ({ id: 0, ...base, type: 'poly' as const, pts: l, bulges: l.map(() => 0), closed: true }));
      }
      return [{ id: 0, ...base, type: 'fill', loops }];
    }
    case 'ATTDEF': {
      // loose attribute definitions (not yet in a block) stay editable as tagged texts
      const t = textEnt(base, e.text ?? { text: e.tag, textHeight: e.textHeight, startPoint: e.startPoint, rotation: e.rotation });
      if (!t || t.type !== 'text') return [];
      return [{ ...t, text: e.tag || t.text, role: 'attdef', tag: e.tag || t.text, prompt: e.prompt || e.tag || '', def: e.text?.text ?? '', hidden: !!((e.flags ?? 0) & 1) }];
    }
    case 'VIEWPORT': case 'XLINE': case 'RAY': case '3DSOLID': case 'REGION': case 'WIPEOUT':
    case 'VIEWPORT': {
      const w = e.width ?? 0, h = e.height ?? 0, vh = e.viewHeight ?? 0;
      if (!(w > 0 && h > 0 && vh > 0)) return skip();
      return [{ id: 0, ...base, type: 'viewport', c: P(e.viewportCenter), w, h, vc: P(e.displayCenter ?? e.viewportCenter), scale: h / vh }];
    }
    default:
      return skip();
  }
}

export async function importBytes(bytes: Uint8Array, kind: 'dwg' | 'dxf', wasmDir?: string): Promise<{ d: Drawing; rep: ImportReport }> {
  const lib = await loadLib(wasmDir);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const raw = lib.dwg_read_data(ab, kind === 'dwg' ? Dwg_File_Type.DWG : Dwg_File_Type.DXF);
  if (raw === undefined) throw new Error('파일을 읽을 수 없습니다.');
  let db: Any;
  const xrefs = new Map<string, string>();
  const groupOf = new Map<string, string>();
  try {
    db = lib.convert(raw as Any);
    // groups (GROUP): members select together, as in AutoCAD
    try {
      let n = 0;
      for (const g of lib.dwg_getall_object_by_type(raw as Any, Dwg_Object_Type.DWG_TYPE_GROUP)) {
        n++;
        const val = (f: string) => { const r = lib.dwg_dynapi_entity_value(g as Any, f) as Any; return r?.success ? r.data : undefined; };
        if (val('selectable') === 0) continue;
        const count = Number(val('num_groups') ?? 0), ptr = val('groups');
        if (!count || !ptr) continue;
        const name = String(val('name') || '') || `*A${n}`;
        for (const r of lib.dwg_ptr_to_object_ref_ptr_array(ptr, count)) {
          const h = lib.dwg_ref_get_absref(r);
          if (h != null && !groupOf.has(h.toString(16).toUpperCase())) groupOf.set(h.toString(16).toUpperCase(), name);
        }
      }
    } catch { /* files without groups */ }
    // external references: block headers that carry a path
    try {
      for (const tio of lib.dwg_getall_object_by_type(raw as Any, Dwg_Object_Type.DWG_TYPE_BLOCK_HEADER)) {
        const path = lib.dwg_dynapi_entity_data<string>(tio as Any, 'xref_pname');
        if (!path) continue;
        const name = (lib.dwg_entity_block_header_get_block(tio as Any) as Any)?.name || lib.dwg_dynapi_entity_data<string>(tio as Any, 'name');
        if (name) xrefs.set(String(name), String(path));
      }
    } catch { /* older files */ }
  } finally { try { lib.dwg_free(raw as Any); } catch { /* ignore */ } }
  const paper = kind === 'dxf' ? scanDxfPaper(new TextDecoder().decode(bytes)) : undefined;
  if (kind === 'dxf') for (const [n, p] of scanDxfXrefs(new TextDecoder().decode(bytes))) if (!xrefs.has(n)) xrefs.set(n, p);
  const d = fromDatabase(db, paper, groupOf);
  repairNames(d);
  localizeAtts(d);
  if (kind === 'dxf') {
    // (plot settings texts are taken out after the meshes below)
    // replace the meshes LibreDWG could not read with our own parse
    const pf = scanDxfPfaces(new TextDecoder().decode(bytes));
    if (pf.length) {
      const before = d.modelEnts.length;
      d.modelEnts = d.modelEnts.filter(e => !(e.type === 'solid' && e.kind === '폴리면 메시'));
      lastReport.imported += pf.length - (before - d.modelEnts.length);
      for (const e of pf) d.modelEnts.push({ ...e, id: d.newId() });
    }
  }
  takePlotSet(d);
  for (const [n, p] of xrefs) {
    const b = d.blocks.get(n) ?? [...d.blocks.values()].find(x => x.name.toUpperCase() === n.toUpperCase());
    if (b) { b.xref = { path: p, status: 'unloaded' }; b.ents = []; }
    else d.blocks.set(n, { name: n, base: { x: 0, y: 0 }, ents: [], xref: { path: p, status: 'unloaded' } });
  }
  return { d, rep: lastReport };
}

const MANGLED = /_U\+([0-9A-Fa-f]{4})/g;
const unmangle = (s: string) => s.replace(MANGLED, (_, h) => String.fromCharCode(parseInt(h, 16)));
/** Drawings saved by EZCAD up to v1.4.4 turned Korean names into _U+XXXX...: give them their names back. */
export function repairNames(d: Drawing) {
  const bad = (s: string | undefined) => !!s && /_U\+[0-9A-Fa-f]{4}/.test(s);
  if (!d.layers.some(l => bad(l.name)) && ![...d.blocks.keys()].some(bad) && !d.textStyles.some(t => bad(t.name)) && !d.dimStyles.some(t => bad(t.name))) return;
  for (const l of d.layers) l.name = unmangle(l.name);
  for (const t of d.textStyles) t.name = unmangle(t.name);
  for (const t of d.dimStyles) t.name = unmangle(t.name);
  if (bad(d.currentLayer)) d.currentLayer = unmangle(d.currentLayer);
  const fix = (e: Entity) => {
    if (bad(e.layer)) e.layer = unmangle(e.layer);
    if (e.type === 'insert' && bad(e.name)) e.name = unmangle(e.name);
    if ((e.type === 'text' || e.type === 'dim') && bad(e.style)) e.style = unmangle(e.style!);
  };
  const blocks = [...d.blocks.values()];
  d.blocks.clear();
  for (const b of blocks) { b.name = unmangle(b.name); b.ents.forEach(fix); d.blocks.set(b.name, b); }
  d.ents.forEach(fix);
  for (const L of d.layouts) if (L.ents !== d.ents) L.ents.forEach(fix);
}

/** For DXF files: which top-level ENTITIES records are in paper space (group 67 = 1), and the paper limits.
 *  (LibreDWG's DXF reader drops the paper-space flag of R12 files.) */
export function scanDxfPaper(txt: string): { flags: boolean[]; limmax?: Pt } | undefined {
  const lines = txt.split(/\r?\n/);
  let i = 0, inEnt = false;
  const flags: boolean[] = [];
  let cur = -1, limmax: Pt | undefined;
  for (; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim(), val = lines[i + 1].trim();
    if (code === '9' && val === '$PLIMMAX') {
      const x = parseFloat(lines[i + 3]), y = parseFloat(lines[i + 5]);
      if (x > 0 && y > 0) limmax = { x, y };
    }
    if (code === '2' && val === 'ENTITIES') { inEnt = true; continue; }
    if (!inEnt) continue;
    if (code === '0') {
      if (val === 'ENDSEC') break;
      if (val === 'VERTEX' || val === 'SEQEND' || val === 'ATTRIB') { cur = -1; continue; }
      flags.push(false); cur = flags.length - 1;
    } else if (code === '67' && cur >= 0 && val === '1') flags[cur] = true;
  }
  return flags.some(f => f) ? { flags, limmax } : undefined;
}

/** Polyface meshes (POLYLINE 70 & 64) in model space of a DXF file. LibreDWG's DXF reader drops their face records. */
export function scanDxfPfaces(txt: string): Entity[] {
  const lines = txt.split(/\r?\n/);
  const out: Entity[] = [];
  let inEnt = false;
  type Rec = { type: string; g: Map<number, string> };
  const recs: Rec[] = [];
  let cur: Rec | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10), val = lines[i + 1].trim();
    if (code === 2 && val === 'ENTITIES' && !cur) { inEnt = true; continue; }
    if (!inEnt) continue;
    if (code === 0) {
      if (val === 'ENDSEC') break;
      cur = { type: val, g: new Map() };
      recs.push(cur);
    } else if (cur && !cur.g.has(code)) cur.g.set(code, val);
  }
  for (let r = 0; r < recs.length; r++) {
    const pl = recs[r];
    if (pl.type !== 'POLYLINE' || !((+(pl.g.get(70) ?? 0)) & 64) || pl.g.get(67) === '1') continue;
    const pos: number[] = [], idx: number[] = [];
    let k = r + 1;
    for (; k < recs.length && recs[k].type === 'VERTEX'; k++) {
      const v = recs[k].g, fl = +(v.get(70) ?? 0);
      if ((fl & 192) === 192) pos.push(+(v.get(10) ?? 0), +(v.get(20) ?? 0), +(v.get(30) ?? 0));
      else if (fl & 128) {
        const q = [71, 72, 73, 74].map(c => Math.abs(+(v.get(c) ?? 0)) - 1).filter(n => n >= 0);
        for (let j = 1; j + 1 < q.length; j++) idx.push(q[0], q[j], q[j + 1]);
      }
    }
    r = k;
    const m = weld(pos, idx.filter(n => n < pos.length / 3).length === idx.length ? idx : []);
    if (!m.f.length) continue;
    const color = pl.g.has(62) ? +pl.g.get(62)! : BYLAYER;
    out.push({ id: 0, type: 'solid', layer: pl.g.get(8) ?? '0', color, ...(pl.g.has(6) ? { lt: pl.g.get(6) } : {}), v: m.v, f: m.f, g: groupFaces(m.v, m.f), kind: '폴리면 메시' } as Entity);
  }
  return out;
}

/** BLOCK records flagged as xref (70 & 4) with their path (group 1). */
export function scanDxfXrefs(txt: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = txt.split(/\r?\n/);
  let inBlk = false, name = '', flags = 0, path = '';
  const flush = () => { if (inBlk && name && (flags & 4) && path) out.set(name, path); };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim(), val = lines[i + 1].trim();
    if (code === '0') { flush(); inBlk = val === 'BLOCK'; name = ''; flags = 0; path = ''; if (val === 'ENDSEC' && out.size) { /* keep scanning other sections */ } continue; }
    if (!inBlk) continue;
    if (code === '2') name = val; else if (code === '70') flags = parseInt(val) || 0; else if (code === '1') path = lines[i + 1].replace(/\r$/, '');
  }
  return out;
}

/** View height and center from an R12 VIEWPORT's ACAD MVIEW xdata. */
function mviewXdata(e: Any): { vh: number; vc: Pt } | null {
  for (const x of e.xdata || []) {
    const v = (x.value || []) as Any[];
    if (!v.some(t => t.code === 1000 && t.value === 'MVIEW')) continue;
    const nums = v.filter(t => t.code === 1040).map(t => t.value as number);
    if (nums.length >= 4 && nums[1] > 0) return { vh: nums[1], vc: { x: nums[2], y: nums[3] } };
  }
  return null;
}

let lastReport: ImportReport = { imported: 0, skipped: {} };

/** Dimension styles of the file, so new dimensions and leaders get the drawing's own text size and scale. */
function readDimStyles(d: Drawing, db: Any) {
  const size = (v: unknown, def: number) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : def);
  const list: DimStyle[] = [];
  for (const s of (db.tables?.DIMSTYLE?.entries || []) as Any[]) {
    const D = DEFAULT_DIMSTYLE;
    if (!s.name || list.some(x => x.name.toUpperCase() === String(s.name).toUpperCase())) continue;
    list.push({ name: s.name, txt: size(s.DIMTXT, D.txt), asz: size(s.DIMASZ, D.asz), exo: size(s.DIMEXO, D.exo), exe: size(s.DIMEXE, D.exe), gap: size(Math.abs(s.DIMGAP), D.gap),
      dec: s.DIMDEC > 0 && s.DIMDEC <= 8 ? s.DIMDEC : D.dec, scale: size(s.DIMSCALE, 1), post: typeof s.DIMPOST === 'string' ? s.DIMPOST.replace('<>', '') : '' });
  }
  if (!list.length) return;
  d.dimStyles = list;
  const h = db.header ?? {};
  const cur = list.find(s => s.name.toUpperCase() === String(h.DIMSTYLE ?? '').toUpperCase()) ?? list.find(s => s.name.toUpperCase() === 'ISO-25') ?? list[0];
  d.currentDimStyle = cur.name;
  // an overall scale set without saving it to the style (DIMSCALE typed in AutoCAD) is only in the header
  cur.scale = size(h.DIMSCALE, cur.scale);
}

export function fromDatabase(db: Any, dxfPaper?: { flags: boolean[]; limmax?: Pt }, groupOf?: Map<string, string>): Drawing {
  const d = new Drawing();
  const rep: ImportReport = { imported: 0, skipped: {} };
  const iu = db.header?.INSUNITS;
  if (typeof iu === 'number' && iu >= 0 && iu < 25) d.insunits = iu;
  d.layers = [];
  for (const l of db.tables?.LAYER?.entries || []) {
    d.layers.push({ name: l.name, color: Math.abs(l.colorIndex ?? 7) || 7, on: !l.off && !l.frozen && (l.colorIndex ?? 1) >= 0, locked: !!l.locked, linetype: (l.lineType || 'CONTINUOUS').toUpperCase() });
  }
  if (!d.layer('0')) d.layers.unshift({ name: '0', color: 7, on: true, locked: false, linetype: 'CONTINUOUS' });
  for (const st of db.tables?.STYLE?.entries || []) {
    if (!st.name || /^standard$/i.test(st.name)) continue;
    const ob = st.obliqueAngle || 0;
    d.textStyles.push({ name: st.name, font: /batang|myungjo|serif/i.test(st.font || '') ? 'batang' : /romans|simplex|txt|mono/i.test(st.font || '') ? 'mono' : '',
      height: st.fixedTextHeight || 0, width: st.widthFactor || 1, oblique: Math.abs(ob) > 2 * Math.PI ? ob : (ob * 180) / Math.PI });
  }
  readDimStyles(d, db);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) {
    if (/^\*(Model|Paper)_Space/i.test(b.name)) continue;
    const blk: Block = { name: b.name, base: P(b.basePoint), ents: [] };
    for (const e of b.entities || []) for (const c of convertEnt(e, rep)) {
      if (c.type === 'text' && c.role === 'attdef') {
        // attribute definitions belong to the block (shown through each insert's values), not drawn as text
        const t = c as TextEnt & { tag?: string; prompt?: string; def?: string; hidden?: boolean };
        (blk.attdefs ??= []).push({ tag: String(t.tag ?? t.text).toUpperCase(), prompt: t.prompt || String(t.tag ?? ''), p: t.p, h: t.h, align: t.align, def: t.def ?? '', hidden: t.hidden });
        continue;
      }
      c.id = d.newId(); blk.ents.push(c);
    }
    d.blocks.set(b.name, blk);
  }
  // EZCAD electrical symbols / title block: rebuild definitions (attribute definitions, terminals)
  for (const name of [...d.blocks.keys()]) {
    if (!/^EZ_/.test(name)) continue;
    const s = symbolByKind(name.slice(3));
    if (s) { d.blocks.delete(name); ensureSymbolBlock(d, s); }
    else if (name === 'EZ_TITLE_A3') { d.blocks.delete(name); ensureTitleBlock(d); }
  }
  // model space vs. paper space (layouts): entities are split by their owning block record
  const records = (db.tables?.BLOCK_RECORD?.entries || []) as Any[];
  const paperOwner = new Map<string, Layout>();
  const layoutObjs = ((db.objects?.LAYOUT || []) as Any[]).filter(l => l.layoutName && !/^model$/i.test(l.layoutName)).sort((a, b) => (a.tabOrder ?? 0) - (b.tabOrder ?? 0));
  const layouts: Layout[] = [];
  for (const lo of layoutObjs) {
    const ps = lo.plotSettings;
    let pw = ps?.paperWidth || 0, ph = ps?.paperHeight || 0;
    if (ps && ((ps.plotRotation ?? 0) % 2 === 1)) [pw, ph] = [ph, pw];
    if (!(pw > 1 && ph > 1)) { pw = (lo.maxLimit?.x ?? 420) - (lo.minLimit?.x ?? 0); ph = (lo.maxLimit?.y ?? 297) - (lo.minLimit?.y ?? 0); }
    if (!(pw > 1 && ph > 1)) { pw = 420; ph = 297; }
    const L: Layout = { name: lo.layoutName, paper: paperName(pw, ph), pw, ph, ents: [] };
    layouts.push(L);
    if (lo.paperSpaceTableId) paperOwner.set(String(lo.paperSpaceTableId), L);
  }
  for (const r of records) {
    if (!/^\*Paper_Space/i.test(r.name) || paperOwner.has(String(r.handle))) continue;
    if (!(db.entities || []).some((e: Any) => String(e.ownerBlockRecordSoftId) === String(r.handle))) continue;
    const L: Layout = { name: `배치${layouts.length + 1}`, paper: 'A3', pw: 420, ph: 297, ents: [] };
    layouts.push(L); paperOwner.set(String(r.handle), L);
  }
  // DXF (R12) paper space: flagged by our own scan of group 67
  let dxfL: Layout | null = null;
  if (dxfPaper && !layouts.length && dxfPaper.flags.length === (db.entities || []).filter((e: Any) => e.type !== 'ATTRIB').length) {
    const pw = dxfPaper.limmax?.x ?? 420, ph = dxfPaper.limmax?.y ?? 297;
    dxfL = { name: '배치1', paper: paperName(pw, ph), pw, ph, ents: [] };
    layouts.push(dxfL);
  }
  let top = -1;
  let lastInsert: Any = null;
  let target: Entity[] = d.ents;
  const firstVp = new Set<Layout>();
  for (const e of db.entities || []) {
    if (e.type === 'ATTRIB') {
      // DXF readers may list an insert's attributes again as separate entities: they are already handled with the insert
      if (lastInsert?.attribs?.some((a: Any) => a.tag === e.tag && (a.text?.text ?? '') === (e.text?.text ?? ''))) continue;
      if ((e.flags ?? 0) & 1) continue; // invisible attribute
    } else {
      lastInsert = e.type === 'INSERT' ? e : null;
      top++;
      const L = dxfL ? (dxfPaper!.flags[top] ? dxfL : undefined) : paperOwner.get(String(e.ownerBlockRecordSoftId ?? ''));
      if (L && e.type === 'VIEWPORT' && !(e.viewHeight > 0)) {
        const mv = mviewXdata(e);
        if (mv) { e.viewHeight = mv.vh; e.displayCenter = mv.vc; }
      }
      target = L ? L.ents : d.ents;
      if (L && e.type === 'VIEWPORT' && !firstVp.has(L)) { firstVp.add(L); continue; } // the layout's own paper viewport
      if (!L && e.type === 'VIEWPORT') continue;
    }
    const grp = groupOf?.size ? groupOf.get(String(e.handle ?? '').toUpperCase()) : undefined;
    for (const c of convertEnt(e, rep)) {
      c.id = d.newId();
      if (grp) c.grp = grp;
      target.push(c);
      rep.imported++;
      d.ensureLayer(c.layer);
    }
  }
  if (layouts.length) d.layouts = layouts;
  lastReport = rep;
  return d;
}

// ---------------- DXF export (R12) ----------------
/** Encode non-ASCII characters as \U+XXXX so AutoCAD reads Korean regardless of codepage. */
export function dxfStr(s: string): string {
  let o = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 128) o += ch;
    else if (c <= 0xffff) o += '\\U+' + c.toString(16).toUpperCase().padStart(4, '0');
    else o += '?';
  }
  return o;
}

/** Standard paper name for a size in mm (either orientation), else 'custom'. */
export function paperName(w: number, h: number): string {
  for (const [n, [a, b]] of Object.entries(PAPERS)) if ((Math.abs(a - w) < 2 && Math.abs(b - h) < 2) || (Math.abs(a - h) < 2 && Math.abs(b - w) < 2)) return n;
  return '사용자';
}

// characters AutoCAD does not allow in names are replaced first: replacing after encoding turned the backslash of
// \U+XXXX into '_', and every Korean layer/block name came back as _U+XXXX... (repairNames fixes such files)
const safeName = (s: string) => dxfStr(s.replace(/[<>/\\":;?*|=`]/g, '_'));

class W {
  out: string[] = [];
  /** Finished parts of the file: joining every 100k lines keeps memory low on very big drawings
   * (one array of tens of millions of small strings ran out of memory at ~2.7M entities). */
  chunks: string[] = [];
  /** When on, every entity record (group 0) gets a handle (group 5). Without handles LibreDWG's DXF
   * reader slows down quadratically: a 270k-entity drawing took over 4 minutes to open instead of ~8 s. */
  handles = false;
  nextHandle = 0x100;
  g(code: number, v: string | number) {
    this.out.push(String(code).padStart(3, ' '), typeof v === 'number' ? numStr(v) : v);
    if (code === 0 && this.handles && v !== 'ENDSEC') this.out.push('  5', (this.nextHandle++).toString(16).toUpperCase());
    if (this.out.length >= 100000) { this.chunks.push(this.out.join('\r\n') + '\r\n'); this.out = []; }
  }
  pt(p: Pt, base = 10) { this.g(base, p.x); this.g(base + 10, p.y); this.g(base + 20, 0); }
  toString() { return this.chunks.join('') + this.out.join('\r\n') + '\r\n'; }
  /** Replace a placeholder value written earlier (e.g. $HANDSEED, known only at the end). */
  patch(placeholder: string, v: string) {
    const line = '\r\n' + placeholder + '\r\n';
    const i = this.chunks.findIndex(c => c.includes(line));
    if (i >= 0) this.chunks[i] = this.chunks[i].replace(line, '\r\n' + v + '\r\n');
    else { const j = this.out.indexOf(placeholder); if (j >= 0) this.out[j] = v; }
  }
}
const numStr = (v: number) => {
  if (Number.isInteger(v)) return String(v);
  const s = v.toFixed(10).replace(/0+$/, '');
  return s.endsWith('.') ? s + '0' : s;
};

const deg = (r: number) => (normAng(r) * 180) / Math.PI;

/** When set, written entities go to paper space (group 67 = 1). */
let paperSpace = false;

function writeViewport(w: W, layer: string, c: Pt, wd: number, ht: number, id: number, vc: Pt, viewH: number) {
  w.g(0, 'VIEWPORT'); w.g(8, safeName(layer)); w.g(67, 1); w.pt(c); w.g(40, wd); w.g(41, ht); w.g(68, id); w.g(69, id);
  w.g(1001, 'ACAD'); w.g(1000, 'MVIEW'); w.g(1002, '{'); w.g(1070, 16);
  w.g(1010, 0); w.g(1020, 0); w.g(1030, 0); // target
  w.g(1010, 0); w.g(1020, 0); w.g(1030, 1); // view direction
  w.g(1040, 0); w.g(1040, viewH); w.g(1040, vc.x); w.g(1040, vc.y);
  w.g(1040, 50); w.g(1040, 0); w.g(1040, 0); // lens, front, back clip
  w.g(1070, 0); w.g(1070, 100); w.g(1070, 1); w.g(1070, 3); w.g(1070, 0); w.g(1070, 0); w.g(1070, 0); w.g(1070, 0);
  w.g(1040, 0); w.g(1040, 0); w.g(1040, 0); w.g(1040, 10); w.g(1040, 10); w.g(1040, 10); w.g(1040, 10);
  w.g(1070, 0); w.g(1002, '{'); w.g(1002, '}'); w.g(1002, '}');
}

function writeEnt(w: W, d: Drawing, e: Entity) {
  const common = () => {
    w.g(8, safeName(e.layer));
    if (paperSpace) w.g(67, 1);
    const lt = (e.lt ?? 'BYLAYER').toUpperCase();
    if (lt !== 'BYLAYER' && (lt === 'BYBLOCK' || LINETYPES[lt])) w.g(6, lt);
    if (e.color !== BYLAYER) w.g(62, e.color);
  };
  switch (e.type) {
    case 'line': w.g(0, 'LINE'); common(); w.pt(e.p1); w.pt(e.p2, 11); break;
    case 'circle': w.g(0, 'CIRCLE'); common(); w.pt(e.c); w.g(40, e.r); break;
    case 'arc': w.g(0, 'ARC'); common(); w.pt(e.c); w.g(40, e.r); w.g(50, deg(e.a1)); w.g(51, deg(e.a2)); break;
    case 'poly':
      w.g(0, 'POLYLINE'); common(); w.g(66, 1); w.pt({ x: 0, y: 0 }); w.g(70, e.closed ? 1 : 0);
      e.pts.forEach((p, i) => {
        w.g(0, 'VERTEX'); w.g(8, safeName(e.layer)); w.pt(p);
        if (e.bulges[i]) w.g(42, e.bulges[i]);
      });
      w.g(0, 'SEQEND'); w.g(8, safeName(e.layer));
      break;
    case 'text':
      if (e.role === 'attdef') {
        w.g(0, 'ATTDEF'); common(); w.pt(e.p); w.g(40, e.h); w.g(1, dxfStr(e.def ?? '')); w.g(3, dxfStr(e.prompt ?? e.tag ?? '')); w.g(2, safeName(e.tag ?? e.text)); w.g(70, e.hidden ? 1 : 0);
        if (e.rot) w.g(50, deg(e.rot));
        if (e.align) { w.g(72, e.align); w.pt(e.p, 11); }
        break;
      }
      w.g(0, 'TEXT'); common(); w.pt(e.p); w.g(40, e.h); w.g(1, dxfStr(e.text));
      if (e.rot) w.g(50, deg(e.rot));
      if (e.style && !/^standard$/i.test(e.style)) {
        const ts = d.textStyle(e.style);
        w.g(7, safeName(ts.name));
        if (e.wf == null && ts.width !== 1) w.g(41, ts.width);
        if (ts.oblique) w.g(51, ts.oblique);
      }
      if (e.wf != null && e.wf !== 1) w.g(41, e.wf);
      if (e.align) { w.g(72, e.align); w.pt(e.p, 11); }
      break;
    case 'insert':
      w.g(0, 'INSERT'); common(); w.g(2, safeName(e.name));
      {
        const defs = d.blocks.get(e.name)?.attdefs;
        // tags to write: the block's attribute definitions, or the placements read with the insert
        const atts = e.atts?.length ? e.atts.map(a => ({ tag: a.tag, p: a.p, h: a.h, align: a.align })) : defs;
        const hasAtts = !!(atts?.length && e.attrs && d.blocks.get(e.name));
        if (hasAtts) w.g(66, 1);
        w.pt(e.p);
        if (e.sx !== 1) w.g(41, e.sx); if (e.sy !== 1) w.g(42, e.sy); if (e.rot) w.g(50, deg(e.rot));
        if (hasAtts) {
          const shown = insertAttrTexts(d, e);
          const b = d.blocks.get(e.name)!;
          const m = insertMatrix(e, b.base);
          for (const a of atts!) {
            const t = shown.find(x => x.tag === a.tag);
            const p = t?.p ?? apply(m, a.p);
            w.g(0, 'ATTRIB'); common(); w.pt(p); w.g(40, t?.h ?? a.h); w.g(1, dxfStr(e.attrs![a.tag] ?? '')); w.g(2, safeName(a.tag)); w.g(70, t ? 0 : 1);
            if (t?.rot) w.g(50, deg(t.rot));
            const al = t?.align ?? a.align;
            if (al) { w.g(72, al); w.pt(p, 11); }
          }
          w.g(0, 'SEQEND'); w.g(8, safeName(e.layer));
        }
      }
      break;
    case 'point': w.g(0, 'POINT'); common(); w.pt(e.p); break;
    case 'ellipse': {
      // R12 has no ELLIPSE: write as polyline
      const pts = ellipsePoints(e.c, e.major, e.ratio, e.t1, e.t2);
      writeEnt(w, d, { ...e, type: 'poly', pts, bulges: pts.map(() => 0), closed: false });
      break;
    }
    case 'dim': {
      // exploded dimension: lines, solid arrowheads, text
      const g = dimGeometry(e, d.dimStyle(e.style));
      for (const l of g.lines) writeEnt(w, d, { ...e, type: 'line', p1: l[0], p2: l[1], lt: undefined });
      for (const a of g.arrows) { w.g(0, 'SOLID'); common(); w.pt(a[0]); w.pt(a[1], 11); w.pt(a[2], 12); w.pt(a[2], 13); }
      writeEnt(w, d, { ...e, type: 'text', p: g.textPos, h: g.h, rot: g.rot, text: g.text, align: 1, style: undefined, lt: undefined });
      break;
    }
    case 'viewport': break; // written by exportDxf (paper space only)
    case 'solid': {
      // R12 polyface mesh; edges that are not sharp are written invisible (negative index)
      const n = e.v.length / 3, nf = e.f.length / 3;
      const sharp = new Set(featureEdges(e.v, e.f, e.g).map(([a, b]) => `${a},${b}`));
      const vis = (a: number, b: number) => sharp.has(a < b ? `${a},${b}` : `${b},${a}`);
      w.g(0, 'POLYLINE'); common(); w.g(66, 1); w.pt({ x: 0, y: 0 }); w.g(70, 64); w.g(71, n); w.g(72, nf);
      for (let i = 0; i < n; i++) {
        w.g(0, 'VERTEX'); w.g(8, safeName(e.layer)); w.g(10, e.v[i * 3]); w.g(20, e.v[i * 3 + 1]); w.g(30, e.v[i * 3 + 2]); w.g(70, 192);
      }
      for (let t = 0; t < e.f.length; t += 3) {
        const [a, b, c] = [e.f[t], e.f[t + 1], e.f[t + 2]];
        w.g(0, 'VERTEX'); w.g(8, safeName(e.layer)); w.pt({ x: 0, y: 0 }); w.g(70, 128);
        w.g(71, (a + 1) * (vis(a, b) ? 1 : -1)); w.g(72, (b + 1) * (vis(b, c) ? 1 : -1)); w.g(73, (c + 1) * (vis(c, a) ? 1 : -1));
      }
      w.g(0, 'SEQEND'); w.g(8, safeName(e.layer));
      break;
    }
    case 'fill':
      for (const loop of e.loops) {
        if (!e.wipe && (loop.length === 4 || loop.length === 3)) {
          w.g(0, 'SOLID'); common(); w.pt(loop[0]); w.pt(loop[1], 11); w.pt(loop[3] ?? loop[2], 12); w.pt(loop[2], 13);
        } else writeEnt(w, d, { ...e, type: 'poly', pts: loop, bulges: loop.map(() => 0), closed: true });
      }
      break;
  }
}

// ---- plot settings stored in the drawing: hidden texts on an off layer (survives DXF and DWG conversion) ----
export const PLOTSET_LAYER = 'EZCAD_PLOTSET';
const b64e = (t: string) => { const b = new TextEncoder().encode(t); let s = ''; for (const c of b) s += String.fromCharCode(c); return btoa(s); };
const b64d = (t: string) => new TextDecoder().decode(Uint8Array.from(atob(t), c => c.charCodeAt(0)));
/** Pull the plot settings texts out of an imported drawing into d.plotSet. */
export function takePlotSet(d: Drawing) {
  const parts: string[] = [];
  let n = 0;
  const keep = d.modelEnts.filter(e => {
    if (e.layer.toUpperCase() !== PLOTSET_LAYER) return true;
    const m = e.type === 'text' ? /^EZPLOT1\|(\d+)\|(\d+)\|(.*)$/.exec(e.text) : null;
    if (m) { parts[+m[1]] = m[3]; n = +m[2]; }
    return false;
  });
  if (keep.length !== d.modelEnts.length) d.modelEnts = keep;
  d.layers = d.layers.filter(l => l.name.toUpperCase() !== PLOTSET_LAYER);
  if (n && parts.filter(x => x !== undefined).length === n) {
    try { d.plotSet = JSON.parse(b64d(parts.join(''))); } catch { /* damaged: ignore */ }
  }
}

export function exportDxf(d: Drawing): string {
  if (!d.plotSet) return exportDxfRaw(d);
  const data = b64e(JSON.stringify(d.plotSet));
  const chunks = data.match(/.{1,200}/g) ?? [];
  const added = chunks.map((c, i) => ({ id: d.newId(), type: 'text' as const, layer: PLOTSET_LAYER, color: 7, p: { x: 0, y: -i }, h: 0.1, rot: 0, text: `EZPLOT1|${i}|${chunks.length}|${c}`, align: 0 as const }));
  const layers = d.layers;
  const model = d.modelEnts;
  d.layers = [...layers, { name: PLOTSET_LAYER, color: 8, on: false, locked: false, linetype: 'CONTINUOUS' }];
  d.modelEnts = [...model, ...added];
  try { return exportDxfRaw(d); } finally { d.layers = layers; d.modelEnts = model; }
}

function exportDxfRaw(d: Drawing): string {
  const w = new W();
  // HEADER
  w.g(0, 'SECTION'); w.g(2, 'HEADER');
  w.g(9, '$ACADVER'); w.g(1, 'AC1009');
  w.g(9, '$INSUNITS'); w.g(70, d.insunits);
  w.g(9, '$CLAYER'); w.g(8, safeName(d.currentLayer));
  w.g(9, '$LTSCALE'); w.g(40, d.ltscale);
  const ds = d.dimStyle(d.currentDimStyle);
  if (ds) { w.g(9, '$DIMSCALE'); w.g(40, ds.scale); w.g(9, '$DIMTXT'); w.g(40, ds.txt); w.g(9, '$DIMASZ'); w.g(40, ds.asz); w.g(9, '$DIMSTYLE'); w.g(2, safeName(ds.name)); }
  w.g(9, '$HANDLING'); w.g(70, 1);
  w.g(9, '$HANDSEED'); w.g(5, 'EZCAD_HANDSEED'); // filled in once all entity handles are known
  d.syncLayout();
  const paperL = d.layouts.find(l => l.ents.length);
  if (paperL) {
    w.g(9, '$TILEMODE'); w.g(70, 1);
    w.g(9, '$PLIMMIN'); w.g(10, 0); w.g(20, 0);
    w.g(9, '$PLIMMAX'); w.g(10, paperL.pw); w.g(20, paperL.ph);
  }
  w.g(0, 'ENDSEC');
  // TABLES
  w.g(0, 'SECTION'); w.g(2, 'TABLES');
  w.g(0, 'TABLE'); w.g(2, 'APPID'); w.g(70, 1);
  w.g(0, 'APPID'); w.g(2, 'ACAD'); w.g(70, 0);
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE'); w.g(2, 'LTYPE'); w.g(70, LT_NAMES.length);
  for (const name of LT_NAMES) {
    const lt = LINETYPES[name];
    w.g(0, 'LTYPE'); w.g(2, name); w.g(70, 0); w.g(3, name === 'CONTINUOUS' ? 'Solid line' : name); w.g(72, 65); w.g(73, lt.pat.length);
    w.g(40, lt.pat.reduce((a, b) => a + Math.abs(b), 0));
    for (const v of lt.pat) w.g(49, v);
  }
  w.g(0, 'ENDTAB');
  const hostLayers = d.layers.filter(l => !l.name.includes('|')); // xref-dependent layers come back with the xref
  w.g(0, 'TABLE'); w.g(2, 'LAYER'); w.g(70, hostLayers.length);
  for (const l of hostLayers) {
    w.g(0, 'LAYER'); w.g(2, safeName(l.name)); w.g(70, l.locked ? 4 : 0); w.g(62, l.on ? l.color : -l.color); w.g(6, LINETYPES[(l.linetype || '').toUpperCase()] ? l.linetype.toUpperCase() : 'CONTINUOUS');
  }
  w.g(0, 'ENDTAB');
  const tstyles = d.textStyles.filter(t => !/^standard$/i.test(t.name));
  w.g(0, 'TABLE'); w.g(2, 'STYLE'); w.g(70, 1 + tstyles.length);
  w.g(0, 'STYLE'); w.g(2, 'STANDARD'); w.g(70, 0); w.g(40, 0); w.g(41, 1); w.g(50, 0); w.g(71, 0); w.g(42, 2.5); w.g(3, 'txt'); w.g(4, '');
  for (const t of tstyles) {
    w.g(0, 'STYLE'); w.g(2, safeName(t.name)); w.g(70, 0); w.g(40, t.height || 0); w.g(41, t.width || 1); w.g(50, t.oblique || 0); w.g(71, 0); w.g(42, t.height || 2.5);
    w.g(3, t.font === 'mono' ? 'romans' : 'txt'); w.g(4, '');
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE'); w.g(2, 'DIMSTYLE'); w.g(70, d.dimStyles.length);
  for (const s of d.dimStyles) {
    w.g(0, 'DIMSTYLE'); w.g(2, safeName(s.name)); w.g(70, 0); w.g(3, dxfStr(s.post)); w.g(4, ''); w.g(5, ''); w.g(6, ''); w.g(7, '');
    w.g(40, s.scale); w.g(41, s.asz); w.g(42, s.exo); w.g(43, 3.75); w.g(44, s.exe); w.g(140, s.txt); w.g(141, 2.5); w.g(144, 1); w.g(146, 1); w.g(147, s.gap);
    w.g(73, 0); w.g(74, 0); w.g(77, 1); w.g(78, 8); w.g(172, 1);
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'ENDSEC');
  // BLOCKS (only blocks that are referenced)
  const used = new Set<string>();
  const visit = (ents: Entity[]) => { for (const e of ents) if (e.type === 'insert' && !used.has(e.name)) { used.add(e.name); const b = d.blocks.get(e.name); if (b && !b.xref) visit(b.ents); } };
  visit(d.modelEnts);
  if (paperL) visit(paperL.ents);
  w.g(0, 'SECTION'); w.g(2, 'BLOCKS');
  for (const name of used) {
    const b = d.blocks.get(name);
    if (!b) continue;
    const anon = name.startsWith('*');
    if (b.xref) {
      // external reference: AutoCAD loads the file from the path
      w.g(0, 'BLOCK'); w.g(8, '0'); w.g(2, safeName(name)); w.g(70, 4); w.pt(b.base); w.g(3, safeName(name)); w.g(1, b.xref.path);
      w.g(0, 'ENDBLK'); w.g(8, '0');
      continue;
    }
    w.g(0, 'BLOCK'); w.g(8, '0'); w.g(2, anon ? '*U' + safeName(name.slice(2)) : safeName(name)); w.g(70, anon ? 1 : b.attdefs?.length ? 2 : 0); w.pt(b.base); w.g(3, anon ? '*U' + safeName(name.slice(2)) : safeName(name));
    for (const e of b.ents) writeEnt(w, d, e);
    for (const a of b.attdefs ?? []) {
      w.g(0, 'ATTDEF'); w.g(8, '0'); w.pt(a.p); w.g(40, a.h); w.g(1, dxfStr(a.def)); w.g(3, dxfStr(a.prompt)); w.g(2, safeName(a.tag)); w.g(70, a.hidden ? 1 : 0);
      if (a.align) { w.g(72, a.align); w.pt(a.p, 11); }
    }
    w.g(0, 'ENDBLK'); w.g(8, '0');
  }
  w.g(0, 'ENDSEC');
  // ENTITIES
  w.g(0, 'SECTION'); w.g(2, 'ENTITIES');
  w.handles = true;
  const writeAll = (ents: Entity[]) => { for (const e of ents) {
    if (e.type === 'insert' && e.name.startsWith('*')) {
      // anonymous blocks (dimensions, tables) are written exploded for compatibility
      const b = d.blocks.get(e.name);
      if (!b) continue;
      const m = insertMatrix(e, b.base);
      for (const be of b.ents) {
        const c = JSON.parse(JSON.stringify(be)) as Entity;
        transformForExport(c, m);
        if (c.layer === '0') c.layer = e.layer;
        writeEnt(w, d, c);
      }
      continue;
    }
    writeEnt(w, d, e);
  } };
  writeAll(d.modelEnts);
  if (paperL) {
    paperSpace = true;
    try {
      // overall paper viewport (id 1), then the layout's viewports
      writeViewport(w, '0', { x: paperL.pw / 2, y: paperL.ph / 2 }, paperL.pw * 1.1, paperL.ph * 1.1, 1, { x: paperL.pw / 2, y: paperL.ph / 2 }, paperL.ph * 1.1);
      let id = 2;
      for (const v of paperL.ents) if (v.type === 'viewport') writeViewport(w, v.layer, v.c, v.w, v.h, id++, v.vc, v.h / v.scale);
      writeAll(paperL.ents.filter(e => e.type !== 'viewport'));
    } finally { paperSpace = false; }
  }
  w.handles = false;
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');
  w.patch('EZCAD_HANDSEED', w.nextHandle.toString(16).toUpperCase());
  return w.toString();
}

function transformForExport(e: Entity, m: ReturnType<typeof insertMatrix>) { transformEnt(e, m); }


/** Imported attribute placements are in world coordinates: make them relative to their block (so they follow the insert). */
function localizeAtts(d: Drawing) {
  const fix = (ents: Entity[]) => {
    for (const e of ents) {
      if (e.type !== 'insert' || !e.atts?.length) continue;
      const b = d.blocks.get(e.name);
      if (!b) { delete e.atts; continue; }
      const inv = matInvert(insertMatrix(e, b.base));
      const s = Math.sqrt(Math.abs(e.sx * e.sy)) || 1;
      e.atts = e.atts.map(a => ({ ...a, p: apply(inv, a.p), h: a.h / s, rot: a.rot - e.rot }));
    }
  };
  fix(d.modelEnts);
  for (const L of d.layouts) fix(L.ents);
  for (const b of d.blocks.values()) fix(b.ents);
}
