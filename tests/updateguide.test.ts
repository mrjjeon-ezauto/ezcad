import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateGuide, doneMessage } from '../src/updateguide.ts';

test('update guide: warns about Smart App Control only when it is on', () => {
  assert.match(updateGuide({ mobile: false, windows: true, sac: 1 }), /스마트 앱 컨트롤/);
  for (const sac of [0, 2, null]) assert.doesNotMatch(updateGuide({ mobile: false, windows: true, sac }), /스마트 앱 컨트롤/);
  assert.doesNotMatch(updateGuide({ mobile: false, windows: false, sac: null }), /Windows/);
  assert.match(updateGuide({ mobile: true, windows: false, sac: null }), /안드로이드/);
});

test('after an update: shown once per version, with the notes', () => {
  const base = { version: '1.7.1', notes: '새 기능', windows: true, sac: 0 };
  assert.equal(doneMessage({ ...base, previous: '1.7.1' }), null);
  const upd = doneMessage({ ...base, previous: '1.7.0' })!;
  assert.equal(upd.title, '업데이트 완료');
  assert.match(upd.body, /v1\.7\.0.*v1\.7\.1/);
  assert.match(upd.body, /새 기능/);
  assert.equal(doneMessage({ ...base, previous: null })!.title, '설치 완료');
  assert.match(doneMessage({ ...base, previous: null, sac: 1 })!.body, /켜짐/);
});

test('update guide: Linux mentions the password prompt', () => {
  assert.match(updateGuide({ mobile: false, windows: false, linux: true, sac: null }), /암호/);
  assert.doesNotMatch(updateGuide({ mobile: false, windows: true, sac: 0 }), /암호/);
});
