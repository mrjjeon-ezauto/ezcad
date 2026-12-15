// Advanced 2D editing (v0.10): PEDIT, ALIGN, OVERKILL, PURGE, GROUP/UNGROUP, QSELECT, FIND,
// BOUNDARY, DIMORDINATE, QDIM, TABLE, WIPEOUT.
import type { Editor } from './editor';
import { BYLAYER, type Entity, type Pt, type PolyEnt, type LineEnt, type DimEnt, type Drawing } from './model';
import {
  dist, angleOf, sub, add, mul, dot, matTranslate, matRotate, matScale, matMul, transformEnt, entPaths,
  pointInPoly, segSegIntersect, polySegs, arcPoints, arcEnds, arcSweep, TAU, fmtNum,
} from './geom';
import { registerCommand, type Cmd } from './commands';
import { modal } from './dialogs';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const isPt = (p: Pt | string | null): p is Pt => !!p && typeof p !== 'string';
const base = (ed: Editor) => ({ layer: ed.d.currentLayer, color: ed.d.currentColor, ...(ed.d.currentLt !== 'BYLAYER' ? { lt: ed.d.currentLt } : {}) });
const G = (e: Record<string, unknown>) => ({ id: -1, layer: '0', color: 7, ...e }) as unknown as Entity;

// ======================= boundary detection (BOUNDARY, HATCH pick point) =======================
/** Smallest closed region around `p` formed by the visible geometry (lines, arcs, polylines, circles…). */
export function findBoundary(d: Drawing, p: Pt, view?: { px: (n: number) => number }): Pt[] | null {
  type Seg = [Pt, Pt];
  const raw: Seg[] = [];
  for (const e of d.ents) {
    if (!d.isVisible(e) || e.type === 'text' || e.type === 'dim' || e.type === 'point' || e.type === 'viewport') continue;
    for (const path of entPaths(d, e)) for (let i = 1; i < path.length; i++) if (dist(path[i - 1], path[i]) > 1e-9) raw.push([path[i - 1], path[i]]);
    if (raw.length > 6000) break;
  }
  if (!raw.length) return null;
  // split segments at intersections
  const bb = raw.map(([a, b]) => ({ x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) }));
  const cuts: number[][] = raw.map(() => [0, 1]);
  for (let i = 0; i < raw.length; i++) for (let j = i + 1; j < raw.length; j++) {
    const A = bb[i], B = bb[j];
    if (A.x2 < B.x1 || B.x2 < A.x1 || A.y2 < B.y1 || B.y2 < A.y1) continue;
    const q = segSegIntersect(raw[i][0], raw[i][1], raw[j][0], raw[j][1]);
    if (!q) continue;
    const ti = dist(raw[i][0], q) / dist(raw[i][0], raw[i][1]), tj = dist(raw[j][0], q) / dist(raw[j][0], raw[j][1]);
    cuts[i].push(ti); cuts[j].push(tj);
  }
  const size = Math.max(...bb.map(b => Math.max(b.x2 - b.x1, b.y2 - b.y1)), 1);
  const tol = Math.max(size * 1e-7, view ? view.px(0.25) : 1e-6);
  const key = (q: Pt) => `${Math.round(q.x / tol)},${Math.round(q.y / tol)}`;
  const nodes = new Map<string, { p: Pt; out: { to: string; a: number }[] }>();
  const node = (q: Pt) => { const k = key(q); let n = nodes.get(k); if (!n) { n = { p: q, out: [] }; nodes.set(k, n); } return k; };
  const edgeSet = new Set<string>();
  raw.forEach(([a, b], i) => {
    const ts = [...new Set(cuts[i].map(t => Math.min(1, Math.max(0, t))))].sort((x, y) => x - y);
    for (let k = 1; k < ts.length; k++) {
      const u = add(a, mul(sub(b, a), ts[k - 1])), v = add(a, mul(sub(b, a), ts[k]));
      const ku = node(u), kv = node(v);
      if (ku === kv || edgeSet.has(ku + '|' + kv)) continue;
      edgeSet.add(ku + '|' + kv); edgeSet.add(kv + '|' + ku);
      const nu = nodes.get(ku)!, nv = nodes.get(kv)!;
      nu.out.push({ to: kv, a: angleOf(nu.p, nv.p) });
      nv.out.push({ to: ku, a: angleOf(nv.p, nu.p) });
    }
  });
  for (const n of nodes.values()) n.out.sort((x, y) => x.a - y.a);
  // ray to +x: nearest edge crossing
  let best: { u: string; v: string; x: number } | null = null;
  for (const [ku, nu] of nodes) for (const o of nu.out) {
    const nv = nodes.get(o.to)!;
    const a = nu.p, b = nv.p;
    if ((a.y > p.y) === (b.y > p.y)) continue;
    const x = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y);
    if (x > p.x && (!best || x < best.x)) best = { u: ku, v: o.to, x };
  }
  if (!best) return null;
  // walk faces in both directions; keep the loop that contains p with the smallest area
  const walk = (u0: string, v0: string): Pt[] | null => {
    const pts: Pt[] = [];
    let u = u0, v = v0;
    for (let guard = 0; guard < 20000; guard++) {
      pts.push(nodes.get(u)!.p);
      const nv = nodes.get(v)!;
      const back = angleOf(nv.p, nodes.get(u)!.p);
      // next edge: the first one clockwise from the edge we came in on (keeps the face on the left)
      let next: { to: string; a: number } | null = null, bestTurn = Infinity;
      for (const o of nv.out) {
        if (o.to === u && nv.out.length > 1) continue;
        let turn = back - o.a;
        while (turn <= 1e-12) turn += TAU;
        if (turn < bestTurn) { bestTurn = turn; next = o; }
      }
      if (!next) return null;
      u = v; v = next.to;
      if (u === u0 && v === v0) return pts;
    }
    return null;
  };
  const area = (q: Pt[]) => q.reduce((s, a, i) => { const b = q[(i + 1) % q.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
  let res: Pt[] | null = null, ra = Infinity;
  for (const [u, v] of [[best.u, best.v], [best.v, best.u]]) {
    const loop = walk(u, v);
    if (!loop || loop.length < 3 || !pointInPoly(p, loop)) continue;
    const A = Math.abs(area(loop));
    if (A > 1e-12 && A < ra) { ra = A; res = loop; }
  }
  if (!res) return null;
  // drop collinear vertices
  const out: Pt[] = [];
  for (let i = 0; i < res.length; i++) {
    const a = res[(i + res.length - 1) % res.length], b = res[i], c = res[(i + 1) % res.length];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) > tol * Math.max(dist(a, b), dist(b, c))) out.push(b);
  }
  return out.length >= 3 ? out : res;
}

const BOUNDARY: Cmd = async ed => {
  let n = 0;
  for (;;) {
    const r = await ed.getPoint(`내부 점 선택 (${n}개 만듦, Enter 완료)`);
    if (!isPt(r)) break;
    const loop = findBoundary(ed.d, r, ed.view);
    if (!loop) { ed.log('닫힌 영역을 찾지 못했습니다. 경계가 완전히 막혀 있는지 확인하세요.'); continue; }
    ed.d.checkpoint();
    ed.d.add<PolyEnt>({ type: 'poly', ...base(ed), pts: loop, bulges: loop.map(() => 0), closed: true });
    n++; ed.modified();
  }
  if (n) ed.log(`경계 폴리선 ${n}개를 만들었습니다.`);
};

// ======================= PEDIT =======================
const PEDIT: Cmd = async ed => {
  const e = await ed.pickEntity('폴리선 선택 (선·호를 고르면 폴리선으로 바꿉니다) 또는 [다중(M)]', ['M']);
  if (!e) return;
  let polys: PolyEnt[] = [];
  if (typeof e === 'string') {
    if (!/^M/i.test(e)) return;
    const s = await ed.getSelection('폴리선 선택');
    polys = ed.d.ents.filter(x => s.has(x.id) && x.type === 'poly') as PolyEnt[];
    ed.ov.selection.clear();
  } else if (e.type === 'poly') polys = [e];
  else if (e.type === 'line' || e.type === 'arc') {
    const yn = await ed.getString('선택한 객체가 폴리선이 아닙니다. 폴리선으로 바꾸겠습니까? [예(Y)/아니오(N)]', 'Y');
    if (!yn || !/^Y|예/i.test(yn)) return;
    ed.d.checkpoint();
    const pts = e.type === 'line' ? [e.p1, e.p2] : arcEnds(e);
    const bul = e.type === 'line' ? [0, 0] : [Math.tan(arcSweep(e) / 4), 0];
    ed.d.remove(new Set([e.id]));
    polys = [ed.d.add<PolyEnt>({ type: 'poly', layer: e.layer, color: e.color, ...(e.lt ? { lt: e.lt } : {}), pts, bulges: bul, closed: false })];
    ed.modified();
  } else { ed.log('폴리선, 선, 호를 선택하세요.'); return; }
  if (!polys.length) return;
  for (;;) {
    const k = (await ed.getString('옵션 [닫기(C)/열기(O)/결합(J)/곡선 맞춤(F)/스플라인(S)/직선화(D)/반전(R)/정점 추가(A)/정점 삭제(X)] <끝>'))?.toUpperCase();
    if (!k) break;
    ed.d.checkpoint();
    if (k.startsWith('C')) for (const p of polys) p.closed = true;
    else if (k.startsWith('O')) for (const p of polys) p.closed = false;
    else if (k.startsWith('R')) for (const p of polys) { p.pts.reverse(); const b = p.bulges.slice(0, p.closed ? p.pts.length : p.pts.length - 1).reverse().map(x => -x); p.bulges = p.closed ? b : [...b, 0]; }
    else if (k.startsWith('D')) for (const p of polys) p.bulges = p.pts.map(() => 0);
    else if (k.startsWith('F') || k.startsWith('S')) {
      for (const p of polys) {
        // sample a smooth curve through (F) or near (S) the vertices
        const src = p.pts.map(q => ({ ...q }));
        const n = src.length; if (n < 3) continue;
        const out: Pt[] = [];
        const at = (i: number) => src[p.closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
        const segs = p.closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
          const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
          for (let t = 0; t < 1; t += 1 / 12) {
            if (k.startsWith('F')) {
              const t2 = t * t, t3 = t2 * t;
              out.push({ x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3), y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3) });
            } else {
              const b0 = (1 - t) ** 3 / 6, b1 = (3 * t ** 3 - 6 * t ** 2 + 4) / 6, b2 = (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6, b3 = t ** 3 / 6;
              out.push({ x: b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x, y: b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y });
            }
          }
        }
        if (!p.closed) out.push(src[n - 1]);
        if (!p.closed && k.startsWith('S')) out[0] = src[0];
        p.pts = out; p.bulges = out.map(() => 0);
      }
    } else if (k.startsWith('J')) {
      const s = await ed.getSelection('결합할 선/호/폴리선 선택');
      const p = polys[0];
      const tol = ed.view.px(1);
      let added = 0;
      for (let pass = 0; pass < 3; pass++) for (const x of ed.d.ents) {
        if (!s.has(x.id) || x.id === p.id) continue;
        let seg: { a: Pt; b: Pt; pts: Pt[]; bul: number[] } | null = null;
        if (x.type === 'line') seg = { a: x.p1, b: x.p2, pts: [x.p1, x.p2], bul: [0] };
        else if (x.type === 'arc') { const [a, b] = arcEnds(x); seg = { a, b, pts: [a, b], bul: [Math.tan(arcSweep(x) / 4)] }; }
        else if (x.type === 'poly' && !x.closed) seg = { a: x.pts[0], b: x.pts[x.pts.length - 1], pts: x.pts, bul: x.bulges.slice(0, -1) };
        if (!seg) continue;
        const end = p.pts[p.pts.length - 1], st = p.pts[0];
        const rev = () => { seg!.pts = [...seg!.pts].reverse(); seg!.bul = [...seg!.bul].reverse().map(v => -v); };
        if (dist(end, seg.b) < tol) rev();
        if (dist(end, seg.pts[0]) < tol) { p.bulges[p.bulges.length - 1] = seg.bul[0]; p.pts.push(...seg.pts.slice(1)); p.bulges.push(...seg.bul.slice(1), 0); }
        else {
          if (dist(st, seg.pts[0]) < tol) rev();
          if (dist(st, seg.pts[seg.pts.length - 1]) < tol) { p.pts.unshift(...seg.pts.slice(0, -1)); p.bulges.unshift(...seg.bul); }
          else continue;
        }
        ed.d.remove(new Set([x.id])); s.delete(x.id); added++;
      }
      if (dist(p.pts[0], p.pts[p.pts.length - 1]) < tol && p.pts.length > 2) { p.pts.pop(); p.bulges.pop(); p.closed = true; }
      ed.ov.selection.clear();
      ed.log(`${added}개 객체를 결합했습니다.`);
    } else if (k.startsWith('A') || k.startsWith('X')) {
      const p = polys[0];
      const q = await ed.getPoint(k.startsWith('A') ? '새 정점 위치 (가장 가까운 세그먼트에 추가)' : '삭제할 정점 근처 지정');
      if (isPt(q)) {
        if (k.startsWith('X')) {
          if (p.pts.length > 2) { let bi = 0; p.pts.forEach((v, i) => { if (dist(v, q) < dist(p.pts[bi], q)) bi = i; }); p.pts.splice(bi, 1); p.bulges.splice(bi, 1); }
        } else {
          let bi = 0, bd = Infinity;
          const nseg = p.closed ? p.pts.length : p.pts.length - 1;
          for (let i = 0; i < nseg; i++) { const a = p.pts[i], b = p.pts[(i + 1) % p.pts.length]; const ab = sub(b, a); const t = Math.max(0, Math.min(1, dot(sub(q, a), ab) / (dot(ab, ab) || 1))); const dd = dist(q, add(a, mul(ab, t))); if (dd < bd) { bd = dd; bi = i; } }
          p.pts.splice(bi + 1, 0, q); p.bulges[bi] = 0; p.bulges.splice(bi + 1, 0, 0);
        }
      }
    } else { ed.log('알 수 없는 옵션'); continue; }
    ed.modified(); ed.redraw();
  }
};

// ======================= ALIGN =======================
const ALIGN: Cmd = async ed => {
  const s = await ed.getSelection('정렬할 객체 선택');
  if (!s.size) return;
  const s1 = await ed.getPoint('첫 번째 원본 점 지정'); if (!isPt(s1)) return;
  const d1 = await ed.getPoint('첫 번째 대상 점 지정', s1); if (!isPt(d1)) return;
  const s2 = await ed.getPoint('두 번째 원본 점 지정 (Enter = 이동만)');
  let m = matTranslate(d1.x - s1.x, d1.y - s1.y);
  if (isPt(s2)) {
    const d2 = await ed.getPoint('두 번째 대상 점 지정', s2); if (!isPt(d2)) return;
    const rot = angleOf(d1, d2) - angleOf(s1, s2);
    m = matMul(matRotate(rot, d1), m);
    const sc = await ed.getString('정렬점을 기준으로 객체의 축척을 맞추겠습니까? [예(Y)/아니오(N)]', 'N');
    if (sc && /^Y|예/i.test(sc) && dist(s1, s2) > 1e-9) { const f = dist(d1, d2) / dist(s1, s2); m = matMul(matScale(f, f, d1), m); }
  }
  ed.d.checkpoint();
  for (const e of ed.d.ents) if (s.has(e.id)) transformEnt(e, m);
  ed.ov.selection.clear(); ed.modified();
};

// ======================= OVERKILL =======================
export function overkill(d: Drawing, ids: Set<number>, tol = 1e-6): number {
  const r = (v: number) => Math.round(v / tol);
  const keyOf = (e: Entity): string | null => {
    const c = `${e.layer}|${e.color}|${e.lt ?? ''}|`;
    switch (e.type) {
      case 'line': { const a = `${r(e.p1.x)},${r(e.p1.y)}`, b = `${r(e.p2.x)},${r(e.p2.y)}`; return c + 'L' + [a, b].sort().join(';'); }
      case 'circle': return c + `C${r(e.c.x)},${r(e.c.y)},${r(e.r)}`;
      case 'arc': return c + `A${r(e.c.x)},${r(e.c.y)},${r(e.r)},${r(e.a1)},${r(e.a2)}`;
      case 'point': return c + `P${r(e.p.x)},${r(e.p.y)}`;
      case 'text': return c + `T${r(e.p.x)},${r(e.p.y)},${r(e.h)},${e.text}`;
      case 'insert': return c + `I${e.name},${r(e.p.x)},${r(e.p.y)},${r(e.sx)},${r(e.sy)},${r(e.rot)},${JSON.stringify(e.attrs ?? {})}`;
      case 'poly': return c + `Y${e.closed}|` + e.pts.map(p => `${r(p.x)},${r(p.y)}`).join(';') + '|' + e.bulges.map(r).join(',');
      default: return null;
    }
  };
  const seen = new Set<string>();
  const kill = new Set<number>();
  for (const e of d.ents) {
    if (!ids.has(e.id)) continue;
    const k = keyOf(e);
    if (k === null) continue;
    if (seen.has(k)) kill.add(e.id); else seen.add(k);
  }
  // collinear overlapping lines -> merged
  const lines = d.ents.filter(e => ids.has(e.id) && !kill.has(e.id) && e.type === 'line') as LineEnt[];
  const groups = new Map<string, LineEnt[]>();
  for (const l of lines) {
    let a = angleOf(l.p1, l.p2); if (a < 0) a += Math.PI; if (a >= Math.PI - 1e-9) a -= Math.PI;
    const n = { x: -Math.sin(a), y: Math.cos(a) };
    const off = l.p1.x * n.x + l.p1.y * n.y;
    const k = `${l.layer}|${l.color}|${l.lt ?? ''}|${Math.round(a / 1e-7)}|${r(off)}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(l);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const u = sub(g[0].p2, g[0].p1); const L = Math.hypot(u.x, u.y); const ux = { x: u.x / L, y: u.y / L };
    const o = g[0].p1;
    const iv = g.map(l => { const t1 = dot(sub(l.p1, o), ux), t2 = dot(sub(l.p2, o), ux); return { a: Math.min(t1, t2), b: Math.max(t1, t2), l }; }).sort((x, y) => x.a - y.a);
    let cur = iv[0];
    for (let i = 1; i < iv.length; i++) {
      const x = iv[i];
      if (x.a <= cur.b + tol) {
        // overlaps / touches: extend the kept line, drop this one
        if (x.b > cur.b) { cur.b = x.b; }
        kill.add(x.l.id);
        cur.l.p1 = add(o, mul(ux, cur.a)); cur.l.p2 = add(o, mul(ux, cur.b));
      } else cur = x;
    }
  }
  if (kill.size) d.remove(kill);
  return kill.size;
}

const OVERKILL: Cmd = async ed => {
  const s = await ed.getSelection('중복 객체를 정리할 범위 선택 (ALL = 전체)');
  if (!s.size) return;
  ed.d.checkpoint();
  const n = overkill(ed.d, s, Math.max(1e-6, ed.view.px(0.01)));
  ed.ov.selection.clear(); ed.modified();
  ed.log(n ? `중복되거나 겹친 객체 ${n}개를 지웠습니다.` : '중복된 객체가 없습니다.');
};

// ======================= PURGE =======================
export function purgeUnused(d: Drawing): { blocks: string[]; layers: string[]; textStyles: string[]; dimStyles: string[] } {
  d.syncLayout();
  const all = [...d.modelEnts, ...d.layouts.flatMap(l => l.ents)];
  const usedBlocks = new Set<string>();
  const visit = (ents: Entity[]) => { for (const e of ents) if (e.type === 'insert' && !usedBlocks.has(e.name)) { usedBlocks.add(e.name); const b = d.blocks.get(e.name); if (b) visit(b.ents); } };
  visit(all);
  const blocks = [...d.blocks.keys()].filter(n => !usedBlocks.has(n) && !n.includes('|') && !/^EZ_/.test(n));
  const usedLayers = new Set<string>(['0', d.currentLayer.toUpperCase(), 'DEFPOINTS']);
  const markL = (ents: Entity[]) => { for (const e of ents) usedLayers.add(e.layer.toUpperCase()); };
  markL(all); for (const n of usedBlocks) { const b = d.blocks.get(n); if (b) markL(b.ents); }
  const layers = d.layers.filter(l => !usedLayers.has(l.name.toUpperCase()) && !l.name.includes('|')).map(l => l.name);
  const usedTs = new Set(['STANDARD', d.currentTextStyle.toUpperCase()]);
  const usedDs = new Set([d.currentDimStyle.toUpperCase()]);
  const markS = (ents: Entity[]) => { for (const e of ents) { if (e.type === 'text' && e.style) usedTs.add(e.style.toUpperCase()); if (e.type === 'dim' && e.style) usedDs.add(e.style.toUpperCase()); } };
  markS(all); for (const n of usedBlocks) { const b = d.blocks.get(n); if (b) markS(b.ents); }
  const textStyles = d.textStyles.filter(t => !usedTs.has(t.name.toUpperCase())).map(t => t.name);
  const dimStyles = d.dimStyles.length > 1 ? d.dimStyles.filter(t => !usedDs.has(t.name.toUpperCase())).map(t => t.name) : [];
  return { blocks, layers, textStyles, dimStyles };
}

const PURGE: Cmd = async ed => {
  const d = ed.d;
  const u = purgeUnused(d);
  const total = u.blocks.length + u.layers.length + u.textStyles.length + u.dimStyles.length;
  if (!total) { ed.log('소거할 항목이 없습니다.'); return; }
  const list = (t: string, a: string[]) => a.length ? `<b>${t} (${a.length})</b><div class="hint" style="max-height:80px;overflow:auto">${a.map(esc).join(', ')}</div>` : '';
  const { box, close } = modal(`
    <h3>소거 (PURGE)</h3>
    <p>사용하지 않는 항목 ${total}개를 지웁니다.</p>
    ${list('블록', u.blocks.filter(n => !n.startsWith('*')))}${list('도면층', u.layers)}${list('문자 스타일', u.textStyles)}${list('치수 스타일', u.dimStyles)}
    ${u.blocks.some(n => n.startsWith('*')) ? `<p class="hint">이름 없는 내부 블록 ${u.blocks.filter(n => n.startsWith('*')).length}개 포함</p>` : ''}
    <div class="row"><button class="primary" data-a="ok">모두 소거</button><button data-a="cancel">취소</button></div>`, 460);
  box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = close;
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
    d.checkpoint();
    for (const n of u.blocks) d.blocks.delete(n);
    const L = new Set(u.layers); d.layers = d.layers.filter(l => !L.has(l.name));
    const T = new Set(u.textStyles); d.textStyles = d.textStyles.filter(t => !T.has(t.name));
    const D = new Set(u.dimStyles); d.dimStyles = d.dimStyles.filter(t => !D.has(t.name));
    close(); ed.modified();
    ed.log(`소거: 블록 ${u.blocks.length}, 도면층 ${u.layers.length}, 문자 스타일 ${u.textStyles.length}, 치수 스타일 ${u.dimStyles.length}`);
  };
};

// ======================= GROUP / UNGROUP =======================
const GROUP: Cmd = async ed => {
  const s = await ed.getSelection('그룹으로 묶을 객체 선택');
  if (s.size < 2) { ed.log('두 개 이상 선택하세요.'); return; }
  const name = (await ed.getString('그룹 이름 (Enter = 자동)')) || `*A${Date.now().toString(36)}`;
  ed.d.checkpoint();
  for (const e of ed.d.ents) if (s.has(e.id)) e.grp = name;
  ed.ov.selection.clear(); ed.modified();
  ed.log(`그룹 "${name}" (${s.size}개). 하나를 누르면 그룹 전체가 선택됩니다. 풀려면 UNGROUP.`);
};
const UNGROUP: Cmd = async ed => {
  const s = await ed.getSelection('그룹을 풀 객체 선택');
  const names = new Set(ed.d.ents.filter(e => s.has(e.id) && e.grp).map(e => e.grp!));
  if (!names.size) { ed.log('선택한 객체에 그룹이 없습니다.'); return; }
  ed.d.checkpoint();
  for (const e of ed.d.ents) if (e.grp && names.has(e.grp)) delete e.grp;
  ed.ov.selection.clear(); ed.modified();
  ed.log(`그룹 ${names.size}개를 풀었습니다.`);
};

// ======================= QSELECT =======================
const TYPE_KO: Record<string, string> = { line: '선', circle: '원', arc: '호', poly: '폴리선', text: '문자', insert: '블록 참조', point: '점', ellipse: '타원', dim: '치수', fill: '채우기', viewport: '뷰포트' };
const QSELECT: Cmd = async ed => {
  const d = ed.d;
  const types = [...new Set(d.ents.map(e => e.type))];
  const { box, close } = modal(`
    <h3>빠른 선택 (QSELECT)</h3>
    <div class="form">
      <label>객체 유형<select name="type"><option value="*">모든 유형</option>${types.map(t => `<option value="${t}">${TYPE_KO[t] ?? t}</option>`).join('')}</select></label>
      <label>특성<select name="prop"><option value="layer">도면층</option><option value="color">색상 번호 (ByLayer=256)</option><option value="lt">선종류</option><option value="name">블록 이름</option><option value="text">문자 내용</option><option value="h">문자 높이</option></select></label>
      <label>연산자<select name="op"><option value="=">= 같음</option><option value="!=">≠ 다름</option><option value="*">포함 (문자)</option><option value=">">&gt; 보다 큼</option><option value="<">&lt; 보다 작음</option></select></label>
      <label>값<input name="val" value="${esc(d.currentLayer)}"/></label>
      <label class="chk"><input name="add" type="checkbox"/> 현재 선택에 추가</label>
    </div>
    <div class="row"><button class="primary" data-a="ok">선택</button><button data-a="cancel">취소</button></div>`, 420);
  const q = (n: string) => box.querySelector(`[name=${n}]`) as HTMLInputElement & HTMLSelectElement;
  q('val').addEventListener('keydown', ev => ev.stopPropagation());
  box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = close;
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
    const ty = q('type').value, pr = q('prop').value, op = q('op').value, val = q('val').value.trim();
    const get = (e: Entity): string | number | undefined => {
      switch (pr) {
        case 'layer': return e.layer;
        case 'color': return e.color;
        case 'lt': return (e.lt ?? 'BYLAYER').toUpperCase();
        case 'name': return e.type === 'insert' ? e.name : undefined;
        case 'text': return e.type === 'text' ? e.text : e.type === 'insert' ? Object.values(e.attrs ?? {}).join(' ') : undefined;
        case 'h': return e.type === 'text' ? e.h : undefined;
      }
    };
    const test = (v: string | number | undefined) => {
      if (v === undefined) return false;
      const sv = String(v).toUpperCase(), tv = val.toUpperCase();
      if (op === '=') return sv === tv;
      if (op === '!=') return sv !== tv;
      if (op === '*') return sv.includes(tv);
      const nv = parseFloat(String(v)), nt = parseFloat(val);
      return op === '>' ? nv > nt : nv < nt;
    };
    if (!q('add').checked) ed.ov.selection.clear();
    let n = 0;
    for (const e of d.ents) if (d.isEditable(e) && (ty === '*' || e.type === ty) && test(get(e))) { ed.ov.selection.add(e.id); n++; }
    close(); ed.onChange(); ed.redraw();
    ed.log(`${n}개 객체를 선택했습니다.`);
  };
};

// ======================= FIND (find & replace) =======================
const FIND: Cmd = async ed => {
  const d = ed.d;
  const { box, close } = modal(`
    <h3>찾기 및 바꾸기 (FIND)</h3>
    <div class="form">
      <label>찾을 문자<input name="f"/></label>
      <label>바꿀 문자<input name="r"/></label>
      <label class="chk"><input name="attr" type="checkbox" checked/> 블록 속성 값도 포함</label>
      <label class="chk"><input name="case" type="checkbox"/> 대소문자 구분</label>
    </div>
    <p class="hint" name="res"></p>
    <div class="row"><button class="primary" data-a="find">모두 찾기 (선택)</button><button data-a="replace">모두 바꾸기</button><button data-a="close">닫기</button></div>`, 440);
  const q = (n: string) => box.querySelector(`[name=${n}]`) as HTMLInputElement;
  box.querySelectorAll('input').forEach(i => i.addEventListener('keydown', ev => ev.stopPropagation()));
  const res = box.querySelector('[name=res]') as HTMLElement;
  const matches = (s: string) => q('case').checked ? s.includes(q('f').value) : s.toUpperCase().includes(q('f').value.toUpperCase());
  const replace = (s: string) => {
    const f = q('f').value;
    if (!f) return s;
    const re = new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), q('case').checked ? 'g' : 'gi');
    return s.replace(re, q('r').value);
  };
  box.querySelector<HTMLButtonElement>('[data-a=close]')!.onclick = close;
  box.querySelector<HTMLButtonElement>('[data-a=find]')!.onclick = () => {
    if (!q('f').value) return;
    ed.ov.selection.clear();
    for (const e of d.ents) {
      if (e.type === 'text' && matches(e.text)) ed.ov.selection.add(e.id);
      else if (q('attr').checked && e.type === 'insert' && Object.values(e.attrs ?? {}).some(matches)) ed.ov.selection.add(e.id);
    }
    res.textContent = `${ed.ov.selection.size}개 찾음 (선택됨)`;
    ed.onChange(); ed.redraw();
  };
  box.querySelector<HTMLButtonElement>('[data-a=replace]')!.onclick = () => {
    if (!q('f').value) return;
    d.checkpoint();
    let n = 0;
    for (const e of d.ents) {
      if (e.type === 'text' && matches(e.text)) { e.text = replace(e.text); n++; }
      else if (q('attr').checked && e.type === 'insert' && e.attrs && Object.values(e.attrs).some(matches)) {
        e.attrs = Object.fromEntries(Object.entries(e.attrs).map(([k, v]) => [k, matches(v) ? replace(v) : v])); n++;
      }
    }
    res.textContent = `${n}개 바꿈`;
    ed.modified(); ed.redraw();
  };
  setTimeout(() => q('f').focus(), 0);
};

// ======================= DIMORDINATE / QDIM =======================
function addAnon(d: Drawing, ents: Entity[], layer: string, color: number) {
  let n = 1;
  while (d.blocks.has(`*E${n}`)) n++;
  const name = `*E${n}`;
  d.blocks.set(name, { name, base: { x: 0, y: 0 }, ents: ents.map(e => ({ ...e, id: d.newId(), layer: '0', color: e.color === BYLAYER ? 0 : e.color })) });
  d.add({ type: 'insert', layer, color, name, p: { x: 0, y: 0 }, sx: 1, sy: 1, rot: 0 });
}

const DIMORDINATE: Cmd = async ed => {
  const f = await ed.getPoint('피쳐 위치 지정');
  if (!isPt(f)) return;
  const h = ed.d.dimH;
  const prev = (q: Pt) => {
    const xdat = Math.abs(q.y - f.y) >= Math.abs(q.x - f.x);
    return [G({ type: 'line', p1: f, p2: q }), G({ type: 'text', p: q, h, rot: xdat ? Math.PI / 2 : 0, text: fmtNum(xdat ? f.x : f.y, 2), align: 0 })];
  };
  const q = await ed.getPoint('지시선 끝점 지정 또는 [X기준(X)/Y기준(Y)]', f, prev, ['X', 'Y']);
  if (!q) return;
  let end: Pt; let xdat: boolean;
  if (typeof q === 'string') {
    xdat = /^X/i.test(q);
    const q2 = await ed.getPoint('지시선 끝점 지정', f); if (!isPt(q2)) return;
    end = xdat ? { x: f.x, y: q2.y } : { x: q2.x, y: f.y };
  } else { xdat = Math.abs(q.y - f.y) >= Math.abs(q.x - f.x); end = xdat ? { x: f.x, y: q.y } : { x: q.x, y: f.y }; }
  const gap = h * 0.5;
  const dir = xdat ? Math.sign(end.y - f.y) || 1 : Math.sign(end.x - f.x) || 1;
  const val = fmtNum(xdat ? f.x : f.y, ed.d.dimStyle(ed.d.currentDimStyle)?.dec ?? 2);
  const start = xdat ? { x: f.x, y: f.y + dir * gap } : { x: f.x + dir * gap, y: f.y };
  const tp = xdat ? { x: end.x + h * 0.35, y: end.y + dir * gap } : { x: end.x + dir * gap, y: end.y - h / 2 };
  const ents: Entity[] = [G({ type: 'line', p1: start, p2: end, color: 0 }), G({ type: 'text', p: tp, h, rot: xdat ? Math.PI / 2 : 0, text: val, align: dir > 0 ? 0 : 2, color: 0 })];
  ed.d.checkpoint();
  addAnon(ed.d, ents, ed.d.currentLayer, ed.d.currentColor);
  ed.modified();
};

/** QDIM: continuous dimensions through the key points of the selected objects. */
const QDIM: Cmd = async ed => {
  const s = await ed.getSelection('치수를 기입할 형상 선택');
  if (!s.size) return;
  const pts: Pt[] = [];
  for (const e of ed.d.ents) {
    if (!s.has(e.id)) continue;
    if (e.type === 'line') pts.push(e.p1, e.p2);
    else if (e.type === 'circle') pts.push(e.c);
    else if (e.type === 'arc') pts.push(e.c, ...arcEnds(e));
    else if (e.type === 'poly') pts.push(...e.pts);
    else if (e.type === 'insert' || e.type === 'point') pts.push(e.p);
  }
  ed.ov.selection.clear();
  if (pts.length < 2) { ed.log('치수점이 두 개 이상 필요합니다.'); return; }
  const mkDims = (q: Pt): DimEnt[] => {
    const b = { x1: Math.min(...pts.map(p => p.x)), x2: Math.max(...pts.map(p => p.x)), y1: Math.min(...pts.map(p => p.y)), y2: Math.max(...pts.map(p => p.y)) };
    const horiz = q.y > b.y2 || q.y < b.y1 || !(q.x > b.x2 || q.x < b.x1);
    const key = (p: Pt) => (horiz ? p.x : p.y);
    const uniq: Pt[] = [];
    for (const p of [...pts].sort((a, c) => key(a) - key(c))) if (!uniq.length || Math.abs(key(p) - key(uniq[uniq.length - 1])) > 1e-6) uniq.push(p);
    const out: DimEnt[] = [];
    for (let i = 1; i < uniq.length; i++) out.push({ id: -1, type: 'dim', layer: ed.d.currentLayer, color: ed.d.currentColor, p1: uniq[i - 1], p2: uniq[i], dp: q, angle: horiz ? 0 : Math.PI / 2, h: ed.d.dimH, style: ed.d.currentDimStyle });
    return out;
  };
  const q = await ed.getPoint('치수선 위치 지정', undefined, p => mkDims(p));
  if (!isPt(q)) return;
  const dims = mkDims(q);
  ed.d.checkpoint();
  for (const dm of dims) { const { id: _id, ...rest } = dm; void _id; ed.d.add<DimEnt>(rest); }
  ed.modified();
  ed.log(`연속 치수 ${dims.length}개`);
};

// ======================= TABLE =======================
const TABLE: Cmd = async ed => {
  const v = await new Promise<{ text: string; w: number; h: number; th: number } | null>(resolve => {
    let done = false;
    const fin = (x: { text: string; w: number; h: number; th: number } | null) => { if (!done) { done = true; resolve(x); } };
    const { box, close } = modal(`
      <h3>표 (TABLE)</h3>
      <p class="hint">한 줄이 한 행입니다. 칸은 탭(엑셀에서 복사해 붙여넣기) 또는 쉼표로 나눕니다. 첫 줄은 머리글입니다.</p>
      <textarea name="t" rows="8" style="width:100%;font-family:monospace">번호,품명,규격,수량\n1,,,\n2,,,</textarea>
      <div class="form">
        <label>칸 너비<input name="w" type="number" value="30"/></label>
        <label>행 높이<input name="h" type="number" value="8"/></label>
        <label>문자 높이<input name="th" type="number" value="3.5"/></label>
      </div>
      <div class="row"><button class="primary" data-a="ok">삽입</button><button data-a="cancel">취소</button></div>`, 520, () => fin(null));
    box.querySelectorAll('textarea,input').forEach(i => i.addEventListener('keydown', ev => ev.stopPropagation()));
    const q = (n: string) => box.querySelector(`[name=${n}]`) as HTMLInputElement;
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
      fin({ text: (box.querySelector('textarea') as HTMLTextAreaElement).value, w: parseFloat(q('w').value) || 30, h: parseFloat(q('h').value) || 8, th: parseFloat(q('th').value) || 3.5 });
      close();
    };
  });
  if (!v) return;
  const rows = v.text.split(/\r?\n/).filter(l => l.length).map(l => l.split(l.includes('\t') ? '\t' : ','));
  if (!rows.length) return;
  const nc = Math.max(...rows.map(r => r.length));
  // column widths: at least the given width, wider for long text
  const cw = Array.from({ length: nc }, (_, c) => Math.max(v.w, ...rows.map(r => [...(r[c] ?? '')].reduce((s, ch) => s + (ch.charCodeAt(0) > 0x2e80 ? 1 : 0.62), 0) * v.th + v.th * 1.2)));
  const W = cw.reduce((a, b) => a + b, 0), H = rows.length * v.h;
  const mk = (o: Pt): Entity[] => {
    const out: Entity[] = [];
    for (let i = 0; i <= rows.length; i++) out.push(G({ type: 'line', p1: { x: o.x, y: o.y - i * v.h }, p2: { x: o.x + W, y: o.y - i * v.h }, color: 256, layer: ed.d.currentLayer }));
    let x = o.x;
    for (let c = 0; c <= nc; c++) { out.push(G({ type: 'line', p1: { x, y: o.y }, p2: { x, y: o.y - H }, color: 256, layer: ed.d.currentLayer })); if (c < nc) x += cw[c]; }
    rows.forEach((r, i) => { let cx = o.x; r.forEach((t, c) => { if (t.trim()) out.push(G({ type: 'text', p: { x: cx + cw[c] / 2, y: o.y - i * v.h - v.h / 2 - v.th / 2 }, h: v.th, rot: 0, text: t.trim(), align: 1, color: 256, layer: ed.d.currentLayer })); cx += cw[c]; }); });
    return out;
  };
  const o = await ed.getPoint('표의 왼쪽 위 삽입점 지정', undefined, mk);
  if (!isPt(o)) return;
  ed.d.checkpoint();
  const grp = `*T${Date.now().toString(36)}`;
  for (const e of mk(o)) { const { id: _i, ...rest } = e as Entity & { id: number }; void _i; ed.d.add({ ...rest, grp } as unknown as Parameters<Drawing['add']>[0]); }
  ed.modified();
  ed.log(`표 ${rows.length}행 × ${nc}열. 칸 문자는 더블클릭(ED)으로 고칩니다. 표 전체는 그룹으로 묶여 있습니다.`);
};

// ======================= WIPEOUT =======================
const WIPEOUT: Cmd = async ed => {
  const first = await ed.getPoint('첫 번째 점 지정 또는 [폴리선(P)]', undefined, undefined, ['P']);
  if (!first) return;
  let loop: Pt[] = [];
  if (typeof first === 'string') {
    const e = await ed.pickEntity('닫힌 폴리선 선택');
    if (!e || typeof e === 'string' || e.type !== 'poly' || !e.closed) { ed.log('닫힌 폴리선을 선택하세요.'); return; }
    for (const s of polySegs(e.pts, e.bulges, true)) { const q = s.kind === 'l' ? [s.p1] : arcPoints(s.c, s.r, s.a1, s.a2, 16).slice(0, -1); loop.push(...q); }
  } else {
    loop = [first];
    for (;;) {
      const q = await ed.getPoint('다음 점 지정 (Enter 완료)', loop[loop.length - 1], c => [G({ type: 'poly', pts: [...loop, c], bulges: [...loop, c].map(() => 0), closed: true })]);
      if (!isPt(q)) break;
      loop.push(q);
    }
  }
  if (loop.length < 3) return;
  ed.d.checkpoint();
  ed.d.add({ type: 'fill', layer: ed.d.currentLayer, color: 256, loops: [loop], wipe: true });
  ed.modified();
  ed.log('가리기를 만들었습니다. 뒤의 객체를 가리려면 그리기 순서(DR)로 앞에 두세요.');
};

export function registerAdvancedCommands() {
  const defs: [string, string, Cmd, string[]][] = [
    ['PEDIT', '폴리선 편집', PEDIT, ['PE']],
    ['ALIGN', '정렬', ALIGN, ['AL']],
    ['OVERKILL', '중복 객체 삭제', OVERKILL, ['OVK']],
    ['PURGE', '소거', PURGE, ['PU']],
    ['GROUP', '그룹', GROUP, ['G']],
    ['UNGROUP', '그룹 해제', UNGROUP, ['UG']],
    ['QSELECT', '빠른 선택', QSELECT, ['QS']],
    ['FIND', '찾기 및 바꾸기', FIND, ['FND']],
    ['BOUNDARY', '경계', BOUNDARY, ['BO', 'BPOLY']],
    ['DIMORDINATE', '세로좌표 치수', DIMORDINATE, ['DOR', 'DIMORD']],
    ['QDIM', '빠른 치수', QDIM, []],
    ['TABLE', '표', TABLE, []],
    ['WIPEOUT', '가리기', WIPEOUT, []],
  ];
  for (const [name, ko, fn, aliases] of defs) registerCommand({ name, ko, fn, aliases });
}

