import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing, type InsertEnt } from '../src/model';
import { SYMBOLS, symbolByKind, ensureSymbolBlock, nextTag, wireNets, numberWires, junctions, bom, ioList, crossRef, bomCsv, insertConns } from '../src/electrical';
import { exportDxf } from '../src/io';

const wire = (d: Drawing, x1: number, y1: number, x2: number, y2: number) => d.add({ type: 'line', layer: 'WIRE', color: 256, p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 } });
const sym = (d: Drawing, kind: string, x: number, y: number, attrs: Record<string, string>, rot = 0) => {
  const b = ensureSymbolBlock(d, symbolByKind(kind)!);
  return d.add<InsertEnt>({ type: 'insert', layer: 'SYMBOL', color: 256, name: b.name, p: { x, y }, sx: 1, sy: 1, rot, attrs });
};

test('every symbol has a valid definition', () => {
  for (const s of SYMBOLS) { assert.ok(s.ents.length > 0, s.kind); assert.ok(s.conns.length > 0, s.kind); }
});

test('wire nets join end-to-end and T junctions, numbering top to bottom', () => {
  const d = new Drawing();
  wire(d, 0, 100, 50, 100); wire(d, 50, 100, 100, 100); // one net (end to end)
  wire(d, 25, 100, 25, 80);                             // T-junction onto the first net
  wire(d, 0, 50, 100, 50);                              // second net
  assert.equal(wireNets(d).length, 2);
  assert.equal(junctions(d).length, 1);
  const n = numberWires(d, { prefix: 'W', start: 1, step: 1, h: 2.5 });
  assert.equal(n, 2);
  const labels = d.ents.filter(e => e.type === 'text').map(e => (e as { text: string }).text);
  assert.deepEqual(labels, ['W1', 'W2']);
  // renumbering replaces old labels
  numberWires(d, { prefix: '', start: 10, step: 10, h: 2.5 });
  assert.deepEqual(d.ents.filter(e => e.type === 'text').map(e => (e as { text: string }).text), ['10', '20']);
});

test('tags, BOM, I/O list and cross reference', () => {
  const d = new Drawing();
  sym(d, 'MC', 0, 0, { TAG: 'MC1', SPEC: 'AC220V' });
  sym(d, 'MC', 20, 0, { TAG: 'MC2', SPEC: 'AC220V' });
  sym(d, 'NO', 40, 0, { TAG: 'MC1' });
  sym(d, 'NC', 60, 0, { TAG: 'MC1' });
  sym(d, 'PLC_IN', 80, 0, { ADDR: 'P01', DESC: '기동' });
  sym(d, 'PLC_IN', 80, 20, { ADDR: 'P00', DESC: '정지' });
  assert.equal(nextTag(d, 'MC'), 'MC3');
  const b = bom(d);
  assert.equal(b.length, 1);
  assert.equal(b[0].qty, 2);
  assert.deepEqual(b[0].tags, ['MC1', 'MC2']);
  assert.ok(bomCsv(d).startsWith('﻿No,품명'));
  assert.deepEqual(ioList(d).map(r => r.addr), ['P00', 'P01']);
  const x = crossRef(d).find(r => r.tag === 'MC1')!;
  assert.deepEqual([x.coil, x.no, x.nc], [1, 1, 1]);
});

test('symbol terminals follow rotation', () => {
  const d = new Drawing();
  const e = sym(d, 'NO', 100, 100, { TAG: 'CR1' }, Math.PI / 2);
  const c = insertConns(d, e).map(p => [Math.round(p.x), Math.round(p.y)]);
  assert.deepEqual(c, [[100, 100], [110, 100]]);
});

test('DXF export writes ATTDEF / ATTRIB for symbols', () => {
  const d = new Drawing();
  sym(d, 'MC', 0, 0, { TAG: 'MC1', SPEC: '전자접촉기' });
  const s = exportDxf(d);
  assert.match(s, /ATTDEF/);
  assert.match(s, /ATTRIB\r\n[\s\S]*MC1/);
  assert.match(s, /SEQEND/);
});
