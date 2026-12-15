import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing } from '../src/model';
import { findFrames, paperForBox } from '../src/plot';

const rect = (d: Drawing, x: number, y: number, w: number, h: number) =>
  d.add({ type: 'poly', layer: '0', color: 7, pts: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], bulges: [0, 0, 0, 0], closed: true });

test('paperForBox matches ISO paper and scale', () => {
  assert.deepEqual(paperForBox({ x1: 0, y1: 0, x2: 420, y2: 297 }), { paper: 'A3', landscape: true, scale: 1 });
  assert.deepEqual(paperForBox({ x1: 0, y1: 0, x2: 29700, y2: 42000 }), { paper: 'A3', landscape: false, scale: 100 });
  assert.equal(paperForBox({ x1: 0, y1: 0, x2: 100, y2: 100 }), null);
});

test('findFrames finds outer frames in reading order', () => {
  const d = new Drawing();
  rect(d, 500, 0, 420, 297); rect(d, 510, 10, 400, 277); // second sheet with inner border
  rect(d, 0, 0, 420, 297);
  rect(d, 0, -400, 420, 297); // second row
  rect(d, 50, 50, 30, 30); // part, not a frame
  const f = findFrames(d);
  assert.equal(f.length, 3);
  assert.deepEqual(f.map(x => [x.box.x1, x.box.y1]), [[0, 0], [500, 0], [0, -400]]);
});
