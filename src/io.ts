// File import (DWG/DXF via LibreDWG WASM) and DXF export (AutoCAD R12 ASCII).
import { LINETYPES, LT_NAMES } from './styles';
import { Drawing, BYLAYER, type Entity, type Pt, type Block } from './model';
import { TAU, normAng, polar, dimGeometry, ellipsePoints, insertMatrix, transformEnt, apply } from './geom';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
import { insertAttrTexts, symbolByKind, ensureSymbolBlock, ensureTitleBlock } from './electrical';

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
  const align = (t.halign === 1 || t.halign === 4 ? 1 : t.halign === 2 ? 2 : 0) as 0 | 1 | 2;
  const p = align && t.endPoint && (t.endPoint.x || t.endPoint.y) ? P(t.endPoint) : P(t.startPoint);
  const te: Entity = { id: 0, ...base, type: 'text', p, h, rot: t.rotation || 0, text: cleanText(t.text), align };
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
      // EZCAD symbols draw their attributes from the block definition; other blocks keep them as plain text
      if (/^EZ_/i.test(e.name || '')) return out;
      for (const a of e.attribs || []) { if ((a.flags ?? 0) & 1) continue; const t = textEnt({ layer: a.layer || base.layer, color: a.colorIndex ?? BYLAYER }, a.text); if (t) out.push(t); }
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
    case 'ATTDEF': return []; // attribute definitions: values come with each insert
    case 'VIEWPORT': case 'XLINE': case 'RAY': case '3DSOLID': case 'REGION': case 'WIPEOUT':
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
  try { db = lib.convert(raw as Any); } finally { try { lib.dwg_free(raw as Any); } catch { /* ignore */ } }
  return { d: fromDatabase(db), rep: lastReport };
}

let lastReport: ImportReport = { imported: 0, skipped: {} };

export function fromDatabase(db: Any): Drawing {
  const d = new Drawing();
  const rep: ImportReport = { imported: 0, skipped: {} };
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
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) {
    if (/^\*(Model|Paper)_Space/i.test(b.name)) continue;
    const blk: Block = { name: b.name, base: P(b.basePoint), ents: [] };
    for (const e of b.entities || []) for (const c of convertEnt(e, rep)) { c.id = d.newId(); blk.ents.push(c); }
    d.blocks.set(b.name, blk);
  }
  // EZCAD electrical symbols / title block: rebuild definitions (attribute definitions, terminals)
  for (const name of [...d.blocks.keys()]) {
    if (!/^EZ_/.test(name)) continue;
    const s = symbolByKind(name.slice(3));
    if (s) { d.blocks.delete(name); ensureSymbolBlock(d, s); }
    else if (name === 'EZ_TITLE_A3') { d.blocks.delete(name); ensureTitleBlock(d); }
  }
  let lastInsert: Any = null;
  for (const e of db.entities || []) {
    if (e.type === 'ATTRIB') {
      // DXF readers may list an insert's attributes again as separate entities: they are already handled with the insert
      if (lastInsert?.attribs?.some((a: Any) => a.tag === e.tag && (a.text?.text ?? '') === (e.text?.text ?? ''))) continue;
      if ((e.flags ?? 0) & 1) continue; // invisible attribute
    } else lastInsert = e.type === 'INSERT' ? e : null;
    for (const c of convertEnt(e, rep)) {
      c.id = d.newId();
      d.ents.push(c);
      rep.imported++;
      d.ensureLayer(c.layer);
    }
  }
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

const safeName = (s: string) => dxfStr(s).replace(/[<>/\\":;?*|=`]/g, '_');

class W {
  out: string[] = [];
  g(code: number, v: string | number) {
    this.out.push(String(code).padStart(3, ' '), typeof v === 'number' ? numStr(v) : v);
  }
  pt(p: Pt, base = 10) { this.g(base, p.x); this.g(base + 10, p.y); this.g(base + 20, 0); }
  toString() { return this.out.join('\r\n') + '\r\n'; }
}
const numStr = (v: number) => {
  if (Number.isInteger(v)) return String(v);
  const s = v.toFixed(10).replace(/0+$/, '');
  return s.endsWith('.') ? s + '0' : s;
};

const deg = (r: number) => (normAng(r) * 180) / Math.PI;

function writeEnt(w: W, d: Drawing, e: Entity) {
  const common = () => {
    w.g(8, safeName(e.layer));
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
      w.g(0, 'TEXT'); common(); w.pt(e.p); w.g(40, e.h); w.g(1, dxfStr(e.text));
      if (e.rot) w.g(50, deg(e.rot));
      if (e.style && !/^standard$/i.test(e.style)) {
        const ts = d.textStyle(e.style);
        w.g(7, safeName(ts.name));
        if (ts.width !== 1) w.g(41, ts.width);
        if (ts.oblique) w.g(51, ts.oblique);
      }
      if (e.align) { w.g(72, e.align); w.pt(e.p, 11); }
      break;
    case 'insert':
      w.g(0, 'INSERT'); common(); w.g(2, safeName(e.name));
      {
        const atts = d.blocks.get(e.name)?.attdefs;
        const hasAtts = !!(atts?.length && e.attrs);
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
    case 'fill':
      for (const loop of e.loops) {
        if (loop.length === 4 || loop.length === 3) {
          w.g(0, 'SOLID'); common(); w.pt(loop[0]); w.pt(loop[1], 11); w.pt(loop[3] ?? loop[2], 12); w.pt(loop[2], 13);
        } else writeEnt(w, d, { ...e, type: 'poly', pts: loop, bulges: loop.map(() => 0), closed: true });
      }
      break;
  }
}

export function exportDxf(d: Drawing): string {
  const w = new W();
  // HEADER
  w.g(0, 'SECTION'); w.g(2, 'HEADER');
  w.g(9, '$ACADVER'); w.g(1, 'AC1009');
  w.g(9, '$INSUNITS'); w.g(70, 4);
  w.g(9, '$CLAYER'); w.g(8, safeName(d.currentLayer));
  w.g(9, '$LTSCALE'); w.g(40, d.ltscale);
  w.g(0, 'ENDSEC');
  // TABLES
  w.g(0, 'SECTION'); w.g(2, 'TABLES');
  w.g(0, 'TABLE'); w.g(2, 'LTYPE'); w.g(70, LT_NAMES.length);
  for (const name of LT_NAMES) {
    const lt = LINETYPES[name];
    w.g(0, 'LTYPE'); w.g(2, name); w.g(70, 0); w.g(3, name === 'CONTINUOUS' ? 'Solid line' : name); w.g(72, 65); w.g(73, lt.pat.length);
    w.g(40, lt.pat.reduce((a, b) => a + Math.abs(b), 0));
    for (const v of lt.pat) w.g(49, v);
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE'); w.g(2, 'LAYER'); w.g(70, d.layers.length);
  for (const l of d.layers) {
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
  w.g(0, 'ENDSEC');
  // BLOCKS (only blocks that are referenced)
  const used = new Set<string>();
  const visit = (ents: Entity[]) => { for (const e of ents) if (e.type === 'insert' && !used.has(e.name)) { used.add(e.name); const b = d.blocks.get(e.name); if (b) visit(b.ents); } };
  visit(d.ents);
  w.g(0, 'SECTION'); w.g(2, 'BLOCKS');
  for (const name of used) {
    const b = d.blocks.get(name);
    if (!b) continue;
    const anon = name.startsWith('*');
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
  for (const e of d.ents) {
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
  }
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');
  return w.toString();
}

function transformForExport(e: Entity, m: ReturnType<typeof insertMatrix>) { transformEnt(e, m); }

