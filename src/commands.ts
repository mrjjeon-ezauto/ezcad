// AutoCAD-style commands. Each command is an async function driven by Editor prompts.
import { Editor, Cancel } from './editor';
import { takeAttdefs } from './xref';
import { editAttributes } from './elecmds';
import { BYLAYER, cloneEnt, type InsertEnt, type Entity, type Pt, type LineEnt, type ArcEnt, type PolyEnt, type DimEnt } from './model';
import {
  dist, angleOf, polar, sub, add, mul, dot, len, normAng, matTranslate, matRotate, matScale, matMirror,
  transformEnt, type Mat, entIntersections, rayHits, arcSweep, insertMatrix, pt, fmtNum, mid,
} from './geom';
import { attrTextEnts } from './electrical';

export type Cmd = (ed: Editor) => Promise<void>;

const base = (ed: Editor) => ({ layer: ed.d.currentLayer, color: ed.d.currentColor, ...(ed.d.currentLt !== 'BYLAYER' ? { lt: ed.d.currentLt } : {}) });
const tstyle = (ed: Editor) => (/^standard$/i.test(ed.d.currentTextStyle) ? {} : { style: ed.d.currentTextStyle });
const ghost = (e: Partial<Entity> & { type: Entity['type'] }) => ({ id: -1, layer: '0', color: 7, ...e }) as Entity;

// ---------------- draw ----------------
const LINE: Cmd = async ed => {
  let first = await ed.getPoint('첫 번째 점 지정');
  if (!first || typeof first === 'string') return;
  const start = first;
  let prev = first;
  const made: number[] = [];
  for (;;) {
    const kws = made.length >= 2 ? ['닫기(C)', '명령취소(U)'] : made.length ? ['명령취소(U)'] : [];
    const r = await ed.getPoint('다음 점 지정', prev, undefined, kws);
    if (r === null) break;
    if (typeof r === 'string') {
      const k = r.toUpperCase();
      if (k.startsWith('C') || k.startsWith('닫기')) {
        if (made.length >= 2) { ed.d.checkpoint(); ed.d.add<LineEnt>({ type: 'line', ...base(ed), p1: prev, p2: start }); }
        break;
      }
      if (k.startsWith('U') || k.startsWith('명령취소')) {
        if (made.length) {
          const id = made.pop()!;
          const e = ed.d.ents.find(x => x.id === id) as LineEnt;
          prev = e.p1;
          ed.d.remove(new Set([id]));
          ed.redraw();
        }
        continue;
      }
      continue;
    }
    ed.d.checkpoint();
    const e = ed.d.add<LineEnt>({ type: 'line', ...base(ed), p1: prev, p2: r });
    made.push(e.id);
    ed.lastPoint = r;
    prev = r;
    ed.modified();
  }
};

const PLINE: Cmd = async ed => {
  const p0 = await ed.getPoint('시작점 지정');
  if (!p0 || typeof p0 === 'string') return;
  const pts: Pt[] = [p0];
  const bulges: number[] = [];
  let arcMode = false;
  let closed = false;
  const arcBulge = (a: Pt, b: Pt): number => {
    // tangent-continuous arc from a to b
    let dir: number;
    const n = pts.length;
    if (n >= 2) {
      const lb = bulges[n - 2] || 0;
      const chordAng = angleOf(pts[n - 2], pts[n - 1]);
      dir = chordAng + 2 * Math.atan(lb);
    } else dir = 0;
    const chord = angleOf(a, b);
    const delta = normAng(chord - dir + Math.PI) - Math.PI; // half the included angle
    return Math.tan(delta / 2);
  };
  for (;;) {
    const last = pts[pts.length - 1];
    const kws = arcMode ? ['선(L)', '닫기(C)', '명령취소(U)'] : ['호(A)', '닫기(C)', '명령취소(U)'];
    const r = await ed.getPoint('다음 점 지정', last, p => {
      const b = arcMode ? arcBulge(last, p) : 0;
      return [ghost({ type: 'poly', pts: [...pts, p], bulges: [...bulges, b], closed: false } as Partial<PolyEnt> & { type: 'poly' })];
    }, kws);
    if (r === null) break;
    if (typeof r === 'string') {
      const k = r.toUpperCase();
      if (k.startsWith('A') || k.startsWith('호')) arcMode = true;
      else if (k.startsWith('L') || k.startsWith('선')) arcMode = false;
      else if (k.startsWith('C') || k.startsWith('닫기')) { if (pts.length >= 2) { closed = true; bulges.push(0); } break; }
      else if (k.startsWith('U') || k.startsWith('명령취소')) { if (pts.length > 1) { pts.pop(); bulges.pop(); } }
      continue;
    }
    bulges.push(arcMode ? arcBulge(last, r) : 0);
    pts.push(r);
    ed.lastPoint = r;
  }
  if (pts.length < 2) return;
  if (!closed) bulges.push(0);
  ed.d.checkpoint();
  ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts, bulges, closed });
  ed.modified();
};

const rectPts = (a: Pt, b: Pt) => [a, pt(b.x, a.y), b, pt(a.x, b.y)];

const RECTANG: Cmd = async ed => {
  const a = await ed.getPoint('첫 번째 구석점 지정');
  if (!a || typeof a === 'string') return;
  const b = await ed.getPoint('다른 구석점 지정 (또는 @가로,세로)', a,
    p => [ghost({ type: 'poly', pts: rectPts(a, p), bulges: [0, 0, 0, 0], closed: true } as Partial<PolyEnt> & { type: 'poly' })]);
  if (!b || typeof b === 'string') return;
  ed.d.checkpoint();
  ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts: rectPts(a, b), bulges: [0, 0, 0, 0], closed: true });
  ed.modified();
};

const TEXT: Cmd = async ed => {
  const p = await ed.getPoint('문자의 시작점 지정');
  if (!p || typeof p === 'string') return;
  const fixed = ed.d.textStyle(ed.d.currentTextStyle).height;
  const h = fixed > 0 ? fixed : await ed.getNumber('높이 지정', ed.d.textHeight, p);
  if (!h) return;
  if (!fixed) ed.d.textHeight = h;
  const rot = await ed.getNumber('회전 각도 지정', 0);
  let y = 0;
  for (;;) {
    const t = await ed.getString('문자 입력 (빈 줄 Enter로 끝)', undefined, true);
    if (!t) break;
    ed.d.checkpoint();
    const at = polar(p, y, ((rot ?? 0) * Math.PI) / 180 - Math.PI / 2);
    ed.d.add({ type: 'text', ...base(ed), ...tstyle(ed), p: at, h, rot: ((rot ?? 0) * Math.PI) / 180, text: t, align: 0 });
    y += h * 1.6;
    ed.modified();
  }
};

const POINT: Cmd = async ed => {
  for (;;) {
    const p = await ed.getPoint('점 지정');
    if (!p || typeof p === 'string') return;
    ed.d.checkpoint();
    ed.d.add({ type: 'point', ...base(ed), p });
    ed.modified();
  }
};

function dimCmd(kind: 'linear' | 'aligned'): Cmd {
  return async ed => {
    const a = await ed.getPoint('첫 번째 치수보조선 원점 지정');
    if (!a || typeof a === 'string') return;
    const b = await ed.getPoint('두 번째 치수보조선 원점 지정', a);
    if (!b || typeof b === 'string') return;
    const mk = (p: Pt): DimEnt => {
      let angle: number | null = null;
      if (kind === 'linear') {
        // horizontal if the cursor is above/below the points, vertical if left/right
        const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
        angle = p.x > minX && p.x < maxX ? 0 : (p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y) ? Math.PI / 2 : (Math.abs(p.y - (a.y + b.y) / 2) > Math.abs(p.x - (a.x + b.x) / 2) ? 0 : Math.PI / 2));
      }
      return { type: 'dim', id: -1, layer: ed.d.currentLayer, color: ed.d.currentColor, p1: a, p2: b, dp: p, angle, h: ed.d.dimH, style: ed.d.currentDimStyle };
    };
    const p = await ed.getPoint('치수선 위치 지정', undefined, q => [mk(q)]);
    if (!p || typeof p === 'string') return;
    ed.d.checkpoint();
    const e = mk(p);
    ed.d.add<DimEnt>({ ...e });
    ed.modified();
  };
}

// ---------------- modify ----------------
/** Is the answer the keyword with this letter / Korean word? */
export const isKw = (r: string, letter: string, ko: string) => { const u = r.trim().toUpperCase(); return u === letter || (u.length > 0 && r.trim().startsWith(ko)); };

/** Scale factor typed as a number or a ratio such as 1/50 or 1:2; null when it is neither or not positive. */
export function parseFactor(s: string): number | null {
  const m = s.trim().match(/^([\d.]+)(?:\s*[/:]\s*([\d.]+))?$/);
  if (!m) return null;
  const f = Number(m[1]) / (m[2] === undefined ? 1 : Number(m[2]));
  return isFinite(f) && f > 0 ? f : null;
}

/** A number typed directly, or measured from two picked points. */
export async function askValue(ed: Editor, prompt: string, def: number, measure: (a: Pt, b: Pt) => number): Promise<number | null> {
  for (;;) {
    const r = await ed.getPoint(`${prompt} <${fmtNum(def, 4)}>`, undefined, undefined, undefined, { numeric: true });
    if (r === null) return def;
    if (typeof r === 'string') { const v = Number(r); if (isFinite(v)) return v; ed.log('숫자를 입력하세요.'); continue; }
    const q = await ed.getPoint('두 번째 점 지정', r);
    if (!q || typeof q === 'string') return null;
    return measure(r, q);
  }
}

const ERASE: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  ed.d.checkpoint();
  ed.d.remove(s);
  ed.ov.selection.clear();
  ed.log(`${s.size}개 삭제됨`);
  ed.modified();
};

function transformCmd(kind: 'move' | 'copy' | 'rotate' | 'scale' | 'mirror'): Cmd {
  return async ed => {
    const s = await ed.getSelection();
    if (!s.size) return;
    const ents = ed.d.ents.filter(e => s.has(e.id));
    const previewWith = (m: Mat) => ents.map(e => { const c = JSON.parse(JSON.stringify(e)); transformEnt(c, m); c.id = -1; return c as Entity; });
    if (kind === 'mirror') {
      const a = await ed.getPoint('대칭선의 첫 번째 점 지정');
      if (!a || typeof a === 'string') return;
      const b = await ed.getPoint('대칭선의 두 번째 점 지정', a, p => dist(a, p) > 1e-9 ? previewWith(matMirror(a, p)) : []);
      if (!b || typeof b === 'string') return;
      const del = await ed.getString('원본 객체를 지우시겠습니까? [예(Y)/아니오(N)]', 'N');
      ed.d.checkpoint();
      const m = matMirror(a, b);
      for (const e of ents) { const c = cloneEnt(ed.d, e); transformEnt(c, m); ed.d.ents.push(c); }
      if (del && del.toUpperCase().startsWith('Y')) ed.d.remove(s);
      ed.ov.selection.clear();
      ed.modified();
      return;
    }
    const bp = await ed.getPoint('기준점 지정');
    if (!bp || typeof bp === 'string') return;
    if (kind === 'move' || kind === 'copy') {
      for (;;) {
        const tp = await ed.getPoint('두 번째 점 지정', bp, p => previewWith(matTranslate(p.x - bp.x, p.y - bp.y)));
        if (!tp || typeof tp === 'string') break;
        ed.d.checkpoint();
        const m = matTranslate(tp.x - bp.x, tp.y - bp.y);
        if (kind === 'move') { for (const e of ents) transformEnt(e, m); ed.modified(); break; }
        for (const e of ents) { const c = cloneEnt(ed.d, e); transformEnt(c, m); ed.d.ents.push(c); }
        ed.modified();
      }
      ed.ov.selection.clear();
      return;
    }
    let copy = false;
    const finish = (m: Mat) => {
      ed.d.checkpoint();
      for (const e of ents) { const t = copy ? cloneEnt(ed.d, e) : e; transformEnt(t, m); if (copy) ed.d.ents.push(t); }
      ed.ov.selection.clear();
      ed.modified();
    };
    if (kind === 'rotate') {
      let ref = 0; // reference angle (R): the picked/typed new angle is measured from it
      for (;;) {
        const r = await ed.getPoint(ref ? '새 각도 지정' : `회전 각도 지정${copy ? ' (복사)' : ''} (반시계 방향 +)`, bp, p => previewWith(matRotate(angleOf(bp, p) - ref, bp)),
          ['복사(C)', '참조(R)'], { numeric: true, tip: p => `회전 ${fmtNum((normAng(angleOf(bp, p) - ref) * 180) / Math.PI, 2)}°` });
        if (r === null) return;
        if (typeof r !== 'string') { finish(matRotate(angleOf(bp, r) - ref, bp)); return; }
        const a = Number(r);
        if (r.trim() && isFinite(a)) { finish(matRotate((a * Math.PI) / 180 - ref, bp)); return; }
        if (isKw(r, 'C', '복사')) { copy = true; continue; }
        if (isKw(r, 'R', '참조')) {
          const v = await askValue(ed, '참조 각도 지정 (숫자 또는 두 점)', 0, (p, q) => (angleOf(p, q) * 180) / Math.PI);
          if (v === null) return;
          ref = (v * Math.PI) / 180;
          continue;
        }
        ed.log('각도를 숫자로 입력하세요. (예: 90, -45)');
      }
    }
    // scale: a typed number is the factor; with the mouse, 100 screen px from the base point = 1x, in 0.05 steps
    const drag = (p: Pt) => Math.max(0.05, Math.round((dist(bp, p) / ed.view.px(100)) * 20) / 20);
    for (;;) {
      const r = await ed.getPoint(`축척 비율 지정${copy ? ' (복사)' : ''} (2 = 두 배, 0.5 = 절반)`, bp, p => previewWith(matScale(drag(p), drag(p), bp)),
        ['복사(C)', '참조(R)'], { numeric: true, tip: p => `축척 ${fmtNum(drag(p), 2)} 배` });
      if (r === null) return;
      if (typeof r !== 'string') { const f = drag(r); finish(matScale(f, f, bp)); return; }
      const f = parseFactor(r);
      if (f !== null) { finish(matScale(f, f, bp)); return; }
      if (isKw(r, 'C', '복사')) { copy = true; continue; }
      if (isKw(r, 'R', '참조')) {
        const a = await askValue(ed, '참조 길이 (현재 길이, 숫자 또는 두 점)', 1, dist);
        if (a === null) return;
        const b = await askValue(ed, '새 길이 (숫자 또는 두 점)', a, dist);
        if (b === null) return;
        if (a > 0 && b > 0) { finish(matScale(b / a, b / a, bp)); return; }
        ed.log('길이는 0보다 커야 합니다.');
        continue;
      }
      ed.log('0보다 큰 숫자를 입력하세요. (예: 2, 0.5, 1/50)');
    }
  };
}

/** Quick TRIM: cutting edges are all other visible objects. */
const TRIM: Cmd = async ed => {
  ed.log('자를 객체 부분을 클릭하세요. (모든 객체가 자르기 경계)');
  for (;;) {
    const e = await ed.pickEntity('자를 객체 선택 (Enter로 끝)');
    if (!e || typeof e === 'string') return;
    const p = ed.lastPick;
    const others = ed.d.ents.filter(o => o.id !== e.id && ed.d.isVisible(o));
    const res = trimEnt(ed, e, p, others);
    if (res === null) { ed.log('자를 수 없는 객체입니다.'); continue; }
    ed.d.checkpoint();
    ed.d.remove(new Set([e.id]));
    for (const r of res) { r.id = ed.d.newId(); ed.d.ents.push(r); }
    ed.modified();
  }
};

function trimEnt(ed: Editor, e: Entity, p: Pt, others: Entity[]): Entity[] | null {
  const ints: Pt[] = [];
  for (const o of others) ints.push(...entIntersections(ed.d, e, o));
  if (e.type === 'line') {
    const u = sub(e.p2, e.p1), l2 = dot(u, u);
    const ts = ints.map(q => dot(sub(q, e.p1), u) / l2).filter(t => t > 1e-7 && t < 1 - 1e-7).sort((a, b) => a - b);
    const tp = dot(sub(p, e.p1), u) / l2;
    let lo = 0, hi = 1;
    for (const t of ts) { if (t < tp) lo = t; else { hi = t; break; } }
    const out: Entity[] = [];
    const at = (t: number) => add(e.p1, mul(u, t));
    if (lo > 0) out.push({ ...e, p2: at(lo) });
    if (hi < 1) out.push({ ...e, p1: at(hi) });
    return out;
  }
  if (e.type === 'circle') {
    const as = [...new Set(ints.map(q => normAng(angleOf(e.c, q))))].sort((a, b) => a - b);
    if (as.length < 2) return as.length === 0 ? [] : null;
    const ap = normAng(angleOf(e.c, p));
    // find the interval containing ap
    let k = as.findIndex(a => a > ap);
    if (k < 0) k = 0;
    const end = as[(k - 1 + as.length) % as.length]; // start of interval containing ap
    const start = as[k];
    // remaining arc goes from start (after ap) to end (before ap)
    return [{ type: 'arc', id: 0, layer: e.layer, color: e.color, c: e.c, r: e.r, a1: start, a2: end } as ArcEnt];
  }
  if (e.type === 'arc') {
    const sw = arcSweep(e);
    const rel = (a: number) => normAng(a - e.a1);
    const ts = ints.map(q => rel(angleOf(e.c, q))).filter(t => t > 1e-7 && t < sw - 1e-7).sort((a, b) => a - b);
    const tp = rel(angleOf(e.c, p));
    let lo = 0, hi = sw;
    for (const t of ts) { if (t < tp) lo = t; else { hi = t; break; } }
    const out: Entity[] = [];
    if (lo > 0) out.push({ ...e, a2: e.a1 + lo });
    if (hi < sw) out.push({ ...e, a1: e.a1 + hi });
    return out;
  }
  return null;
}

const EXTEND: Cmd = async ed => {
  ed.log('연장할 선의 끝 쪽을 클릭하세요. (모든 객체가 경계)');
  for (;;) {
    const e = await ed.pickEntity('연장할 객체 선택 (Enter로 끝)');
    if (!e || typeof e === 'string') return;
    if (e.type !== 'line') { ed.log('현재는 선(LINE)만 연장할 수 있습니다.'); continue; }
    const p = ed.lastPick;
    const fromEnd = dist(p, e.p2) < dist(p, e.p1);
    const origin = fromEnd ? e.p2 : e.p1;
    const dir = fromEnd ? sub(e.p2, e.p1) : sub(e.p1, e.p2);
    const l = len(dir);
    const u = mul(dir, 1 / l);
    let best = Infinity;
    for (const o of ed.d.ents) {
      if (o.id === e.id || !ed.d.isVisible(o)) continue;
      for (const t of rayHits(origin, u, ed.d, o)) if (t > 1e-7 && t < best) best = t;
    }
    if (!isFinite(best)) { ed.log('경계를 찾지 못했습니다.'); continue; }
    ed.d.checkpoint();
    const np = add(origin, mul(u, best));
    if (fromEnd) e.p2 = np; else e.p1 = np;
    ed.modified();
  }
};

const EXPLODE: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  ed.d.checkpoint();
  let n = 0;
  for (const e of ed.d.ents.filter(x => s.has(x.id))) {
    const parts = explodeEnt(ed, e);
    if (!parts) continue;
    ed.d.remove(new Set([e.id]));
    for (const p of parts) { p.id = ed.d.newId(); ed.d.ents.push(p); }
    n++;
  }
  ed.ov.selection.clear();
  ed.log(`${n}개 분해됨`);
  ed.modified();
};

export function explodeEnt(ed: Editor, e: Entity): Entity[] | null {
  if (e.type === 'poly') {
    const out: Entity[] = [];
    const n = e.pts.length, cnt = e.closed ? n : n - 1;
    for (let i = 0; i < cnt; i++) {
      const a = e.pts[i], b = e.pts[(i + 1) % n], bu = e.bulges[i] || 0;
      if (Math.abs(bu) < 1e-9) out.push({ type: 'line', id: 0, layer: e.layer, color: e.color, p1: a, p2: b });
      else {
        const theta = 4 * Math.atan(bu), d = dist(a, b), r = d / (2 * Math.sin(Math.abs(theta) / 2));
        const m = mid(a, b), h = Math.sqrt(Math.max(0, r * r - (d / 2) ** 2));
        const u = mul(sub(b, a), 1 / d), nn = pt(-u.y, u.x);
        const sgn = (bu > 0 ? 1 : -1) * (Math.abs(theta) < Math.PI ? 1 : -1);
        const c = add(m, mul(nn, h * sgn));
        let a1 = angleOf(c, a), a2 = angleOf(c, b);
        if (bu < 0) [a1, a2] = [a2, a1];
        out.push({ type: 'arc', id: 0, layer: e.layer, color: e.color, c, r, a1, a2 });
      }
    }
    return out;
  }
  if (e.type === 'insert') {
    const b = ed.d.blocks.get(e.name);
    if (!b) return null;
    const m = insertMatrix(e, b.base);
    return b.ents.map(be => {
      const c = JSON.parse(JSON.stringify(be)) as Entity;
      transformEnt(c, m);
      if (c.layer === '0') c.layer = e.layer;
      if (c.color === 0) c.color = e.color;
      return c;
    }).concat(attrTextEnts(ed.d, e));
  }
  return null;
}

// ---------------- blocks ----------------
const BLOCK: Cmd = async ed => {
  const name = await ed.getString('블록 이름 입력');
  if (!name) return;
  if (ed.d.blocks.has(name)) {
    const ow = await ed.getString(`"${name}" 블록이 이미 있습니다. 재정의할까요? [예(Y)/아니오(N)]`, 'N');
    if (!ow?.toUpperCase().startsWith('Y')) return;
  }
  const bp = await ed.getPoint('삽입 기준점 지정');
  if (!bp || typeof bp === 'string') return;
  ed.ov.selection.clear();
  const s = await ed.getSelection();
  if (!s.size) return;
  ed.d.checkpoint();
  const picked = ed.d.ents.filter(e => s.has(e.id)).map(e => JSON.parse(JSON.stringify(e)) as Entity);
  const { ents, attdefs } = takeAttdefs(picked);
  ed.d.blocks.set(name, { name, base: bp, ents, ...(attdefs.length ? { attdefs } : {}) });
  ed.d.remove(s);
  const ins = ed.d.add<InsertEnt>({ type: 'insert', ...base(ed), name, p: bp, sx: 1, sy: 1, rot: 0, ...(attdefs.length ? { attrs: Object.fromEntries(attdefs.map(a => [a.tag, a.def])) } : {}) });
  ed.ov.selection.clear();
  ed.log(`블록 "${name}" 생성 (${ents.length}개 객체${attdefs.length ? `, 속성 ${attdefs.length}개` : ''})`);
  ed.modified();
  if (attdefs.length) await editAttributes(ed, ins);
};

const INSERT: Cmd = async ed => {
  const names = [...ed.d.blocks.keys()].filter(n => !n.startsWith('*'));
  if (!names.length) { ed.log('정의된 블록이 없습니다.'); return; }
  ed.log('블록: ' + names.join(', '));
  const name = await ed.getString('삽입할 블록 이름', names[0]);
  if (!name || !ed.d.blocks.has(name)) { ed.log('블록을 찾을 수 없습니다.'); return; }
  const ghostIns = (p: Pt) => [ghost({ type: 'insert', name, p, sx: 1, sy: 1, rot: 0 } as Partial<Entity> & { type: 'insert' })];
  const p = await ed.getPoint('삽입점 지정', undefined, ghostIns);
  if (!p || typeof p === 'string') return;
  const sc = await ed.getNumber('축척', 1);
  const rot = await ed.getNumber('회전 각도', 0);
  ed.d.checkpoint();
  const defs = ed.d.blocks.get(name)?.attdefs;
  const ins = ed.d.add<InsertEnt>({ type: 'insert', ...base(ed), name, p, sx: sc ?? 1, sy: sc ?? 1, rot: ((rot ?? 0) * Math.PI) / 180, ...(defs?.length ? { attrs: Object.fromEntries(defs.map(a => [a.tag, a.def])) } : {}) });
  ed.modified();
  if (defs?.length) await editAttributes(ed, ins); // AutoCAD asks attribute values on insert
};

// ---------------- inquiry / view ----------------
const DIST: Cmd = async ed => {
  const a = await ed.getPoint('첫 번째 점 지정');
  if (!a || typeof a === 'string') return;
  const b = await ed.getPoint('두 번째 점 지정', a);
  if (!b || typeof b === 'string') return;
  const ang = (normAng(angleOf(a, b)) * 180) / Math.PI;
  ed.log(`거리 = ${fmtNum(dist(a, b), 4)}, 각도 = ${fmtNum(ang, 2)}°, X증분 = ${fmtNum(b.x - a.x, 4)}, Y증분 = ${fmtNum(b.y - a.y, 4)}`);
};

const ID: Cmd = async ed => {
  const a = await ed.getPoint('점 지정');
  if (!a || typeof a === 'string') return;
  ed.log(`X = ${fmtNum(a.x, 4)}  Y = ${fmtNum(a.y, 4)}`);
};

const ZOOM: Cmd = async ed => {
  const r = await ed.getPoint('창의 구석 지정 또는', undefined, undefined, ['범위(E)', '윈도우(W)']);
  if (r === null) return;
  if (typeof r === 'string') {
    if (r.toUpperCase().startsWith('E') || r.startsWith('범위')) { ed.view.zoomExtents(ed.d); ed.redrawView(); return; }
    const a = await ed.getPoint('첫 번째 구석');
    if (!a || typeof a === 'string') return;
    const b = await ed.getPoint('반대 구석', a);
    if (!b || typeof b === 'string') return;
    ed.view.zoomBox({ x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) }, 0);
    ed.redrawView();
    return;
  }
  const b = await ed.getPoint('반대 구석', r);
  if (!b || typeof b === 'string') return;
  ed.view.zoomBox({ x1: Math.min(r.x, b.x), y1: Math.min(r.y, b.y), x2: Math.max(r.x, b.x), y2: Math.max(r.y, b.y) }, 0);
  ed.redrawView();
};

const ZOOM_E: Cmd = async ed => { ed.view.zoomExtents(ed.d); ed.redrawView(); };
const UNDO: Cmd = async ed => { if (ed.d.undo()) { ed.ov.selection.clear(); ed.log('명령취소'); ed.modified(); } else ed.log('취소할 작업이 없습니다.'); };
const REDO: Cmd = async ed => { if (ed.d.redo()) { ed.ov.selection.clear(); ed.log('명령복구'); ed.modified(); } else ed.log('복구할 작업이 없습니다.'); };

/** Move selected objects to the current layer / change color. */
const CHPROP: Cmd = async ed => {
  const s = await ed.getSelection();
  if (!s.size) return;
  const what = await ed.getString('변경할 특성 [도면층(LA)/색상(C)]', 'LA');
  if (!what) return;
  ed.d.checkpoint();
  if (what.toUpperCase().startsWith('C')) {
    const c = await ed.getString('색상 번호(1~255, BYLAYER=256)', '256');
    const ci = c?.toUpperCase() === 'BYLAYER' ? BYLAYER : parseInt(c ?? '256');
    for (const e of ed.d.ents) if (s.has(e.id)) e.color = ci;
  } else {
    const l = await ed.getString('도면층 이름', ed.d.currentLayer);
    if (!l) return;
    ed.d.ensureLayer(l);
    for (const e of ed.d.ents) if (s.has(e.id)) e.layer = l;
  }
  ed.ov.selection.clear();
  ed.modified();
};

// ---------------- registry ----------------
export interface CmdDef { name: string; ko: string; fn: Cmd; aliases: string[]; /** only changes the view (zoom, pan, inquiry): no full redraw afterwards */ viewOnly?: boolean; /** see TRACKED */ tracked?: boolean }

export const COMMANDS: CmdDef[] = [
  { name: 'LINE', ko: '선', fn: LINE, aliases: ['L'] },
  { name: 'PLINE', ko: '폴리선', fn: PLINE, aliases: ['PL'] },
  { name: 'RECTANG', ko: '직사각형', fn: RECTANG, aliases: ['REC', 'RECTANGLE'] },
  { name: 'TEXT', ko: '문자', fn: TEXT, aliases: ['DT', 'DTEXT'] },
  { name: 'POINT', ko: '점', fn: POINT, aliases: ['PO'] },
  { name: 'DIMLINEAR', ko: '선형 치수', fn: dimCmd('linear'), aliases: ['DLI', 'DIM'] },
  { name: 'DIMALIGNED', ko: '정렬 치수', fn: dimCmd('aligned'), aliases: ['DAL'] },
  { name: 'ERASE', ko: '지우기', fn: ERASE, aliases: ['E', 'DEL'] },
  { name: 'MOVE', ko: '이동', fn: transformCmd('move'), aliases: ['M'] },
  { name: 'COPY', ko: '복사', fn: transformCmd('copy'), aliases: ['CO', 'CP'] },
  { name: 'ROTATE', ko: '회전', fn: transformCmd('rotate'), aliases: ['RO'] },
  { name: 'SCALE', ko: '축척', fn: transformCmd('scale'), aliases: ['SC'] },
  { name: 'MIRROR', ko: '대칭', fn: transformCmd('mirror'), aliases: ['MI'] },
  { name: 'TRIM', ko: '자르기', fn: TRIM, aliases: ['TR'] },
  { name: 'EXTEND', ko: '연장', fn: EXTEND, aliases: ['EX'] },
  { name: 'EXPLODE', ko: '분해', fn: EXPLODE, aliases: ['X'] },
  { name: 'BLOCK', ko: '블록 만들기', fn: BLOCK, aliases: ['B'] },
  { name: 'INSERT', ko: '블록 삽입', fn: INSERT, aliases: ['I'] },
  { name: 'CHPROP', ko: '특성 변경', fn: CHPROP, aliases: ['CH'] },
  { name: 'DIST', ko: '거리', fn: DIST, aliases: ['DI'] },
  { name: 'ID', ko: '좌표', fn: ID, aliases: [] },
  { name: 'ZOOM', ko: '줌', fn: ZOOM, aliases: ['Z'], viewOnly: true },
  { name: 'ZOOMEXTENTS', ko: '전체 보기', fn: ZOOM_E, aliases: ['ZE'], viewOnly: true },
  { name: 'UNDO', ko: '명령취소', fn: UNDO, aliases: ['U'] },
  { name: 'REDO', ko: '명령복구', fn: REDO, aliases: [] },
];

export function findCommand(s: string): CmdDef | undefined {
  const u = s.trim().toUpperCase();
  return COMMANDS.find(c => c.name === u || c.aliases.includes(u));
}

/** Extra commands registered by other modules (file ops, layers, electrical). */
export function registerCommand(def: CmdDef) {
  const i = COMMANDS.findIndex(c => c.name === def.name);
  if (i >= 0) COMMANDS[i] = def; else COMMANDS.push(def);
}

/** Commands whose changes are limited to the entities they pick, select, add or remove: their edits on big
 *  drawings only redo those entities (undo text, display list). Others mark the whole drawing changed. */
const TRACKED = new Set([
  'LINE', 'PLINE', 'CIRCLE', 'ARC', 'RECTANG', 'POLYGON', 'ELLIPSE', 'POINT', 'SPLINE', 'XLINE', 'RAY', 'DONUT',
  'TEXT', 'MTEXT', 'TEXTEDIT', 'MOVE', 'COPY', 'ROTATE', 'SCALE', 'MIRROR', 'STRETCH', 'ERASE', 'TRIM', 'EXTEND',
  'OFFSET', 'FILLET', 'CHAMFER', 'BREAK', 'BREAKATPOINT', 'LENGTHEN', 'EXPLODE', 'JOIN', 'GRIP', 'CHPROP', 'MATCHPROP',
  'DIMLINEAR', 'DIMALIGNED', 'DIMRADIUS', 'DIMDIAMETER', 'DIMANGULAR', 'DIMCONTINUE', 'DIMBASELINE', 'LEADER', 'QLEADER',
  'HATCH', 'WIPEOUT', 'REVCLOUD', 'DIST', 'ID', 'LIST', 'AREA', 'ZOOM', 'ZOOMEXTENTS', 'PAN', 'CENTERMARK', 'CENTERLINE',
  'UNDO', 'REDO',
]);

export async function runCommand(ed: Editor, def: CmdDef) {
  if (ed.cmdName) return;
  ed.cmdName = def.name;
  ed.log(`명령: ${def.name} (${def.ko})`);
  const d0 = ed.d;
  ed.bindSelection();
  const isTracked = def.tracked ?? TRACKED.has(def.name);
  d0.beginEdit(isTracked);
  try {
    await def.fn(ed);
  } catch (e) {
    if (e instanceof Cancel) ed.log('*취소*');
    else { console.error(e); ed.log('오류: ' + (e as Error).message); }
  } finally {
    ed.cmdName = null;
    ed.ov.preview = [];
    ed.onPrompt('명령:');
    ed.onChange();
    const tracked = isTracked && ed.d === d0;
    d0.endEdit();
    if (def.viewOnly) ed.redrawView();
    else if (tracked) { d0.rev++; ed.redrawView(); } // only touched entities are redone
    else ed.redraw();
  }
}

