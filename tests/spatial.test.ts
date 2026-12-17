import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing, type Entity } from '../src/model';
import { entBoxCached } from '../src/geom';
import { entsNear } from '../src/spatial';
import { findSnap } from '../src/snap';

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

function brute(d: Drawing, x: number, y: number, tol: number): Entity[] {
  return d.ents.filter(e => { const b = entBoxCached(d, e); return !(x < b.x1 - tol || x > b.x2 + tol || y < b.y1 - tol || y > b.y2 + tol); });
}
function same(d: Drawing, n = 300) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * 1200 - 100, y = rnd() * 1200 - 100, tol = rnd() * 20;
    assert.deepEqual(entsNear(d, { x1: x, y1: y, x2: x, y2: y }, tol).map(e => e.id), brute(d, x, y, tol).map(e => e.id));
  }
}
function fill(d: Drawing, n: number) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * 1000, y = rnd() * 1000;
    if (i % 3 === 0) d.add({ type: 'line', layer: '0', color: 256, p1: { x, y }, p2: { x: x + rnd() * 50, y: y + rnd() * 50 } });
    else if (i % 3 === 1) d.add({ type: 'circle', layer: '0', color: 256, c: { x, y }, r: rnd() * 10 });
    else d.add({ type: 'text', layer: '0', color: 256, p: { x, y }, h: 2.5, rot: 0, text: 'T' + i, align: 0 });
  }
  // one huge entity (goes to the always-checked list)
  d.add({ type: 'line', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 1000, y: 1000 } });
}

test('spatial index finds the same entities as a full scan, in drawing order', () => {
  const d = new Drawing(); fill(d, 5000); same(d);
});

test('spatial index follows tracked edits, adds and removals', () => {
  const d = new Drawing(); fill(d, 3000); same(d, 50);
  // tracked edit: move some entities far away and add one inside the edit
  d.beginEdit(true);
  const moved = d.ents.filter(e => e.type === 'line').slice(0, 50);
  for (const e of moved) { d.touch(e); if (e.type === 'line') { e.p1 = { x: e.p1.x + 300, y: e.p1.y - 200 }; e.p2 = { x: e.p2.x + 300, y: e.p2.y - 200 }; } }
  same(d, 50); // during the edit
  d.add({ type: 'circle', layer: '0', color: 256, c: { x: 500, y: 500 }, r: 3 });
  d.endEdit();
  same(d);
  // untracked add outside the original extents, then removal
  d.add({ type: 'line', layer: '0', color: 256, p1: { x: 1050, y: 1050 }, p2: { x: 1090, y: 1090 } });
  same(d, 100);
  d.remove(new Set(d.ents.slice(0, 100).map(e => e.id)));
  same(d);
  // entities pushed straight onto the array are found too
  d.ents.push({ id: d.newId(), type: 'circle', layer: '0', color: 256, c: { x: 20, y: 20 }, r: 1 });
  assert.ok(entsNear(d, { x1: 21, y1: 20, x2: 21, y2: 20 }, 0.1).some(e => e.type === 'circle' && e.c.x === 20 && e.r === 1));
});

test('object snap uses the index (endpoint of a line far from others)', () => {
  const d = new Drawing(); fill(d, 2000);
  d.add({ type: 'line', layer: '0', color: 256, p1: { x: 2000, y: 2000 }, p2: { x: 2100, y: 2000 } });
  const hit = findSnap(d, { x: 2100.5, y: 2000.4 }, 2, new Set(['end']), null);
  assert.ok(hit && Math.abs(hit.p.x - 2100) < 1e-9 && Math.abs(hit.p.y - 2000) < 1e-9);
});
