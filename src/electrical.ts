// Electrical drafting: symbol library, tags, wires, wire numbers, ladder, BOM / PLC I/O lists, title block.
import type { Drawing, Entity, Pt, Block, AttDef, InsertEnt, TextEnt, LineEnt } from './model';
import { BYLAYER, BYBLOCK } from './model';
import { dist, segDist, insertMatrix, apply, arcPoints, TAU } from './geom';

// ---------------- symbol definitions ----------------
export interface SymbolDef {
  kind: string;          // block name suffix (EZ_<kind>)
  ko: string;            // display name
  /** Built-in groups: 전원·보호, 제어, 출력·부하, PLC, 계측·부품, 기타, 기계 …; user symbols may use any name. */
  group: string;
  prefix: string;        // default tag prefix
  /** Contacts take the tag of an existing coil. */
  contactOf?: boolean;
  ents: Entity[];
  conns: Pt[];
  attdefs?: AttDef[];
  /** Set for symbols from the user library: 'new' = added by the user, 'mod' = built-in with a changed shape. */
  custom?: 'new' | 'mod';
}

const L = (x1: number, y1: number, x2: number, y2: number): Entity => ({ id: 0, type: 'line', layer: '0', color: BYBLOCK, p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 } });
const C = (x: number, y: number, r: number): Entity => ({ id: 0, type: 'circle', layer: '0', color: BYBLOCK, c: { x, y }, r });
const T = (x: number, y: number, h: number, text: string, align: 0 | 1 | 2 = 1): Entity => ({ id: 0, type: 'text', layer: '0', color: BYBLOCK, p: { x, y }, h, rot: 0, text, align });
const R = (x1: number, y1: number, x2: number, y2: number): Entity => ({ id: 0, type: 'poly', layer: '0', color: BYBLOCK, pts: [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }], bulges: [0, 0, 0, 0], closed: true });
const A = (x: number, y: number, r: number, a1: number, a2: number): Entity => ({ id: 0, type: 'arc', layer: '0', color: BYBLOCK, c: { x, y }, r, a1: (a1 * Math.PI) / 180, a2: (a2 * Math.PI) / 180 });
const P = (pts: [number, number][], closed = false): Entity => ({ id: 0, type: 'poly', layer: '0', color: BYBLOCK, pts: pts.map(([x, y]) => ({ x, y })), bulges: pts.map(() => 0), closed });
const DOT = (x: number, y: number, r: number): Entity => ({ id: 0, type: 'fill', layer: '0', color: BYBLOCK, loops: [arcPoints({ x, y }, r, 0, TAU, 16).slice(0, -1)] });

const tagAtt = (x = 3.5, y = -3.2): AttDef => ({ tag: 'TAG', prompt: '태그', p: { x, y }, h: 2.5, align: 0, def: '' });
const specAtt = (x = 3.5, y = -6.8): AttDef => ({ tag: 'SPEC', prompt: '사양', p: { x, y }, h: 2, align: 0, def: '' });
const hidden = (tag: string, prompt: string): AttDef => ({ tag, prompt, p: { x: 0, y: 0 }, h: 2, align: 0, def: '', hidden: true });

// Vertical symbols: top connection (0,0), bottom (0,-10). Units mm, 10 mm pitch.
const V = [{ x: 0, y: 0 }, { x: 0, y: -10 }];
const noContact = [L(0, 0, 0, -3.5), L(0, -6.5, 0, -10), L(0, -6.5, -2.2, -3.2)];
const ncContact = [L(0, 0, 0, -3.5), L(0, -6.5, 0, -10), L(0, -6.5, 2.2, -3.0), L(0, -3.5, 2.6, -3.5)];

export const SYMBOLS: SymbolDef[] = [
  // 전원·보호
  { kind: 'MCCB', ko: '배선용 차단기', group: '전원·보호', prefix: 'MCCB', ents: [L(0, 0, 0, -3.5), L(0, -6.5, 0, -10), L(0, -6.5, -2.2, -3.2), L(-1, -2.5, 1, -4.5), L(-1, -4.5, 1, -2.5)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'ELB', ko: '누전 차단기', group: '전원·보호', prefix: 'ELB', ents: [L(0, 0, 0, -3.5), L(0, -6.5, 0, -10), L(0, -6.5, -2.2, -3.2), L(-1, -2.5, 1, -4.5), L(-1, -4.5, 1, -2.5), C(-3.6, -5, 1.2)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'FUSE', ko: '퓨즈', group: '전원·보호', prefix: 'F', ents: [L(0, 0, 0, -10), R(-1.2, -2.5, 1.2, -7.5)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'THR', ko: '열동계전기(히터)', group: '전원·보호', prefix: 'THR', ents: [L(0, 0, 0, -2.5), L(0, -7.5, 0, -10), R(-2, -2.5, 2, -7.5), { id: 0, type: 'poly', layer: '0', color: BYBLOCK, pts: [{ x: 0, y: -2.5 }, { x: 0, y: -4 }, { x: 1, y: -4 }, { x: 1, y: -6 }, { x: 0, y: -6 }, { x: 0, y: -7.5 }], bulges: [0, 0, 0, 0, 0, 0], closed: false }], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'TR', ko: '변압기', group: '전원·보호', prefix: 'TR', ents: [L(0, 0, 0, -2), C(0, -4, 2), C(0, -7, 2), L(0, -9, 0, -11)], conns: [{ x: 0, y: 0 }, { x: 0, y: -11 }], attdefs: [tagAtt(), specAtt(3.5, -7.5), hidden('DESC', '설명')] },
  { kind: 'MCCB3', ko: '3극 차단기', group: '전원·보호', prefix: 'MCCB', ents: [...[-4, 0, 4].flatMap(x => [L(x, 0, x, -3.5), L(x, -6.5, x, -10), L(x, -6.5, x - 2.2, -3.2), L(x - 1, -2.5, x + 1, -4.5), L(x - 1, -4.5, x + 1, -2.5)]), L(-5.1, -4.85, 2.9, -4.85)], conns: [{ x: -4, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: -4, y: -10 }, { x: 0, y: -10 }, { x: 4, y: -10 }], attdefs: [tagAtt(6, -3.2), specAtt(6, -6.8), hidden('DESC', '설명')] },
  { kind: 'MC3', ko: '3극 주접점(MC)', group: '전원·보호', prefix: 'MC', contactOf: true, ents: [...[-4, 0, 4].flatMap(x => [L(x, 0, x, -3.5), L(x, -6.5, x, -10), L(x, -6.5, x - 2.2, -3.2), A(x, -3.5, 0.6, 0, 180)]), L(-5.1, -4.85, 2.9, -4.85)], conns: [{ x: -4, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: -4, y: -10 }, { x: 0, y: -10 }, { x: 4, y: -10 }], attdefs: [tagAtt(6, -3.2)] },
  { kind: 'THR3', ko: '3극 열동계전기', group: '전원·보호', prefix: 'THR', ents: [...[-4, 0, 4].flatMap(x => [L(x, 0, x, -3), L(x, -7, x, -10), P([[x, -3], [x, -4], [x + 1, -4], [x + 1, -6], [x, -6], [x, -7]])]), R(-5.5, -3, 5.5, -7)], conns: [{ x: -4, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: -4, y: -10 }, { x: 0, y: -10 }, { x: 4, y: -10 }], attdefs: [tagAtt(7, -3.2), specAtt(7, -6.8), hidden('DESC', '설명')] },
  { kind: 'DS', ko: '단로기·개폐기', group: '전원·보호', prefix: 'DS', ents: [L(0, 0, 0, -3.5), L(0, -6.5, 0, -10), L(0, -6.5, -2.4, -3), L(-1.2, -3.5, 1.2, -3.5), C(0, -6.5, 0.45)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'CT', ko: '변류기(CT)', group: '전원·보호', prefix: 'CT', ents: [L(0, 0, 0, -10), C(0, -5, 2), L(2, -5, 4, -5), L(4, -5, 4, -3.5), L(4, -5, 4, -6.5)], conns: V, attdefs: [tagAtt(5, -3.2), specAtt(5, -6.8), hidden('DESC', '설명')] },
  { kind: 'SPD', ko: '서지 보호기', group: '전원·보호', prefix: 'SPD', ents: [L(0, 0, 0, -2.5), R(-2, -2.5, 2, -7.5), P([[-0.8, -3.6], [0.8, -5], [-0.8, -5], [0.8, -6.4]]), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'GND', ko: '접지', group: '전원·보호', prefix: 'E', ents: [L(0, 0, 0, -3), L(-2.5, -3, 2.5, -3), L(-1.6, -4, 1.6, -4), L(-0.7, -5, 0.7, -5)], conns: [{ x: 0, y: 0 }], attdefs: [hidden('TAG', '태그')] },
  // 제어
  { kind: 'NO', ko: 'a접점', group: '제어', prefix: 'CR', contactOf: true, ents: noContact, conns: V, attdefs: [tagAtt()] },
  { kind: 'NC', ko: 'b접점', group: '제어', prefix: 'CR', contactOf: true, ents: ncContact, conns: V, attdefs: [tagAtt()] },
  { kind: 'THR_NC', ko: '열동 b접점', group: '제어', prefix: 'THR', contactOf: true, ents: [...ncContact, R(-3.6, -4.2, -2.2, -5.8)], conns: V, attdefs: [tagAtt()] },
  { kind: 'PB_NO', ko: '푸시버튼 a', group: '제어', prefix: 'PB', ents: [...noContact, L(-1.1, -4.85, -4, -4.85), L(-4, -3.6, -4, -6.1)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'PB_NC', ko: '푸시버튼 b', group: '제어', prefix: 'PB', ents: [...ncContact, L(1.1, -4.75, -2.5, -4.75), L(-2.5, -3.5, -2.5, -6)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'SS', ko: '셀렉터 스위치', group: '제어', prefix: 'SS', ents: [...noContact, L(-1.1, -4.85, -4, -4.85), L(-4, -4.85, -5, -3.6), L(-4, -4.85, -5, -6.1)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'TIMER_NO', ko: '타이머 a접점', group: '제어', prefix: 'T', contactOf: true, ents: [...noContact, { id: 0, type: 'arc', layer: '0', color: BYBLOCK, c: { x: -3.5, y: -4.85 }, r: 1.3, a1: -Math.PI / 2, a2: Math.PI / 2 }], conns: V, attdefs: [tagAtt()] },
  { kind: 'TIMER_NC', ko: '타이머 b접점', group: '제어', prefix: 'T', contactOf: true, ents: [...ncContact, A(-2.4, -4.75, 1.3, 90, 270)], conns: V, attdefs: [tagAtt()] },
  { kind: 'EMG', ko: '비상정지 버튼', group: '제어', prefix: 'EMG', ents: [...ncContact, L(1.1, -4.75, -2.5, -4.75), A(-3.6, -4.75, 1.4, 90, 270), L(-3.6, -3.35, -3.6, -6.15)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'PS', ko: '압력 스위치', group: '제어', prefix: 'PS', ents: [...noContact, L(-1.1, -4.85, -3, -4.85), A(-4, -4.85, 1, 90, 270), L(-4, -3.85, -4, -5.85)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'TS', ko: '온도 스위치', group: '제어', prefix: 'TS', ents: [...noContact, L(-1.1, -4.85, -2.6, -4.85), R(-5.4, -3.6, -2.6, -6.1), T(-4, -5.5, 1.6, 't°')], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'FLS', ko: '플로트 스위치', group: '제어', prefix: 'FLS', ents: [...noContact, L(-1.1, -4.85, -3.2, -4.85), C(-4.2, -4.85, 1)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'PROX', ko: '근접 센서', group: '제어', prefix: 'PX', ents: [L(0, 0, 0, -2.5), R(-2.5, -2.5, 2.5, -7.5), P([[0, -3.3], [1.7, -5], [0, -6.7], [-1.7, -5]], true), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'PHOTO', ko: '광전 센서', group: '제어', prefix: 'PH', ents: [L(0, 0, 0, -2.5), R(-2.5, -2.5, 2.5, -7.5), L(-1.6, -3.4, 0.2, -5.2), L(-0.6, -3.4, 1.2, -5.2), L(0.2, -5.2, -0.6, -5.0), L(1.2, -5.2, 0.4, -5.0), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'FOOT', ko: '풋 스위치', group: '제어', prefix: 'FS', ents: [...noContact, L(-1.1, -4.85, -3, -4.85), P([[-3, -3.6], [-5, -4.6], [-3, -6.1]], true)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'LS', ko: '리밋 스위치', group: '제어', prefix: 'LS', ents: [...noContact, L(-1.1, -4.85, -3, -4.85), { id: 0, type: 'poly', layer: '0', color: BYBLOCK, pts: [{ x: -3, y: -4.85 }, { x: -4, y: -3.85 }, { x: -5, y: -4.85 }, { x: -4, y: -5.85 }], bulges: [0, 0, 0, 0], closed: true }], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  // 출력·부하
  { kind: 'COIL', ko: '릴레이 코일', group: '출력·부하', prefix: 'CR', ents: [L(0, 0, 0, -2.5), C(0, -5, 2.5), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'MC', ko: '전자접촉기 코일', group: '출력·부하', prefix: 'MC', ents: [L(0, 0, 0, -2.5), C(0, -5, 2.5), T(0, -5.9, 1.8, 'MC'), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'TIMER', ko: '타이머 코일', group: '출력·부하', prefix: 'T', ents: [L(0, 0, 0, -2.5), C(0, -5, 2.5), T(0, -5.9, 2, 'T'), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'LAMP', ko: '표시등', group: '출력·부하', prefix: 'PL', ents: [L(0, 0, 0, -2.5), C(0, -5, 2.5), L(-1.77, -3.23, 1.77, -6.77), L(-1.77, -6.77, 1.77, -3.23), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), { tag: 'COLOR', prompt: '색상', p: { x: 3.5, y: -6.8 }, h: 2, align: 0, def: 'RL' }, hidden('DESC', '설명')] },
  { kind: 'BUZZER', ko: '부저', group: '출력·부하', prefix: 'BZ', ents: [L(0, 0, 0, -3), { id: 0, type: 'arc', layer: '0', color: BYBLOCK, c: { x: 0, y: -6 }, r: 3, a1: 0, a2: Math.PI }, L(-3, -6, 3, -6), L(0, -6, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'MOTOR', ko: '전동기', group: '출력·부하', prefix: 'M', ents: [L(0, 0, 0, -5), C(0, -10, 5), T(0, -10.7, 3.5, 'M'), T(0, -13.6, 1.8, '3~')], conns: [{ x: 0, y: 0 }], attdefs: [tagAtt(6, -8.5), specAtt(6, -12), hidden('DESC', '설명')] },
  { kind: 'HEATER', ko: '히터', group: '출력·부하', prefix: 'H', ents: [L(0, 0, 0, -2), R(-1.5, -2, 1.5, -8), L(-1.5, -3.5, 1.5, -3.5), L(-1.5, -5, 1.5, -5), L(-1.5, -6.5, 1.5, -6.5), L(0, -8, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'SOL', ko: '솔레노이드 밸브', group: '출력·부하', prefix: 'SOL', ents: [L(0, 0, 0, -2.5), R(-2.5, -2.5, 2.5, -7.5), L(-2.5, -7.5, 2.5, -2.5), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'SSR', ko: 'SSR', group: '출력·부하', prefix: 'SSR', ents: [L(0, 0, 0, -2), R(-3.5, -2, 3.5, -8), T(0, -5.7, 1.8, 'SSR'), L(0, -8, 0, -10)], conns: V, attdefs: [tagAtt(4.5, -3.2), specAtt(4.5, -6.8), hidden('DESC', '설명')] },
  { kind: 'INV', ko: '인버터', group: '출력·부하', prefix: 'INV', ents: [L(0, 0, 0, -1.5), R(-4, -1.5, 4, -8.5), L(-4, -8.5, 4, -1.5), T(-1.8, -4.3, 1.6, '~'), T(2, -8, 1.6, '~'), L(0, -8.5, 0, -10)], conns: V, attdefs: [tagAtt(5, -3.2), specAtt(5, -6.8), hidden('DESC', '설명')] },
  { kind: 'FAN', ko: '팬', group: '출력·부하', prefix: 'FAN', ents: [L(0, 0, 0, -2), C(0, -5, 3), A(-1.2, -4.2, 1.2, 0, 180), A(1.2, -5.8, 1.2, 180, 360), L(0, -8, 0, -10)], conns: V, attdefs: [tagAtt(4, -3.2), specAtt(4, -6.8), hidden('DESC', '설명')] },
  { kind: 'BRAKE', ko: '브레이크 코일', group: '출력·부하', prefix: 'MB', ents: [L(0, 0, 0, -2.5), R(-3, -2.5, 3, -7.5), L(-3, -5, 3, -5), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(4, -3.2), specAtt(4, -6.8), hidden('DESC', '설명')] },
  { kind: 'HORN', ko: '경광등·사이렌', group: '출력·부하', prefix: 'HN', ents: [L(0, 0, 0, -2.5), C(0, -5, 2.5), L(-1.77, -3.23, 1.77, -6.77), L(-1.77, -6.77, 1.77, -3.23), L(-3.6, -2.2, -4.6, -1.4), L(3.6, -2.2, 4.6, -1.4), L(0, -1.6, 0, -0.9), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  // PLC
  { kind: 'PLC_IN', ko: 'PLC 입력', group: 'PLC', prefix: 'X', ents: [L(0, 0, 0, -2), R(-4, -2, 4, -8), T(0, -5.8, 2, 'IN'), L(0, -8, 0, -10)], conns: V, attdefs: [{ tag: 'ADDR', prompt: '주소', p: { x: 5, y: -4 }, h: 2.5, align: 0, def: 'P00' }, { tag: 'DESC', prompt: '설명', p: { x: 5, y: -7.2 }, h: 2, align: 0, def: '' }, hidden('TAG', '태그')] },
  { kind: 'PLC_OUT', ko: 'PLC 출력', group: 'PLC', prefix: 'Y', ents: [L(0, 0, 0, -2), R(-4, -2, 4, -8), T(0, -5.8, 2, 'OUT'), L(0, -8, 0, -10)], conns: V, attdefs: [{ tag: 'ADDR', prompt: '주소', p: { x: 5, y: -4 }, h: 2.5, align: 0, def: 'P40' }, { tag: 'DESC', prompt: '설명', p: { x: 5, y: -7.2 }, h: 2, align: 0, def: '' }, hidden('TAG', '태그')] },
  { kind: 'PLC_AI', ko: 'PLC 아날로그 입력', group: 'PLC', prefix: 'AI', ents: [L(0, 0, 0, -2), R(-4, -2, 4, -8), T(0, -5.8, 2, 'AI'), L(0, -8, 0, -10)], conns: V, attdefs: [{ tag: 'ADDR', prompt: '주소', p: { x: 5, y: -4 }, h: 2.5, align: 0, def: 'AI0' }, { tag: 'DESC', prompt: '설명', p: { x: 5, y: -7.2 }, h: 2, align: 0, def: '' }, hidden('TAG', '태그')] },
  { kind: 'PLC_AO', ko: 'PLC 아날로그 출력', group: 'PLC', prefix: 'AO', ents: [L(0, 0, 0, -2), R(-4, -2, 4, -8), T(0, -5.8, 2, 'AO'), L(0, -8, 0, -10)], conns: V, attdefs: [{ tag: 'ADDR', prompt: '주소', p: { x: 5, y: -4 }, h: 2.5, align: 0, def: 'AO0' }, { tag: 'DESC', prompt: '설명', p: { x: 5, y: -7.2 }, h: 2, align: 0, def: '' }, hidden('TAG', '태그')] },
  // 계측·부품
  { kind: 'AM', ko: '전류계', group: '계측·부품', prefix: 'AM', ents: [L(0, 0, 0, -2), C(0, -5, 3), T(0, -6, 2.6, 'A'), L(0, -8, 0, -10)], conns: V, attdefs: [tagAtt(4, -3.2), specAtt(4, -6.8), hidden('DESC', '설명')] },
  { kind: 'VM', ko: '전압계', group: '계측·부품', prefix: 'VM', ents: [L(0, 0, 0, -2), C(0, -5, 3), T(0, -6, 2.6, 'V'), L(0, -8, 0, -10)], conns: V, attdefs: [tagAtt(4, -3.2), specAtt(4, -6.8), hidden('DESC', '설명')] },
  { kind: 'WHM', ko: '전력량계', group: '계측·부품', prefix: 'WHM', ents: [L(0, 0, 0, -2), C(0, -5, 3), T(0, -5.8, 1.8, 'Wh'), L(0, -8, 0, -10)], conns: V, attdefs: [tagAtt(4, -3.2), specAtt(4, -6.8), hidden('DESC', '설명')] },
  { kind: 'TC', ko: '온도 조절기', group: '계측·부품', prefix: 'TC', ents: [L(0, 0, 0, -2), R(-3.5, -2, 3.5, -8), T(0, -5.7, 1.8, 'TIC'), L(0, -8, 0, -10)], conns: V, attdefs: [tagAtt(4.5, -3.2), specAtt(4.5, -6.8), hidden('DESC', '설명')] },
  { kind: 'TCPL', ko: '열전대(TC)', group: '계측·부품', prefix: 'TE', ents: [L(-1, 0, -1, -6), L(1, 0, 1, -6), L(-1, -6, 0, -8), L(1, -6, 0, -8), DOT(0, -8, 0.5)], conns: [{ x: -1, y: 0 }, { x: 1, y: 0 }], attdefs: [tagAtt(2.5, -3.2), specAtt(2.5, -6.8), hidden('DESC', '설명')] },
  { kind: 'RES', ko: '저항', group: '계측·부품', prefix: 'R', ents: [L(0, 0, 0, -2.5), R(-1, -2.5, 1, -7.5), L(0, -7.5, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'CAP', ko: '콘덴서', group: '계측·부품', prefix: 'C', ents: [L(0, 0, 0, -4.4), L(-2.5, -4.4, 2.5, -4.4), L(-2.5, -5.6, 2.5, -5.6), L(0, -5.6, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'DIODE', ko: '다이오드', group: '계측·부품', prefix: 'D', ents: [L(0, 0, 0, -3.5), P([[-1.8, -3.5], [1.8, -3.5], [0, -6.3]], true), L(-1.8, -6.3, 1.8, -6.3), L(0, -6.3, 0, -10)], conns: V, attdefs: [tagAtt(), specAtt(), hidden('DESC', '설명')] },
  { kind: 'LED', ko: 'LED', group: '계측·부품', prefix: 'LED', ents: [L(0, 0, 0, -3.5), P([[-1.8, -3.5], [1.8, -3.5], [0, -6.3]], true), L(-1.8, -6.3, 1.8, -6.3), L(0, -6.3, 0, -10), L(2.2, -4, 3.6, -2.6), L(2.6, -5.2, 4, -3.8)], conns: V, attdefs: [tagAtt(4.5, -3.2), specAtt(4.5, -6.8), hidden('DESC', '설명')] },
  { kind: 'BATT', ko: '배터리', group: '계측·부품', prefix: 'BT', ents: [L(0, 0, 0, -4.2), L(-3, -4.2, 3, -4.2), L(-1.5, -5.2, 1.5, -5.2), L(-3, -6.2, 3, -6.2), L(-1.5, -7.2, 1.5, -7.2), L(0, -7.2, 0, -10)], conns: V, attdefs: [tagAtt(4, -3.2), specAtt(4, -6.8), hidden('DESC', '설명')] },
  { kind: 'PSU', ko: '전원 공급기(SMPS)', group: '계측·부품', prefix: 'PSU', ents: [L(0, 0, 0, -1.5), R(-4, -1.5, 4, -8.5), T(0, -4.4, 1.6, 'AC'), T(0, -7.6, 1.6, 'DC'), L(-3, -5.2, 3, -5.2), L(0, -8.5, 0, -10)], conns: V, attdefs: [tagAtt(5, -3.2), specAtt(5, -6.8), hidden('DESC', '설명')] },
  // 기타
  { kind: 'CONN', ko: '커넥터', group: '기타', prefix: 'CN', ents: [L(0, 0, 0, -4), P([[-1.5, -3], [0, -4.5], [1.5, -3]]), P([[-1.5, -5.5], [0, -7], [1.5, -5.5]]), L(0, -5.5, 0, -10)], conns: V, attdefs: [tagAtt()] },
  { kind: 'PE', ko: '보호 접지(PE)', group: '기타', prefix: 'PE', ents: [L(0, 0, 0, -3), L(-2.5, -3, 2.5, -3), L(-1.6, -4, 1.6, -4), L(-0.7, -5, 0.7, -5), C(0, -3.6, 3.4)], conns: [{ x: 0, y: 0 }], attdefs: [hidden('TAG', '태그')] },
  { kind: 'OFFPAGE', ko: '연결 표시(다른 도면)', group: '기타', prefix: 'REF', ents: [P([[-3, 0], [3, 0], [5, -2], [3, -4], [-3, -4]], true)], conns: [{ x: -3, y: -2 }], attdefs: [{ tag: 'TAG', prompt: '연결 이름/도면', p: { x: 0, y: -2.9 }, h: 2, align: 1, def: '' }] },
  // 기타
  { kind: 'TERM', ko: '단자', group: '기타', prefix: 'TB', ents: [C(0, -1, 1), L(0, 0, 0, 0)], conns: [{ x: 0, y: 0 }, { x: 0, y: -2 }], attdefs: [{ tag: 'TAG', prompt: '단자번호', p: { x: 1.8, y: -1.8 }, h: 2, align: 0, def: '' }] },
  // 기계 기호 (static blocks; shapes can be changed with SYMEDIT)
  { kind: 'M_RA', ko: '표면 거칠기(기본)', group: '기계 기호', prefix: '', ents: [P([[-2.02, 3.5], [0, 0], [4.04, 7], [9, 7]])], conns: [{ x: 0, y: 0 }], attdefs: [{ tag: 'RA', prompt: '거칠기 값', p: { x: 4.6, y: 7.6 }, h: 2.5, align: 0, def: 'Ra 3.2' }] },
  { kind: 'M_RA_RM', ko: '제거 가공 필요', group: '기계 기호', prefix: '', ents: [P([[-2.02, 3.5], [0, 0], [4.04, 7], [9, 7]]), L(-2.02, 3.5, 2.02, 3.5)], conns: [{ x: 0, y: 0 }], attdefs: [{ tag: 'RA', prompt: '거칠기 값', p: { x: 4.6, y: 7.6 }, h: 2.5, align: 0, def: 'Ra 1.6' }] },
  { kind: 'M_RA_NO', ko: '제거 가공 금지', group: '기계 기호', prefix: '', ents: [P([[-2.02, 3.5], [0, 0], [4.04, 7], [9, 7]]), C(0, 2.3, 1.15)], conns: [{ x: 0, y: 0 }], attdefs: [{ tag: 'RA', prompt: '거칠기 값', p: { x: 4.6, y: 7.6 }, h: 2.5, align: 0, def: '' }] },
  { kind: 'M_DATUM', ko: '데이텀 삼각형', group: '기계 기호', prefix: '', ents: [{ id: 0, type: 'fill', layer: '0', color: BYBLOCK, loops: [[{ x: -1.8, y: 0 }, { x: 1.8, y: 0 }, { x: 0, y: 3 }]] }, L(0, 3, 0, 7), R(-2.75, 7, 2.75, 12.5)], conns: [{ x: 0, y: 0 }], attdefs: [{ tag: 'DATUM', prompt: '데이텀 문자', p: { x: 0, y: 8.5 }, h: 3, align: 1, def: 'A' }] },
  { kind: 'M_CENTER', ko: '중심 표시', group: '기계 기호', prefix: '', ents: [L(-5, 0, -1, 0), L(-0.5, 0, 0.5, 0), L(1, 0, 5, 0), L(0, -5, 0, -1), L(0, -0.5, 0, 0.5), L(0, 1, 0, 5)], conns: [{ x: 0, y: 0 }] },
  { kind: 'M_PROJ3', ko: '3각법 기호', group: '기계 기호', prefix: '', ents: [P([[-10, -2.5], [-10, 2.5], [-3, 4.5], [-3, -4.5]], true), C(6, 0, 4.5), C(6, 0, 2.5), L(-11.5, 0, 11.5, 0)], conns: [{ x: 0, y: 0 }] },
  { kind: 'M_PROJ1', ko: '1각법 기호', group: '기계 기호', prefix: '', ents: [P([[3, -2.5], [3, 2.5], [10, 4.5], [10, -4.5]], true), C(-6, 0, 4.5), C(-6, 0, 2.5), L(-11.5, 0, 11.5, 0)], conns: [{ x: 0, y: 0 }] },
  { kind: 'M_WELD', ko: '필릿 용접', group: '기계 기호', prefix: '', ents: [L(0, 0, 6, 6), { id: 0, type: 'fill', layer: '0', color: BYBLOCK, loops: [[{ x: 0, y: 0 }, { x: 0.35, y: 1.77 }, { x: 1.77, y: 0.35 }]] }, L(6, 6, 22, 6), P([[11, 6], [11, 9], [14, 6]])], conns: [{ x: 0, y: 0 }], attdefs: [{ tag: 'SIZE', prompt: '용접 크기', p: { x: 10.4, y: 6.8 }, h: 2.5, align: 2, def: '6' }] },
  { kind: 'M_BALLOON', ko: '부품 번호(풍선)', group: '기계 기호', prefix: '', ents: [C(0, 0, 5)], conns: [{ x: 0, y: 0 }], attdefs: [{ tag: 'NO', prompt: '부품 번호', p: { x: 0, y: -1.75 }, h: 3.5, align: 1, def: '1' }] },
  { kind: 'M_SECT', ko: '단면 화살표', group: '기계 기호', prefix: '', ents: [L(0, 0, 0, -6), L(0, 0, 6, 0), { id: 0, type: 'fill', layer: '0', color: BYBLOCK, loops: [[{ x: 6, y: 0 }, { x: 3.5, y: 0.9 }, { x: 3.5, y: -0.9 }]] }], conns: [{ x: 0, y: 0 }], attdefs: [{ tag: 'NAME', prompt: '단면 이름', p: { x: 3, y: 1.5 }, h: 3.5, align: 1, def: 'A' }] },
  { kind: 'M_FLOW', ko: '흐름 방향', group: '기계 기호', prefix: '', ents: [L(-8, 0, 4, 0), { id: 0, type: 'fill', layer: '0', color: BYBLOCK, loops: [[{ x: 8, y: 0 }, { x: 3, y: 1.8 }, { x: 3, y: -1.8 }]] }], conns: [{ x: -8, y: 0 }] },
  { kind: 'M_ROT', ko: '회전 방향', group: '기계 기호', prefix: '', ents: [A(0, 0, 6, 20, 300), { id: 0, type: 'fill', layer: '0', color: BYBLOCK, loops: [[{ x: 5.64, y: 2.05 }, { x: 3.2, y: 4.2 }, { x: 6.9, y: 4.6 }]] }], conns: [{ x: 0, y: 0 }] },
  { kind: 'DOT', ko: '접속점', group: '기타', prefix: '', ents: [DOT(0, 0, 0.6)], conns: [{ x: 0, y: 0 }] },
];

export const symbolByKind = (k: string) => SYMBOLS.find(s => s.kind === k);
export const isSymbolBlock = (name: string) => name.startsWith('EZ_');
export const symbolOfInsert = (e: InsertEnt) => (isSymbolBlock(e.name) ? symbolByKind(e.name.slice(3)) : undefined);

/** Make sure the block for a symbol exists in the drawing. */
export function ensureSymbolBlock(d: Drawing, s: SymbolDef): Block {
  const name = 'EZ_' + s.kind;
  let b = d.blocks.get(name);
  if (!b) {
    b = { name, base: { x: 0, y: 0 }, ents: s.ents.map(e => ({ ...JSON.parse(JSON.stringify(e)), id: d.newId() })), attdefs: s.attdefs ? JSON.parse(JSON.stringify(s.attdefs)) : [], conns: s.conns };
    d.blocks.set(name, b);
  }
  return b;
}

/** Next free tag for a prefix, e.g. MC1, MC2 ... */
export function nextTag(d: Drawing, prefix: string): string {
  let max = 0;
  const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$');
  for (const e of d.ents) {
    if (e.type !== 'insert' || !e.attrs?.TAG) continue;
    const m = e.attrs.TAG.match(re);
    if (m) max = Math.max(max, parseInt(m[1]));
  }
  return prefix + (max + 1);
}

/** Tags of coils (to offer for contacts). */
export function coilTags(d: Drawing): string[] {
  const out: string[] = [];
  for (const e of d.ents) if (e.type === 'insert' && e.attrs?.TAG && /^EZ_(COIL|MC|TIMER|THR)$/.test(e.name)) out.push(e.attrs.TAG);
  return [...new Set(out)];
}

/** Visible attribute texts of an insert in world coordinates (kept horizontal for readability). */
export function insertAttrTexts(d: Drawing, e: InsertEnt): { tag: string; p: Pt; h: number; text: string; align: 0 | 1 | 2; rot?: number; style?: string }[] {
  const b = d.blocks.get(e.name);
  if (b && e.atts?.length && e.attrs) {
    // attributes read from a DWG/DXF file: each value where it was placed, following the insert
    const m = insertMatrix(e, b.base);
    const s = Math.sqrt(Math.abs(e.sx * e.sy));
    const out: { tag: string; p: Pt; h: number; text: string; align: 0 | 1 | 2; rot?: number; style?: string }[] = [];
    for (const a of e.atts) {
      const v = e.attrs[a.tag];
      if (a.hidden || !v) continue;
      out.push({ tag: a.tag, p: apply(m, a.p), h: a.h * s, text: v, align: a.align, rot: a.rot + e.rot, style: a.style });
    }
    return out;
  }
  if (!b?.attdefs || !e.attrs) return [];
  const m = insertMatrix(e, b.base);
  const s = Math.sqrt(Math.abs(e.sx * e.sy));
  const r = ((e.rot % TAU) + TAU) % TAU;
  const sideways = Math.abs(Math.sin(r)) > 0.7; // symbol drawn horizontally (rotated 90 / 270)
  const centre = apply(m, { x: b.base.x, y: b.base.y - 5 });
  const out: { tag: string; p: Pt; h: number; text: string; align: 0 | 1 | 2 }[] = [];
  let k = 0;
  for (const a of b.attdefs) {
    if (a.hidden) continue;
    const v = e.attrs[a.tag];
    if (!v) continue;
    if (sideways && isSymbolBlock(e.name)) {
      // tag above the symbol, other values below it
      const p = k === 0 ? { x: centre.x, y: centre.y + 3.5 * s } : { x: centre.x, y: centre.y - (3.5 + 3 * k) * s };
      out.push({ tag: a.tag, p, h: a.h * s, text: v, align: 1 });
    } else out.push({ tag: a.tag, p: apply(m, a.p), h: a.h * s, text: v, align: a.align });
    k++;
  }
  return out;
}

/** Attribute values as text entities (for drawing, plotting and export). */
export function attrTextEnts(d: Drawing, e: InsertEnt): TextEnt[] {
  return insertAttrTexts(d, e).map(t => ({ id: -1, type: 'text', layer: e.layer, color: e.color, p: t.p, h: t.h, rot: t.rot ?? 0, text: t.text, align: t.align, ...(t.style ? { style: t.style } : {}) }));
}

/** Connection points of a symbol insert in world coordinates. */
export function insertConns(d: Drawing, e: InsertEnt): Pt[] {
  const b = d.blocks.get(e.name);
  if (!b?.conns) return [];
  const m = insertMatrix(e, b.base);
  return b.conns.map(c => apply(m, c));
}

// ---------------- wires ----------------
export const WIRE_LAYER = 'WIRE';
export const WIRENO_LAYER = 'WIRENO';
export const SYMBOL_LAYER = 'SYMBOL';

interface Seg { id: number; a: Pt; b: Pt }

function wireSegs(d: Drawing): Seg[] {
  const out: Seg[] = [];
  for (const e of d.ents) {
    if (e.layer.toUpperCase() !== WIRE_LAYER) continue;
    if (e.type === 'line') out.push({ id: e.id, a: e.p1, b: e.p2 });
    else if (e.type === 'poly') {
      const n = e.pts.length, cnt = e.closed ? n : n - 1;
      for (let i = 0; i < cnt; i++) out.push({ id: e.id, a: e.pts[i], b: e.pts[(i + 1) % n] });
    }
  }
  return out;
}

/** Group wire segments into electrically connected nets. */
export function wireNets(d: Drawing, tol = 0.05): Seg[][] {
  const segs = wireSegs(d);
  const parent = segs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (i: number, j: number) => { parent[find(i)] = find(j); };
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i], t = segs[j];
      if (s.id === t.id) { union(i, j); continue; }
      // endpoint touches the other segment (end-to-end or T-junction)
      if (segDist(s.a, t.a, t.b) < tol || segDist(s.b, t.a, t.b) < tol || segDist(t.a, s.a, s.b) < tol || segDist(t.b, s.a, s.b) < tol) union(i, j);
    }
  }
  const groups = new Map<number, Seg[]>();
  segs.forEach((s, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(s); });
  // order nets top-to-bottom, left-to-right
  return [...groups.values()].sort((A, B) => {
    const ka = Math.max(...A.map(s => Math.max(s.a.y, s.b.y))), kb = Math.max(...B.map(s => Math.max(s.a.y, s.b.y)));
    if (Math.abs(ka - kb) > 1) return kb - ka;
    return Math.min(...A.map(s => Math.min(s.a.x, s.b.x))) - Math.min(...B.map(s => Math.min(s.a.x, s.b.x)));
  });
}

/** Points where three or more wire ends meet, or a wire ends on another wire (T-junction). */
export function junctions(d: Drawing, tol = 0.05): Pt[] {
  const segs = wireSegs(d);
  const ends: Pt[] = segs.flatMap(s => [s.a, s.b]);
  const out: Pt[] = [];
  const seen = (p: Pt) => out.some(q => dist(p, q) < tol);
  for (const p of ends) {
    let count = 0;
    for (const s of segs) {
      if (dist(p, s.a) < tol || dist(p, s.b) < tol) count++;
      else if (segDist(p, s.a, s.b) < tol) count += 2;
    }
    if (count >= 3 && !seen(p)) out.push(p);
  }
  return out;
}

export interface WireNoOptions { prefix: string; start: number; step: number; h: number }

/** Remove old wire numbers and label every net. Returns the number of labels placed. */
export function numberWires(d: Drawing, o: WireNoOptions): number {
  d.ents = d.ents.filter(e => !(e.type === 'text' && e.role === 'wireno'));
  d.ensureLayer(WIRENO_LAYER, 3);
  const nets = wireNets(d);
  let n = o.start;
  for (const net of nets) {
    // label on the longest horizontal segment (else the longest one)
    const horiz = net.filter(s => Math.abs(s.a.y - s.b.y) < 1e-6);
    const pool = horiz.length ? horiz : net;
    const s = pool.reduce((m, x) => (dist(x.a, x.b) > dist(m.a, m.b) ? x : m), pool[0]);
    const isH = Math.abs(s.a.y - s.b.y) < 1e-6;
    const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    const t: TextEnt = isH
      ? { id: d.newId(), type: 'text', layer: WIRENO_LAYER, color: BYLAYER, p: { x: mid.x, y: mid.y + 0.8 }, h: o.h, rot: 0, text: `${o.prefix}${n}`, align: 1, role: 'wireno' }
      : { id: d.newId(), type: 'text', layer: WIRENO_LAYER, color: BYLAYER, p: { x: mid.x - 0.8, y: mid.y }, h: o.h, rot: Math.PI / 2, text: `${o.prefix}${n}`, align: 1, role: 'wireno' };
    d.ents.push(t);
    n += o.step;
  }
  return nets.length;
}

/** Add junction dots at T and cross junctions (on WIRE layer). Returns count added. */
export function addJunctionDots(d: Drawing): number {
  const dot = ensureSymbolBlock(d, symbolByKind('DOT')!);
  const existing = d.ents.filter(e => e.type === 'insert' && e.name === dot.name).map(e => (e as InsertEnt).p);
  let n = 0;
  for (const p of junctions(d)) {
    if (existing.some(q => dist(p, q) < 0.05)) continue;
    d.ents.push({ id: d.newId(), type: 'insert', layer: WIRE_LAYER, color: BYLAYER, name: dot.name, p, sx: 1, sy: 1, rot: 0 });
    n++;
  }
  return n;
}

/** Ladder diagram: two vertical rails with line numbers. */
export function makeLadder(d: Drawing, top: Pt, width: number, rungs: number, pitch: number, left: string, right: string, startLine: number): void {
  d.ensureLayer(WIRE_LAYER, 1);
  d.ensureLayer('LADDER', 8);
  const bottom = top.y - pitch * rungs;
  const add = (e: Entity) => d.ents.push({ ...e, id: d.newId() });
  add({ ...L(top.x, top.y, top.x, bottom), layer: WIRE_LAYER, color: BYLAYER } as LineEnt);
  add({ ...L(top.x + width, top.y, top.x + width, bottom), layer: WIRE_LAYER, color: BYLAYER } as LineEnt);
  add({ ...T(top.x, top.y + 2, 3, left), layer: 'LADDER', color: BYLAYER });
  add({ ...T(top.x + width, top.y + 2, 3, right), layer: 'LADDER', color: BYLAYER });
  for (let i = 0; i < rungs; i++) {
    const y = top.y - pitch * (i + 0.5);
    add({ ...T(top.x - 6, y - 1, 2.5, String(startLine + i), 2), layer: 'LADDER', color: BYLAYER });
  }
}

// ---------------- reports ----------------
export interface BomRow { kind: string; ko: string; spec: string; tags: string[]; qty: number }

export function bom(d: Drawing): BomRow[] {
  const rows = new Map<string, BomRow>();
  for (const e of d.ents) {
    if (e.type !== 'insert') continue;
    const s = symbolOfInsert(e);
    if (!s || s.contactOf || s.kind === 'DOT' || s.kind === 'GND' || s.group === 'PLC') continue;
    const spec = e.attrs?.SPEC ?? e.attrs?.COLOR ?? '';
    const key = s.kind + '|' + spec;
    const r = rows.get(key) ?? { kind: s.kind, ko: s.ko, spec, tags: [], qty: 0 };
    r.qty++;
    if (e.attrs?.TAG) r.tags.push(e.attrs.TAG);
    rows.set(key, r);
  }
  const natural = (a: string, b: string) => a.localeCompare(b, 'ko', { numeric: true });
  return [...rows.values()].map(r => ({ ...r, tags: r.tags.sort(natural) })).sort((a, b) => natural(a.ko, b.ko) || natural(a.spec, b.spec));
}

export interface IoRow { type: 'IN' | 'OUT'; addr: string; tag: string; desc: string }

export function ioList(d: Drawing): IoRow[] {
  const out: IoRow[] = [];
  for (const e of d.ents) {
    if (e.type !== 'insert') continue;
    if (e.name === 'EZ_PLC_IN' || e.name === 'EZ_PLC_OUT')
      out.push({ type: e.name === 'EZ_PLC_IN' ? 'IN' : 'OUT', addr: e.attrs?.ADDR ?? '', tag: e.attrs?.TAG ?? '', desc: e.attrs?.DESC ?? '' });
  }
  return out.sort((a, b) => a.type.localeCompare(b.type) || a.addr.localeCompare(b.addr, 'en', { numeric: true }));
}

/** Coil -> contacts cross reference. */
export function crossRef(d: Drawing): { tag: string; coil: number; no: number; nc: number }[] {
  const m = new Map<string, { tag: string; coil: number; no: number; nc: number }>();
  for (const e of d.ents) {
    if (e.type !== 'insert' || !e.attrs?.TAG) continue;
    const s = symbolOfInsert(e);
    if (!s) continue;
    const r = m.get(e.attrs.TAG) ?? { tag: e.attrs.TAG, coil: 0, no: 0, nc: 0 };
    if (['COIL', 'MC', 'TIMER'].includes(s.kind)) r.coil++;
    else if (['NO', 'TIMER_NO'].includes(s.kind)) r.no++;
    else if (['NC', 'THR_NC'].includes(s.kind)) r.nc++;
    else continue;
    m.set(e.attrs.TAG, r);
  }
  return [...m.values()].sort((a, b) => a.tag.localeCompare(b.tag, 'en', { numeric: true }));
}

const csvCell = (s: string | number) => {
  const v = String(s);
  return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
};
/** CSV with UTF-8 BOM so Excel shows Korean correctly. */
export function toCsv(rows: (string | number)[][]): string {
  return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function bomCsv(d: Drawing): string {
  return toCsv([['No', '품명', '사양', '수량', '태그'], ...bom(d).map((r, i) => [i + 1, r.ko, r.spec, r.qty, r.tags.join(' ')])]);
}

export function ioCsv(d: Drawing): string {
  return toCsv([['구분', '주소', '태그', '설명'], ...ioList(d).map(r => [r.type === 'IN' ? '입력' : '출력', r.addr, r.tag, r.desc])]);
}

/** Draw a table (lines + texts) with its top-left at p. */
export function drawTable(d: Drawing, p: Pt, header: string[], rows: string[][], colW: number[], rowH = 7, h = 2.5, layer = 'TABLE'): void {
  d.ensureLayer(layer, 7);
  const add = (e: Entity) => d.ents.push({ ...e, id: d.newId(), layer, color: BYLAYER } as Entity);
  const all = [header, ...rows];
  const W = colW.reduce((a, b) => a + b, 0), H = rowH * all.length;
  for (let r = 0; r <= all.length; r++) add(L(p.x, p.y - r * rowH, p.x + W, p.y - r * rowH));
  let x = p.x;
  for (let c = 0; c <= colW.length; c++) { add(L(x, p.y, x, p.y - H)); x += colW[c] ?? 0; }
  all.forEach((row, r) => {
    let cx = p.x;
    row.forEach((cell, c) => {
      if (cell) add(T(cx + colW[c] / 2, p.y - r * rowH - rowH / 2 - h / 2, h, cell, 1));
      cx += colW[c];
    });
  });
}

// ---------------- title block ----------------
export function ensureTitleBlock(d: Drawing): Block {
  const name = 'EZ_TITLE_A3';
  let b = d.blocks.get(name);
  if (b) return b;
  const ents: Entity[] = [];
  const add = (e: Entity) => ents.push({ ...e, id: d.newId() });
  // A3 sheet 420 x 297 with 10 mm margin (25 mm on the binding side)
  add(R(0, 0, 420, 297));
  add({ ...R(25, 10, 410, 287) });
  // title table bottom-right: 180 x 40
  const x0 = 230, y0 = 10;
  add(R(x0, y0, 410, y0 + 40));
  add(L(x0, y0 + 10, 410, y0 + 10));
  add(L(x0, y0 + 20, 410, y0 + 20));
  add(L(x0, y0 + 30, 410, y0 + 30));
  add(L(x0 + 25, y0, x0 + 25, y0 + 40));
  add(L(x0 + 100, y0, x0 + 100, y0 + 20));
  add(L(x0 + 125, y0, x0 + 125, y0 + 20));
  const lbl = (x: number, y: number, s: string) => add(T(x, y, 2.5, s, 1));
  lbl(x0 + 12.5, y0 + 33.5, '회 사 명');
  lbl(x0 + 12.5, y0 + 23.5, '도 면 명');
  lbl(x0 + 12.5, y0 + 13.5, '도면번호');
  lbl(x0 + 12.5, y0 + 3.5, '작    성');
  lbl(x0 + 112.5, y0 + 13.5, '척    도');
  lbl(x0 + 112.5, y0 + 3.5, '날    짜');
  const att = (tag: string, prompt: string, x: number, y: number, def = '', h = 3.5): AttDef => ({ tag, prompt, p: { x, y }, h, align: 1, def });
  b = {
    name, base: { x: 0, y: 0 }, ents,
    attdefs: [
      att('COMPANY', '회사명', x0 + 102.5, y0 + 33.25, ''),
      att('TITLE', '도면명', x0 + 102.5, y0 + 23.25, '', 4),
      att('DWGNO', '도면번호', x0 + 62.5, y0 + 13.25, '', 3),
      att('DRAWN', '작성', x0 + 62.5, y0 + 3.25, '', 3),
      att('SCALE', '척도', x0 + 152.5, y0 + 13.25, 'NONE', 3),
      att('DATE', '날짜', x0 + 152.5, y0 + 3.25, '', 3),
    ],
  };
  d.blocks.set(name, b);
  return b;
}
