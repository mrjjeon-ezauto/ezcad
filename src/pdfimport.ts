// PDFIMPORT: convert vector PDF pages into editable lines, polylines, fills and text.
import * as pdfjs from 'pdfjs-dist';
import type { Drawing, Entity, Pt } from './model';

const PT2MM = 25.4 / 72;

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const ap = (m: M, x: number, y: number): Pt => ({ x: (m[0] * x + m[2] * y + m[4]) * PT2MM, y: (m[1] * x + m[3] * y + m[5]) * PT2MM });

/** Nearest basic AutoCAD color for an RGB color (white/black -> 7). */
export function rgbToAci(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max - min < 40) return max > 200 || max < 60 ? 7 : max > 150 ? 9 : 8;
  const pal: [number, number, number, number][] = [
    [1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255], [5, 0, 0, 255], [6, 255, 0, 255],
    [30, 255, 127, 0], [140, 0, 127, 255],
  ];
  let best = 7, bd = Infinity;
  const n = max || 1;
  for (const [i, pr, pg, pb] of pal) {
    const d = (r / n * 255 - pr) ** 2 + (g / n * 255 - pg) ** 2 + (b / n * 255 - pb) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function parseColor(args: unknown[]): [number, number, number] {
  const a = args as (number | string)[];
  if (typeof a[0] === 'string' && a[0].startsWith('#')) {
    const n = parseInt(a[0].slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  if (a.length >= 3) return [Number(a[0]), Number(a[1]), Number(a[2])];
  if (a.length === 1) { const g = Number(a[0]) <= 1 ? Number(a[0]) * 255 : Number(a[0]); return [g, g, g]; }
  return [0, 0, 0];
}

export interface PdfImportResult { lines: number; polys: number; fills: number; texts: number; pages: number }

export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const pdf = await task.promise;
  const n = pdf.numPages;
  await task.destroy();
  return n;
}

/** Import one page into the drawing. Entities go on layers PDF_GEOMETRY / PDF_TEXT. */
export async function importPdfPage(d: Drawing, bytes: Uint8Array, pageNo: number, origin: Pt = { x: 0, y: 0 }): Promise<PdfImportResult> {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const pdf = await task.promise;
  const page = await pdf.getPage(pageNo);
  const ops = await page.getOperatorList();
  const OPS = pdfjs.OPS as Record<string, number>;
  const res: PdfImportResult = { lines: 0, polys: 0, fills: 0, texts: 0, pages: pdf.numPages };
  const geomLayer = d.ensureLayer('PDF_GEOMETRY', 7).name;
  const textLayer = d.ensureLayer('PDF_TEXT', 7).name;
  const view = page.view; // [x1, y1, x2, y2] in points
  const off = (p: Pt): Pt => ({ x: p.x - view[0] * PT2MM + origin.x, y: p.y - view[1] * PT2MM + origin.y });

  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: { ctm: M; stroke: number; fill: number }[] = [];
  let stroke = 7, fill = 7;
  const add = (e: Omit<Entity, 'id'>) => { d.ents.push({ ...(e as Entity), id: d.newId() }); };

  const emitPath = (data: ArrayLike<number>, op: number) => {
    const doStroke = op === OPS.stroke || op === OPS.closeStroke || op === OPS.fillStroke || op === OPS.eoFillStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    const doFill = op === OPS.fill || op === OPS.eoFill || op === OPS.fillStroke || op === OPS.eoFillStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    const closeAll = op === OPS.closeStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    if (!doStroke && !doFill) return; // endPath / clipping only
    const subs: { pts: Pt[]; closed: boolean }[] = [];
    let cur: Pt[] = [];
    let last = { x: 0, y: 0 }, start = { x: 0, y: 0 };
    const flush = (closed: boolean) => { if (cur.length > 1) subs.push({ pts: cur, closed }); cur = []; };
    for (let i = 0; i < data.length;) {
      const c = data[i++];
      if (c === 0) { flush(false); last = { x: data[i++], y: data[i++] }; start = last; cur = [ap(ctm, last.x, last.y)]; }
      else if (c === 1) { last = { x: data[i++], y: data[i++] }; cur.push(ap(ctm, last.x, last.y)); }
      else if (c === 2 || c === 3) {
        const cubic = c === 2;
        const x1 = data[i++], y1 = data[i++];
        const x2 = cubic ? data[i++] : x1, y2 = cubic ? data[i++] : y1;
        const x3 = data[i++], y3 = data[i++];
        const p0 = last;
        for (let k = 1; k <= 8; k++) {
          const t = k / 8, u = 1 - t;
          const x = cubic ? u * u * u * p0.x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3 : u * u * p0.x + 2 * u * t * x1 + t * t * x3;
          const y = cubic ? u * u * u * p0.y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3 : u * u * p0.y + 2 * u * t * y1 + t * t * y3;
          cur.push(ap(ctm, x, y));
        }
        last = { x: x3, y: y3 };
      } else if (c === 4) { if (cur.length) cur.push(ap(ctm, start.x, start.y)); flush(true); last = start; }
      else break;
    }
    flush(closeAll);
    if (doFill && !doStroke) {
      const loops = subs.map(s => s.pts.map(off)).filter(l => l.length >= 3);
      if (loops.length) { add({ type: 'fill', layer: geomLayer, color: fill, loops } as Omit<Entity, 'id'>); res.fills++; }
      return;
    }
    for (const s of subs) {
      const pts = s.pts.map(off);
      // drop duplicated closing point
      let closed = s.closed || closeAll;
      if (pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6) { pts.pop(); closed = true; }
      if (pts.length === 2 && !closed) { add({ type: 'line', layer: geomLayer, color: stroke, p1: pts[0], p2: pts[1] } as Omit<Entity, 'id'>); res.lines++; }
      else if (pts.length >= 2) { add({ type: 'poly', layer: geomLayer, color: stroke, pts, bulges: pts.map(() => 0), closed } as Omit<Entity, 'id'>); res.polys++; }
    }
  };

  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i] as unknown[];
    switch (fn) {
      case OPS.save: stack.push({ ctm: [...ctm] as M, stroke, fill }); break;
      case OPS.restore: { const s = stack.pop(); if (s) { ctm = s.ctm; stroke = s.stroke; fill = s.fill; } break; }
      case OPS.transform: ctm = mul(ctm, args as M); break;
      case OPS.paintFormXObjectBegin: {
        stack.push({ ctm: [...ctm] as M, stroke, fill });
        const m = args[0] as M | null;
        if (m) ctm = mul(ctm, m);
        break;
      }
      case OPS.paintFormXObjectEnd: { const s = stack.pop(); if (s) { ctm = s.ctm; stroke = s.stroke; fill = s.fill; } break; }
      case OPS.setStrokeRGBColor: case OPS.setStrokeGray: case OPS.setStrokeCMYKColor: case OPS.setStrokeColor:
        stroke = rgbToAci(...parseColor(args)); break;
      case OPS.setFillRGBColor: case OPS.setFillGray: case OPS.setFillCMYKColor: case OPS.setFillColor:
        fill = rgbToAci(...parseColor(args)); break;
      case OPS.constructPath: {
        const op = args[0] as number;
        const data = (args[1] as ArrayLike<number>[] | null)?.[0];
        if (data) emitPath(data, op);
        break;
      }
    }
  }

  // text as editable TEXT entities
  const tc = await page.getTextContent();
  for (const it of tc.items as { str?: string; transform?: number[] }[]) {
    if (!it.str || !it.str.trim() || !it.transform) continue;
    const [a, b, c, dd, e, f] = it.transform;
    const size = Math.hypot(c, dd) * PT2MM;
    add({ type: 'text', layer: textLayer, color: 256, p: off({ x: e * PT2MM, y: f * PT2MM }), h: size * 0.72, rot: Math.atan2(b, a), text: it.str, align: 0 } as Omit<Entity, 'id'>);
    res.texts++;
  }
  await task.destroy();
  return res;
}
