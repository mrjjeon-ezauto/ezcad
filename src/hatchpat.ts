// Hatch patterns (AutoCAD acadiso names and sizes in mm) and the line generator. No UI here.
import type { Pt } from './model';

/** One family of parallel lines: angle (deg), origin, shift along / distance between lines, dashes (+ line, - gap, 0 dot). */
type Fam = [ang: number, ox: number, oy: number, dx: number, dy: number, ...dash: number[]];
export interface HatchPattern { name: string; ko: string; fams: Fam[] }
const P = (name: string, ko: string, ...fams: Fam[]): HatchPattern => ({ name, ko, fams });

export const HATCH_PATTERNS: HatchPattern[] = [
  P('SOLID', '채우기'),
  P('ANSI31', '사선 (철·일반)', [45, 0, 0, 0, 3.175]),
  P('ANSI32', '이중 사선 (강)', [45, 0, 0, 0, 9.525], [45, 4.49013, 0, 0, 9.525]),
  P('ANSI33', '사선+파선 (황동)', [45, 0, 0, 0, 6.35], [45, 4.49013, 0, 0, 6.35, 3.175, -1.5875]),
  P('ANSI34', '4줄 사선 (고무)', [45, 0, 0, 0, 19.05], [45, 4.49013, 0, 0, 19.05], [45, 8.98026, 0, 0, 19.05], [45, 13.4704, 0, 0, 19.05]),
  P('ANSI35', '내화물', [45, 0, 0, 0, 6.35], [45, 4.49013, 0, 0, 6.35, 7.9375, -1.5875, 0, -1.5875]),
  P('ANSI36', '대리석·유리', [45, 0, 0, 5.55625, 3.175, 7.9375, -1.5875, 0, -1.5875]),
  P('ANSI37', '사선 격자 (단열재)', [45, 0, 0, 0, 3.175], [135, 0, 0, 0, 3.175]),
  P('ANSI38', '알루미늄', [45, 0, 0, 0, 3.175], [135, 0, 0, 6.35, 3.175, 7.9375, -4.7625]),
  P('LINE', '가로선', [0, 0, 0, 0, 3.175]),
  P('NET', '격자', [0, 0, 0, 0, 3.175], [90, 0, 0, 0, 3.175]),
  P('NET3', '삼각 격자', [0, 0, 0, 0, 3.175], [60, 0, 0, 0, 3.175], [120, 0, 0, 0, 3.175]),
  P('DASH', '파선', [0, 0, 0, 3.175, 3.175, 3.175, -3.175]),
  P('DOTS', '점', [0, 0, 0, 0.79375, 1.5875, 0, -1.5875]),
  P('CROSS', '십자', [0, 0, 0, 6.35, 6.35, 3.175, -9.525], [90, 1.5875, -1.5875, 6.35, 6.35, 3.175, -9.525]),
  P('BRICK', '벽돌', [0, 0, 0, 0, 6.35], [90, 0, 0, 0, 12.7, 6.35, -6.35], [90, 6.35, 0, 0, 12.7, -6.35, 6.35]),
  P('ANGLE', '앵글', [0, 0, 0, 0, 6.985, 5.08, -1.905], [90, 0, 0, 0, 6.985, 5.08, -1.905]),
  P('SQUARE', '작은 사각형', [0, 0, 0, 0, 3.175, 3.175, -3.175], [90, 0, 0, 0, 3.175, 3.175, -3.175]),
  P('HONEY', '벌집', [0, 0, 0, 4.7625, 2.749630645, 3.175, -6.35], [120, 0, 0, 4.7625, 2.749630645, 3.175, -6.35], [60, 3.175, 0, 4.7625, 2.749630645, 3.175, -6.35]),
  P('ZIGZAG', '계단', [0, 0, 0, 3.175, 3.175, 3.175, -3.175], [90, 3.175, 0, 3.175, 3.175, 3.175, -3.175]),
  P('STEEL', '강재', [45, 0, 0, 0, 3.175], [45, 0, 1.5875, 0, 3.175]),
  P('GRATE', '그레이팅', [0, 0, 0, 0, 0.79375], [90, 0, 0, 0, 3.175]),
  P('EARTH', '흙', [0, 0, 0, 6.35, 6.35, 6.35, -6.35], [0, 0, 2.38125, 6.35, 6.35, 6.35, -6.35], [0, 0, 4.7625, 6.35, 6.35, 6.35, -6.35],
    [90, 0.79375, 5.55625, 6.35, 6.35, 6.35, -6.35], [90, 3.175, 5.55625, 6.35, 6.35, 6.35, -6.35], [90, 5.55625, 5.55625, 6.35, 6.35, 6.35, -6.35]),
  P('CONCRETE', '콘크리트', [50, 0, 0, 5.3, 6.1, 2.2, -11.4], [355, 0, 0, 7.7, 5.2, 1.8, -13.1], [100.45, 1.8, -0.16, 4.1, 7.3, 1.9, -12.2], [20, 3, 2, 3.7, 4.3, 0, -5.9], [77, 1, 4, 2.9, 5.1, 0, -7.3]),
];
export const hatchPattern = (name: string) => HATCH_PATTERNS.find(p => p.name === name.toUpperCase());

/** More segments than this would only slow the drawing down: the scale is too small for the area. */
export const HATCH_MAX = 30000;

/** Pattern lines clipped to the loops (even-odd, so islands stay empty). null = too many lines. */
export function hatchLines(loops: Pt[][], pat: HatchPattern, scale: number, angle: number): [Pt, Pt][] | null {
  const out: [Pt, Pt][] = [];
  for (const [fa, ox, oy, dx, dy, ...dash] of pat.fams) {
    const a = ((fa + angle) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const t = (angle * Math.PI) / 180;
    const O = { x: (ox * Math.cos(t) - oy * Math.sin(t)) * scale, y: (ox * Math.sin(t) + oy * Math.cos(t)) * scale };
    // local frame: x along the lines, y across them
    const loc = (p: Pt) => ({ x: (p.x - O.x) * ca + (p.y - O.y) * sa, y: -(p.x - O.x) * sa + (p.y - O.y) * ca });
    const glob = (x: number, y: number): Pt => ({ x: O.x + x * ca - y * sa, y: O.y + x * sa + y * ca });
    const R = loops.map(l => l.map(loc));
    let y1 = Infinity, y2 = -Infinity;
    for (const l of R) for (const p of l) { if (p.y < y1) y1 = p.y; if (p.y > y2) y2 = p.y; }
    const step = dy * scale;
    if (!(step > 0) || (y2 - y1) / step > HATCH_MAX) return null;
    const D = dash.map(v => v * scale), total = D.reduce((s, v) => s + Math.abs(v), 0), dot = 0.12 * scale;
    for (let k = Math.ceil(y1 / step); k * step <= y2; k++) {
      const y = k * step, xs: number[] = [];
      for (const l of R) for (let i = 0; i < l.length; i++) {
        const p = l[i], q = l[(i + 1) % l.length];
        if ((p.y <= y && q.y > y) || (q.y <= y && p.y > y)) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x));
      }
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const s = xs[i], e = xs[i + 1];
        if (!D.length) { out.push([glob(s, y), glob(e, y)]); continue; }
        if ((e - s) / total > HATCH_MAX) return null;
        const x0 = k * dx * scale;
        for (let x = x0 + Math.floor((s - x0) / total) * total; x < e;) for (const v of D) {
          const w = v === 0 ? dot : Math.abs(v);
          if (v >= 0) { const f = Math.max(s, x), g = Math.min(e, x + w); if (g - f > 1e-9) out.push([glob(f, y), glob(g, y)]); }
          x += Math.abs(v);
        }
        if (out.length > HATCH_MAX) return null;
      }
    }
  }
  return out;
}

/** Small SVG picture of a pattern for the picker. */
export function hatchSwatch(pat: HatchPattern, w = 72, h = 44, scale = 1, angle = 0): string {
  if (pat.name === 'SOLID') return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="currentColor"/></svg>`;
  const mm = 2.6; // px per drawing unit in the picture
  const box = [{ x: 0, y: 0 }, { x: w / mm, y: 0 }, { x: w / mm, y: h / mm }, { x: 0, y: h / mm }];
  const f = (v: number) => (v * mm).toFixed(1);
  const d = (hatchLines([box], pat, scale, angle) ?? []).slice(0, 4000).map(([a, b]) => `M${f(a.x)} ${(h - a.y * mm).toFixed(1)}L${f(b.x)} ${(h - b.y * mm).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="${d}" stroke="currentColor" stroke-width="1" stroke-linecap="round" fill="none"/></svg>`;
}
