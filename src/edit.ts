// OFFSET, FILLET, CHAMFER and STRETCH.
import type { Editor } from './editor';
import type { Entity, Pt, ArcEnt, LineEnt, PolyEnt } from './model';
import { registerCommand, isKw, type Cmd } from './commands';
import { add, sub, mul, dist, dot, angleOf, normAng, mid, matTranslate, transformEnt, entInBox, entDist, fmtNum, bulgeArc, arcEnds, arcSweep, type Box } from './geom';
import { CORNER_MSG, corner, joinCorner, polyCorner, polyAllCorners, polySegAt, tangentCircle, trimToTangent, offsetEnt, type Cut, type CornerError } from './corner';

const isPt = (p: Pt | string | null): p is Pt => !!p && typeof p !== 'string';
const num = (s: string) => { const v = Number(s.trim()); return s.trim() && isFinite(v) ? v : null; };

// ======================= OFFSET =======================
let offsetDist = 10;
const OFFSET: Cmd = async ed => {
  ed.log('간격띄우기: 고른 선을 일정한 간격만큼 떨어진 곳에 나란히 복사합니다. (예: 벽 두께, 배관 폭)');
  let through = false;
  for (;;) {
    const r = await ed.getPoint(`띄울 간격(거리) 입력 <${fmtNum(offsetDist, 4)}>`, undefined, undefined, ['통과점(T)'], { numeric: true });
    if (r === null) break;
    if (typeof r !== 'string') {
      const q = await ed.getPoint('간격의 두 번째 점 지정', r, undefined, undefined, { tip: p => `간격 ${fmtNum(dist(r, p), 3)}` });
      if (!isPt(q)) return;
      if (dist(r, q) > 1e-9) { offsetDist = dist(r, q); break; }
      continue;
    }
    if (isKw(r, 'T', '통과점')) { through = true; break; }
    const v = num(r);
    if (v !== null && v > 0) { offsetDist = v; break; }
    ed.log('0보다 큰 숫자를 입력하세요.');
  }
  for (;;) {
    const e = await ed.pickEntity('나란히 복사할 선·원·호·폴리선 선택 (Enter로 끝)');
    if (!e || typeof e === 'string') return;
    if (!['line', 'circle', 'arc', 'poly'].includes(e.type)) { ed.log('선, 원, 호, 폴리선만 간격띄우기할 수 있습니다.'); continue; }
    const mk = (p: Pt) => offsetEnt(e, through ? entDist(ed.d, e, p) : offsetDist, p);
    const side = await ed.getPoint(through ? '복사본이 지나갈 점 지정' : `복사할 쪽을 클릭 (간격 ${fmtNum(offsetDist, 4)})`, undefined, p => { const o = mk(p); return o ? [{ ...o, id: -1 }] : []; });
    if (!isPt(side)) return;
    const o = mk(side);
    if (!o) { ed.log('그쪽으로는 이 간격만큼 띄울 수 없습니다. (안쪽 공간보다 간격이 큽니다)'); continue; }
    ed.d.checkpoint();
    o.id = ed.d.newId();
    delete o.grp;
    ed.d.ents.push(o);
    ed.modified();
  }
};

// ======================= FILLET / CHAMFER =======================
type Outcome = CornerError | 'ok' | 'same';
const samePts = (a: Pt[], b: Pt[]) => a.length === b.length && a.every((p, i) => dist(p, b[i]) < 1e-9);

/** Cut the corner between two picked objects. 'same' = it is already a sharp corner and the cut is zero. */
export function applyCorner(ed: Editor, e1: Entity, p1: Pt, e2: Entity, p2: Pt, cut: Cut): Outcome {
  const d = ed.d;
  const setPoly = (e: PolyEnt, r: Pick<PolyEnt, 'pts' | 'bulges' | 'closed'>) => { e.pts = r.pts; e.bulges = r.bulges; e.closed = r.closed; };
  if (e1.type === 'poly' && e1.id === e2.id) {
    const r = polyCorner(e1, polySegAt(e1, p1), p1, polySegAt(e1, p2), p2, cut);
    if (typeof r === 'string') return r;
    if (r.closed === e1.closed && samePts(r.pts, e1.pts)) return 'same';
    d.checkpoint(); setPoly(e1, r);
    return 'ok';
  }
  if (e1.id === e2.id) return 'notadjacent';
  if (e1.type === 'line' && e2.type === 'line') {
    const c = corner(e1.p1, e1.p2, p1, e2.p1, e2.p2, p2, cut);
    if (typeof c === 'string') return c === 'parallel' && 'r' in cut ? capParallel(ed, e1, p1, e2) : c;
    const o1 = c.keep1 === e1.p1 ? e1.p2 : e1.p1, o2 = c.keep2 === e2.p1 ? e2.p2 : e2.p1;
    if (dist(c.T1, c.T2) < 1e-9 && dist(o1, c.X) < 1e-9 && dist(o2, c.X) < 1e-9) return 'same';
    d.checkpoint();
    if (c.keep1 === e1.p1) e1.p2 = c.T1; else e1.p1 = c.T1;
    if (c.keep2 === e2.p1) e2.p2 = c.T2; else e2.p1 = c.T2;
    if (dist(c.T1, c.T2) > 1e-9) {
      const look = { layer: e1.layer, color: e1.color, ...(e1.lt ? { lt: e1.lt } : {}) };
      if (c.bulge) { const g = bulgeArc(c.T1, c.T2, c.bulge); d.add<ArcEnt>({ type: 'arc', ...look, c: g.c, r: g.r, a1: g.a1, a2: g.a2 }); }
      else d.add<LineEnt>({ type: 'line', ...look, p1: c.T1, p2: c.T2 });
    }
    return 'ok';
  }
  const joinable = (e: Entity): e is LineEnt | PolyEnt => e.type === 'line' || e.type === 'poly';
  if (joinable(e1) && joinable(e2)) {
    const r = joinCorner(e1, p1, e2, p2, cut);
    if (typeof r === 'string') return r;
    d.checkpoint();
    // the polyline takes in the other object, as in AutoCAD
    const keep = (e1.type === 'poly' ? e1 : e2) as PolyEnt, gone = keep === e1 ? e2 : e1;
    setPoly(keep, r);
    d.remove(new Set([gone.id]));
    return 'ok';
  }
  const curve = (e: Entity) => e.type === 'line' || e.type === 'arc' || e.type === 'circle';
  if (!('r' in cut) || !curve(e1) || !curve(e2)) return 'unsupported';
  if (cut.r <= 0) return 'nofit';
  const g = tangentCircle(e1, p1, e2, p2, cut.r);
  if (!g) return 'nofit';
  d.checkpoint();
  if (e1.type !== 'circle') trimToTangent(e1 as LineEnt | ArcEnt, g.t1, p1);
  if (e2.type !== 'circle') trimToTangent(e2 as LineEnt | ArcEnt, g.t2, p2);
  let a1 = angleOf(g.c, g.t1), a2 = angleOf(g.c, g.t2);
  if (normAng(a2 - a1) > Math.PI) [a1, a2] = [a2, a1];
  d.add<ArcEnt>({ type: 'arc', layer: e1.layer, color: e1.color, ...(e1.lt ? { lt: e1.lt } : {}), c: g.c, r: cut.r, a1, a2 });
  return 'ok';
}

/** Parallel lines: close the picked ends with a half circle, whatever the radius is (AutoCAD). */
function capParallel(ed: Editor, e1: LineEnt, p1: Pt, e2: LineEnt): Outcome {
  const u = sub(e1.p2, e1.p1), atEnd = dot(sub(p1, mid(e1.p1, e1.p2)), u) > 0;
  const E = atEnd ? e1.p2 : e1.p1, out = atEnd ? u : mul(u, -1);
  const v = sub(e2.p2, e2.p1), F = add(e2.p1, mul(v, dot(sub(E, e2.p1), v) / dot(v, v)));
  if (dist(E, F) < 1e-9) return 'parallel';
  ed.d.checkpoint();
  if (dot(sub(e2.p2, e2.p1), out) > 0) e2.p2 = F; else e2.p1 = F;
  const c = mid(E, F), a = angleOf(c, E);
  const ccw = dot({ x: Math.cos(a + Math.PI / 2), y: Math.sin(a + Math.PI / 2) }, out) > 0;
  ed.d.add<ArcEnt>({ type: 'arc', layer: e1.layer, color: e1.color, c, r: dist(E, F) / 2, a1: ccw ? a : a + Math.PI, a2: ccw ? a + Math.PI : a });
  return 'ok';
}

let filletR = 0;
let chaD1 = 0, chaD2 = 0;
const cornerCmd = (round: boolean): Cmd => async ed => {
  const word = round ? '모깎기' : '모따기';
  const cut = (): Cut => (round ? { r: filletR } : { d1: chaD1, d2: chaD2 });
  const state = () => (round ? `반지름 ${fmtNum(filletR, 4)}` : `거리 ${fmtNum(chaD1, 4)}, ${fmtNum(chaD2, 4)}`);
  const setSize = async (): Promise<boolean> => {
    if (round) {
      const r = await ed.getNumber('모깎기 반지름 입력', filletR);
      if (r === null || r < 0) return false;
      filletR = r;
    } else {
      const a = await ed.getNumber('첫 번째 모따기 거리 입력', chaD1);
      if (a === null || a < 0) return false;
      const b = await ed.getNumber('두 번째 모따기 거리 입력', a);
      if (b === null || b < 0) return false;
      chaD1 = a; chaD2 = b;
    }
    return true;
  };
  const kws = [round ? '반지름(R)' : '거리(D)', '폴리선 전체(P)'];
  const pick = async (prompt: string, k: string[]): Promise<{ e: Entity; p: Pt } | string | null> => {
    for (;;) {
      const r = await ed.pickEntity(prompt, k);
      if (r === null) return null;
      if (typeof r !== 'string') return { e: r, p: ed.lastPick };
      const v = num(r);
      if (v !== null && v >= 0) { if (round) filletR = v; else chaD1 = chaD2 = v; return ''; } // a number typed here is the new size
      if (isKw(r, round ? 'R' : 'D', round ? '반지름' : '거리')) { await setSize(); return ''; }
      if (isKw(r, 'P', '폴리선') && k.length > 1) return 'P';
    }
  };
  for (;;) {
    const a = await pick(`첫 번째 객체 선택 (현재 ${state()}, 숫자를 입력하면 바뀜)`, kws);
    if (a === null) return;
    if (a === 'P') {
      const e = await ed.pickEntity('모든 모서리를 처리할 폴리선 선택');
      if (!e || typeof e === 'string') return;
      if (e.type !== 'poly') { ed.log('폴리선을 선택하세요. (직사각형, 다각형 포함)'); continue; }
      if (round ? filletR <= 0 : chaD1 <= 0 && chaD2 <= 0) { if (!(await setSize())) return; }
      const r = polyAllCorners(e, cut());
      if (!r.done) { ed.log(CORNER_MSG.toobig); continue; }
      ed.d.checkpoint();
      e.pts = r.pts; e.bulges = r.bulges;
      ed.modified();
      ed.log(`${word}: 모서리 ${r.done}개 처리${r.skipped ? `, 변이 짧아 ${r.skipped}개 제외` : ''}`);
      return;
    }
    if (typeof a === 'string') continue;
    let b: { e: Entity; p: Pt } | string | null;
    do { b = await pick(`두 번째 객체 선택 (현재 ${state()})`, kws.slice(0, 1)); } while (b === '');
    if (b === null || typeof b === 'string') return;
    let r = applyCorner(ed, a.e, a.p, b.e, b.p, cut());
    if (r === 'same') {
      // the sides already meet: with size 0 nothing would change, so ask for the size now
      ed.log(`이미 맞닿은 모서리입니다. ${round ? '둥글게 할 반지름을' : '잘라낼 거리를'} 입력하세요.`);
      if (!(await setSize())) return;
      r = applyCorner(ed, a.e, a.p, b.e, b.p, cut());
      if (r === 'same') return;
    }
    if (r === 'ok') { ed.modified(); ed.log(`${word} 완료 (${state()})`); return; }
    ed.log(CORNER_MSG[r as CornerError]);
  }
};

// ======================= STRETCH =======================
/** Move the parts of `e` that lie in the windows; objects entirely inside move as a whole. */
export function stretchEnt(ed: Editor, e: Entity, boxes: Box[], dx: number, dy: number) {
  const inside = (p: Pt) => boxes.some(b => p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2);
  const mv = (p: Pt) => (inside(p) ? { x: p.x + dx, y: p.y + dy } : p);
  const whole = () => transformEnt(e, matTranslate(dx, dy));
  if (boxes.some(b => entInBox(ed.d, e, b, false))) { whole(); return; }
  switch (e.type) {
    case 'line': e.p1 = mv(e.p1); e.p2 = mv(e.p2); break;
    case 'poly': e.pts = e.pts.map(mv); break;
    case 'dim': e.p1 = mv(e.p1); e.p2 = mv(e.p2); e.dp = mv(e.dp); break;
    case 'fill': e.loops = e.loops.map(l => l.map(mv)); break;
    case 'arc': {
      // the bow height stays, the ends move
      const [s, f] = arcEnds(e), s2 = mv(s), f2 = mv(f);
      if (s2 === s && f2 === f) break;
      const bow = Math.tan(arcSweep(e) / 4) * dist(s, f), chord = dist(s2, f2);
      if (chord < 1e-9) break;
      const g = bulgeArc(s2, f2, bow / chord);
      e.c = g.c; e.r = g.r; e.a1 = g.a1; e.a2 = g.a2;
      break;
    }
    // these do not change shape: they move when their center / insertion point is inside
    case 'circle': case 'ellipse': if (inside(e.c)) whole(); break;
    case 'text': case 'insert': case 'point': if (inside(e.p)) whole(); break;
  }
}

const STRETCH: Cmd = async ed => {
  const sel = ed.ov.selection;
  const boxes: Box[] = [];
  const crossed = () => ed.d.ents.filter(e => sel.has(e.id));
  if (sel.size && ed.crossBox && crossed().every(e => entInBox(ed.d, e, ed.crossBox!, true))) boxes.push(ed.crossBox);
  else if (sel.size) { sel.clear(); ed.log('신축은 늘릴 끝부분을 창으로 감싸서 선택해야 합니다.'); }
  try {
    let more = !boxes.length;
    if (more) ed.log('늘리거나 줄일 끝부분만 창으로 감싸세요. 창 안의 점만 움직이고 나머지는 그대로 있습니다.');
    for (;;) {
      while (more) {
        const n = crossed().length;
        const a = await ed.ask({ prompt: `늘릴 부분을 감쌀 창의 첫 번째 구석 지정${n ? ` (${n}개 선택됨, Enter = 선택 끝)` : ''}`, allowEnter: true, pick: true });
        if (a.kind === 'enter') { if (n) break; return; }
        if (a.kind !== 'point') continue;
        const b = await ed.ask({ prompt: '반대 구석 지정', base: a.p, pick: true, allowEnter: true });
        if (b.kind !== 'point') continue;
        const box = { x1: Math.min(a.p.x, b.p.x), y1: Math.min(a.p.y, b.p.y), x2: Math.max(a.p.x, b.p.x), y2: Math.max(a.p.y, b.p.y) };
        const hit = ed.d.ents.filter(e => ed.d.isEditable(e) && entInBox(ed.d, e, box, true));
        if (!hit.length) { ed.log('창 안에 객체가 없습니다. 다시 지정하세요.'); continue; }
        boxes.push(box);
        for (const e of hit) sel.add(e.id); // shown selected; selected objects also count as changed (display, undo)
        ed.log(`${hit.length}개 선택됨`);
        more = false;
      }
      more = false;
      const ents = crossed();
      const bp = await ed.getPoint(`기준점 지정 (${ents.length}개 선택됨)`, undefined, undefined, ['추가 선택(A)']);
      if (bp === null) { ed.log('이어서 기준점을 클릭하세요. (Esc = 취소)'); continue; } // Enter after selecting is an AutoCAD habit
      if (typeof bp === 'string') { if (isKw(bp, 'A', '추가')) more = true; continue; }
      const tp = await ed.getPoint('두 번째 점 지정 (방향을 가리키고 거리를 입력해도 됨)', bp,
        p => ents.map(e => { const c = JSON.parse(JSON.stringify(e)) as Entity; stretchEnt(ed, c, boxes, p.x - bp.x, p.y - bp.y); c.id = -1; return c; }),
        undefined, { tip: p => `이동 ${fmtNum(dist(bp, p), 3)}` });
      if (!isPt(tp)) return;
      ed.d.checkpoint();
      for (const e of ents) stretchEnt(ed, e, boxes, tp.x - bp.x, tp.y - bp.y);
      for (const e of ents) ed.d.touch(e);
      ed.modified();
      ed.log(`신축: ${ents.length}개 객체, 이동 거리 ${fmtNum(dist(bp, tp), 4)}`);
      return;
    }
  } finally { sel.clear(); ed.crossBox = null; }
};

export function registerEditCommands() {
  const add = (name: string, ko: string, fn: Cmd, aliases: string[]) => registerCommand({ name, ko, fn, aliases, tracked: true });
  add('OFFSET', '간격띄우기', OFFSET, ['O']);
  add('FILLET', '모깎기', cornerCmd(true), ['F']);
  add('CHAMFER', '모따기', cornerCmd(false), ['CHA']);
  add('STRETCH', '신축', STRETCH, ['S']);
}
