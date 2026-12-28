// Multi-line text (MTEXT) and leaders (LEADER).
import type { Editor } from './editor';
import type { Drawing, Entity, InsertEnt, LeaderInfo, Pt, TextEnt } from './model';
import { registerCommand, isKw, type Cmd } from './commands';
import { addGroup, arrow, setNoteEditor } from './commands2';
import { modal } from './dialogs';
import { angleOf, fmtNum, polar, textWidth } from './geom';

const base = (ed: Editor) => ({ layer: ed.d.currentLayer, color: ed.d.currentColor });
const tstyle = (ed: Editor) => (/^standard$/i.test(ed.d.currentTextStyle) ? {} : { style: ed.d.currentTextStyle });
const G = (e: Record<string, unknown>) => ({ id: -1, layer: '0', color: 7, ...e }) as unknown as Entity;
const isPt = (p: Pt | string | null): p is Pt => !!p && typeof p !== 'string';
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

interface NoteForm { text: string; h: string; pos?: LeaderInfo['pos'] }
/** Text box for several lines, with the text height (and for leaders the text position). */
function noteDialog(title: string, v: NoteForm, hint: string, autoH = false): Promise<NoteForm | null> {
  return new Promise(resolve => {
    let done = false;
    const fin = (r: NoteForm | null) => { if (!done) { done = true; resolve(r); } };
    const { box, close } = modal(`<h3>${esc(title)}</h3>
      <textarea class="mtextarea" rows="7" spellcheck="false"></textarea>
      <div class="form" style="margin-top:8px">
        <label>문자 높이<input name="h" value="${esc(v.h)}" ${autoH ? 'placeholder="자동 (치수 축척에 맞춤)"' : ''}/></label>
        ${v.pos ? `<label>문자 위치<select name="pos"><option value="above">지시선 위</option><option value="end">지시선 끝 옆</option></select></label>` : ''}
      </div>
      <p class="hint">${esc(hint)}</p>
      <div class="row"><button class="primary" data-a="ok">확인 (Ctrl+Enter)</button><button data-a="cancel">취소</button></div>`, 480, () => fin(null));
    const ta = box.querySelector('textarea')!, h = box.querySelector<HTMLInputElement>('[name=h]')!, pos = box.querySelector<HTMLSelectElement>('[name=pos]');
    ta.value = v.text;
    if (pos) pos.value = v.pos!;
    setTimeout(() => { ta.focus(); ta.select(); }, 0);
    const ok = () => {
      const hs = h.value.trim();
      if (!(autoH && !hs) && !(parseFloat(hs) > 0)) { h.focus(); h.select(); return; }
      fin({ text: ta.value.replace(/\r\n?/g, '\n').replace(/\n+$/, ''), h: hs, ...(pos ? { pos: pos.value as LeaderInfo['pos'] } : {}) });
      close();
    };
    box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = ok;
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    box.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') ev.stopPropagation(); // typing must not reach the command line
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey || ev.target === h)) { ev.preventDefault(); ok(); }
    });
  });
}

// ======================= MTEXT =======================
const LINE_GAP = 1.667;
/** Lines of one multi-line text form a group with this name prefix, so they select and edit as one. */
const MT = '*X:';
let mtSeq = 0;
/** Break lines that are wider than the box (at a space when there is one). width 0 = no wrapping. */
export function wrapLines(text: string, h: number, width: number): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    let line = '';
    for (const ch of raw) {
      if (line && width > h && textWidth(line + ch, h) > width) {
        const sp = line.lastIndexOf(' ');
        if (ch === ' ') { out.push(line); line = ''; continue; }
        if (sp > 0) { out.push(line.slice(0, sp)); line = line.slice(sp + 1) + ch; } else { out.push(line); line = ch; }
      } else line += ch;
    }
    out.push(line);
  }
  return out;
}

const MTEXT: Cmd = async ed => {
  const a = await ed.getPoint('여러 줄 문자를 넣을 칸의 첫 번째 구석 지정');
  if (!isPt(a)) return;
  const b = await ed.getPoint('반대 구석 지정 (칸의 폭에 맞춰 줄이 바뀜)', a, p => [G({ type: 'poly', pts: [a, { x: p.x, y: a.y }, p, { x: a.x, y: p.y }], bulges: [0, 0, 0, 0], closed: true })]);
  if (!isPt(b)) return;
  const fixed = ed.d.textStyle(ed.d.currentTextStyle).height;
  const v = await noteDialog('여러 줄 문자 (MTEXT)', { text: '', h: String(Number((fixed > 0 ? fixed : ed.d.textHeight).toFixed(4))) }, 'Enter = 줄 바꿈. 나중에 문자를 더블클릭하면 다시 고칠 수 있습니다.');
  if (!v?.text.trim()) return;
  const h = parseFloat(v.h);
  ed.d.textHeight = h;
  const lines = wrapLines(v.text, h, Math.abs(b.x - a.x));
  const top = Math.max(a.y, b.y), left = Math.min(a.x, b.x);
  ed.d.checkpoint();
  const grp = `${MT}${Date.now().toString(36)}${mtSeq++}`;
  lines.forEach((t, i) => { if (t.trim()) ed.d.add<TextEnt>({ type: 'text', ...base(ed), ...tstyle(ed), p: { x: left, y: top - h - i * h * LINE_GAP }, h, rot: 0, text: t, align: 0, grp }); });
  ed.modified();
};

/** Is this text a line of a multi-line text made with MTEXT? */
const isMtext = (e: Entity): e is TextEnt => e.type === 'text' && !!e.grp?.startsWith(MT);

async function editMtext(ed: Editor, hit: TextEnt) {
  const down = (e: TextEnt) => ({ x: Math.sin(e.rot), y: -Math.cos(e.rot) });
  const ls = ed.d.ents.filter((e): e is TextEnt => e.type === 'text' && e.grp === hit.grp);
  const u = down(hit), depth = (e: TextEnt) => e.p.x * u.x + e.p.y * u.y;
  ls.sort((p, q) => depth(p) - depth(q));
  const first = ls[0], step = first.h * LINE_GAP;
  const rows: string[] = [];
  for (const e of ls) { const i = Math.max(rows.length, Math.round((depth(e) - depth(first)) / step)); while (rows.length < i) rows.push(''); rows.push(e.text); }
  const v = await noteDialog('여러 줄 문자 편집', { text: rows.join('\n'), h: String(Number(first.h.toFixed(4))) }, 'Enter = 줄 바꿈.');
  if (!v) return;
  const h = parseFloat(v.h);
  // the top of the first line stays where it is
  const org = polar(first.p, h - first.h, Math.atan2(u.y, u.x));
  ed.d.checkpoint();
  ed.d.remove(new Set(ls.map(e => e.id)));
  v.text.split('\n').forEach((t, i) => {
    if (!t.trim()) return;
    const { id: _id, ...rest } = first; void _id;
    ed.d.add<TextEnt>({ ...rest, h, text: t, p: polar(org, i * h * LINE_GAP, Math.atan2(u.y, u.x)) });
  });
  ed.ov.selection.clear();
  ed.modified(); ed.redraw();
}

// ======================= LEADER =======================
/** Parts of a leader: line with landing, arrow, text. Sizes follow the dimension style unless a height is set. */
export function leaderParts(d: Drawing, L: LeaderInfo): Entity[] {
  const st = d.dimStyle(L.style), auto = st ? st.txt * st.scale : d.dimHeight;
  const h = L.h ?? auto, k = h / (auto || 1);
  const asz = (st ? st.asz * st.scale : auto) * k, gap = (st ? st.gap * st.scale : auto / 4) * k;
  const last = L.pts[L.pts.length - 1], prev = L.pts[L.pts.length - 2];
  const s = last.x >= prev.x - 1e-9 ? 1 : -1, align = s > 0 ? 0 : 2;
  const lines = L.text ? L.text.split('\n') : [];
  const w = Math.max(0, ...lines.map(t => textWidth(t, h)));
  const out: Entity[] = [];
  let pts = L.pts;
  if (lines.length) {
    const above = L.pos === 'above', land = above ? w + gap * 2 : asz;
    pts = [...pts, { x: last.x + s * land, y: last.y }];
    const x = above ? last.x + s * gap : last.x + s * (land + gap), step = h * LINE_GAP;
    const y0 = above ? last.y + gap + (lines.length - 1) * step : last.y - h / 2 + ((lines.length - 1) * step) / 2;
    lines.forEach((t, i) => { if (t.trim()) out.push(G({ type: 'text', p: { x, y: y0 - i * step }, h, rot: 0, text: t, align, color: 0 })); });
  }
  out.unshift(G({ type: 'poly', pts, bulges: pts.map(() => 0), closed: false, color: 0 }), arrow(L.pts[0], angleOf(L.pts[0], L.pts[1]), asz));
  return out;
}

/** Rebuild leaders after the dimension style (text height, arrow, overall scale) changed. */
export function refreshLeaders(d: Drawing, only?: string) {
  for (const b of d.blocks.values()) if (b.leader && (!only || b.name === only)) {
    d.setBlock({ ...b, ents: leaderParts(d, b.leader).map(e => ({ ...e, id: d.newId(), layer: '0' })) });
  }
}

const POS_KEY = 'ezcad.leaderpos';
const store = typeof localStorage === 'undefined' ? null : localStorage;
let leaderPos: LeaderInfo['pos'] = store?.getItem(POS_KEY) === 'end' ? 'end' : 'above';
const setPos = (p: LeaderInfo['pos']) => { leaderPos = p; store?.setItem(POS_KEY, p); };
/** Text height chosen with H, per drawing (unset = follow the dimension style). */
const heights = new WeakMap<Drawing, number>();

const leaderCmd = (preset?: LeaderInfo['pos']): Cmd => async ed => {
  if (preset) setPos(preset);
  const d = ed.d, pts: Pt[] = [];
  const info = (p: Pt[], text: string): LeaderInfo => ({ pts: p, text, pos: leaderPos, style: d.currentDimStyle, ...(heights.has(d) ? { h: heights.get(d) } : {}) });
  const state = () => {
    const h = heights.get(d), st = d.dimStyle(d.currentDimStyle);
    ed.log(`지시선 문자: ${leaderPos === 'above' ? '선 위' : '선 끝 옆'}, 높이 ${fmtNum(h ?? d.dimH, 4)}${h ? ' (직접 지정)' : ` (치수 스타일 ${d.currentDimStyle}, 전체 축척 ${fmtNum(st?.scale ?? 1, 4)})`}`);
  };
  state();
  for (;;) {
    const kws = ['문자 위치(P)', '문자 높이(H)'];
    const n = pts.length;
    const r = await ed.getPoint(n === 0 ? '화살표가 가리킬 점 지정' : n === 1 ? '꺾이는 점(문자가 놓일 곳) 지정' : '다음 점 지정 또는 Enter 로 문자 입력',
      pts[n - 1], n ? p => leaderParts(d, info([...pts, p], '문자')).map(e => ({ ...e, color: 7 })) : undefined, kws);
    if (r === null) { if (n >= 2) break; if (!n) return; ed.log('점을 하나 더 지정하세요. (Esc = 취소)'); continue; }
    if (typeof r !== 'string') { if (!n || Math.hypot(r.x - pts[n - 1].x, r.y - pts[n - 1].y) > 1e-9) pts.push(r); continue; }
    if (isKw(r, 'P', '문자 위치')) { setPos(leaderPos === 'above' ? 'end' : 'above'); state(); }
    else if (isKw(r, 'H', '문자 높이')) {
      const h = await ed.getNumber('지시선 문자 높이 (0 = 치수 스타일에 맞춤)', heights.get(d) ?? 0);
      if (h !== null) { if (h > 0) heights.set(d, h); else heights.delete(d); }
      state();
    }
  }
  const lines: string[] = [];
  for (;;) {
    const t = await ed.getString(lines.length ? '다음 줄 문자 입력 (빈 줄 Enter로 끝)' : '지시선 문자 입력 (빈 줄 Enter로 끝)', undefined, true);
    if (!t) break;
    lines.push(t);
  }
  d.checkpoint();
  const L = info(pts, lines.join('\n'));
  addGroup(d, leaderParts(d, L), d.currentLayer, d.currentColor, { leader: L });
  ed.modified();
};

const isLeader = (ed: Editor, e: Entity): e is InsertEnt => e.type === 'insert' && !!ed.d.blocks.get(e.name)?.leader;

async function editLeader(ed: Editor, e: InsertEnt) {
  const b = ed.d.blocks.get(e.name), L = b?.leader;
  if (!b || !L) return;
  const v = await noteDialog('지시선 편집', { text: L.text, h: L.h ? String(L.h) : '', pos: L.pos }, '문자 높이를 비워 두면 치수 스타일의 문자 높이 × 전체 축척을 따라갑니다.', true);
  if (!v) return;
  ed.d.checkpoint();
  const { h: _h, ...rest } = L; void _h;
  ed.d.setBlock({ ...b, leader: { ...rest, text: v.text, pos: v.pos ?? L.pos, ...(v.h ? { h: parseFloat(v.h) } : {}) } });
  refreshLeaders(ed.d, b.name);
  ed.modified(); ed.redraw();
}

/** Open the matching editor for a multi-line text or a leader; false when `e` is neither. */
export async function editNote(ed: Editor, e: Entity): Promise<boolean> {
  if (isMtext(e)) await editMtext(ed, e);
  else if (isLeader(ed, e)) await editLeader(ed, e);
  else return false;
  return true;
}

export function registerNoteCommands() {
  setNoteEditor(editNote);
  registerCommand({ name: 'MTEXT', ko: '여러 줄 문자', fn: MTEXT, aliases: ['MT', 'T'], tracked: true });
  registerCommand({ name: 'LEADER', ko: '지시선', fn: leaderCmd(), aliases: ['LE', 'QLEADER', 'MLEADER', 'MLD'], tracked: true });
  registerCommand({ name: 'LEADER_ABOVE', ko: '문자를 선 위에', fn: leaderCmd('above'), aliases: [], tracked: true });
  registerCommand({ name: 'LEADER_END', ko: '문자를 선 끝 옆에', fn: leaderCmd('end'), aliases: [], tracked: true });
}
