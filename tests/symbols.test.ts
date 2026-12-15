import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYMBOLS } from '../src/electrical';

test('symbol kinds are unique and valid', () => {
  const kinds = SYMBOLS.map(s => s.kind);
  assert.equal(new Set(kinds).size, kinds.length);
  for (const s of SYMBOLS) {
    assert.match(s.kind, /^[A-Z0-9_]+$/);
    assert.ok(s.ents.length > 0 && s.conns.length > 0, s.kind);
  }
  assert.ok(SYMBOLS.filter(s => s.group.startsWith('기계')).length >= 10);
});
