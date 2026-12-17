import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing, type Entity } from '../src/model';
import { entBox, entPaths } from '../src/geom';

let seed = 3;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

function pathBox(d: Drawing, e: Entity) {
  const b = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  for (const p of entPaths(d, e)) for (const q of p) { b.x1 = Math.min(b.x1, q.x); b.y1 = Math.min(b.y1, q.y); b.x2 = Math.max(b.x2, q.x); b.y2 = Math.max(b.y2, q.y); }
  return b;
}

test('analytic boxes match the drawn outline of arcs, circles and bulged polylines', () => {
  const d = new Drawing();
  for (let i = 0; i < 400; i++) {
    const c = { x: rnd() * 100, y: rnd() * 100 }, r = 1 + rnd() * 20;
    const ents: Entity[] = [
      { id: 1, type: 'arc', layer: '0', color: 256, c, r, a1: rnd() * 7 - 0.5, a2: rnd() * 7 - 0.5 },
      { id: 2, type: 'circle', layer: '0', color: 256, c, r },
      { id: 3, type: 'poly', layer: '0', color: 256, pts: [c, { x: c.x + rnd() * 20, y: c.y + rnd() * 5 }, { x: c.x - rnd() * 9, y: c.y + rnd() * 20 }], bulges: [rnd() * 4 - 2, rnd() * 2 - 1, rnd() * 2 - 1], closed: rnd() < 0.5 },
    ];
    for (const e of ents) {
      const a = entBox(d, e), b = pathBox(d, e), tol = r * 0.01 + 0.2;
      // never smaller than the outline, and only a sliver bigger (the outline is a polygon inside the arc)
      for (const k of ['x1', 'y1'] as const) { assert.ok(a[k] <= b[k] + 1e-9, `${e.type} ${k}`); assert.ok(b[k] - a[k] < tol * 3, `${e.type} ${k} loose`); }
      for (const k of ['x2', 'y2'] as const) { assert.ok(a[k] >= b[k] - 1e-9, `${e.type} ${k}`); assert.ok(a[k] - b[k] < tol * 3, `${e.type} ${k} loose`); }
    }
  }
});

test('insert box covers its block outline, also rotated and mirrored', () => {
  const d = new Drawing();
  d.blocks.set('B', { name: 'B', base: { x: 1, y: 2 }, ents: [
    { id: 1, type: 'arc', layer: '0', color: 256, c: { x: 0, y: 0 }, r: 5, a1: 0.2, a2: 2 },
    { id: 2, type: 'line', layer: '0', color: 256, p1: { x: -3, y: 1 }, p2: { x: 8, y: -4 } },
  ] });
  for (const [sx, sy, rot] of [[1, 1, 0], [2, -1, 0.7], [-1, 1, 2.5]]) {
    const e: Entity = { id: 9, type: 'insert', layer: '0', color: 256, name: 'B', p: { x: 10, y: 10 }, sx, sy, rot };
    const a = entBox(d, e), b = pathBox(d, e);
    assert.ok(a.x1 <= b.x1 + 1e-9 && a.y1 <= b.y1 + 1e-9 && a.x2 >= b.x2 - 1e-9 && a.y2 >= b.y2 - 1e-9);
  }
});
