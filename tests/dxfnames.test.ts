import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing } from '../src/model';
import { fileURLToPath } from 'node:url';
import { exportDxf, importBytes } from '../src/io';

// a file path, also on Windows (URL.pathname gives /D:/... there)
const WASM = fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm', import.meta.url));

function sample() {
  const d = new Drawing();
  d.ensureLayer('외형선', 3);
  d.add({ type: 'line', layer: '외형선', color: 256, p1: { x: 0, y: 0 }, p2: { x: 10, y: 10 } });
  d.blocks.set('볼트', { name: '볼트', base: { x: 0, y: 0 }, ents: [{ id: 0, type: 'circle', layer: '외형선', color: 0, c: { x: 0, y: 0 }, r: 1 }] });
  d.add({ type: 'insert', layer: '외형선', color: 256, name: '볼트', p: { x: 5, y: 5 }, sx: 1, sy: 1, rot: 0 });
  return d;
}

test('Korean layer and block names survive a DXF round trip', async () => {
  const dxf = exportDxf(sample());
  assert.ok(!dxf.includes('_U+'));
  const { d } = await importBytes(new TextEncoder().encode(dxf), 'dxf', WASM);
  assert.ok(d.layers.some(l => l.name === '외형선'));
  assert.ok(d.blocks.has('볼트'));
  assert.ok(d.ents.every(e => e.layer === '외형선'));
  assert.equal(d.ents.find(e => e.type === 'insert')?.type === 'insert' && (d.ents.find(e => e.type === 'insert') as { name: string }).name, '볼트');
});

test('names mangled by older EZCAD versions (_U+XXXX) are repaired on open', async () => {
  const old = exportDxf(sample()).replace(/\\U\+/g, '_U+');
  const { d } = await importBytes(new TextEncoder().encode(old), 'dxf', WASM);
  assert.ok(d.layers.some(l => l.name === '외형선'), d.layers.map(l => l.name).join());
  assert.ok(d.blocks.has('볼트'));
  assert.ok(d.ents.every(e => e.layer === '외형선'));
  assert.equal(d.blocks.get('볼트')!.ents[0].layer, '외형선');
});

test('saved DXF gives every entity a unique handle', () => {
  const dxf = exportDxf(sample());
  const ents = dxf.split('ENTITIES')[1];
  const handles = [...ents.matchAll(/\r\n  5\r\n([0-9A-F]+)\r\n/g)].map(m => m[1]);
  assert.ok(handles.length >= 2);
  assert.equal(new Set(handles).size, handles.length);
  const seed = parseInt(/\$HANDSEED\r\n  5\r\n([0-9A-F]+)/.exec(dxf)![1], 16);
  assert.ok(handles.every(h => parseInt(h, 16) < seed));
});
