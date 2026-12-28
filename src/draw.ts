// CIRCLE, ARC, ELLIPSE and POLYGON with every way of drawing them. Each way is also a command of its own
// (CIRCLE_3P, ARC_SCE …) so the ribbon can show it with its own icon.
import type { Editor } from './editor';
import type { Pt, Entity, CircleEnt, ArcEnt, EllipseEnt, PolyEnt } from './model';
import { registerCommand, isKw, type Cmd } from './commands';
import { dist, angleOf, polar, sub, add, mul, dot, cross, len, mid, pt, normAng, fmtNum, TAU } from './geom';
import { tangentCircle, tangentCircle3, arcByAngle, arcByDirection, arcByRadius, type ArcGeo } from './corner';

const base = (ed: Editor) => ({ layer: ed.d.currentLayer, color: ed.d.currentColor, ...(ed.d.currentLt !== 'BYLAYER' ? { lt: ed.d.currentLt } : {}) });
const G = (e: Record<string, unknown>) => ({ id: -1, layer: '0', color: 7, ...e }) as unknown as Entity;
const isPt = (p: Pt | string | null): p is Pt => !!p && typeof p !== 'string';
const rad = (d: number) => (d * Math.PI) / 180;
const degOf = (r: number) => (normAng(r) * 180) / Math.PI;
const num = (s: string) => { const v = Number(s.trim()); return s.trim() && isFinite(v) ? v : null; };

/** Ask for a value: typed as a number, or taken from the cursor position (`from`). */
async function value(ed: Editor, prompt: string, o: { base?: Pt; from: (p: Pt) => number; preview?: (v: number) => Entity[]; tip?: (v: number) => string; ok?: (v: number) => boolean; bad?: string; kws?: string[] }): Promise<number | string | null> {
  for (;;) {
    const r = await ed.getPoint(prompt, o.base, o.preview && (p => o.preview!(o.from(p))), o.kws, { numeric: true, ...(o.tip ? { tip: (p: Pt) => o.tip!(o.from(p)) } : {}) });
    if (r === null) return null;
    let v: number;
    if (typeof r === 'string') {
      const n = num(r);
      if (n === null) { if (o.kws?.length) return r; ed.log('숫자를 입력하세요.'); continue; }
      v = n;
    } else v = o.from(r);
    if (o.ok && !o.ok(v)) { ed.log(o.bad ?? '0보다 큰 값을 입력하세요.'); continue; }
    return v;
  }
}

// ======================= CIRCLE =======================
const circleGhost = (c: Pt, r: number) => (r > 1e-9 ? [G({ type: 'circle', c, r })] : []);
function addCircle(ed: Editor, c: Pt, r: number) {
  ed.d.checkpoint();
  ed.d.add<CircleEnt>({ type: 'circle', ...base(ed), c, r });
  ed.modified();
  ed.log(`원: 반지름 ${fmtNum(r, 4)}, 지름 ${fmtNum(r * 2, 4)}`);
}

async function circleCenter(ed: Editor, dia: boolean, c0?: Pt) {
  const c = c0 ?? await ed.getPoint('원의 중심점 지정');
  if (!isPt(c)) return;
  for (;;) {
    const k = dia ? 2 : 1;
    const v = await value(ed, dia ? '원의 지름 지정' : '원의 반지름 지정', {
      base: c, from: p => dist(c, p), preview: r => circleGhost(c, r / k), tip: r => `${dia ? '지름' : '반지름'} ${fmtNum(r, 3)}`,
      ok: r => r > 0, kws: [dia ? '반지름(R)' : '지름(D)'],
    });
    if (v === null) return;
    if (typeof v === 'string') { if (isKw(v, 'D', '지름')) dia = true; else if (isKw(v, 'R', '반지름')) dia = false; continue; }
    addCircle(ed, c, v / k);
    return;
  }
}
async function circle2P(ed: Editor) {
  const a = await ed.getPoint('지름의 첫 번째 끝점 지정');
  if (!isPt(a)) return;
  const b = await ed.getPoint('지름의 두 번째 끝점 지정', a, p => circleGhost(mid(a, p), dist(a, p) / 2), undefined, { tip: p => `지름 ${fmtNum(dist(a, p), 3)}` });
  if (!isPt(b) || dist(a, b) < 1e-9) return;
  addCircle(ed, mid(a, b), dist(a, b) / 2);
}
async function circle3P(ed: Editor) {
  const a = await ed.getPoint('원 위의 첫 번째 점 지정');
  if (!isPt(a)) return;
  const b = await ed.getPoint('원 위의 두 번째 점 지정', a);
  if (!isPt(b)) return;
  for (;;) {
    const c = await ed.getPoint('원 위의 세 번째 점 지정', b, p => { const g = arc3(a, b, p); return g ? circleGhost(g.c, g.r) : []; });
    if (!isPt(c)) return;
    const g = arc3(a, b, c);
    if (!g) { ed.log('세 점이 일직선입니다. 다른 점을 지정하세요.'); continue; }
    addCircle(ed, g.c, g.r);
    return;
  }
}
let lastTtr = 10;
const pickTangent = async (ed: Editor, nth: string) => {
  for (;;) {
    const e = await ed.pickEntity(`${nth} 접선이 될 객체 선택 (선, 원, 호)`);
    if (!e || typeof e === 'string') return null;
    if (e.type === 'line' || e.type === 'circle' || e.type === 'arc') return { e, p: ed.lastPick };
    ed.log('선, 원, 호를 고르세요. 폴리선은 분해(EXPLODE)한 뒤 사용할 수 있습니다.');
  }
};
async function circleTTR(ed: Editor) {
  const a = await pickTangent(ed, '첫 번째'); if (!a) return;
  const b = await pickTangent(ed, '두 번째'); if (!b) return;
  for (;;) {
    const r = await ed.getNumber('원의 반지름 지정', lastTtr);
    if (r === null) return;
    const g = tangentCircle(a.e, a.p, b.e, b.p, r);
    if (!g) { ed.log('이 반지름으로는 두 객체에 접하는 원이 없습니다. 다른 값을 넣으세요. (Esc = 취소)'); continue; }
    lastTtr = r;
    addCircle(ed, g.c, r);
    return;
  }
}
async function circleTTT(ed: Editor) {
  const t: { e: Entity; p: Pt }[] = [];
  for (const n of ['첫 번째', '두 번째', '세 번째']) { const q = await pickTangent(ed, n); if (!q) return; t.push(q); }
  const g = tangentCircle3(t.map(x => x.e), t.map(x => x.p));
  if (!g) { ed.log('세 객체에 모두 접하는 원을 찾지 못했습니다.'); return; }
  addCircle(ed, g.c, g.r);
}
const CIRCLE: Cmd = async ed => {
  const c = await ed.getPoint('원의 중심점 지정', undefined, undefined, ['3점(3P)', '2점(2P)', '접선 접선 반지름(T)']);
  if (c === null) return;
  if (typeof c !== 'string') return circleCenter(ed, false, c);
  if (isKw(c, '3P', '3점')) return circle3P(ed);
  if (isKw(c, '2P', '2점')) return circle2P(ed);
  if (isKw(c, 'T', '접선') || isKw(c, 'TTR', '접선')) return circleTTR(ed);
};

// ======================= ARC =======================
/** Arc through 3 points. */
export function arc3(a: Pt, b: Pt, c: Pt): ArcGeo | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const A = a.x ** 2 + a.y ** 2, B = b.x ** 2 + b.y ** 2, C = c.x ** 2 + c.y ** 2;
  const cen = pt((A * (b.y - c.y) + B * (c.y - a.y) + C * (a.y - b.y)) / d, (A * (c.x - b.x) + B * (a.x - c.x) + C * (b.x - a.x)) / d);
  let a1 = angleOf(cen, a), a2 = angleOf(cen, c);
  if (cross(sub(b, a), sub(c, b)) <= 0) [a1, a2] = [a2, a1];
  return { c: cen, r: dist(cen, a), a1, a2 };
}
const arcGhost = (g: ArcGeo | null) => (g ? [G({ type: 'arc', ...g })] : []);
function addArc(ed: Editor, g: ArcGeo) {
  ed.d.checkpoint();
  ed.d.add<ArcEnt>({ type: 'arc', ...base(ed), ...g });
  ed.modified();
  ed.log(`호: 반지름 ${fmtNum(g.r, 4)}, 사이각 ${fmtNum(degOf(g.a2 - g.a1), 2)}°`);
}
/** Finish an arc whose center and start are known: by end point, included angle or chord length. */
async function arcFromCenter(ed: Editor, c: Pt, s: Pt, how: 'end' | 'angle' | 'chord') {
  const r = dist(c, s), a1 = angleOf(c, s);
  if (r < 1e-9) { ed.log('중심점과 시작점이 같습니다.'); return; }
  if (how === 'end') {
    const e = await ed.getPoint('호의 끝점 지정 (시작점에서 반시계 방향)', c, p => arcGhost({ c, r, a1, a2: angleOf(c, p) }), undefined, { tip: p => `사이각 ${fmtNum(degOf(angleOf(c, p) - a1), 1)}°` });
    if (isPt(e)) addArc(ed, { c, r, a1, a2: angleOf(c, e) });
    return;
  }
  const mk = (ang: number): ArcGeo => (ang >= 0 ? { c, r, a1, a2: a1 + ang } : { c, r, a1: a1 + ang, a2: a1 });
  if (how === 'angle') {
    const v = await value(ed, '사이각 지정 (도, 시계 방향은 -)', { base: c, from: p => degOf(angleOf(c, p) - a1), preview: d => arcGhost(mk(rad(d))), tip: d => `사이각 ${fmtNum(d, 1)}°`, ok: d => d !== 0 && Math.abs(d) < 360, bad: '0보다 크고 360보다 작은 각도를 입력하세요.' });
    if (typeof v === 'number') addArc(ed, mk(rad(v)));
    return;
  }
  const v = await value(ed, `현의 길이 지정 (최대 ${fmtNum(2 * r, 3)})`, { base: s, from: p => Math.min(2 * r, dist(s, p)), preview: l => arcGhost(mk(2 * Math.asin(Math.min(1, l / 2 / r)))), tip: l => `현 길이 ${fmtNum(l, 3)}`, ok: l => l > 0 && l <= 2 * r + 1e-9, bad: `0보다 크고 ${fmtNum(2 * r, 3)} 이하인 값을 입력하세요.` });
  if (typeof v === 'number') addArc(ed, mk(2 * Math.asin(Math.min(1, v / 2 / r))));
}
const arcSC = (how: 'end' | 'angle' | 'chord'): Cmd => async ed => {
  const s = await ed.getPoint('호의 시작점 지정');
  if (!isPt(s)) return;
  const c = await ed.getPoint('호의 중심점 지정', s);
  if (isPt(c)) await arcFromCenter(ed, c, s, how);
};
const arcCS = (how: 'end' | 'angle' | 'chord'): Cmd => async ed => {
  const c = await ed.getPoint('호의 중심점 지정');
  if (!isPt(c)) return;
  const s = await ed.getPoint('호의 시작점 지정', c, undefined, undefined, { tip: p => `반지름 ${fmtNum(dist(c, p), 3)}` });
  if (isPt(s)) await arcFromCenter(ed, c, s, how);
};
/** Center + radius typed as numbers, then start and end angle. */
const arcCR: Cmd = async ed => {
  const c = await ed.getPoint('호의 중심점 지정');
  if (!isPt(c)) return;
  const r = await value(ed, '호의 반지름 지정', { base: c, from: p => dist(c, p), preview: v => circleGhost(c, v), tip: v => `반지름 ${fmtNum(v, 3)}`, ok: v => v > 0 });
  if (typeof r !== 'number') return;
  const at = (p: Pt) => degOf(angleOf(c, p));
  const a = await value(ed, '시작 각도 지정 (점 또는 숫자)', { base: c, from: at, preview: v => [G({ type: 'line', p1: c, p2: polar(c, r, rad(v)) })], tip: v => `시작 ${fmtNum(v, 1)}°` });
  if (typeof a !== 'number') return;
  const b = await value(ed, '끝 각도 지정 (점 또는 숫자, 반시계 방향)', { base: c, from: at, preview: v => arcGhost({ c, r, a1: rad(a), a2: rad(v) }), tip: v => `끝 ${fmtNum(v, 1)}°`, ok: v => Math.abs(((v - a) % 360)) > 1e-9, bad: '시작 각도와 다른 값을 입력하세요.' });
  if (typeof b === 'number') addArc(ed, { c, r, a1: rad(a), a2: rad(b) });
};
const arcSE = (how: 'angle' | 'dir' | 'radius'): Cmd => async ed => {
  const s = await ed.getPoint('호의 시작점 지정');
  if (!isPt(s)) return;
  const e = await ed.getPoint('호의 끝점 지정', s);
  if (!isPt(e)) return;
  if (dist(s, e) < 1e-9) { ed.log('시작점과 끝점이 같습니다.'); return; }
  let v: number | string | null, g: ArcGeo | null = null;
  if (how === 'angle') {
    v = await value(ed, '사이각 지정 (도, 시계 방향은 -)', { base: s, from: p => degOf(angleOf(s, p)), preview: d => arcGhost(arcByAngle(s, e, rad(d))), tip: d => `사이각 ${fmtNum(d, 1)}°`, ok: d => d !== 0 && Math.abs(d) < 360, bad: '0보다 크고 360보다 작은 각도를 입력하세요.' });
    if (typeof v === 'number') g = arcByAngle(s, e, rad(v));
  } else if (how === 'dir') {
    v = await value(ed, '시작점에서의 접선 방향 지정', { base: s, from: p => degOf(angleOf(s, p)), preview: d => arcGhost(arcByDirection(s, e, rad(d))), tip: d => `방향 ${fmtNum(d, 1)}°`, ok: d => !!arcByDirection(s, e, rad(d)), bad: '끝점 쪽과 다른 방향을 지정하세요.' });
    if (typeof v === 'number') g = arcByDirection(s, e, rad(v));
  } else {
    const min = dist(s, e) / 2;
    v = await value(ed, `호의 반지름 지정 (${fmtNum(min, 3)} 이상, 큰 호는 -)`, { base: e, from: p => Math.max(min, dist(e, p)), preview: r => arcGhost(arcByRadius(s, e, r)), tip: r => `반지름 ${fmtNum(r, 3)}`, ok: r => Math.abs(r) >= min - 1e-9, bad: `두 점 거리의 절반(${fmtNum(min, 3)}) 이상이어야 합니다.` });
    if (typeof v === 'number') g = arcByRadius(s, e, v);
  }
  if (g) addArc(ed, g);
};
async function arc3P(ed: Editor, a0?: Pt) {
  const a = a0 ?? await ed.getPoint('호의 시작점 지정');
  if (!isPt(a)) return;
  const b = await ed.getPoint('호의 두 번째 점 지정', a);
  if (!isPt(b)) return;
  for (;;) {
    const c = await ed.getPoint('호의 끝점 지정', b, p => arcGhost(arc3(a, b, p)));
    if (!isPt(c)) return;
    const g = arc3(a, b, c);
    if (!g) { ed.log('세 점이 일직선입니다. 다른 점을 지정하세요.'); continue; }
    addArc(ed, g);
    return;
  }
}
const ARC: Cmd = async ed => {
  const r = await ed.getPoint('호의 시작점 지정', undefined, undefined, ['중심(C)', '중심과 반지름(R)']);
  if (r === null) return;
  if (typeof r !== 'string') return arc3P(ed, r);
  if (isKw(r, 'R', '중심과')) return arcCR(ed);
  if (isKw(r, 'C', '중심')) return arcCS('end')(ed);
};

// ======================= ELLIPSE =======================
/** Ellipse from one half-axis vector and the length of the other half axis (either may be the longer one). */
export function ellipseOf(c: Pt, axis: Pt, other: number): Pick<EllipseEnt, 'c' | 'major' | 'ratio'> {
  const l = len(axis);
  if (other <= l) return { c, major: axis, ratio: Math.max(1e-6, other / l) };
  return { c, major: mul(pt(-axis.y, axis.x), other / l), ratio: Math.max(1e-6, l / other) };
}
/** Ellipse parameter of the direction from the center to p. */
export function ellipseParam(e: Pick<EllipseEnt, 'c' | 'major' | 'ratio'>, p: Pt): number {
  const u = mul(e.major, 1 / len(e.major)), v = sub(p, e.c);
  return Math.atan2(cross(u, v) / e.ratio, dot(u, v));
}
async function ellipse(ed: Editor, how: 'center' | 'axis', arc: boolean, first?: Pt) {
  let c: Pt, axis: Pt;
  if (how === 'center') {
    const c0 = first ?? await ed.getPoint('타원의 중심점 지정');
    if (!isPt(c0)) return;
    c = c0;
    const a = await ed.getPoint('첫 번째 축의 끝점 지정 (중심에서 반길이)', c, undefined, undefined, { tip: p => `반길이 ${fmtNum(dist(c, p), 3)}` });
    if (!isPt(a)) return;
    axis = sub(a, c);
  } else {
    const p0 = first ?? await ed.getPoint('타원 축의 첫 번째 끝점 지정');
    if (!isPt(p0)) return;
    const q = await ed.getPoint('축의 다른 끝점 지정 (축 전체 길이)', p0, undefined, undefined, { tip: p => `축 길이 ${fmtNum(dist(p0, p), 3)}` });
    if (!isPt(q)) return;
    c = mid(p0, q); axis = sub(q, c);
  }
  const l = len(axis);
  if (l < 1e-9) { ed.log('축의 길이가 0입니다.'); return; }
  const n = pt(-axis.y / l, axis.x / l);
  const ghost = (b: number): Entity[] => (b > 1e-9 ? [G({ type: 'line', p1: sub(c, axis), p2: add(c, axis), color: 8 }), G({ type: 'ellipse', ...ellipseOf(c, axis, b), t1: 0, t2: TAU })] : []);
  let b: number;
  for (;;) {
    // distance from the first axis (not from the center), so the curve passes under the cursor's height
    const v = await value(ed, '다른 축의 반길이 지정', { base: c, from: p => Math.abs(dot(sub(p, c), n)), preview: ghost, tip: x => `반길이 ${fmtNum(x, 3)}`, ok: x => x > 1e-9, kws: ['회전(R)'] });
    if (v === null) return;
    if (typeof v === 'number') { b = v; break; }
    if (isKw(v, 'R', '회전')) {
      const a = await ed.getNumber('첫 번째 축을 중심으로 한 회전 각도 (0~89.4)', 45);
      if (a === null) return;
      if (Math.abs(a) > 89.4) { ed.log('0에서 89.4 사이의 각도를 입력하세요.'); continue; }
      b = l * Math.cos(rad(a)); break;
    }
  }
  const e = ellipseOf(c, axis, b);
  let t1 = 0, t2 = TAU;
  if (arc) {
    const dirAt = (d: number) => ellipseParam(e, add(c, polar(pt(0, 0), 1, angleOf(pt(0, 0), axis) + rad(d))));
    const from = (p: Pt) => degOf(angleOf(c, p) - angleOf(pt(0, 0), axis));
    const s = await value(ed, '시작 각도 지정 (첫 번째 축 기준)', { base: c, from, tip: x => `시작 ${fmtNum(x, 1)}°`, preview: x => [...ghost(b), G({ type: 'line', p1: c, p2: polar(c, l, angleOf(pt(0, 0), axis) + rad(x)) })] });
    if (typeof s !== 'number') return;
    const span = (x: number) => { const a = dirAt(s), q = normAng(dirAt(x) - a); return [a, a + (q < 1e-9 ? TAU : q)]; };
    const f = await value(ed, '끝 각도 지정 (반시계 방향)', { base: c, from, tip: x => `끝 ${fmtNum(x, 1)}°`, preview: x => { const [p, q] = span(x); return [G({ type: 'ellipse', ...e, t1: p, t2: q })]; } });
    if (typeof f !== 'number') return;
    [t1, t2] = span(f);
  }
  ed.d.checkpoint();
  ed.d.add<EllipseEnt>({ type: 'ellipse', ...base(ed), ...e, t1, t2 });
  ed.modified();
  ed.log(`타원: 축 길이 ${fmtNum(2 * l, 3)} × ${fmtNum(2 * b, 3)}`);
}
const ELLIPSE: Cmd = async ed => {
  let arc = false;
  for (;;) {
    const c = await ed.getPoint(`타원${arc ? '형 호' : ''}의 중심점 지정`, undefined, undefined, ['축 끝점(E)', ...(arc ? [] : ['타원형 호(A)'])]);
    if (c === null) return;
    if (typeof c !== 'string') return ellipse(ed, 'center', arc, c);
    if (isKw(c, 'E', '축')) return ellipse(ed, 'axis', arc);
    if (isKw(c, 'A', '타원형')) arc = true;
  }
};

// ======================= POLYGON =======================
let polySides = 6;
type PolyMode = 'in' | 'out' | 'edge';
/** Regular polygon around c: `r` to the corners (in) or to the middle of the sides (out), pointed at angle a. */
export function polygonPts(n: number, c: Pt, r: number, a: number, out: boolean): Pt[] {
  const R = out ? r / Math.cos(Math.PI / n) : r, a0 = out ? a + Math.PI / n : a;
  return Array.from({ length: n }, (_, i) => polar(c, R, a0 + (i * TAU) / n));
}
/** Regular polygon on the side a-b, to the left of it. */
export function polygonOnEdge(n: number, a: Pt, b: Pt): Pt[] {
  const pts = [a, b];
  const step = TAU / n, l = dist(a, b);
  for (let i = 2, d = angleOf(a, b) + step; i < n; i++, d += step) pts.push(polar(pts[i - 1], l, d));
  return pts;
}
const polygonCmd = (preset?: PolyMode): Cmd => async ed => {
  let mode: PolyMode = preset ?? 'in';
  let c: Pt | null = null;
  // sides: a number, Enter for the last one, or go straight on by clicking the center
  for (;;) {
    const r = await ed.ask({ prompt: `면의 수 입력 (3~1024) <${polySides}>`, allowEnter: true, numeric: true });
    if (r.kind === 'enter') break;
    if (r.kind === 'point') { if (mode === 'edge') continue; c = r.p; ed.log(`면의 수 ${polySides} 로 그립니다.`); break; }
    const v = num(r.text);
    if (v !== null && Number.isInteger(v) && v >= 3 && v <= 1024) { polySides = v; break; }
    ed.log('3에서 1024 사이의 정수를 입력하세요.');
  }
  const n = polySides;
  const poly = (pts: Pt[]) => G({ type: 'poly', pts, bulges: pts.map(() => 0), closed: true });
  const done = (pts: Pt[]) => {
    ed.d.checkpoint();
    ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts, bulges: pts.map(() => 0), closed: true });
    ed.modified();
    ed.log(`${n}각형: 한 변의 길이 ${fmtNum(dist(pts[0], pts[1]), 4)}`);
  };
  if (!c && mode !== 'edge') {
    const r = await ed.getPoint('다각형의 중심점 지정', undefined, undefined, ['변(E)']);
    if (r === null) return;
    if (typeof r === 'string') { if (!isKw(r, 'E', '변')) return; mode = 'edge'; } else c = r;
  }
  if (mode === 'edge' || !c) {
    const a = await ed.getPoint('변의 첫 번째 끝점 지정');
    if (!isPt(a)) return;
    const b = await ed.getPoint('변의 두 번째 끝점 지정', a, p => (dist(a, p) > 1e-9 ? [poly(polygonOnEdge(n, a, p))] : []), undefined, { tip: p => `변 길이 ${fmtNum(dist(a, p), 3)}` });
    if (isPt(b) && dist(a, b) > 1e-9) done(polygonOnEdge(n, a, b));
    return;
  }
  const cen = c;
  let dia = false;
  for (;;) {
    const out = mode === 'out', k = dia ? 2 : 1;
    const r = await ed.getPoint(`${out ? '안쪽 원(외접)' : '바깥 원(내접)'}의 ${dia ? '지름' : '반지름'} 지정`, cen,
      p => (dist(cen, p) > 1e-9 ? [G({ type: 'circle', c: cen, r: dist(cen, p) / k, color: 8 }), poly(polygonPts(n, cen, dist(cen, p) / k, angleOf(cen, p), out))] : []),
      [out ? '원에 내접(I)' : '원에 외접(C)', dia ? '반지름(R)' : '지름(D)'], { numeric: true, tip: p => `${dia ? '지름' : '반지름'} ${fmtNum(dist(cen, p), 3)}` });
    if (r === null) return;
    if (typeof r !== 'string') { if (dist(cen, r) < 1e-9) continue; done(polygonPts(n, cen, dist(cen, r) / k, angleOf(cen, r), out)); return; }
    const v = num(r);
    // typed size: the bottom side is horizontal (AutoCAD)
    if (v !== null && v > 0) { done(polygonPts(n, cen, v / k, -Math.PI / 2 + (out ? 0 : Math.PI / n), out)); return; }
    if (isKw(r, 'I', '원에 내접')) mode = 'in';
    else if (isKw(r, 'C', '원에 외접')) mode = 'out';
    else if (isKw(r, 'D', '지름')) dia = true;
    else if (isKw(r, 'R', '반지름')) dia = false;
    else ed.log('0보다 큰 숫자를 입력하거나 I(내접), C(외접), D(지름)를 입력하세요.');
  }
};

export function registerDrawCommands() {
  const add = (name: string, ko: string, fn: Cmd, aliases: string[] = []) => registerCommand({ name, ko, fn, aliases, tracked: true });
  add('CIRCLE', '원', CIRCLE, ['C']);
  add('CIRCLE_CR', '중심점, 반지름', ed => circleCenter(ed, false));
  add('CIRCLE_CD', '중심점, 지름', ed => circleCenter(ed, true));
  add('CIRCLE_2P', '2점 (지름의 양 끝)', circle2P);
  add('CIRCLE_3P', '3점', circle3P);
  add('CIRCLE_TTR', '접선, 접선, 반지름', circleTTR);
  add('CIRCLE_TTT', '접선, 접선, 접선', circleTTT);
  add('ARC', '호', ARC, ['A']);
  add('ARC_3P', '3점', ed => arc3P(ed));
  add('ARC_CR', '중심점, 반지름, 각도', arcCR);
  add('ARC_SCE', '시작점, 중심점, 끝점', arcSC('end'));
  add('ARC_SCA', '시작점, 중심점, 각도', arcSC('angle'));
  add('ARC_SCL', '시작점, 중심점, 현 길이', arcSC('chord'));
  add('ARC_SEA', '시작점, 끝점, 각도', arcSE('angle'));
  add('ARC_SED', '시작점, 끝점, 방향', arcSE('dir'));
  add('ARC_SER', '시작점, 끝점, 반지름', arcSE('radius'));
  add('ARC_CSE', '중심점, 시작점, 끝점', arcCS('end'));
  add('ARC_CSA', '중심점, 시작점, 각도', arcCS('angle'));
  add('ARC_CSL', '중심점, 시작점, 현 길이', arcCS('chord'));
  add('ELLIPSE', '타원', ELLIPSE, ['EL']);
  add('ELLIPSE_C', '중심점, 축 반길이', ed => ellipse(ed, 'center', false));
  add('ELLIPSE_AE', '축 양 끝점, 다른 축', ed => ellipse(ed, 'axis', false));
  add('ELLIPSE_ARC', '타원형 호', ed => ellipse(ed, 'center', true));
  add('POLYGON', '다각형', polygonCmd(), ['POL']);
  add('POLYGON_IN', '원에 내접 (꼭짓점까지)', polygonCmd('in'));
  add('POLYGON_OUT', '원에 외접 (변까지)', polygonCmd('out'));
  add('POLYGON_EDGE', '한 변의 두 점', polygonCmd('edge'));
}
