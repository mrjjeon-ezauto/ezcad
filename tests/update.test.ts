import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewerVersion, withExt } from '../src/platform.ts';

test('update check: compares versions by number', () => {
  assert.ok(isNewerVersion('1.6.2', '1.6.1'));
  assert.ok(isNewerVersion('1.10.0', '1.9.9'));
  assert.ok(isNewerVersion('2.0.0', '1.99.99'));
  assert.ok(!isNewerVersion('1.6.1', '1.6.1'));
  assert.ok(!isNewerVersion('1.6.0', '1.6.1'));
});

test('GTK save dialog names get an extension', () => {
  assert.equal(withExt('/home/ezos/도면', 'dxf', ['dwg', 'dxf']), '/home/ezos/도면.dxf');
  assert.equal(withExt('/home/ezos/a.DWG', 'dxf', ['dwg', 'dxf']), '/home/ezos/a.DWG');
  assert.equal(withExt('/home/ezos/v1.2', 'pdf'), '/home/ezos/v1.2.pdf');
});
