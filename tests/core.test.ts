import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing } from '../src/model';
import { entIntersections, transformEnt, matRotate, bulgeArc, dimValue } from '../src/geom';
import { exportDxf, dxfStr, mtextLines } from '../src/io';

test('line/circle intersection', () => {
  const d = new Drawing();
  const l = d.add({ type: 'line', layer: '0', color: 256, p1: { x: -10, y: 0 }, p2: { x: 10, y: 0 } });
  const c = d.add({ type: 'circle', layer: '0', color: 256, c: { x: 0, y: 0 }, r: 5 });
  const pts = entIntersections(d, l, c).map(p => Math.round(p.x)).sort((a, b) => a - b);
  assert.deepEqual(pts, [-5, 5]);
});

test('rotate line 90 degrees', () => {
  const d = new Drawing();
  const l = d.add({ type: 'line', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 } });
  transformEnt(l, matRotate(Math.PI / 2));
  assert.ok(Math.abs(l.p2.x) < 1e-9 && Math.abs(l.p2.y - 10) < 1e-9);
});

test('bulge 1 is a half circle', () => {
  const a = bulgeArc({ x: 0, y: 0 }, { x: 10, y: 0 }, 1);
  assert.ok(Math.abs(a.r - 5) < 1e-9);
  assert.ok(Math.abs(a.c.x - 5) < 1e-9 && Math.abs(a.c.y) < 1e-9);
});

test('dimension value', () => {
  assert.equal(dimValue({ type: 'dim', id: 1, layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 30, y: 40 }, dp: { x: 0, y: 0 }, angle: null, h: 2.5 }), 50);
  assert.equal(dimValue({ type: 'dim', id: 1, layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 30, y: 40 }, dp: { x: 0, y: 0 }, angle: 0, h: 2.5 }), 30);
});

test('korean text is escaped in DXF', () => {
  assert.equal(dxfStr('제어반 A'), '\\U+C81C\\U+C5B4\\U+BC18 A');
  const d = new Drawing();
  d.add({ type: 'text', layer: '0', color: 256, p: { x: 0, y: 0 }, h: 2.5, rot: 0, text: '전원', align: 0 });
  const dxf = exportDxf(d);
  assert.match(dxf, /\\U\+C804\\U\+C6D0/);
  assert.match(dxf, /EOF\r\n$/);
});

test('mtext formatting is stripped', () => {
  assert.deepEqual(mtextLines('{\\fArial|b0;Hello}\\PWorld %%c10'), ['Hello', 'World Ø10']);
});

test('undo/redo', () => {
  const d = new Drawing();
  d.checkpoint();
  d.add({ type: 'point', layer: '0', color: 256, p: { x: 1, y: 1 } });
  assert.equal(d.ents.length, 1);
  d.undo();
  assert.equal(d.ents.length, 0);
  d.redo();
  assert.equal(d.ents.length, 1);
});
