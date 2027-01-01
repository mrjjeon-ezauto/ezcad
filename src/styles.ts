// Linetypes (acadiso.lin, mm), text styles and dimension styles.

/** Dash pattern in drawing units (mm): positive = dash, negative = gap, 0 = dot. */
export const LINETYPES: Record<string, { desc: string; pat: number[] }> = {
  CONTINUOUS: { desc: '실선 ________', pat: [] },
  DASHED: { desc: '파선 __ __ __', pat: [12.7, -6.35] },
  HIDDEN: { desc: '숨은선 _ _ _ _', pat: [6.35, -3.175] },
  CENTER: { desc: '중심선 ____ _ ____', pat: [31.75, -6.35, 6.35, -6.35] },
  PHANTOM: { desc: '가상선 _____ _ _ _____', pat: [31.75, -6.35, 6.35, -6.35, 6.35, -6.35] },
  DASHDOT: { desc: '일점쇄선 __ . __ .', pat: [12.7, -6.35, 0, -6.35] },
  DIVIDE: { desc: '이점쇄선 __ . . __', pat: [12.7, -6.35, 0, -6.35, 0, -6.35] },
  DOT: { desc: '점선 . . . . .', pat: [0, -6.35] },
  BORDER: { desc: '경계선 __ __ . __', pat: [12.7, -6.35, 12.7, -6.35, 0, -6.35] },
  DASHED2: { desc: '파선(1/2) _ _ _', pat: [6.35, -3.175] },
  CENTER2: { desc: '중심선(1/2)', pat: [19.05, -3.175, 3.175, -3.175] },
};
export const LT_NAMES = Object.keys(LINETYPES);
export const BYLAYER_LT = 'BYLAYER';
export const BYBLOCK_LT = 'BYBLOCK';

export interface TextStyle { name: string; font: string; height: number; width: number; oblique: number }
export const FONTS: { id: string; label: string; css: string }[] = [
  { id: '', label: '기본 (맑은 고딕 / 애플 SD 고딕 / 노토)', css: '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Noto Sans CJK KR", sans-serif' },
  { id: 'gulim', label: '굴림 계열', css: 'Gulim, "AppleGothic", "Noto Sans KR", NanumGothic, "Noto Sans CJK KR", sans-serif' },
  { id: 'batang', label: '바탕 (명조)', css: 'Batang, "AppleMyungjo", "Noto Serif KR", "Noto Serif CJK KR", NanumMyeongjo, serif' },
  { id: 'mono', label: '고정폭 (romans 비슷)', css: '"D2Coding", Consolas, Menlo, "DejaVu Sans Mono", monospace' },
  { id: 'arial', label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
];
export const fontCss = (id: string) => (FONTS.find(f => f.id === id) ?? FONTS[0]).css;

export interface DimStyle {
  name: string;
  txt: number;    // DIMTXT text height
  asz: number;    // DIMASZ arrow size
  exo: number;    // DIMEXO extension line offset from origin
  exe: number;    // DIMEXE extension beyond dimension line
  gap: number;    // DIMGAP text gap above line
  dec: number;    // DIMDEC decimal places
  scale: number;  // DIMSCALE overall scale
  post: string;   // DIMPOST suffix e.g. "mm"
}
export const DEFAULT_DIMSTYLE: DimStyle = { name: 'ISO-25', txt: 2.5, asz: 2.5, exo: 0.625, exe: 1.25, gap: 0.625, dec: 2, scale: 1, post: '' };
export const DEFAULT_TEXTSTYLE: TextStyle = { name: 'Standard', font: '', height: 0, width: 1, oblique: 0 };

const ISO_MAP: Record<string, string> = { '02': 'DASHED', '03': 'DASHED', '04': 'DASHDOT', '05': 'DIVIDE', '07': 'DOT', '08': 'CENTER', '09': 'PHANTOM', '10': 'DASHDOT', '11': 'BORDER', '12': 'DIVIDE', '14': 'PHANTOM' };
/** Dash pattern for a linetype name, mapping AutoCAD variants (HIDDEN2, CENTERX2, ACAD_ISO02W100…). */
export function ltPattern(name: string): number[] {
  const n = name.toUpperCase();
  if (LINETYPES[n]) return LINETYPES[n].pat;
  const iso = /^ACAD_ISO(\d\d)W100$/.exec(n);
  if (iso) return (LINETYPES[ISO_MAP[iso[1]] ?? 'DASHED']).pat.map(v => v * 0.5);
  const m = /^([A-Z]+?)(X2|2)$/.exec(n);
  if (m && LINETYPES[m[1]]) return LINETYPES[m[1]].pat.map(v => v * (m[2] === 'X2' ? 2 : 0.5));
  for (const k of LT_NAMES) if (k !== 'CONTINUOUS' && n.includes(k)) return LINETYPES[k].pat;
  return [];
}
