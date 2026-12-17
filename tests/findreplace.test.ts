import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing, type TextEnt, type InsertEnt } from '../src/model';
import { findHits, makeMatcher, applyReplace, replaceAll, DEFAULT_FIND, type FindOpts } from '../src/findreplace';

const T = (text: string, layer = '0') => ({ type: 'text' as const, layer, color: 256, p: { x: 0, y: 0 }, h: 2.5, rot: 0, text, align: 0 as const });
const opts = (find: string, o: Partial<FindOpts> = {}): FindOpts => ({ ...DEFAULT_FIND, find, ...o });

test('find: text, case, whole word, wildcard', () => {
  const d = new Drawing();
  d.add(T('MC1 coil')); d.add(T('mc10')); d.add(T('전원 MC1')); d.add(T('R24V')); d.add(T('R220V'));
  assert.equal(findHits(d, d.ents, opts('mc1')).length, 3);
  assert.equal(findHits(d, d.ents, opts('mc1', { matchCase: true })).length, 1);
  assert.equal(findHits(d, d.ents, opts('MC1', { wholeWord: true })).length, 2);
  assert.equal(findHits(d, d.ents, opts('R*V', { wildcard: true })).length, 2);
  assert.equal(findHits(d, d.ents, opts('R??V', { wildcard: true })).length, 1);
  // without wildcard, * is literal
  assert.equal(findHits(d, d.ents, opts('R*V')).length, 0);
});

test('replace: literal $ and only changed values counted', () => {
  const re = makeMatcher(opts('A'))!;
  assert.equal(replaceAll(re, 'AbA', '$&$1'), '$&$1b$&$1');
  const d = new Drawing();
  const t = d.add(T('24V 24V')) as TextEnt;
  const [h] = findHits(d, d.ents, opts('24v'));
  assert.ok(applyReplace(h, makeMatcher(opts('24v'))!, '220V'));
  assert.equal(t.text, '220V 220V');
});

test('find: attributes, dimension text, block contents, hidden plot settings', () => {
  const d = new Drawing();
  d.blocks.set('TB', { name: 'TB', base: { x: 0, y: 0 }, ents: [{ ...T('PROJECT X'), id: 9001 }] });
  const ins = d.add({ type: 'insert', layer: '0', color: 256, name: 'TB', p: { x: 0, y: 0 }, sx: 1, sy: 1, rot: 0, attrs: { TAG: 'X-01', SPEC: '3P 30A' } }) as InsertEnt;
  d.add({ type: 'dim', layer: '0', color: 256, p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, dp: { x: 0, y: 1 }, angle: 0, h: 2.5, text: '<> X' });
  d.add(T('EZPLOT1 X', 'EZCAD_PLOTSET'));
  const hits = findHits(d, d.ents, opts('x'));
  assert.deepEqual(hits.map(h => h.kind).sort(), ['attr', 'block', 'dim']);
  assert.equal(hits.find(h => h.kind === 'block')!.owner, ins);
  assert.equal(findHits(d, d.ents, opts('x', { blocks: false, attrs: false })).length, 1);
  const re = makeMatcher(opts('X-'))!;
  const a = findHits(d, d.ents, opts('X-'))[0];
  applyReplace(a, re, 'MC-');
  assert.equal(ins.attrs!.TAG, 'MC-01');
  assert.equal(ins.attrs!.SPEC, '3P 30A');
});
