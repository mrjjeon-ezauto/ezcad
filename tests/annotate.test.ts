import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { HATCH_PATTERNS, hatchLines, hatchPattern, hatchSwatch } from '../src/hatchpat';
import { Drawing } from '../src/model';
import { exportDxf, importBytes } from '../src/io';
import { parseFactor } from '../src/commands';

const WASM = fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm', import.meta.url));
const box = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];

test('every hatch pattern fills a box and stays inside it, and leaves islands empty', () => {
  for (const pat of HATCH_PATTERNS) {
    if (pat.name === 'SOLID') continue;
    const ls = hatchLines([box(0, 0, 100), box(40, 40, 20)], pat, 1, 15);
    assert.ok(ls && ls.length > 10, pat.name);
    for (const [a, b] of ls!) {
      for (const q of [a, b]) assert.ok(q.x > -1e-6 && q.x < 100 + 1e-6 && q.y > -1e-6 && q.y < 100 + 1e-6, `${pat.name} outside`);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      assert.ok(!(m.x > 40.001 && m.x < 59.999 && m.y > 40.001 && m.y < 59.999), `${pat.name} in island`);
    }
    assert.match(hatchSwatch(pat), /<path d="M/);
  }
});

test('hatch lines keep the pattern spacing and scale; absurd scales are refused', () => {
  const n = (s: number) => hatchLines([box(0.01, 0.01, 317.5)], hatchPattern('LINE')!, s, 0)!.length;
  assert.equal(n(1), 100); assert.equal(n(2), 50);
  assert.equal(hatchLines([box(0, 0, 1e6)], hatchPattern('ANSI31')!, 0.01, 0), null);
});

test('dimension text size and overall scale survive saving and opening', async () => {
  const d = new Drawing();
  d.dimStyles = [{ ...d.dimStyles[0] }, { ...d.dimStyles[0], name: '배관50', txt: 3.5, asz: 3, scale: 50 }];
  d.currentDimStyle = '배관50';
  d.add({ type: 'line', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 10, y: 10 } });
  const { d: r } = await importBytes(new TextEncoder().encode(exportDxf(d)), 'dxf', WASM);
  assert.equal(r.currentDimStyle, '배관50');
  assert.equal(r.dimH, 175);
  assert.equal(r.dimStyle('배관50')?.asz, 3);
  assert.equal(r.dimStyle('ISO-25')?.scale, 1);
  assert.equal(r.ents.length, 1);
});

test('scale factors: numbers and ratios', () => {
  assert.equal(parseFactor('2'), 2); assert.equal(parseFactor('0.5'), 0.5); assert.equal(parseFactor('1/50'), 0.02); assert.equal(parseFactor('1:4'), 0.25);
  for (const s of ['0', '-1', 'C', '', '1/0']) assert.equal(parseFactor(s), null);
});
