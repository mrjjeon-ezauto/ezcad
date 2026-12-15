import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing } from '../src/model';
import { exportDxf, scanDxfXrefs } from '../src/io';
import { fillXrefBlock, takeAttdefs, resolveXrefPath } from '../src/xref';

test('xref block mirrors the other drawing with prefixed layers and blocks', () => {
  const src = new Drawing();
  src.ensureLayer('WALL', 1);
  src.blocks.set('DOOR', { name: 'DOOR', base: { x: 0, y: 0 }, ents: [{ id: 1, type: 'line', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 } }] });
  src.add({ type: 'line', layer: 'WALL', color: 256, p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 } });
  src.add({ type: 'insert', layer: 'WALL', color: 256, name: 'DOOR', p: { x: 5, y: 0 }, sx: 1, sy: 1, rot: 0 });
  const host = new Drawing();
  host.blocks.set('PLAN', { name: 'PLAN', base: { x: 0, y: 0 }, ents: [], xref: { path: '/x/PLAN.dwg', status: 'unloaded' } });
  fillXrefBlock(host, 'PLAN', src);
  const b = host.blocks.get('PLAN')!;
  assert.equal(b.ents.length, 2);
  assert.equal(b.ents[0].layer, 'PLAN|WALL');
  assert.ok(host.blocks.has('PLAN|DOOR'));
  assert.ok(host.layer('PLAN|WALL'));
  host.add({ type: 'insert', layer: '0', color: 256, name: 'PLAN', p: { x: 0, y: 0 }, sx: 1, sy: 1, rot: 0 });
  const dxf = exportDxf(host);
  assert.equal(scanDxfXrefs(dxf).get('PLAN'), '/x/PLAN.dwg');
  assert.ok(!dxf.includes('PLAN_WALL'), 'xref layers are not written');
});

test('attribute definitions become block attdefs', () => {
  const r = takeAttdefs([
    { id: 1, type: 'line', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 } },
    { id: 2, type: 'text', layer: '0', color: 256, p: { x: 0, y: 5 }, h: 2.5, rot: 0, text: 'TAG', align: 0, role: 'attdef', tag: 'TAG', prompt: '번호', def: 'M1' },
  ]);
  assert.equal(r.ents.length, 1);
  assert.deepEqual(r.attdefs.map(a => [a.tag, a.prompt, a.def]), [['TAG', '번호', 'M1']]);
});

test('relative xref paths resolve next to the host drawing', () => {
  const c = resolveXrefPath('sub/plan.dwg', '/proj/main.dwg');
  assert.equal(c[0], '/proj/sub/plan.dwg');
  assert.ok(c.includes('/proj/plan.dwg'));
});
