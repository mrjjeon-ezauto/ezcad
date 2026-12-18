// FIND: AutoCAD-style find and replace for text in the drawing.
// Searches single/multi-line text, dimension override text, block attribute values and the text inside block
// definitions (tables, title blocks, symbols). Results are listed; each can be zoomed to, replaced one by one, or all
// at once (one undo step). The dialog stays at the side without darkening the drawing, so the view can be moved.
import type { Editor } from './editor';
import type { Drawing, Entity, InsertEnt } from './model';
import { modal } from './dialogs';
import { entBoxCached, dropBox } from './geom';

export interface FindOpts {
  find: string;
  matchCase: boolean;
  /** Whole word only (letters, digits and Korean count as word characters). */
  wholeWord: boolean;
  /** * = any characters, ? = one character. */
  wildcard: boolean;
  /** Text and multi-line text. */
  text: boolean;
  /** Dimension override text. */
  dims: boolean;
  /** Block attribute values. */
  attrs: boolean;
  /** Text inside block definitions (tables, title blocks, symbols). Changing it changes every copy of the block. */
  blocks: boolean;
}

export const DEFAULT_FIND: FindOpts = { find: '', matchCase: false, wholeWord: false, wildcard: false, text: true, dims: true, attrs: true, blocks: true };

export type HitKind = 'text' | 'dim' | 'attr' | 'block';
export interface Hit {
  kind: HitKind;
  /** The entity holding the text (for 'block': the entity inside the block definition). */
  ent: Entity;
  /** Attribute tag ('attr'). */
  tag?: string;
  /** Block name ('block'). */
  block?: string;
  /** The entity in the drawing to show/select: the entity itself or the insert of the block. */
  owner: Entity;
  /** Current text value. */
  value: string;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regular expression for the search text (global), or null when there is nothing to search for. */
export function makeMatcher(o: Pick<FindOpts, 'find' | 'matchCase' | 'wholeWord' | 'wildcard'>): RegExp | null {
  if (!o.find) return null;
  let src = o.wildcard
    ? o.find.split('').map(c => (c === '*' ? '[\\s\\S]*?' : c === '?' ? '[\\s\\S]' : escRe(c))).join('')
    : escRe(o.find);
  // a pattern that is only "*" would match the empty string everywhere: make it match the whole text instead
  if (o.wildcard && /^\*+$/.test(o.find)) src = '[\\s\\S]+';
  if (o.wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  return new RegExp(src, 'gu' + (o.matchCase ? '' : 'i'));
}

/** Does `s` contain a match? */
export function hasMatch(re: RegExp, s: string): boolean { re.lastIndex = 0; const r = re.test(s); re.lastIndex = 0; return r; }

/** `s` with every match replaced by `rep` literally ($ in the replacement is not special). */
export function replaceAll(re: RegExp, s: string, rep: string): string { re.lastIndex = 0; return s.replace(re, () => rep); }

/** Hidden helper texts the user never sees (saved plot settings). */
const internal = (e: Entity) => e.layer === 'EZCAD_PLOTSET';

/** All places in `ents` (and the blocks they insert) where the search text occurs, in drawing order. */
export function findHits(d: Drawing, ents: Iterable<Entity>, o: FindOpts): Hit[] {
  const re = makeMatcher(o);
  if (!re) return [];
  const hits: Hit[] = [];
  const seenBlocks = new Set<string>();
  const scanBlock = (name: string, owner: InsertEnt, depth: number) => {
    const key = name.toUpperCase();
    if (seenBlocks.has(key) || depth > 8) return;
    seenBlocks.add(key);
    const b = d.blocks.get(name) ?? [...d.blocks.values()].find(x => x.name.toUpperCase() === key);
    if (!b) return;
    for (const e of b.ents) {
      if (e.type === 'text' && e.role !== 'attdef' && hasMatch(re, e.text)) hits.push({ kind: 'block', ent: e, block: b.name, owner, value: e.text });
      else if (e.type === 'dim' && e.text && hasMatch(re, e.text)) hits.push({ kind: 'block', ent: e, block: b.name, owner, value: e.text });
      else if (e.type === 'insert') scanBlock(e.name, owner, depth + 1);
    }
  };
  for (const e of ents) {
    if (internal(e)) continue;
    if (e.type === 'text') { if (o.text && hasMatch(re, e.text)) hits.push({ kind: 'text', ent: e, owner: e, value: e.text }); }
    else if (e.type === 'dim') { if (o.dims && e.text && hasMatch(re, e.text)) hits.push({ kind: 'dim', ent: e, owner: e, value: e.text }); }
    else if (e.type === 'insert') {
      if (o.attrs && e.attrs) for (const [tag, v] of Object.entries(e.attrs)) if (hasMatch(re, v)) hits.push({ kind: 'attr', ent: e, tag, owner: e, value: v });
      if (o.blocks) scanBlock(e.name, e, 0);
    }
  }
  return hits;
}

/** Current value of the text a hit points at. */
export function hitValue(h: Hit): string {
  const e = h.ent;
  if (h.kind === 'attr') return (e as InsertEnt).attrs?.[h.tag!] ?? '';
  return e.type === 'text' ? e.text : e.type === 'dim' ? e.text ?? '' : '';
}

/** Replace the matches in one hit. Returns true when the text changed. */
export function applyReplace(h: Hit, re: RegExp, rep: string): boolean {
  const e = h.ent;
  const old = hitValue(h);
  const nv = replaceAll(re, old, rep);
  if (nv === old) return false;
  if (h.kind === 'attr') (e as InsertEnt).attrs = { ...(e as InsertEnt).attrs, [h.tag!]: nv };
  else if (e.type === 'text') e.text = nv;
  else if (e.type === 'dim') e.text = nv;
  h.value = nv;
  dropBox(e);
  return true;
}

/** Opens the help window (set by main.ts; help.ts pulls in the ribbon, which needs a browser). */
let openHelp: ((at: string) => void) | null = null;
export function setFindHelp(fn: (at: string) => void) { openHelp = fn; }

const KIND_KO: Record<HitKind, string> = { text: '문자', dim: '치수', attr: '속성', block: '블록 안' };
const PREF_KEY = 'ezcad.find';
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** One line of the result list: the text with the match marked. */
function snippet(re: RegExp, s: string): string {
  const one = s.replace(/\n/g, ' ⏎ ');
  re.lastIndex = 0;
  const m = re.exec(one); re.lastIndex = 0;
  if (!m) return esc(one.slice(0, 60));
  const a = Math.max(0, m.index - 20), b = Math.min(one.length, m.index + m[0].length + 30);
  return (a > 0 ? '…' : '') + esc(one.slice(a, m.index)) + '<mark>' + esc(m[0]) + '</mark>' + esc(one.slice(m.index + m[0].length, b)) + (b < one.length ? '…' : '');
}

export async function findDialog(ed: Editor) {
  const d = ed.d;
  const saved: Partial<FindOpts> = (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } })();
  const o: FindOpts = { ...DEFAULT_FIND, ...saved, find: '' };
  const selIds = new Set(ed.ov.selection);
  // one selected text: start with its text (like double-clicking a word to look for it)
  if (selIds.size === 1) {
    const e = d.ents.find(x => selIds.has(x.id));
    if (e?.type === 'text' && !e.text.includes('\n') && e.text.length < 60) o.find = e.text;
  }
  const chk = (n: keyof FindOpts, label: string, title = '') =>
    `<label class="chk" title="${title}"><input name="${n}" type="checkbox" ${o[n] ? 'checked' : ''}/> ${label}</label>`;
  const { box, close } = modal(`
    <h3>찾기 및 바꾸기 (FIND)</h3>
    <div class="form">
      <label>찾을 문자<input name="find" value="${esc(o.find)}" placeholder="예: MC-1, R*, 24V"/></label>
      <label>바꿀 문자<input name="rep" placeholder="비워 두면 찾은 문자를 지웁니다"/></label>
      <label>찾을 위치<select name="scope">
        <option value="all">현재 도면 전체${d.space ? ' (현재 배치)' : ''}</option>
        <option value="sel" ${selIds.size ? 'selected' : ''} ${selIds.size ? '' : 'disabled'}>선택한 객체 (${selIds.size}개)</option></select></label>
    </div>
    <div class="findopts">
      <div>${chk('matchCase', '대소문자 구분')}${chk('wholeWord', '단어 단위로만', '앞뒤가 글자·숫자가 아닌 곳만 찾습니다')}${chk('wildcard', '와일드카드 (* ?)', '* = 아무 문자열, ? = 아무 한 글자')}</div>
      <div>${chk('text', '문자·여러 줄 문자')}${chk('dims', '치수 문자 (재지정한 것)')}${chk('attrs', '블록 속성 값')}${chk('blocks', '블록·표 안의 문자', '블록 정의 안의 문자는 바꾸면 그 블록의 모든 사본이 바뀝니다')}</div>
    </div>
    <div class="row left"><button class="primary" data-a="find">찾기</button><button data-a="prev" title="이전 결과로 이동">◀ 이전</button><button data-a="next" title="다음 결과로 이동 (Enter)">다음 ▶</button>
      <button data-a="one" title="현재 결과만 바꾸고 다음으로">바꾸기</button><button data-a="all">모두 바꾸기</button><button data-a="sel" title="찾은 객체를 모두 선택하고 창을 닫습니다">모두 선택</button></div>
    <p class="hint" name="res">찾을 문자를 넣고 찾기를 누르세요. 결과를 누르면 그 위치로 화면이 이동합니다.</p>
    <div class="findlist" name="list"></div>
    <div class="row"><button data-a="help" class="left">도움말</button><button data-a="close">닫기</button></div>`, 560);
  box.parentElement!.classList.add('side');
  const q = <T extends HTMLElement = HTMLInputElement>(n: string) => box.querySelector(`[name=${n}]`) as unknown as T;
  const btn = (a: string) => box.querySelector<HTMLButtonElement>(`[data-a=${a}]`)!;
  const res = q<HTMLElement>('res'), list = q<HTMLElement>('list');
  box.querySelectorAll('input, select').forEach(i => i.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if ((ev as KeyboardEvent).key === 'Enter') { ev.preventDefault(); if (hits.length && sig === signature()) go(cur + ((ev as KeyboardEvent).shiftKey ? -1 : 1)); else run(); }
  }));

  let hits: Hit[] = [];
  let cur = -1;
  let re: RegExp | null = null;
  let sig = '';
  const readOpts = () => {
    for (const k of Object.keys(DEFAULT_FIND) as (keyof FindOpts)[]) {
      if (k === 'find') o.find = q('find').value;
      else (o as unknown as Record<string, boolean>)[k] = q(k).checked;
    }
    const { find: _f, ...rest } = o;
    localStorage.setItem(PREF_KEY, JSON.stringify(rest));
  };
  const signature = () => { readOpts(); return JSON.stringify(o) + q<HTMLSelectElement>('scope').value; };
  const scopeEnts = (): Entity[] => (q<HTMLSelectElement>('scope').value === 'sel' ? d.ents.filter(e => selIds.has(e.id)) : d.ents);

  const render = () => {
    if (!re) { list.innerHTML = ''; return; }
    list.innerHTML = hits.map((h, i) => {
      const where = h.kind === 'attr' ? `속성 ${esc(h.tag!)}` : h.kind === 'block' ? `블록 ${esc(h.block!)}` : KIND_KO[h.kind];
      return `<div class="fr${i === cur ? ' cur' : ''}" data-i="${i}"><span class="fk">${where}</span><span class="fl">${esc(h.owner.layer)}</span><span class="ft">${snippet(re!, h.value)}</span></div>`;
    }).join('');
    list.querySelectorAll<HTMLElement>('.fr').forEach(r => (r.onclick = () => go(+r.dataset.i!)));
    list.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  };
  const status = (extra = '') => {
    const n = hits.length;
    res.textContent = n ? `${n}곳 찾음${cur >= 0 ? ` · ${cur + 1}/${n}` : ''}${extra ? ' · ' + extra : ''}` : (extra || '찾는 문자가 없습니다.');
  };
  const run = () => {
    sig = signature();
    re = makeMatcher(o);
    if (!re) { res.textContent = '찾을 문자를 입력하세요.'; hits = []; render(); return; }
    if (!o.text && !o.dims && !o.attrs && !o.blocks) { res.textContent = '찾을 대상을 하나 이상 고르세요.'; return; }
    hits = findHits(d, scopeEnts(), o);
    cur = -1;
    status(); render();
    if (hits.length) go(0);
  };
  /** Results still point at entities in the drawing? (undo or other edits replace entity objects) */
  const fresh = () => {
    if (!hits.length || sig !== signature()) return false;
    const live = new Set<Entity>(d.ents);
    return hits.every(h => live.has(h.owner));
  };
  const ensure = () => { if (!fresh()) run(); return hits.length > 0; };
  const go = (i: number) => {
    if (!hits.length) return;
    cur = (i + hits.length) % hits.length;
    const h = hits[cur];
    ed.ov.selection.clear(); ed.ov.selection.add(h.owner.id);
    const b = h.kind === 'block' ? entBoxCached(d, h.owner) : entBoxCached(d, h.ent);
    const w = b.x2 - b.x1, ht = b.y2 - b.y1, pad = Math.max(w, ht) * 2 + 1e-3;
    ed.view.zoomBox({ x1: b.x1 - pad, y1: b.y1 - pad, x2: b.x2 + pad, y2: b.y2 + pad });
    ed.onChange(); ed.redrawView();
    status(); render();
  };

  const replaceHits = (targets: Hit[]): number => {
    if (!re || !targets.length) return 0;
    const live = targets.filter(h => d.isEditable(h.owner));
    const skipped = targets.length - live.length;
    const inBlocks = live.some(h => h.kind === 'block');
    const rep = q('rep').value;
    // only touched entities are redone (fast on big drawings), unless a block definition changes
    d.beginEdit(!inBlocks);
    let n = 0;
    try {
      for (const h of live) d.touch(h.ent);
      d.checkpoint();
      for (const h of live) if (applyReplace(h, re, rep)) n++;
    } finally { d.endEdit(); }
    if (inBlocks) ed.redraw(); else { d.rev++; ed.redrawView(); }
    if (n) ed.modified();
    if (skipped) ed.log(`잠긴/꺼진 도면층의 ${skipped}곳은 바꾸지 않았습니다.`);
    return n;
  };

  btn('find').onclick = run;
  btn('next').onclick = () => { if (ensure()) go(cur + 1); };
  btn('prev').onclick = () => { if (ensure()) go(cur - 1); };
  btn('one').onclick = () => {
    if (!ensure()) return;
    if (cur < 0) { go(0); return; }
    const h = hits[cur];
    const n = replaceHits([h]);
    // the replaced text no longer matches (unless the new text still contains the search text): drop it
    if (n && !hasMatch(re!, hitValue(h))) { hits.splice(cur, 1); cur--; }
    if (!n) { status('이 위치는 바꿀 수 없습니다 (잠긴 도면층)'); return; }
    if (hits.length) go(cur + 1); else { cur = -1; render(); status('모두 바꿨습니다'); }
  };
  btn('all').onclick = () => {
    if (!ensure()) return;
    const total = hits.length;
    const n = replaceHits(hits);
    ed.log(`찾기 및 바꾸기: "${o.find}" → "${q('rep').value}" ${n}곳 바꿈.`);
    hits = hits.filter(h => hasMatch(re!, hitValue(h)));
    cur = -1; render();
    res.textContent = `${n}곳 바꿈 (찾은 ${total}곳 중). 되돌리려면 Ctrl+Z.`;
  };
  btn('sel').onclick = () => {
    if (!ensure()) return;
    ed.ov.selection.clear();
    for (const h of hits) ed.ov.selection.add(h.owner.id);
    ed.log(`${ed.ov.selection.size}개 객체를 선택했습니다.`);
    close(); ed.onChange(); ed.redrawView();
  };
  btn('close').onclick = close;
  btn('help').onclick = () => openHelp?.('find');
  setTimeout(() => { q('find').focus(); q('find').select(); }, 0);
}
