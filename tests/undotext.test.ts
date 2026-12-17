import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing } from '../src/model';
import { undoJson, parseUndoJson } from '../src/meta';

test('undo text escapes non-ASCII and reads back the same', () => {
  const v = { layer: '외곽선', text: '전원 220V ㎜ Ø', n: 1 };
  const s = undoJson(v);
  assert.match(s, /^[\x00-\x7f]*$/);
  assert.deepEqual(parseUndoJson(s), v);
  for (const t of [{ a: 'x\x01y한', b: 'abc\\u0001', c: '\x01', d: '\\\x01한\\' }, { a: '\\u0001' }, ['한', '\\', '\x01\x01'], { t: '한', n: { s: 'a\x01b' } }, { t: '한\\u0001', p: { s: '단' } }, { t: 'a\x01', u: '\\u0001' }]) {
    const j = undoJson(t);
    assert.match(j, /^[\x00-\x7f]*$/);
    assert.deepEqual(parseUndoJson(j), t);
  }
});

test('undo/redo keep Korean layer names, texts and block names', () => {
  const d = new Drawing();
  d.layers.push({ name: '외곽선', color: 1, on: true, locked: false, linetype: 'CONTINUOUS' });
  d.checkpoint();
  d.add({ type: 'text', layer: '외곽선', color: 256, p: { x: 1, y: 2 }, h: 2.5, rot: 0, text: '전원반', align: 0 });
  d.beginEdit(false);
  d.checkpoint();
  (d.ents[0] as { text: string }).text = '제어반';
  d.endEdit();
  d.markAll(); // what editor.redraw() does after an untracked command
  assert.ok(d.undo());
  assert.equal((d.ents[0] as { text: string }).text, '전원반');
  assert.equal(d.ents[0].layer, '외곽선');
  assert.ok(d.undo());
  assert.equal(d.ents.length, 0);
  assert.ok(d.redo());
  assert.equal((d.ents[0] as { text: string }).text, '전원반');
  assert.ok(d.layers.some(l => l.name === '외곽선'));
});
