import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corner, polyCorner, polyAllCorners, joinCorner, tangentCircle, tangentCircle3, offsetEnt, arcByRadius, arcByDirection } from '../src/corner';
import { polySegs, dist } from '../src/geom';
import type { Entity, LineEnt, PolyEnt, Pt } from '../src/model';

const p = (x: number, y: number): Pt => ({ x, y });
const near = (a: Pt | number, b: Pt | number, m = '') => {
  if (typeof a === 'number') assert.ok(Math.abs(a - (b as number)) < 1e-6, `${m} ${a} != ${b}`);
  else assert.ok(dist(a, b as Pt) < 1e-6, `${m} ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const line = (a: Pt, b: Pt): LineEnt => ({ id: 1, type: 'line', layer: '0', color: 256, p1: a, p2: b });
const circle = (c: Pt, r: number): Entity => ({ id: 1, type: 'circle', layer: '0', color: 256, c, r });
const poly = (pts: Pt[], closed = false, bulges = pts.map(() => 0)): PolyEnt => ({ id: 1, type: 'poly', layer: '0', color: 256, pts, bulges, closed });
const square = () => poly([p(0, 0), p(100, 0), p(100, 100), p(0, 100)], true);
const ok = <T>(r: T | string): T => { if (typeof r === 'string') assert.fail(r); return r as T; };

test('corner of two lines: joined at radius 0, tangent points at radius r, too big refused', () => {
  const c0 = ok(corner(p(0, 0), p(80, 0), p(40, 0), p(100, 20), p(100, 90), p(100, 60), { r: 0 }));
  near(c0.T1, p(100, 0)); near(c0.T2, p(100, 0)); near(c0.keep1, p(0, 0)); near(c0.keep2, p(100, 90));
  const c = ok(corner(p(0, 0), p(80, 0), p(40, 0), p(100, 20), p(100, 90), p(100, 60), { r: 10 }));
  near(c.T1, p(90, 0)); near(c.T2, p(100, 10));
  assert.equal(corner(p(0, 0), p(100, 0), p(40, 0), p(100, 0), p(100, 90), p(100, 60), { r: 500 }), 'toobig');
  assert.equal(corner(p(0, 0), p(100, 0), p(40, 0), p(0, 50), p(100, 50), p(40, 50), { r: 5 }), 'parallel');
});

test('fillet between neighbouring sides of a polyline adds a tangent arc, in either pick order', () => {
  for (const [i, j] of [[0, 1], [1, 0]]) {
    const at = [p(50, 0), p(100, 50)];
    const r = ok(polyCorner(square(), i, at[i], j, at[j], { r: 10 }));
    assert.equal(r.pts.length, 5);
    near(r.pts[1], p(90, 0)); near(r.pts[2], p(100, 10));
    const s = polySegs(r.pts, r.bulges, true)[1];
    assert.equal(s.kind, 'a');
    if (s.kind === 'a') { near(s.c, p(90, 10)); near(s.r, 10); }
  }
  // the corner at the first vertex (last side and first side)
  const w = ok(polyCorner(square(), 3, p(0, 50), 0, p(50, 0), { r: 10 }));
  const arc = polySegs(w.pts, w.bulges, true).find(s => s.kind === 'a');
  assert.ok(arc?.kind === 'a'); near((arc as { c: Pt }).c, p(10, 10));
  assert.equal(polyCorner(square(), 0, p(50, 0), 2, p(50, 100), { r: 10 }), 'notadjacent');
});

test('a second fillet with another radius replaces the first arc', () => {
  const a = { ...square(), ...ok(polyCorner(square(), 0, p(50, 0), 1, p(100, 50), { r: 10 })) };
  const b = ok(polyCorner(a, 0, p(50, 0), 2, p(100, 50), { r: 25 }));
  assert.equal(b.pts.length, 5);
  near(b.pts[1], p(75, 0)); near(b.pts[2], p(100, 25));
});

test('whole polyline: every corner is rounded, corners without room are skipped', () => {
  const r = polyAllCorners(square(), { r: 10 });
  assert.equal(r.done, 4); assert.equal(r.pts.length, 8);
  assert.ok(polySegs(r.pts, r.bulges, true).filter(s => s.kind === 'a').every(s => s.kind === 'a' && Math.abs(s.r - 10) < 1e-6));
  assert.equal(polyAllCorners(square(), { r: 50 }).done, 4); // full circle
  const c = polyAllCorners(square(), { d1: 5, d2: 5 });
  assert.equal(c.pts.length, 8); assert.ok(c.bulges.every(b => b === 0));
});

test('line and polyline join into one polyline', () => {
  const pl = poly([p(0, 0), p(50, 0), p(50, 50)]);
  for (const flip of [false, true]) {
    const l = flip ? line(p(120, 80), p(70, 80)) : line(p(70, 80), p(120, 80));
    const r = ok(joinCorner(pl, p(50, 40), l, p(100, 80), { r: 5 }));
    near(r.pts[0], p(0, 0)); near(r.pts[1], p(50, 0)); near(r.pts[2], p(50, 75)); near(r.pts[3], p(55, 80)); near(r.pts[4], p(120, 80));
    assert.equal(r.pts.length, 5); assert.equal(r.bulges.length, 5);
    const back = ok(joinCorner(l, p(100, 80), pl, p(50, 40), { r: 5 }));
    near(back.pts[0], p(120, 80)); near(back.pts[4], p(0, 0));
    near(back.bulges[1], -r.bulges[2]);
  }
  assert.equal(joinCorner(square(), p(50, 0), line(p(200, 0), p(200, 50)), p(200, 25), { r: 0 }), 'closed');
});

test('circles tangent to two or three objects', () => {
  const g = tangentCircle(line(p(0, 0), p(100, 0)), p(30, 0), line(p(0, 0), p(0, 100)), p(0, 30), 12);
  near(g!.c, p(12, 12));
  const q = tangentCircle(line(p(-100, 0), p(100, 0)), p(20, 0), circle(p(0, 30), 10), p(8, 25), 10);
  near(Math.abs(q!.c.y), 10); near(dist(q!.c, p(0, 30)), 20);
  const t = tangentCircle3([line(p(0, 0), p(30, 0)), line(p(0, 0), p(0, 40)), line(p(30, 0), p(0, 40))], [p(10, 0), p(0, 10), p(15, 20)]);
  near(t!.c, p(10, 10)); near(t!.r, 10);
});

test('offset of a polyline keeps corners and arcs parallel', () => {
  const inn = offsetEnt(square(), 10, p(50, 50)) as PolyEnt, out = offsetEnt(square(), 10, p(50, -5)) as PolyEnt;
  near(inn.pts[0], p(10, 10)); near(inn.pts[2], p(90, 90)); near(out.pts[0], p(-10, -10));
  assert.equal(offsetEnt(square(), 60, p(50, 50)), null);
  const r = polyAllCorners(square(), { r: 20 });
  const o = offsetEnt(poly(r.pts, true, r.bulges), 5, p(50, 50)) as PolyEnt;
  assert.ok(polySegs(o.pts, o.bulges, true).filter(s => s.kind === 'a').every(s => s.kind === 'a' && Math.abs(s.r - 15) < 1e-6));
  assert.equal(offsetEnt(circle(p(0, 0), 5), 6, p(1, 0)), null);
});

test('arcs from two ends', () => {
  const r = arcByRadius(p(10, 0), p(-10, 0), 10)!;
  near(r.c, p(0, 0));
  const big = arcByRadius(p(10, 0), p(0, 10), -10)!;
  near(big.c, p(10, 10));
  assert.equal(arcByRadius(p(0, 0), p(10, 0), 4), null);
  const d = arcByDirection(p(10, 0), p(0, 10), Math.PI / 2)!;
  near(d.c, p(0, 0)); near(d.r, 10);
});
