import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawing, type SolidEnt } from '../src/model';
import { box, cylinder, boolean, extrude, revolve } from '../src/solid3d-engine';
import { volume, featureEdges, projectView, VIEWS, planPaths, edges, transformSolid } from '../src/mesh';
import { exportDxf } from '../src/io';
import { matRotate } from '../src/geom';

const closed = (m: { v: number[]; f: number[] }) => edges(m.v, m.f).every(e => e.n2);

test('primitives and Booleans give closed solids with clean edges', async () => {
  const b = await box(0, 0, 0, 100, 50, 20);
  assert.equal(Math.round(volume(b.v, b.f)), 100000);
  assert.equal(featureEdges(b.v, b.f, b.g).length, 12);
  const c = await cylinder({ x: 50, y: 25 }, -5, 10, 40);
  const s = await boolean('subtract', b, [c]);
  assert.ok(closed(s));
  assert.ok(Math.abs(volume(s.v, s.f) - (100000 - 20 * Math.PI * 100)) < 200);
  // box edges + two hole circles (48 segments each)
  assert.equal(featureEdges(s.v, s.f, s.g).length, 12 + 96);
  const u = await boolean('union', b, [await box(100, 0, 0, 50, 50, 20)]);
  assert.ok(Math.abs(volume(u.v, u.f) - 150000) < 1e-6);
});

test('extrude with a hole and revolve', async () => {
  const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
  const [m] = await extrude([sq(0, 0, 100), sq(25, 25, 50)], 0, 10);
  assert.ok(Math.abs(volume(m.v, m.f) - 75000) < 1e-6);
  const r = await revolve(sq(10, 0, 5), { x: 0, y: 0 }, { x: 0, y: 1 }, 360);
  // annulus r 10..15, height 5: pi*(225-100)*5 (48-gon slightly smaller)
  assert.ok(Math.abs(volume(r.v, r.f) - Math.PI * 125 * 5) / (Math.PI * 125 * 5) < 0.01);
});

test('views: hidden lines and plan outline; DXF polyface export', async () => {
  const b = await box(0, 0, 0, 100, 50, 20);
  const s = await boolean('subtract', b, [await cylinder({ x: 50, y: 25 }, -5, 10, 40)]);
  const front = projectView([s], VIEWS.front.right, VIEWS.front.up);
  assert.ok(front.hidden.length >= 2, 'hole shows as hidden lines in the front view');
  const top = projectView([s], VIEWS.top.right, VIEWS.top.up);
  assert.equal(top.hidden.length, 0);
  const d = new Drawing();
  const e = d.add<SolidEnt>({ type: 'solid', layer: '0', color: 256, v: s.v, f: s.f, g: s.g });
  assert.ok(planPaths(e).length >= 2);
  transformSolid(e, matRotate(Math.PI / 2));
  assert.ok(Math.abs(volume(e.v, e.f) - volume(s.v, s.f)) < 1e-6);
  const dxf = exportDxf(d);
  assert.match(dxf, /POLYLINE[\s\S]*?\n\s*70\r?\n64\r?\n/);
});
