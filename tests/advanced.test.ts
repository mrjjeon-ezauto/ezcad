import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing } from '../src/model';
import { findBoundary, overkill, purgeUnused } from '../src/commands3';

const L = (d: Drawing, x1: number, y1: number, x2: number, y2: number, layer = '0') =>
  d.add({ type: 'line', layer, color: 256, p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 } });
const rect = (d: Drawing, x: number, y: number, w: number, h: number) => {
  L(d, x, y, x + w, y); L(d, x + w, y, x + w, y + h); L(d, x + w, y + h, x, y + h); L(d, x, y + h, x, y);
};
const area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

test('BOUNDARY finds the smallest region formed by crossing lines', () => {
  const d = new Drawing();
  rect(d, 0, 0, 100, 100);
  rect(d, 50, 50, 100, 100);
  const inner = findBoundary(d, { x: 75, y: 75 });
  assert.ok(inner);
  assert.ok(Math.abs(area(inner!) - 2500) < 1e-6, `overlap area ${area(inner!)}`);
  const left = findBoundary(d, { x: 10, y: 10 });
  assert.ok(left);
  assert.ok(Math.abs(area(left!) - 7500) < 1e-6, `L-shape area ${area(left!)}`);
  assert.equal(findBoundary(d, { x: 500, y: 500 }), null);
});

test('OVERKILL removes duplicates and overlapping collinear lines', () => {
  const d = new Drawing();
  L(d, 0, 0, 100, 0);
  L(d, 100, 0, 0, 0); // reversed duplicate
  L(d, 20, 0, 60, 0); // inside the first
  L(d, 0, 10, 100, 10); // separate
  const n = overkill(d, new Set(d.ents.map(e => e.id)));
  assert.equal(n, 2);
  assert.equal(d.ents.length, 2);
});

test('PURGE drops unused blocks and layers but keeps used ones', () => {
  const d = new Drawing();
  d.ensureLayer('USED'); d.ensureLayer('EMPTY');
  L(d, 0, 0, 1, 1, 'USED');
  d.blocks.set('UNUSED', { name: 'UNUSED', base: { x: 0, y: 0 }, ents: [] });
  const r = purgeUnused(d);
  assert.ok(r.blocks.includes('UNUSED'));
  assert.ok(r.layers.includes('EMPTY'));
  assert.ok(!r.layers.includes('USED'));
  assert.ok(!r.layers.includes('0'));
});
