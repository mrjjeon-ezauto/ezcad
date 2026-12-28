// Properties palette (PROPERTIES, Ctrl+1) and grip editing, as in AutoCAD.
import type { Editor } from './editor';
import { BYLAYER, type Entity, type Pt, type Drawing } from './model';
import { LT_NAMES } from './styles';
import { scaleLabel, parseScale } from './layouts';
import { ACI_NAMES } from './aci';
import { dist, angleOf, normAng, TAU, arcSweep, fmtNum, polySegs, arcPoints, matTranslate, matRotate, matScale, matMirror, transformEnt, type Mat } from './geom';
import { gripPoints } from './view';
import { cloneEnt } from './model';
import { bounds, applyM4, volume } from './mesh';

const deg = (r: number) => (normAng(r) * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
const KIND: Record<string, string> = { viewport: '뷰포트', line: '선', circle: '원', arc: '호', poly: '폴리선', text: '문자', insert: '블록 참조', point: '점', ellipse: '타원', dim: '치수', fill: '채우기', solid: '3D 솔리드' };

interface Row { label: string; get: (e: Entity) => string; set?: (e: Entity, v: string) => void; kind?: 'text' | 'layer' | 'color' | 'bool' | 'choice'; options?: (d: Drawing) => [string, string][]; }

const num = (v: string) => { const n = parseFloat(v); if (!isFinite(n)) throw new Error('숫자를 입력하세요'); return n; };
const f = (v: number) => fmtNum(v, 4);

function polyMetrics(e: Entity & { type: 'poly' }) {
  const pts: Pt[] = [];
  for (const s of polySegs(e.pts, e.bulges, e.closed)) {
    let q = s.kind === 'l' ? [s.p1, s.p2] : arcPoints(s.c, s.r, s.a1, s.a2, 24);
    if (s.kind === 'a' && dist(q[0], s.p1) > dist(q[0], s.p2)) q = q.reverse();
    pts.push(...(pts.length ? q.slice(1) : q));
  }
  let L = 0, A = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  if (e.closed) for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; A += p.x * q.y - q.x * p.y; }
  return { L, A: Math.abs(A) / 2 };
}

const GENERAL: Row[] = [
  { label: '도면층', kind: 'layer', get: e => e.layer, set: (e, v) => { e.layer = v; } },
  { label: '색상', kind: 'color', get: e => String(e.color), set: (e, v) => { e.color = parseInt(v); } },
  { label: '선종류', kind: 'choice', get: e => (e.lt ?? 'BYLAYER').toUpperCase(), set: (e, v) => { if (v === 'BYLAYER') delete e.lt; else e.lt = v; },
    options: () => [['BYLAYER', 'ByLayer'], ['BYBLOCK', 'ByBlock'], ...LT_NAMES.map(n => [n, n === 'CONTINUOUS' ? 'Continuous' : n] as [string, string])] },
];

function geometryRows(type: string): Row[] {
  switch (type) {
    case 'line': return [
      { label: '시작 X', get: e => f((e as any).p1.x), set: (e, v) => { (e as any).p1 = { ...(e as any).p1, x: num(v) }; } },
      { label: '시작 Y', get: e => f((e as any).p1.y), set: (e, v) => { (e as any).p1 = { ...(e as any).p1, y: num(v) }; } },
      { label: '끝 X', get: e => f((e as any).p2.x), set: (e, v) => { (e as any).p2 = { ...(e as any).p2, x: num(v) }; } },
      { label: '끝 Y', get: e => f((e as any).p2.y), set: (e, v) => { (e as any).p2 = { ...(e as any).p2, y: num(v) }; } },
      { label: '길이', get: e => f(dist((e as any).p1, (e as any).p2)), set: (e, v) => { const l = e as any; const a = angleOf(l.p1, l.p2), L = num(v); l.p2 = { x: l.p1.x + L * Math.cos(a), y: l.p1.y + L * Math.sin(a) }; } },
      { label: '각도', get: e => fmtNum(deg(angleOf((e as any).p1, (e as any).p2)), 2), set: (e, v) => { const l = e as any; const L = dist(l.p1, l.p2), a = rad(num(v)); l.p2 = { x: l.p1.x + L * Math.cos(a), y: l.p1.y + L * Math.sin(a) }; } },
    ];
    case 'circle': return [
      { label: '중심 X', get: e => f((e as any).c.x), set: (e, v) => { (e as any).c = { ...(e as any).c, x: num(v) }; } },
      { label: '중심 Y', get: e => f((e as any).c.y), set: (e, v) => { (e as any).c = { ...(e as any).c, y: num(v) }; } },
      { label: '반지름', get: e => f((e as any).r), set: (e, v) => { (e as any).r = Math.abs(num(v)); } },
      { label: '지름', get: e => f((e as any).r * 2), set: (e, v) => { (e as any).r = Math.abs(num(v)) / 2; } },
      { label: '원주', get: e => f(TAU * (e as any).r), set: (e, v) => { (e as any).r = Math.abs(num(v)) / TAU; } },
      { label: '면적', get: e => f(Math.PI * (e as any).r ** 2), set: (e, v) => { (e as any).r = Math.sqrt(Math.abs(num(v)) / Math.PI); } },
    ];
    case 'arc': return [
      { label: '중심 X', get: e => f((e as any).c.x), set: (e, v) => { (e as any).c = { ...(e as any).c, x: num(v) }; } },
      { label: '중심 Y', get: e => f((e as any).c.y), set: (e, v) => { (e as any).c = { ...(e as any).c, y: num(v) }; } },
      { label: '반지름', get: e => f((e as any).r), set: (e, v) => { (e as any).r = Math.abs(num(v)); } },
      { label: '시작 각도', get: e => fmtNum(deg((e as any).a1), 2), set: (e, v) => { (e as any).a1 = rad(num(v)); } },
      { label: '끝 각도', get: e => fmtNum(deg((e as any).a2), 2), set: (e, v) => { (e as any).a2 = rad(num(v)); } },
      { label: '호 길이', get: e => f((e as any).r * arcSweep(e as any)) },
    ];
    case 'poly': return [
      { label: '정점 수', get: e => String((e as any).pts.length) },
      { label: '닫힘', kind: 'bool', get: e => ((e as any).closed ? '1' : ''), set: (e, v) => { (e as any).closed = v === '1'; } },
      { label: '길이', get: e => f(polyMetrics(e as any).L) },
      { label: '면적', get: e => ((e as any).closed ? f(polyMetrics(e as any).A) : '-') },
    ];
    case 'text': return [
      { label: '문자 스타일', kind: 'choice', get: e => (e as any).style ?? 'Standard', set: (e, v) => { (e as any).style = /^standard$/i.test(v) ? undefined : v; },
        options: d => d.textStyles.map(t => [t.name, t.name]) },
      { label: '내용', kind: 'text', get: e => (e as any).text, set: (e, v) => { (e as any).text = v; } },
      { label: '높이', get: e => f((e as any).h), set: (e, v) => { (e as any).h = Math.abs(num(v)); } },
      { label: '회전', get: e => fmtNum(deg((e as any).rot), 2), set: (e, v) => { (e as any).rot = rad(num(v)); } },
      { label: '정렬 (0 왼/1 중/2 오)', get: e => String((e as any).align), set: (e, v) => { (e as any).align = Math.max(0, Math.min(2, Math.round(num(v)))); } },
      { label: '위치 X', get: e => f((e as any).p.x), set: (e, v) => { (e as any).p = { ...(e as any).p, x: num(v) }; } },
      { label: '위치 Y', get: e => f((e as any).p.y), set: (e, v) => { (e as any).p = { ...(e as any).p, y: num(v) }; } },
    ];
    case 'insert': return [
      { label: '블록 이름', get: e => (e as any).name },
      { label: '위치 X', get: e => f((e as any).p.x), set: (e, v) => { (e as any).p = { ...(e as any).p, x: num(v) }; } },
      { label: '위치 Y', get: e => f((e as any).p.y), set: (e, v) => { (e as any).p = { ...(e as any).p, y: num(v) }; } },
      { label: '축척 X', get: e => f((e as any).sx), set: (e, v) => { (e as any).sx = num(v); } },
      { label: '축척 Y', get: e => f((e as any).sy), set: (e, v) => { (e as any).sy = num(v); } },
      { label: '회전', get: e => fmtNum(deg((e as any).rot), 2), set: (e, v) => { (e as any).rot = rad(num(v)); } },
    ];
    case 'point': return [
      { label: '위치 X', get: e => f((e as any).p.x), set: (e, v) => { (e as any).p = { ...(e as any).p, x: num(v) }; } },
      { label: '위치 Y', get: e => f((e as any).p.y), set: (e, v) => { (e as any).p = { ...(e as any).p, y: num(v) }; } },
    ];
    case 'ellipse': return [
      { label: '중심 X', get: e => f((e as any).c.x), set: (e, v) => { (e as any).c = { ...(e as any).c, x: num(v) }; } },
      { label: '중심 Y', get: e => f((e as any).c.y), set: (e, v) => { (e as any).c = { ...(e as any).c, y: num(v) }; } },
      { label: '장축 반지름', get: e => f(Math.hypot((e as any).major.x, (e as any).major.y)) },
      { label: '단축 비율', get: e => f((e as any).ratio), set: (e, v) => { (e as any).ratio = Math.min(1, Math.abs(num(v))); } },
    ];
    case 'dim': return [
      { label: '치수 스타일', kind: 'choice', get: e => (e as any).style ?? '', set: (e, v) => { (e as any).style = v || undefined; },
        options: d => [['', '(없음: 문자 높이 사용)'], ...d.dimStyles.map(t => [t.name, t.name] as [string, string])] },
      { label: '측정값', get: e => { const d = e as any; return f(d.angle === null ? dist(d.p1, d.p2) : Math.abs((d.p2.x - d.p1.x) * Math.cos(d.angle) + (d.p2.y - d.p1.y) * Math.sin(d.angle))); } },
      { label: '문자 재지정', kind: 'text', get: e => (e as any).text ?? '', set: (e, v) => { (e as any).text = v || undefined; } },
      { label: '문자 높이', get: e => f((e as any).h), set: (e, v) => { (e as any).h = Math.abs(num(v)); } },
    ];
    case 'solid': {
      const B = (e: Entity) => bounds((e as any).v);
      const shiftZ = (e: Entity, dz: number) => applyM4(e as any, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, dz, 1]);
      return [
        { label: '형상', get: e => (e as any).kind ?? '솔리드' },
        { label: '바닥 높이 Z', get: e => f(B(e).min[2]), set: (e, v) => shiftZ(e, num(v) - B(e).min[2]) },
        { label: '높이', get: e => f(B(e).max[2] - B(e).min[2]) },
        { label: '너비 X', get: e => f(B(e).max[0] - B(e).min[0]) },
        { label: '깊이 Y', get: e => f(B(e).max[1] - B(e).min[1]) },
        { label: '부피', get: e => f(Math.abs(volume((e as any).v, (e as any).f))) },
      ];
    }
    case 'viewport': return [
      { label: '축척 (예 1:50)', get: e => scaleLabel((e as any).scale), set: (e, v) => { const k = parseScale(v); if (!k) throw new Error('축척 예: 1:50'); (e as any).scale = k; } },
      { label: '중심 X', get: e => f((e as any).c.x), set: (e, v) => { (e as any).c = { ...(e as any).c, x: num(v) }; } },
      { label: '중심 Y', get: e => f((e as any).c.y), set: (e, v) => { (e as any).c = { ...(e as any).c, y: num(v) }; } },
      { label: '너비', get: e => f((e as any).w), set: (e, v) => { (e as any).w = Math.abs(num(v)); } },
      { label: '높이', get: e => f((e as any).h), set: (e, v) => { (e as any).h = Math.abs(num(v)); } },
      { label: '모형 보기 중심 X', get: e => f((e as any).vc.x), set: (e, v) => { (e as any).vc = { ...(e as any).vc, x: num(v) }; } },
      { label: '모형 보기 중심 Y', get: e => f((e as any).vc.y), set: (e, v) => { (e as any).vc = { ...(e as any).vc, y: num(v) }; } },
    ];
    default: return [];
  }
}

export class PropertiesPalette {
  private sig = '';
  constructor(private ed: Editor, private el: HTMLElement, private onEdit: () => void) {}

  get visible() { return !this.el.closest('aside')!.classList.contains('hidden'); }

  /** Re-render when the selection (or, if not typing, the drawing) changed. */
  refresh(force = false) {
    if (!this.visible) return;
    const sel = this.ed.d.ents.filter(e => this.ed.ov.selection.has(e.id));
    const sig = sel.map(e => e.id).join(',');
    const typing = this.el.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT';
    if (!force && typing && sig === this.sig) return;
    this.sig = sig;
    this.render(sel);
  }

  private render(sel: Entity[]) {
    const ed = this.ed, d = ed.d;
    this.el.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'prophead';
    const types = [...new Set(sel.map(e => e.type))];
    head.textContent = !sel.length ? '선택 없음' : types.length === 1 ? `${KIND[types[0]] ?? types[0]} (${sel.length})` : `전체 (${sel.length})`;
    this.el.appendChild(head);
    if (!sel.length) {
      const p = document.createElement('div');
      p.className = 'propnote';
      p.innerHTML = `현재 도면층: <b>${d.currentLayer}</b><br/>선종류: ${d.currentLt} (LTSCALE ${d.ltscale})<br/>문자 스타일: ${d.currentTextStyle}, 치수 스타일: ${d.currentDimStyle}<br/><br/>객체를 선택하면 특성을 보고 바로 바꿀 수 있습니다.`;
      this.el.appendChild(p);
      return;
    }
    const table = document.createElement('table');
    table.className = 'proptable';
    const section = (title: string) => { const tr = document.createElement('tr'); tr.className = 'sec'; tr.innerHTML = `<td colspan="2">${title}</td>`; table.appendChild(tr); };
    const addRow = (r: Row) => {
      const vals = new Set(sel.map(e => { try { return r.get(e); } catch { return ''; } }));
      const same = vals.size === 1;
      const v = same ? [...vals][0] : '';
      const tr = document.createElement('tr');
      const td1 = document.createElement('td'); td1.textContent = r.label;
      const td2 = document.createElement('td');
      let input: HTMLInputElement | HTMLSelectElement;
      if (r.kind === 'layer') {
        const s = document.createElement('select');
        s.innerHTML = (same ? '' : '<option value="">*다양함*</option>') + d.layers.map(l => `<option>${l.name}</option>`).join('');
        s.value = v; input = s;
      } else if (r.kind === 'color') {
        const s = document.createElement('select');
        s.innerHTML = (same ? '' : '<option value="">*다양함*</option>') + `<option value="${BYLAYER}">ByLayer</option><option value="0">ByBlock</option>` + Array.from({ length: 9 }, (_, i) => `<option value="${i + 1}">${i + 1} ${ACI_NAMES[i + 1] ?? ''}</option>`).join('');
        if (same && !s.querySelector(`option[value="${v}"]`)) s.insertAdjacentHTML('beforeend', `<option value="${v}">${v}</option>`);
        s.value = v; input = s;
      } else if (r.kind === 'choice') {
        const s = document.createElement('select');
        const opts = r.options!(d);
        s.innerHTML = (same ? '' : '<option value="\u0000">*다양함*</option>') + opts.map(([val, lab]) => `<option value="${val}">${lab}</option>`).join('');
        if (same && !opts.some(o => o[0] === v)) s.insertAdjacentHTML('beforeend', `<option value="${v}">${v}</option>`);
        s.value = same ? v : '\u0000'; input = s;
      } else if (r.kind === 'bool') {
        const c = document.createElement('input'); c.type = 'checkbox'; c.checked = v === '1'; input = c;
      } else {
        const i = document.createElement('input');
        i.value = same ? v : '';
        i.placeholder = same ? '' : '*다양함*';
        i.readOnly = !r.set;
        input = i;
      }
      if (r.set) {
        const commit = () => {
          const val = input instanceof HTMLInputElement && input.type === 'checkbox' ? (input.checked ? '1' : '') : input.value;
          if ((r.kind === 'layer' || r.kind === 'color') && val === '') return;
          if (r.kind === 'choice' && val === '\u0000') return;
          if (input instanceof HTMLInputElement && input.type !== 'checkbox' && !same && val === '') return;
          try {
            d.beginEdit(true);
            for (const e of sel) d.touch(e);
            d.checkpoint();
            for (const e of sel) r.set!(e, val);
            d.endEdit();
            d.rev++;
            ed.modified(); ed.redrawView();
            this.onEdit();
          } catch (err) { ed.log(String((err as Error).message)); }
          this.render(sel);
        };
        input.addEventListener('change', commit);
        input.addEventListener('keydown', ev => { ev.stopPropagation(); if ((ev as KeyboardEvent).key === 'Enter') (ev.target as HTMLElement).blur(); });
      } else input.classList.add('ro');
      td2.appendChild(input);
      tr.append(td1, td2);
      table.appendChild(tr);
    };
    section('일반');
    GENERAL.forEach(addRow);
    if (types.length === 1) {
      const rows = geometryRows(types[0]);
      if (rows.length) { section(types[0] === 'text' || types[0] === 'dim' ? '문자 · 형상' : '형상'); rows.forEach(addRow); }
      if (types[0] === 'insert' && sel.length === 1 && (sel[0] as any).attrs) {
        section('속성');
        for (const tag of Object.keys((sel[0] as any).attrs)) addRow({ label: tag, kind: 'text', get: e => (e as any).attrs?.[tag] ?? '', set: (e, v) => { (e as any).attrs = { ...(e as any).attrs, [tag]: v }; } });
      }
    }
    this.el.appendChild(table);
  }
}

// ---------------- grip editing ----------------
type GripMode = 'stretch' | 'move' | 'rotate' | 'scale' | 'mirror';
const MODE_KO: Record<GripMode, string> = { stretch: '신축', move: '이동', rotate: '회전', scale: '축척', mirror: '대칭' };

/** Move grip number i of an entity to p (STRETCH grip mode). */
export function stretchGrip(e: Entity, i: number, p: Pt) {
  switch (e.type) {
    case 'line':
      if (i === 0) e.p1 = p; else if (i === 1) e.p2 = p;
      else { const dx = p.x - (e.p1.x + e.p2.x) / 2, dy = p.y - (e.p1.y + e.p2.y) / 2; transformEnt(e, matTranslate(dx, dy)); }
      break;
    case 'circle': if (i === 0) e.c = p; else e.r = dist(e.c, p); break;
    case 'arc':
      if (i === 0) e.c = p;
      else if (i === 1) e.a1 = angleOf(e.c, p);
      else if (i === 2) e.a2 = angleOf(e.c, p);
      else e.r = dist(e.c, p);
      break;
    case 'poly': e.pts = e.pts.map((q, k) => (k === i ? p : q)); break;
    case 'text': case 'insert': case 'point': e.p = p; break;
    case 'ellipse': e.c = p; break;
    case 'dim': if (i === 0) e.p1 = p; else if (i === 1) e.p2 = p; else e.dp = p; break;
    case 'viewport': {
      if (i === 4) { e.c = p; break; }
      const sx = i === 0 || i === 3 ? 1 : -1, sy = i < 2 ? 1 : -1; // opposite corner stays
      const o = { x: e.c.x + sx * e.w / 2, y: e.c.y + sy * e.h / 2 };
      e.w = Math.max(1, Math.abs(p.x - o.x)); e.h = Math.max(1, Math.abs(p.y - o.y));
      e.c = { x: (p.x + o.x) / 2, y: (p.y + o.y) / 2 };
      break;
    }
    case 'solid': { const g = gripPoints(e)[0]; transformEnt(e, matTranslate(p.x - g.x, p.y - g.y)); break; }
    case 'fill': {
      let k = i;
      for (const l of e.loops) { if (k < l.length) { l[k] = p; break; } k -= l.length; }
      break;
    }
  }
}

/** Find a grip of a selected entity under the cursor. */
export function hitGrip(ed: Editor, sx: number, sy: number): { p: Pt } | null {
  for (const e of ed.d.ents) {
    if (!ed.ov.selection.has(e.id)) continue;
    for (const g of gripPoints(e)) {
      const s = ed.view.toScreen(g);
      const t = ed.view.gripSize + 2;
      if (Math.abs(s.x - sx) <= t && Math.abs(s.y - sy) <= t) return { p: g };
    }
  }
  return null;
}

/** AutoCAD hot-grip editing: stretch, then Space/Enter cycles move / rotate / scale / mirror. */
export async function gripEdit(ed: Editor, grip: Pt) {
  const sel = ed.d.ents.filter(e => ed.ov.selection.has(e.id) && ed.d.isEditable(e));
  if (!sel.length) return;
  // grips that sit on the hot grip (stretch every selected object sharing it)
  const hits: { e: Entity; i: number }[] = [];
  for (const e of sel) gripPoints(e).forEach((g, i) => { if (dist(g, grip) < 1e-9) hits.push({ e, i }); });
  const modes: GripMode[] = ['stretch', 'move', 'rotate', 'scale', 'mirror'];
  let m = 0, copy = false, base = grip;
  for (;;) {
    const mode = modes[m];
    const mat = (p: Pt): Mat => {
      switch (mode) {
        case 'move': return matTranslate(p.x - base.x, p.y - base.y);
        case 'rotate': return matRotate(angleOf(base, p), base);
        case 'scale': { const s = Math.max(1e-9, dist(base, p) / Math.max(ed.view.px(80), 1e-9)); return matScale(s, s, base); }
        case 'mirror': return dist(base, p) > 1e-9 ? matMirror(base, p) : matTranslate(0, 0);
        default: return matTranslate(0, 0);
      }
    };
    const result = (p: Pt): Entity[] => {
      if (mode === 'stretch') return hits.map(h => { const c = JSON.parse(JSON.stringify(h.e)) as Entity; stretchGrip(c, h.i, p); c.id = -1; return c; });
      const M = mat(p);
      return sel.map(e => { const c = JSON.parse(JSON.stringify(e)) as Entity; transformEnt(c, M); c.id = -1; return c; });
    };
    const r = await ed.getPoint(`** ${MODE_KO[mode]}${copy ? ' (복사)' : ''} ** 점 지정 (Enter = 다음 모드)`, base, result, ['기준점(B)', '복사(C)', '종료(X)'], { numeric: mode === 'rotate' || mode === 'scale' });
    if (r === null) { m = (m + 1) % modes.length; continue; }
    if (typeof r === 'string') {
      const k = r.toUpperCase();
      if (k.startsWith('X') || k.startsWith('종료')) return;
      if (k.startsWith('C') || k.startsWith('복사')) { copy = true; continue; }
      if (k.startsWith('B') || k.startsWith('기준')) { const b = await ed.getPoint('기준점 지정'); if (b && typeof b !== 'string') base = b; continue; }
      if (mode === 'rotate' || mode === 'scale') {
        const v = parseFloat(k);
        if (isFinite(v)) {
          ed.d.checkpoint();
          const M = mode === 'rotate' ? matRotate(rad(v), base) : matScale(v, v, base);
          for (const e of sel) { const t = copy ? cloneEnt(ed.d, e) : e; transformEnt(t, M); if (copy) ed.d.ents.push(t); }
          ed.modified();
          if (!copy) return;
        }
      }
      continue;
    }
    ed.d.checkpoint();
    if (mode === 'stretch') {
      if (copy) for (const h of hits) { const c = cloneEnt(ed.d, h.e); stretchGrip(c, h.i, r); ed.d.ents.push(c); }
      else for (const h of hits) stretchGrip(h.e, h.i, r);
    } else {
      const M = mat(r);
      for (const e of sel) { const t = copy ? cloneEnt(ed.d, e) : e; transformEnt(t, M); if (copy) ed.d.ents.push(t); }
    }
    ed.modified();
    if (!copy) return;
  }
}
