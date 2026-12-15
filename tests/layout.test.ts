import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing, type ViewportEnt } from '../src/model';
import { exportDxf, scanDxfPaper } from '../src/io';
import { clipPolyline, flatten } from '../src/plot';
import { parseScale, scaleLabel } from '../src/layouts';

test('model and layout spaces are kept apart, undo restores both', () => {
  const d = new Drawing();
  d.add({ type: 'line', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 } });
  d.setSpace('배치1');
  assert.equal(d.ents.length, 0);
  d.checkpoint();
  d.add<ViewportEnt>({ type: 'viewport', layer: '0', color: 256, c: { x: 210, y: 148.5 }, w: 400, h: 277, vc: { x: 50, y: 0 }, scale: 0.5 });
  d.ents = d.ents.filter(() => true); // commands may replace the array
  d.setSpace(null);
  assert.equal(d.ents.length, 1);
  assert.equal(d.layout('배치1')!.ents.length, 1);
  d.undo();
  assert.equal(d.space, '배치1');
  assert.equal(d.ents.length, 0);
  assert.equal(d.modelEnts.length, 1);
});

test('layout DXF: paper space flagged and recovered', () => {
  const d = new Drawing();
  d.add({ type: 'circle', layer: '0', color: 256, c: { x: 0, y: 0 }, r: 10 });
  d.setSpace('배치1');
  d.add<ViewportEnt>({ type: 'viewport', layer: '0', color: 256, c: { x: 100, y: 100 }, w: 100, h: 80, vc: { x: 0, y: 0 }, scale: 2 });
  d.add({ type: 'line', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 420, y: 0 } });
  const s = scanDxfPaper(exportDxf(d))!;
  assert.deepEqual(s.flags, [false, true, true, true]); // circle | paper vp, vp, line
  assert.equal(s.limmax!.x, 420);
  // plotting the layout: paper line + clipped circle through the viewport + viewport border
  const f = flatten(d);
  assert.ok(f.paths.length >= 3);
});

test('clip polyline to box', () => {
  const parts = clipPolyline([{ x: -10, y: 5 }, { x: 20, y: 5 }], { x1: 0, y1: 0, x2: 10, y2: 10 });
  assert.equal(parts.length, 1);
  assert.deepEqual(parts[0], [{ x: 0, y: 5 }, { x: 10, y: 5 }]);
});

test('viewport scale parsing', () => {
  assert.equal(parseScale('1:50'), 1 / 50);
  assert.equal(parseScale('2:1'), 2);
  assert.equal(parseScale('100'), 1 / 100);
  assert.equal(scaleLabel(1 / 20), '1:20');
});
