// Mechanical drafting (기계 탭): standard parts (hex bolt, socket head cap screw, nut, washer, ball bearing,
// drilled / tapped / counterbored / countersunk holes), centre marks and lines, geometric tolerance frames,
// datum, surface texture, welding symbols, balloons, section marks, drawing frames and parts lists.
// Everything is drawn as ordinary entities grouped together (pick one → whole symbol), so it prints and
// saves to DWG/DXF like any drawing.
import type { Editor } from './editor';
import type { Entity, Pt, Drawing } from './model';
import { registerCommand, type Cmd } from './commands';
import { modal } from './dialogs';
import { arcPoints, TAU, transformEnt, matTranslate, matRotate, matMul, dist, angleOf, fmtNum } from './geom';
const cloneEnt = <T extends Entity>(e: T): T => JSON.parse(JSON.stringify(e)) as T;

// ---------------- builders (local coordinates) ----------------
type E = Entity;
const LAY = { part: '부품', center: '중심선', hidden: '숨은선', thin: '가는선', note: '기호' };
const ln = (x1: number, y1: number, x2: number, y2: number, layer = LAY.part): E => ({ id: -1, type: 'line', layer, color: 256, p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 } });
const ci = (x: number, y: number, r: number, layer = LAY.part): E => ({ id: -1, type: 'circle', layer, color: 256, c: { x, y }, r });
const ar = (x: number, y: number, r: number, a1: number, a2: number, layer = LAY.part): E => ({ id: -1, type: 'arc', layer, color: 256, c: { x, y }, r, a1: (a1 * Math.PI) / 180, a2: (a2 * Math.PI) / 180 });
const pl = (pts: [number, number][], closed = false, layer = LAY.part): E => ({ id: -1, type: 'poly', layer, color: 256, pts: pts.map(([x, y]) => ({ x, y })), bulges: pts.map(() => 0), closed });
const rc = (x1: number, y1: number, x2: number, y2: number, layer = LAY.part): E => pl([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], true, layer);
const tx = (x: number, y: number, h: number, text: string, align: 0 | 1 | 2 = 1, layer = LAY.note): E => ({ id: -1, type: 'text', layer, color: 256, p: { x, y }, h, rot: 0, text, align });
const fl = (pts: [number, number][], layer = LAY.note): E => ({ id: -1, type: 'fill', layer, color: 256, loops: [pts.map(([x, y]) => ({ x, y }))] });
const hexagon = (r: number, layer = LAY.part, rot = 0): E => pl(Array.from({ length: 6 }, (_, i) => [r * Math.cos(rot + (i * Math.PI) / 3), r * Math.sin(rot + (i * Math.PI) / 3)] as [number, number]), true, layer);
const cross = (x: number, y: number, r: number): E[] => [ln(x - r, y, x + r, y, LAY.center), ln(x, y - r, x, y + r, LAY.center)];
const arrowHead = (tip: Pt, from: Pt, size: number, layer = LAY.note): E => {
  const a = angleOf(tip, from), w = size * 0.33;
  const b = { x: tip.x + size * Math.cos(a), y: tip.y + size * Math.sin(a) };
  return fl([[tip.x, tip.y], [b.x - w * Math.sin(a), b.y + w * Math.cos(a)], [b.x + w * Math.sin(a), b.y - w * Math.cos(a)]], layer);
};

function ensureLayers(d: Drawing) {
  d.ensureLayer(LAY.part, 7);
  const c = d.ensureLayer(LAY.center, 1); if (c.linetype === 'CONTINUOUS') c.linetype = 'CENTER';
  const h = d.ensureLayer(LAY.hidden, 8); if (h.linetype === 'CONTINUOUS') h.linetype = 'HIDDEN';
  d.ensureLayer(LAY.thin, 3);
  d.ensureLayer(LAY.note, 3);
}

let gseq = 0;
function commit(ed: Editor, ents: E[], name: string) {
  ensureLayers(ed.d);
  ed.d.checkpoint();
  const grp = `*M${name}${Date.now().toString(36)}${gseq++}`;
  for (const e of ents) { const { id: _i, ...rest } = e as E & { id: number }; void _i; ed.d.add({ ...rest, grp } as Parameters<Drawing['add']>[0]); }
  ed.modified();
}
const placed = (ents: E[], p: Pt, ang = 0): E[] => {
  const m = matMul(matTranslate(p.x, p.y), matRotate(ang));
  return ents.map(e => { const c = cloneEnt(e); transformEnt(c, m); return c; });
};

/** Pick insertion point, then rotation (pick a direction, type degrees, or Enter for 0). */
async function place(ed: Editor, what: string, ents: E[], name: string, askRot = true): Promise<boolean> {
  const p = await ed.getPoint(`${what} 삽입점 지정`, undefined, q => placed(ents, q));
  if (!p || typeof p === 'string') return false;
  let ang = 0;
  if (askRot) {
    const r = await ed.ask({ prompt: '회전 각도 지정 <0>', base: p, preview: q => placed(ents, p, angleOf(p, q)), allowEnter: true, numeric: true });
    if (r.kind === 'point') ang = angleOf(p, r.p);
    else if (r.kind === 'text') ang = ((parseFloat(r.text) || 0) * Math.PI) / 180;
  }
  commit(ed, placed(ents, p, ang), name);
  ed.log(`${what}를 그렸습니다 (한 그룹, 분해는 UNGROUP).`);
  return true;
}

// ---------------- form dialog ----------------
export type Field = { name: string; label: string; value: string; options?: string[]; check?: boolean };
export function form(title: string, fields: Field[], note = ''): Promise<Record<string, string> | null> {
  return new Promise(resolve => {
    let done = false;
    const fin = (v: Record<string, string> | null) => { if (!done) { done = true; resolve(v); } };
    const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const { box, close } = modal(`
      <h3>${esc(title)}</h3>${note ? `<p class="hint">${esc(note)}</p>` : ''}
      <div class="form">${fields.map(f => f.check
        ? `<label><input type="checkbox" name="${f.name}" ${f.value === '1' ? 'checked' : ''}> ${esc(f.label)}</label>`
        : f.options
          ? `<label>${esc(f.label)}<select name="${f.name}">${f.options.map(o => `<option ${o === f.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`
          : `<label>${esc(f.label)}<input name="${f.name}" value="${esc(f.value)}"></label>`).join('')}</div>
      <div class="row"><button class="primary" data-a="ok">확인</button><button data-a="cancel">취소</button></div>`, 420, () => fin(null));
    box.querySelectorAll('input,select').forEach(i => i.addEventListener('keydown', ev => { ev.stopPropagation(); if ((ev as KeyboardEvent).key === 'Enter') ok(); }));
    const ok = () => {
      const out: Record<string, string> = {};
      for (const f of fields) {
        const el = box.querySelector(`[name="${f.name}"]`) as HTMLInputElement;
        out[f.name] = f.check ? (el.checked ? '1' : '') : el.value;
      }
      fin(out); close();
    };
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = ok;
    (box.querySelector('input,select') as HTMLElement | null)?.focus();
  });
}
const mem: Record<string, Record<string, string>> = {};
async function remembered(key: string, title: string, fields: Field[], note = '') {
  const prev = mem[key];
  if (prev) for (const f of fields) if (prev[f.name] !== undefined) f.value = prev[f.name];
  const v = await form(title, fields, note);
  if (v) mem[key] = v;
  return v;
}

// ---------------- standard data (ISO / KS, mm) ----------------
const SIZES = ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M16', 'M20', 'M24', 'M30'];
const dia = (m: string) => parseFloat(m.replace(/^M/i, ''));
// hex bolt/nut: across flats s, head height k, nut height m
const HEX: Record<string, { s: number; k: number; m: number }> = {
  M3: { s: 5.5, k: 2, m: 2.4 }, M4: { s: 7, k: 2.8, m: 3.2 }, M5: { s: 8, k: 3.5, m: 4.7 }, M6: { s: 10, k: 4, m: 5.2 }, M8: { s: 13, k: 5.3, m: 6.8 },
  M10: { s: 16, k: 6.4, m: 8.4 }, M12: { s: 18, k: 7.5, m: 10.8 }, M16: { s: 24, k: 10, m: 14.8 }, M20: { s: 30, k: 12.5, m: 18 }, M24: { s: 36, k: 15, m: 21.5 }, M30: { s: 46, k: 18.7, m: 25.6 },
};
// socket head cap screw: head dia dk, head height k, hex socket s
const SHCS: Record<string, { dk: number; k: number; s: number; cb: number; cbd: number }> = {
  M3: { dk: 5.5, k: 3, s: 2.5, cb: 6.5, cbd: 3.3 }, M4: { dk: 7, k: 4, s: 3, cb: 8, cbd: 4.4 }, M5: { dk: 8.5, k: 5, s: 4, cb: 9.5, cbd: 5.4 }, M6: { dk: 10, k: 6, s: 5, cb: 11, cbd: 6.5 },
  M8: { dk: 13, k: 8, s: 6, cb: 14, cbd: 8.6 }, M10: { dk: 16, k: 10, s: 8, cb: 17.5, cbd: 10.8 }, M12: { dk: 18, k: 12, s: 10, cb: 20, cbd: 13 }, M16: { dk: 24, k: 16, s: 14, cb: 26, cbd: 17.5 },
  M20: { dk: 30, k: 20, s: 17, cb: 32, cbd: 21.5 }, M24: { dk: 36, k: 24, s: 19, cb: 39, cbd: 25.5 }, M30: { dk: 45, k: 30, s: 22, cb: 48, cbd: 32 },
};
// plain washer ISO 7089: inner d1, outer d2, thickness h
const WASHER: Record<string, [number, number, number]> = {
  M3: [3.2, 7, 0.5], M4: [4.3, 9, 0.8], M5: [5.3, 10, 1], M6: [6.4, 12, 1.6], M8: [8.4, 16, 1.6], M10: [10.5, 20, 2], M12: [13, 24, 2.5], M16: [17, 30, 3], M20: [21, 37, 3], M24: [25, 44, 4], M30: [31, 56, 4],
};
const TAPDRILL: Record<string, number> = { M3: 2.5, M4: 3.3, M5: 4.2, M6: 5, M8: 6.8, M10: 8.5, M12: 10.2, M16: 14, M20: 17.5, M24: 21, M30: 26.5 };
const CLEAR: Record<string, number> = { M3: 3.4, M4: 4.5, M5: 5.5, M6: 6.6, M8: 9, M10: 11, M12: 13.5, M16: 17.5, M20: 22, M24: 26, M30: 33 };
// deep groove ball bearings: bore d, outer D, width B
const BEARINGS: Record<string, [number, number, number]> = {
  '6000': [10, 26, 8], '6001': [12, 28, 8], '6002': [15, 32, 9], '6003': [17, 35, 10], '6004': [20, 42, 12], '6005': [25, 47, 12], '6006': [30, 55, 13],
  '6200': [10, 30, 9], '6201': [12, 32, 10], '6202': [15, 35, 11], '6203': [17, 40, 12], '6204': [20, 47, 14], '6205': [25, 52, 15], '6206': [30, 62, 16], '6207': [35, 72, 17], '6208': [40, 80, 18], '6209': [45, 85, 19], '6210': [50, 90, 20],
  '6300': [10, 35, 11], '6301': [12, 37, 12], '6302': [15, 42, 13], '6303': [17, 47, 14], '6304': [20, 52, 15], '6305': [25, 62, 17], '6306': [30, 72, 19], '6307': [35, 80, 21], '6308': [40, 90, 23],
};

/** Threaded shank seen from the side: x from 0 (under head) to L, nominal d. */
function shank(d: number, L: number): E[] {
  const r = d / 2, rm = r * 0.85, b = Math.min(L, 2 * d + 6), c = d * 0.1;
  return [
    pl([[0, r], [L - c, r], [L, r - c], [L, -r + c], [L - c, -r], [0, -r]]),
    ln(L - b, r, L - b, -r), // thread end
    ln(L - b, rm, L, rm, LAY.thin), ln(L - b, -rm, L, -rm, LAY.thin),
  ];
}
function hexSide(x0: number, x1: number, s: number): E[] {
  const e = s / Math.cos(Math.PI / 6); // across corners
  return [rc(x0, -e / 2, x1, e / 2), ln(x0, e / 4, x1, e / 4), ln(x0, -e / 4, x1, -e / 4)];
}

// ---------------- standard parts ----------------
const BOLT: Cmd = async ed => {
  const v = await remembered('bolt', '육각 볼트 (KS B 1002 / ISO 4017)', [
    { name: 'm', label: '호칭', value: 'M10', options: SIZES }, { name: 'L', label: '길이 L', value: '40' },
    { name: 'view', label: '보는 방향', value: '측면도', options: ['측면도', '머리 쪽 정면'] },
    { name: 'nut', label: '너트·와셔 함께 (측면도, 조임 두께 = 아래 값)', value: '', check: true }, { name: 't', label: '조임 두께 (판 두께 합)', value: '20' },
  ]);
  if (!v) return;
  const d = dia(v.m), h = HEX[v.m], L = parseFloat(v.L) || 40;
  let ents: E[];
  if (v.view === '측면도') {
    ents = [...hexSide(-h.k, 0, h.s), ...shank(d, L), ln(-h.k - 2, 0, L + 2, 0, LAY.center)];
    if (v.nut) {
      const t = parseFloat(v.t) || 20, w = WASHER[v.m];
      ents.push(rc(t, -w[1] / 2, t + w[2], w[1] / 2), ...hexSide(t + w[2], t + w[2] + h.m, h.s));
    }
  } else {
    const e = h.s / Math.cos(Math.PI / 6);
    ents = [hexagon(e / 2, LAY.part, Math.PI / 6 * 0), ci(0, 0, h.s * 0.95 / 2, LAY.thin), ...cross(0, 0, e / 2 + 2)];
  }
  await place(ed, `육각 볼트 ${v.m}×${L}`, ents, 'BOLT');
};

const SCREW: Cmd = async ed => {
  const v = await remembered('shcs', '육각 구멍붙이 볼트 (렌치볼트, ISO 4762)', [
    { name: 'm', label: '호칭', value: 'M8', options: SIZES }, { name: 'L', label: '길이 L', value: '25' },
    { name: 'view', label: '보는 방향', value: '측면도', options: ['측면도', '머리 쪽 정면'] },
  ]);
  if (!v) return;
  const d = dia(v.m), h = SHCS[v.m], L = parseFloat(v.L) || 25;
  let ents: E[];
  if (v.view === '측면도') {
    const sd = h.s / Math.cos(Math.PI / 6) / 2, depth = h.k * 0.5;
    ents = [rc(-h.k, -h.dk / 2, 0, h.dk / 2), ...shank(d, L),
      ln(-h.k, sd, -h.k + depth, sd, LAY.hidden), ln(-h.k, -sd, -h.k + depth, -sd, LAY.hidden), ln(-h.k + depth, sd, -h.k + depth + sd * 0.6, 0, LAY.hidden), ln(-h.k + depth, -sd, -h.k + depth + sd * 0.6, 0, LAY.hidden),
      ln(-h.k - 2, 0, L + 2, 0, LAY.center)];
  } else {
    ents = [ci(0, 0, h.dk / 2), hexagon(h.s / Math.cos(Math.PI / 6) / 2), ...cross(0, 0, h.dk / 2 + 2)];
  }
  await place(ed, `렌치볼트 ${v.m}×${L}`, ents, 'SHCS');
};

const NUT: Cmd = async ed => {
  const v = await remembered('nut', '육각 너트 (ISO 4032)', [{ name: 'm', label: '호칭', value: 'M10', options: SIZES }, { name: 'view', label: '보는 방향', value: '정면(육각)', options: ['정면(육각)', '측면도'] }]);
  if (!v) return;
  const d = dia(v.m), h = HEX[v.m], e = h.s / Math.cos(Math.PI / 6);
  const ents = v.view === '측면도' ? [...hexSide(0, h.m, h.s), ln(-2, 0, h.m + 2, 0, LAY.center)]
    : [hexagon(e / 2), ci(0, 0, h.s * 0.95 / 2, LAY.thin), ci(0, 0, d * 0.85 / 2), ar(0, 0, d / 2, 0, 270, LAY.thin), ...cross(0, 0, e / 2 + 2)];
  await place(ed, `육각 너트 ${v.m}`, ents, 'NUT');
};

const WASHERCMD: Cmd = async ed => {
  const v = await remembered('washer', '평와셔 (ISO 7089)', [{ name: 'm', label: '호칭', value: 'M10', options: SIZES }, { name: 'view', label: '보는 방향', value: '정면', options: ['정면', '측면도'] }]);
  if (!v) return;
  const [d1, d2, t] = WASHER[v.m];
  const ents = v.view === '측면도' ? [rc(0, -d2 / 2, t, d2 / 2), ln(0, d1 / 2, t, d1 / 2, LAY.hidden), ln(0, -d1 / 2, t, -d1 / 2, LAY.hidden), ln(-2, 0, t + 2, 0, LAY.center)]
    : [ci(0, 0, d2 / 2), ci(0, 0, d1 / 2), ...cross(0, 0, d2 / 2 + 2)];
  await place(ed, `평와셔 ${v.m}`, ents, 'WASHER');
};

const BEARING: Cmd = async ed => {
  const v = await remembered('bearing', '깊은 홈 볼 베어링', [
    { name: 'no', label: '베어링 번호', value: '6204', options: Object.keys(BEARINGS) },
    { name: 'view', label: '보는 방향', value: '단면(측면)', options: ['단면(측면)', '정면'] },
  ], '60xx·62xx·63xx 표준 치수 (안지름 d, 바깥지름 D, 폭 B)');
  if (!v) return;
  const [d, D, B] = BEARINGS[v.no];
  const pr = (D + d) / 4, dw = (D - d) * 0.3;
  let ents: E[];
  if (v.view === '정면') {
    ents = [ci(0, 0, D / 2), ci(0, 0, d / 2), ci(0, 0, pr + dw * 0.35, LAY.thin), ci(0, 0, pr - dw * 0.35, LAY.thin), ci(0, 0, pr, LAY.center), ...cross(0, 0, D / 2 + 3)];
  } else {
    ents = [rc(-B / 2, -D / 2, B / 2, D / 2), ln(-B / 2, d / 2, B / 2, d / 2), ln(-B / 2, -d / 2, B / 2, -d / 2), ln(-B / 2 - 3, 0, B / 2 + 3, 0, LAY.center)];
    for (const sg of [1, -1]) {
      const y = sg * pr;
      ents.push(ci(0, y, dw / 2), ln(-B / 2, y + dw * 0.35, -dw * 0.36, y + dw * 0.35), ln(dw * 0.36, y + dw * 0.35, B / 2, y + dw * 0.35),
        ln(-B / 2, y - dw * 0.35, -dw * 0.36, y - dw * 0.35), ln(dw * 0.36, y - dw * 0.35, B / 2, y - dw * 0.35), ln(-B / 2 - 1.5, y, B / 2 + 1.5, y, LAY.center));
    }
  }
  await place(ed, `베어링 ${v.no} (${d}×${D}×${B})`, ents, 'BRG');
};

const HOLE: Cmd = async ed => {
  const v = await remembered('hole', '구멍 (드릴·탭·카운터보어·접시)', [
    { name: 'type', label: '종류', value: '탭', options: ['드릴(볼트 관통)', '탭', '카운터보어(렌치볼트)', '접시(카운터싱크)'] },
    { name: 'm', label: '나사 호칭', value: 'M8', options: SIZES },
    { name: 'depth', label: '깊이 (단면도, 0 = 관통 판두께)', value: '20' },
    { name: 'view', label: '보는 방향', value: '평면(위)', options: ['평면(위)', '단면'] },
    { name: 'note', label: '치수 주석 붙이기', value: '1', check: true },
  ]);
  if (!v) return;
  const d = dia(v.m), dr = TAPDRILL[v.m], cl = CLEAR[v.m], sh = SHCS[v.m];
  const depth = parseFloat(v.depth) || 20;
  const th = ed.d.dimH;
  let ents: E[] = [], note = '';
  const tip = (r: number, y: number) => [ln(-r, y, 0, y - r * Math.tan((31 * Math.PI) / 180)), ln(r, y, 0, y - r * Math.tan((31 * Math.PI) / 180))];
  if (v.type === '탭') {
    note = `${v.m} 탭 깊이 ${fmtNum(depth * 0.8, 1)} (드릴 Ø${dr})`;
    ents = v.view === '평면(위)' ? [ci(0, 0, dr / 2), ar(0, 0, d / 2, 0, 270, LAY.thin), ...cross(0, 0, d / 2 + 2.5)]
      : [ln(-d / 2, 0, -d / 2, -depth * 0.8, LAY.thin), ln(d / 2, 0, d / 2, -depth * 0.8, LAY.thin), ln(-dr / 2, 0, -dr / 2, -depth), ln(dr / 2, 0, dr / 2, -depth), ln(-d / 2, -depth * 0.8, d / 2, -depth * 0.8), ...tip(dr / 2, -depth), ln(0, 2, 0, -depth - dr, LAY.center)];
  } else if (v.type === '드릴(볼트 관통)') {
    note = `Ø${cl} 드릴 관통 (${v.m} 볼트용)`;
    ents = v.view === '평면(위)' ? [ci(0, 0, cl / 2), ...cross(0, 0, cl / 2 + 2.5)]
      : [ln(-cl / 2, 0, -cl / 2, -depth), ln(cl / 2, 0, cl / 2, -depth), ln(0, 2, 0, -depth - 2, LAY.center)];
  } else if (v.type === '카운터보어(렌치볼트)') {
    note = `Ø${cl} 관통, 카운터보어 Ø${sh.cb} 깊이 ${sh.cbd} (${v.m} 렌치볼트)`;
    ents = v.view === '평면(위)' ? [ci(0, 0, sh.cb / 2), ci(0, 0, cl / 2), ...cross(0, 0, sh.cb / 2 + 2.5)]
      : [pl([[-sh.cb / 2, 0], [-sh.cb / 2, -sh.cbd], [-cl / 2, -sh.cbd], [-cl / 2, -depth]]), pl([[sh.cb / 2, 0], [sh.cb / 2, -sh.cbd], [cl / 2, -sh.cbd], [cl / 2, -depth]]), ln(0, 2, 0, -depth - 2, LAY.center)];
  } else {
    const D2 = d * 2, k = (D2 - cl) / 2; // 90° countersink
    note = `Ø${cl} 관통, 접시 Ø${D2}×90°`;
    ents = v.view === '평면(위)' ? [ci(0, 0, D2 / 2), ci(0, 0, cl / 2), ...cross(0, 0, D2 / 2 + 2.5)]
      : [pl([[-D2 / 2, 0], [-cl / 2, -k], [-cl / 2, -depth]]), pl([[D2 / 2, 0], [cl / 2, -k], [cl / 2, -depth]]), ln(0, 2, 0, -depth - 2, LAY.center)];
  }
  if (v.note) {
    const r = v.view === '평면(위)' ? Math.max(d, sh.cb) / 2 : 0;
    const a = { x: r * 0.7, y: r * 0.7 }, b = { x: r * 0.7 + 8, y: r * 0.7 + 8 };
    const w = note.length * th * 0.75;
    ents.push(ln(a.x, a.y, b.x, b.y, LAY.note), ln(b.x, b.y, b.x + w, b.y, LAY.note), arrowHead(a, b, th), tx(b.x + 1, b.y + 0.8, th, note, 0));
  }
  await place(ed, `${v.type} ${v.m}`, ents, 'HOLE');
};

// ---------------- centre marks and lines ----------------
const CENTERMARK: Cmd = async ed => {
  const s = await ed.getSelection('중심 표시할 원·호 선택');
  ed.ov.selection.clear();
  const ents: E[] = [];
  for (const e of ed.d.ents) {
    if (!s.has(e.id) || (e.type !== 'circle' && e.type !== 'arc')) continue;
    const r = e.r + Math.max(2, e.r * 0.15);
    ents.push(...cross(e.c.x, e.c.y, r));
  }
  if (!ents.length) { ed.log('원이나 호를 선택하세요.'); return; }
  commit(ed, ents, 'CM');
};

const CENTERLINE: Cmd = async ed => {
  const a = await ed.pickEntity('첫 번째 선 선택');
  if (!a || typeof a === 'string' || a.type !== 'line') return;
  const b = await ed.pickEntity('두 번째 선 선택');
  if (!b || typeof b === 'string' || b.type !== 'line') return;
  let q1 = b.p1, q2 = b.p2;
  if (dist(a.p1, q1) + dist(a.p2, q2) > dist(a.p1, q2) + dist(a.p2, q1)) [q1, q2] = [q2, q1];
  const m1 = { x: (a.p1.x + q1.x) / 2, y: (a.p1.y + q1.y) / 2 }, m2 = { x: (a.p2.x + q2.x) / 2, y: (a.p2.y + q2.y) / 2 };
  const ang = angleOf(m1, m2), ext = 3;
  commit(ed, [ln(m1.x - ext * Math.cos(ang), m1.y - ext * Math.sin(ang), m2.x + ext * Math.cos(ang), m2.y + ext * Math.sin(ang), LAY.center)], 'CL');
};

// ---------------- geometric tolerance (기하공차) ----------------
const GDT: [string, string][] = [
  ['진직도', 'straight'], ['평면도', 'flat'], ['진원도', 'round'], ['원통도', 'cyl'], ['선의 윤곽도', 'pline'], ['면의 윤곽도', 'psurf'],
  ['평행도', 'par'], ['직각도', 'perp'], ['경사도', 'ang'], ['위치도', 'pos'], ['동심도(동축도)', 'conc'], ['대칭도', 'sym'], ['원주 흔들림', 'run'], ['온 흔들림', 'trun'],
];
/** Characteristic symbol drawn in a cell of size h centred at (cx, cy). */
function gdtGlyph(kind: string, cx: number, cy: number, h: number): E[] {
  const s = h * 0.32, L = LAY.note;
  switch (kind) {
    case 'straight': return [ln(cx - s, cy, cx + s, cy, L)];
    case 'flat': return [pl([[cx - s, cy - s * 0.5], [cx + s * 0.6, cy - s * 0.5], [cx + s, cy + s * 0.5], [cx - s * 0.6, cy + s * 0.5]], true, L)];
    case 'round': return [ci(cx, cy, s * 0.8, L)];
    case 'cyl': return [ci(cx, cy, s * 0.6, L), ln(cx - s * 0.9, cy - s, cx - s * 0.3, cy + s, L), ln(cx + s * 0.3, cy - s, cx + s * 0.9, cy + s, L)];
    case 'pline': return [ar(cx, cy - s * 0.5, s, 0, 180, L)];
    case 'psurf': return [ar(cx, cy - s * 0.5, s, 0, 180, L), ln(cx - s, cy - s * 0.5, cx + s, cy - s * 0.5, L)];
    case 'par': return [ln(cx - s, cy - s, cx - s * 0.2, cy + s, L), ln(cx + s * 0.2, cy - s, cx + s, cy + s, L)];
    case 'perp': return [ln(cx - s, cy - s, cx + s, cy - s, L), ln(cx, cy - s, cx, cy + s, L)];
    case 'ang': return [ln(cx - s, cy - s, cx + s, cy - s, L), ln(cx - s, cy - s, cx + s, cy + s * 0.6, L)];
    case 'pos': return [ci(cx, cy, s * 0.6, L), ln(cx - s, cy, cx + s, cy, L), ln(cx, cy - s, cx, cy + s, L)];
    case 'conc': return [ci(cx, cy, s * 0.4, L), ci(cx, cy, s * 0.85, L)];
    case 'sym': return [ln(cx - s * 0.6, cy + s * 0.5, cx + s * 0.6, cy + s * 0.5, L), ln(cx - s, cy, cx + s, cy, L), ln(cx - s * 0.6, cy - s * 0.5, cx + s * 0.6, cy - s * 0.5, L)];
    case 'run': return [ln(cx - s * 0.7, cy - s, cx + s * 0.5, cy + s * 0.6, L), arrowHead({ x: cx + s * 0.7, y: cy + s }, { x: cx - s * 0.7, y: cy - s }, s * 0.8)];
    case 'trun': return [ln(cx - s, cy - s, cx + s, cy - s, L), ln(cx - s * 0.9, cy - s, cx - s * 0.1, cy + s * 0.5, L), ln(cx + s * 0.1, cy - s, cx + s * 0.9, cy + s * 0.5, L), arrowHead({ x: cx - s * 0.1, y: cy + s }, { x: cx - s * 0.9, y: cy - s }, s * 0.7), arrowHead({ x: cx + s * 0.9, y: cy + s }, { x: cx + s * 0.1, y: cy - s }, s * 0.7)];
  }
  return [];
}
const TOLERANCE: Cmd = async ed => {
  const v = await remembered('tol', '기하공차 (TOLERANCE)', [
    { name: 'kind', label: '공차 종류', value: '평행도', options: GDT.map(g => g[0]) },
    { name: 'dia', label: '지름 공차 Ø', value: '', check: true },
    { name: 'val', label: '공차값', value: '0.02' },
    { name: 'mod', label: '재료 조건', value: '없음', options: ['없음', 'Ⓜ 최대 실체', 'Ⓛ 최소 실체'] },
    { name: 'd1', label: '데이텀 1', value: 'A' }, { name: 'd2', label: '데이텀 2', value: '' }, { name: 'd3', label: '데이텀 3', value: '' },
  ]);
  if (!v) return;
  const th = ed.d.dimH, h = th * 2.2, kind = GDT.find(g => g[0] === v.kind)![1];
  const cells: { w: number; text?: string; glyph?: string }[] = [{ w: h, glyph: kind }];
  const valText = `${v.dia ? 'Ø' : ''}${v.val}${v.mod.startsWith('Ⓜ') ? ' Ⓜ' : v.mod.startsWith('Ⓛ') ? ' Ⓛ' : ''}`;
  cells.push({ w: Math.max(h * 1.6, valText.length * th * 0.75 + th), text: valText });
  for (const dd of [v.d1, v.d2, v.d3]) if (dd.trim()) cells.push({ w: Math.max(h, dd.length * th * 0.8 + th), text: dd.trim() });
  const ents: E[] = [];
  let x = 0;
  for (const c of cells) {
    ents.push(rc(x, -h / 2, x + c.w, h / 2, LAY.note));
    if (c.glyph) ents.push(...gdtGlyph(c.glyph, x + c.w / 2, 0, h));
    if (c.text) ents.push(tx(x + c.w / 2, -th / 2, th, c.text, 1));
    x += c.w;
  }
  const at = await ed.getPoint('공차 기입틀 위치 지정 (왼쪽 가운데)', undefined, q => placed(ents, q));
  if (!at || typeof at === 'string') return;
  const out = placed(ents, at);
  const lp = await ed.getPoint('지시선 화살표 위치 지정 (Enter = 지시선 없음)', at, q => [ln(at.x, at.y, at.x - 5, at.y, LAY.note), ln(at.x - 5, at.y, q.x, q.y, LAY.note)]);
  if (lp && typeof lp !== 'string') {
    const knee = { x: at.x - Math.max(3, th * 2), y: at.y };
    out.push(ln(at.x, at.y, knee.x, knee.y, LAY.note), ln(knee.x, knee.y, lp.x, lp.y, LAY.note), arrowHead(lp, knee, th));
  }
  commit(ed, out, 'TOL');
};

const DATUM: Cmd = async ed => {
  const v = await remembered('datum', '데이텀 기호', [{ name: 'L', label: '데이텀 문자', value: 'A' }]);
  if (!v) return;
  const th = ed.d.dimH, s = th * 2.2;
  const tip = await ed.getPoint('데이텀 삼각형 위치 지정 (형상 위)');
  if (!tip || typeof tip === 'string') return;
  const mk = (q: Pt): E[] => {
    const a = angleOf(tip, q), len = Math.max(dist(tip, q), s);
    const ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux, t = th * 0.9;
    const c = { x: tip.x + ux * len, y: tip.y + uy * len };
    const box: [number, number][] = [[-1, 0], [1, 0], [1, 2], [-1, 2]].map(([i, j]) => [c.x + nx * i * s / 2 + ux * j * s / 2, c.y + ny * i * s / 2 + uy * j * s / 2]);
    return [fl([[tip.x + nx * t, tip.y + ny * t], [tip.x - nx * t, tip.y - ny * t], [tip.x + ux * t * 1.6, tip.y + uy * t * 1.6]]), ln(tip.x, tip.y, c.x, c.y, LAY.note), pl(box, true, LAY.note), tx(c.x + ux * s / 2, c.y + uy * s / 2 - th / 2, th, v.L.toUpperCase(), 1)];
  };
  const q = await ed.getPoint('데이텀 문자 상자 위치 지정', tip, mk);
  if (!q || typeof q === 'string') return;
  commit(ed, mk(q), 'DATUM');
};

// ---------------- surface texture (표면 거칠기 / 다듬질 기호) ----------------
const ROUGHNESS: Cmd = async ed => {
  const v = await remembered('rough', '표면 거칠기 기호', [
    { name: 'type', label: '기호 종류', value: '제거 가공 필요', options: ['제거 가공 필요', '가공 방법 묻지 않음', '제거 가공 불허', '다듬질 기호 (▽)'] },
    { name: 'ra', label: '거칠기 값 (예: Ra 3.2)', value: 'Ra 3.2' },
    { name: 'n', label: '▽ 개수 (다듬질 기호일 때, 1~4)', value: '3' },
    { name: 'note', label: '가공 방법 (선택, 예: 연삭)', value: '' },
  ]);
  if (!v) return;
  const th = ed.d.dimH, H = th * 1.4;
  let ents: E[];
  if (v.type.startsWith('다듬질')) {
    const n = Math.max(1, Math.min(4, parseInt(v.n) || 3)), w = H * 1.15;
    ents = [];
    for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * w; ents.push(pl([[x - w / 2, H], [x + w / 2, H], [x, 0]], true, LAY.note)); }
  } else {
    // √ symbol: short leg 60° left, long leg right
    const a = (60 * Math.PI) / 180;
    const left: [number, number] = [-H / Math.tan(a), H], right: [number, number] = [2 * H / Math.tan(a), 2 * H];
    ents = [ln(0, 0, left[0], left[1], LAY.note), ln(0, 0, right[0], right[1], LAY.note)];
    if (v.type === '제거 가공 필요') ents.push(ln(left[0], left[1], left[0] + (right[0] - left[0]) * 0.5, left[1], LAY.note));
    if (v.type === '제거 가공 불허') ents.push(ci(right[0] * 0.25, H * 0.62, H * 0.38, LAY.note));
    const bar = right[0] + th * Math.max(4, v.ra.length * 0.7);
    if (v.ra.trim() || v.note.trim()) ents.push(ln(right[0], right[1], bar, right[1], LAY.note));
    if (v.ra.trim()) ents.push(tx(right[0] + th * 0.3, right[1] - th * 1.3, th, v.ra.trim(), 0));
    if (v.note.trim()) ents.push(tx(right[0] + th * 0.3, right[1] + th * 0.4, th, v.note.trim(), 0));
  }
  await place(ed, '표면 거칠기 기호', ents, 'ROUGH');
};

// ---------------- welding symbol (용접 기호, KS B 0052 / ISO 2553 style) ----------------
const WELDS = ['필릿', 'I형 맞대기', 'V형', '베벨(레형)', 'U형', 'J형', '플러그·슬롯', '점(스폿)', '덧붙임(비드)'];
function weldGlyph(kind: string, x: number, h: number, up: boolean): E[] {
  const s = up ? 1 : -1, L = LAY.note;
  const Y = (y: number) => y * s;
  switch (kind) {
    case '필릿': return [pl([[x - h / 2, 0], [x - h / 2, Y(h)], [x + h / 2, 0]], false, L)];
    case 'I형 맞대기': return [ln(x - h * 0.2, 0, x - h * 0.2, Y(h), L), ln(x + h * 0.2, 0, x + h * 0.2, Y(h), L)];
    case 'V형': return [ln(x, 0, x - h * 0.6, Y(h), L), ln(x, 0, x + h * 0.6, Y(h), L)];
    case '베벨(레형)': return [ln(x - h * 0.3, 0, x - h * 0.3, Y(h), L), ln(x - h * 0.3, 0, x + h * 0.4, Y(h), L)];
    case 'U형': return [ln(x - h * 0.15, 0, x - h * 0.15, Y(h * 0.4), L), ln(x + h * 0.15, 0, x + h * 0.15, Y(h * 0.4), L), ar(x, Y(h * 0.75), h * 0.45, up ? 180 : 0, up ? 360 : 180, L)];
    case 'J형': return [ln(x - h * 0.3, 0, x - h * 0.3, Y(h), L), ar(x - h * 0.3 + h * 0.45, Y(h * 0.75), h * 0.45, up ? 180 : 90, up ? 270 : 180, L), ln(x - h * 0.3, Y(h * 0.3), x - h * 0.3 + h * 0.45, Y(h * 0.3), L)];
    case '플러그·슬롯': return [rc(x - h * 0.6, 0, x + h * 0.6, Y(h * 0.7), L)];
    case '점(스폿)': return [ci(x, 0, h * 0.45, L)];
    case '덧붙임(비드)': return [ar(x - h * 0.25, 0, h * 0.25, up ? 0 : 180, up ? 180 : 360, L), ar(x + h * 0.25, 0, h * 0.25, up ? 0 : 180, up ? 180 : 360, L)];
  }
  return [];
}
const WELD: Cmd = async ed => {
  const v = await remembered('weld', '용접 기호', [
    { name: 'kind', label: '용접 종류', value: '필릿', options: WELDS },
    { name: 'side', label: '용접 위치', value: '화살표 쪽', options: ['화살표 쪽', '화살표 반대쪽', '양쪽'] },
    { name: 'size', label: '크기 (각장·깊이, 예: 6)', value: '6' },
    { name: 'len', label: '길이·피치 (예: 50-150, 비우면 전체)', value: '' },
    { name: 'all', label: '전체 둘레 용접 (○)', value: '', check: true },
    { name: 'field', label: '현장 용접 (깃발)', value: '', check: true },
    { name: 'tail', label: '꼬리 (용접법·비고, 예: CO2)', value: '' },
  ]);
  if (!v) return;
  const th = ed.d.dimH, h = th * 1.6;
  const tip = await ed.getPoint('화살표 끝 (용접할 곳) 지정');
  if (!tip || typeof tip === 'string') return;
  const mk = (k: Pt): E[] => {
    const dir = k.x >= tip.x ? 1 : -1, len = Math.max(th * 12, h * 6);
    const end = { x: k.x + dir * len, y: k.y };
    const sx = k.x + dir * len * 0.45;
    const out: E[] = [ln(tip.x, tip.y, k.x, k.y, LAY.note), arrowHead(tip, k, th), ln(k.x, k.y, end.x, end.y, LAY.note)];
    const sides = v.side === '양쪽' ? [false, true] : [v.side === '화살표 반대쪽'];
    for (const up of sides) {
      for (const e of weldGlyph(v.kind, 0, h, up)) { const c = cloneEnt(e); transformEnt(c, matTranslate(sx, k.y)); out.push(c); }
      const ty = up ? k.y + h * 0.25 : k.y - h * 0.25 - th;
      if (v.size.trim()) out.push(tx(sx - h * 0.8, ty, th, v.size.trim(), 2));
      if (v.len.trim()) out.push(tx(sx + h * 0.8, ty, th, v.len.trim(), 0));
    }
    if (v.all) out.push(ci(k.x, k.y, th * 0.6, LAY.note));
    if (v.field) out.push(ln(k.x, k.y, k.x, k.y + th * 2.6, LAY.note), fl([[k.x, k.y + th * 2.6], [k.x + dir * th * 1.6, k.y + th * 2.1], [k.x, k.y + th * 1.6]]));
    if (v.tail.trim()) {
      out.push(ln(end.x, end.y, end.x + dir * th, end.y + th, LAY.note), ln(end.x, end.y, end.x + dir * th, end.y - th, LAY.note));
      out.push(tx(end.x + dir * th * 1.4, end.y - th / 2, th, v.tail.trim(), dir > 0 ? 0 : 2));
    }
    return out;
  };
  const k = await ed.getPoint('기준선 시작점 (꺾임점) 지정', tip, mk);
  if (!k || typeof k === 'string') return;
  commit(ed, mk(k), 'WELD');
};

// ---------------- balloons (부품 번호) ----------------
let balloonNo = 1;
const BALLOON: Cmd = async ed => {
  const th = ed.d.dimH, r = th * 1.8;
  for (;;) {
    const p = await ed.getPoint(`부품 위의 점 지정 (번호 ${balloonNo}, 숫자 입력 = 번호 변경, Enter = 끝)`);
    if (!p) return;
    if (typeof p === 'string') { const n = parseInt(p); if (n > 0) balloonNo = n; continue; }
    const mk = (c: Pt): E[] => {
      const a = angleOf(c, p), e = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
      return [ci(c.x, c.y, r, LAY.note), tx(c.x, c.y - th / 2, th, String(balloonNo), 1), ln(e.x, e.y, p.x, p.y, LAY.note), fl(arcPoints(p, th * 0.3, 0, TAU, 12).slice(0, -1).map(q => [q.x, q.y] as [number, number]))];
    };
    const c = await ed.getPoint('번호 원 위치 지정', p, mk);
    if (!c || typeof c === 'string') return;
    commit(ed, mk(c), 'BAL');
    balloonNo++;
  }
};

// ---------------- section mark (단면 표시 A-A) ----------------
const SECTIONMARK: Cmd = async ed => {
  const v = await remembered('sect', '단면 표시', [{ name: 'L', label: '단면 문자', value: 'A' }]);
  if (!v) return;
  const th = ed.d.dimH * 1.4;
  const a = await ed.getPoint('절단선 시작점 지정');
  if (!a || typeof a === 'string') return;
  const b = await ed.getPoint('절단선 끝점 지정', a, q => [ln(a.x, a.y, q.x, q.y, LAY.center)]);
  if (!b || typeof b === 'string') return;
  const mk = (q: Pt): E[] => {
    const ang = angleOf(a, b), ux = Math.cos(ang), uy = Math.sin(ang);
    let nx = -uy, ny = ux;
    if ((q.x - a.x) * nx + (q.y - a.y) * ny < 0) { nx = -nx; ny = -ny; }
    const seg = th * 2.5, out: E[] = [ln(a.x, a.y, b.x, b.y, LAY.center)];
    for (const [p, s] of [[a, 1], [b, -1]] as [Pt, number][]) {
      const q1 = { x: p.x + ux * seg * s, y: p.y + uy * seg * s };
      // thick end: thin filled strip
      const w = th * 0.12;
      out.push(fl([[p.x + nx * w, p.y + ny * w], [q1.x + nx * w, q1.y + ny * w], [q1.x - nx * w, q1.y - ny * w], [p.x - nx * w, p.y - ny * w]], LAY.part));
      const m = { x: p.x + ux * seg * 0.5 * s, y: p.y + uy * seg * 0.5 * s }, t = { x: m.x + nx * th * 2.2, y: m.y + ny * th * 2.2 };
      out.push(ln(m.x, m.y, t.x, t.y, LAY.note), arrowHead(t, m, th * 0.8));
      out.push(tx(t.x + nx * th * 0.6, t.y + ny * th * 0.6 - th / 2, th, v.L.toUpperCase(), 1));
    }
    return out;
  };
  const q = await ed.getPoint('보는 방향 쪽 지정', b, mk);
  if (!q || typeof q === 'string') return;
  commit(ed, mk(q), 'SEC');
  ed.log(`단면 ${v.L}-${v.L}: 단면도 아래에 "${v.L}-${v.L}" 문자를 적으세요 (TEXT).`);
};

// ---------------- drawing frame (도면 양식) and parts list ----------------
const PAPER: Record<string, [number, number]> = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
function projSymbol(x: number, y: number, s: number, third: boolean): E[] {
  // truncated cone: side view (trapezoid) + end view (two circles); third angle puts circles on the right
  const r1 = s * 0.25, r2 = s * 0.45, w = s * 0.7;
  const cx = third ? x + s * 1.4 : x, tx0 = third ? x : x + s * 0.9;
  return [pl([[tx0, y - r1], [tx0 + w, y - r2], [tx0 + w, y + r2], [tx0, y + r1]], true, LAY.part), ci(cx + r2, y, r2, LAY.part), ci(cx + r2, y, r1, LAY.part), ln(tx0 - 1, y, cx + 2 * r2 + 1, y, LAY.center)];
}
const DRAWFRAME: Cmd = async ed => {
  const today = new Date(), ds = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`;
  const v = await remembered('frame', '도면 양식 (도곽·표제란)', [
    { name: 'size', label: '용지', value: 'A3', options: Object.keys(PAPER) },
    { name: 'orient', label: '방향', value: '가로', options: ['가로', '세로'] },
    { name: 'proj', label: '투상법', value: '3각법', options: ['3각법', '1각법'] },
    { name: 'company', label: '회사명', value: '' }, { name: 'title', label: '도면명', value: (ed.fileName ?? '').replace(/\.(dwg|dxf)$/i, '') },
    { name: 'no', label: '도면 번호', value: '' }, { name: 'scale', label: '척도', value: '1:1' }, { name: 'mat', label: '재질 (선택)', value: '' },
    { name: 'drawn', label: '작성', value: '' }, { name: 'check', label: '검도', value: '' }, { name: 'appr', label: '승인', value: '' }, { name: 'date', label: '날짜', value: ds },
    { name: 'zones', label: '구역 번호 (A,B,C… / 1,2,3…) 표시', value: '1', check: true },
  ]);
  if (!v) return;
  let [W, H] = PAPER[v.size];
  if (v.orient === '세로') [W, H] = [H, W];
  const big = v.size === 'A0' || v.size === 'A1', m = big ? 20 : 10, left = m + (big ? 5 : 10);
  const ents: E[] = [rc(0, 0, W, H, LAY.thin), pl([[left, m], [W - m, m], [W - m, H - m], [left, H - m]], true, LAY.part)];
  // centring marks
  ents.push(ln(W / 2, 0, W / 2, m + 5, LAY.part), ln(W / 2, H, W / 2, H - m - 5, LAY.part), ln(0, H / 2, left + 5, H / 2, LAY.part), ln(W, H / 2, W - m - 5, H / 2, LAY.part));
  if (v.zones) {
    const nx = Math.max(4, Math.round((W - left - m) / 50)), ny = Math.max(3, Math.round((H - 2 * m) / 50));
    const zw = (W - left - m) / nx, zh = (H - 2 * m) / ny, zt = 2.5;
    for (let i = 1; i < nx; i++) { const x = left + i * zw; ents.push(ln(x, m, x, m - 4, LAY.thin), ln(x, H - m, x, H - m + 4, LAY.thin)); }
    for (let j = 1; j < ny; j++) { const y = m + j * zh; ents.push(ln(left, y, left - 4, y, LAY.thin), ln(W - m, y, W - m + 4, y, LAY.thin)); }
    for (let i = 0; i < nx; i++) { const x = left + (i + 0.5) * zw; ents.push(tx(x, m - 3.5, zt, String(i + 1), 1, LAY.thin), tx(x, H - m + 1.5, zt, String(i + 1), 1, LAY.thin)); }
    for (let j = 0; j < ny; j++) { const y = m + (j + 0.5) * zh - zt / 2, ch = String.fromCharCode(65 + (ny - 1 - j)); ents.push(tx(left - 2.2, y, zt, ch, 1, LAY.thin), tx(W - m + 2.2, y, zt, ch, 1, LAY.thin)); }
  }
  // title block 180 × 40 at lower right
  const tw = 180, x0 = W - m - tw, y0 = m, rh = 8, t = 3;
  const T = (x: number, y: number, s: string, h = t, al: 0 | 1 = 0) => tx(x, y, h, s, al, LAY.note);
  ents.push(rc(x0, y0, x0 + tw, y0 + 5 * rh, LAY.part));
  for (let i = 1; i < 5; i++) ents.push(ln(x0, y0 + i * rh, x0 + tw, y0 + i * rh, LAY.part));
  // rows (bottom → top): company | title | no/scale | proj/unit/material | drawn/check/approve/date
  ents.push(T(x0 + 3, y0 + 2.5, '회사명'), T(x0 + 30, y0 + 2.5, v.company), ln(x0 + 27, y0, x0 + 27, y0 + 2 * rh, LAY.part));
  ents.push(T(x0 + 3, y0 + rh + 2.5, '도면명'), T(x0 + 30, y0 + rh + 2.2, v.title, 3.5));
  ents.push(T(x0 + 3, y0 + 2 * rh + 2.5, '도번'), T(x0 + 30, y0 + 2 * rh + 2.5, v.no), ln(x0 + 27, y0 + 2 * rh, x0 + 27, y0 + 3 * rh, LAY.part),
    ln(x0 + 120, y0 + 2 * rh, x0 + 120, y0 + 4 * rh, LAY.part), T(x0 + 123, y0 + 2 * rh + 2.5, '척도'), T(x0 + 140, y0 + 2 * rh + 2.5, v.scale), ln(x0 + 137, y0 + 2 * rh, x0 + 137, y0 + 4 * rh, LAY.part));
  ents.push(T(x0 + 3, y0 + 3 * rh + 2.5, '투상법'), ln(x0 + 27, y0 + 3 * rh, x0 + 27, y0 + 4 * rh, LAY.part), ...projSymbol(x0 + 32, y0 + 3.5 * rh, 5.5, v.proj === '3각법'), T(x0 + 50, y0 + 3 * rh + 2.5, v.proj),
    ln(x0 + 70, y0 + 3 * rh, x0 + 70, y0 + 4 * rh, LAY.part), T(x0 + 73, y0 + 3 * rh + 2.5, '재질'), T(x0 + 88, y0 + 3 * rh + 2.5, v.mat), T(x0 + 123, y0 + 3 * rh + 2.5, '단위'), T(x0 + 140, y0 + 3 * rh + 2.5, 'mm'));
  const cols = [['작성', v.drawn], ['검도', v.check], ['승인', v.appr], ['날짜', v.date]];
  cols.forEach(([k, val], i) => { const cx = x0 + i * 45; if (i) ents.push(ln(cx, y0 + 4 * rh, cx, y0 + 5 * rh, LAY.part)); ents.push(T(cx + 2, y0 + 4 * rh + 2.5, k, 2.5), T(cx + 14, y0 + 4 * rh + 2.5, val, 2.5)); });
  const p = await ed.getPoint(`${v.size} 도면 양식 왼쪽 아래 지정 <0,0>`, undefined, q => placed(ents, q));
  if (typeof p === 'string') return;
  const at = p ?? { x: 0, y: 0 };
  commit(ed, placed(ents, at), 'FRAME');
  ed.view.zoomBox({ x1: at.x - 5, y1: at.y - 5, x2: at.x + W + 5, y2: at.y + H + 5 });
  ed.redraw();
  ed.log('도면 양식을 넣었습니다. 표제란 글자는 더블클릭으로 고칩니다. 부품란은 PARTSLIST.');
};

const PARTSLIST: Cmd = async ed => {
  const v = await remembered('plist', '부품란', [{ name: 'n', label: '행 수', value: '5' }, { name: 'w', label: '전체 폭 (표제란과 같게 180)', value: '180' }], '표제란 바로 위에 붙여 쓰는 부품란입니다. 머리글이 맨 아래, 품번 1이 그 위입니다.');
  if (!v) return;
  const n = Math.max(1, Math.min(60, parseInt(v.n) || 5)), W = parseFloat(v.w) || 180, rh = 8, t = 3;
  const cw = [0.09, 0.33, 0.22, 0.1, 0.26].map(f => f * W), heads = ['품번', '품명', '재질', '수량', '비고'];
  const ents: E[] = [rc(-W, 0, 0, (n + 1) * rh, LAY.part)];
  for (let i = 1; i <= n; i++) ents.push(ln(-W, i * rh, 0, i * rh, LAY.part));
  let x = -W;
  cw.forEach((w, i) => { if (i) ents.push(ln(x, 0, x, (n + 1) * rh, LAY.part)); ents.push(tx(x + w / 2, 2.5, t, heads[i], 1)); x += w; });
  for (let i = 1; i <= n; i++) ents.push(tx(-W + cw[0] / 2, i * rh + 2.5, t, String(i), 1));
  const at = await ed.getPoint('부품란 오른쪽 아래 지정 (표제란의 오른쪽 위 모서리)', undefined, q => placed(ents, q));
  if (!at || typeof at === 'string') return;
  commit(ed, placed(ents, at), 'PLIST');
  ed.log('부품란: 칸 안에 TEXT로 적거나, 표 전체를 TABLE로 다시 만들 수 있습니다.');
};

export function registerMechanicalCommands() {
  const defs: [string, string, Cmd, string[]][] = [
    ['MBOLT', '육각 볼트', BOLT, ['BOLT']],
    ['MSCREW', '렌치볼트', SCREW, ['SHCS']],
    ['MNUT', '육각 너트', NUT, ['NUT']],
    ['MWASHER', '평와셔', WASHERCMD, ['WASHER']],
    ['MBEARING', '베어링', BEARING, ['BEARING', 'BRG']],
    ['MHOLE', '구멍(탭·보어)', HOLE, ['HOLE']],
    ['CENTERMARK', '중심 표시', CENTERMARK, ['CM', 'DIMCENTER', 'DCE']],
    ['CENTERLINE', '중심선', CENTERLINE, ['CL']],
    ['TOLERANCE', '기하공차', TOLERANCE, ['TOL']],
    ['DATUM', '데이텀', DATUM, []],
    ['ROUGHNESS', '표면 거칠기', ROUGHNESS, ['ROUGH', 'SURF']],
    ['WELD', '용접 기호', WELD, []],
    ['BALLOON', '부품 번호', BALLOON, ['BAL']],
    ['SECTIONMARK', '단면 표시', SECTIONMARK, ['SECT']],
    ['DRAWFRAME', '도면 양식', DRAWFRAME, ['DF', 'FRAME']],
    ['PARTSLIST', '부품란', PARTSLIST, ['PL2', 'PARTS']],
  ];
  for (const [name, ko, fn, aliases] of defs) registerCommand({ name, ko, fn, aliases });
}
