// Style managers: LINETYPE / LTSCALE, STYLE (text styles), DIMSTYLE (dimension styles).
import { registerCommand, type Cmd } from './commands';
import { modal, fieldsDialog } from './dialogs';

const askName = async (title: string, value: string) => (await fieldsDialog(title, [{ tag: 'NAME', prompt: '이름', value }]))?.NAME?.trim();
import { LINETYPES, LT_NAMES, FONTS, DEFAULT_DIMSTYLE, type DimStyle, type TextStyle } from './styles';
import type { Editor } from './editor';
import { refreshLeaders } from './notes';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Small SVG preview of a linetype pattern. */
export function ltSwatch(name: string, w = 90): string {
  const pat = LINETYPES[name]?.pat ?? [];
  if (!pat.length) return `<svg width="${w}" height="8"><line x1="0" y1="4" x2="${w}" y2="4" stroke="currentColor"/></svg>`;
  const total = pat.reduce((a, b) => a + Math.abs(b), 0);
  const k = 40 / total;
  const dash = pat.map(v => (v === 0 ? 1 : Math.abs(v) * k).toFixed(1)).join(' ');
  return `<svg width="${w}" height="8"><line x1="0" y1="4" x2="${w}" y2="4" stroke="currentColor" stroke-dasharray="${dash}"/></svg>`;
}

/** Options for a linetype <select>: ByLayer, ByBlock and all loaded linetypes. */
export function ltOptions(current: string, withBy = true): string {
  const names = [...(withBy ? ['BYLAYER', 'BYBLOCK'] : []), ...LT_NAMES];
  const label = (n: string) => (n === 'BYLAYER' ? 'ByLayer' : n === 'BYBLOCK' ? 'ByBlock' : n === 'CONTINUOUS' ? 'Continuous' : n);
  const cur = current.toUpperCase();
  const extra = names.includes(cur) ? [] : [cur];
  return [...names, ...extra].map(n => `<option value="${n}" ${n === cur ? 'selected' : ''}>${label(n)}${LINETYPES[n] && n !== 'CONTINUOUS' ? '  ' + LINETYPES[n].desc.split(' ')[0] : ''}</option>`).join('');
}

function linetypeDialog(ed: Editor, refresh: () => void) {
  const d = ed.d;
  const used = new Set<string>();
  for (const l of d.layers) used.add((l.linetype || 'CONTINUOUS').toUpperCase());
  for (const e of d.ents) if (e.lt) used.add(e.lt.toUpperCase());
  let cur = d.currentLt;
  const rows = () => ['BYLAYER', 'BYBLOCK', ...LT_NAMES].map(n => `
    <tr data-n="${n}" class="${n === cur ? 'cur' : ''}"><td>${n === cur ? '✔' : ''}</td><td>${n === 'BYLAYER' ? 'ByLayer' : n === 'BYBLOCK' ? 'ByBlock' : n}</td>
    <td>${LINETYPES[n] ? ltSwatch(n) : ''}</td><td>${LINETYPES[n]?.desc.split(' ')[0] ?? ''}</td><td>${used.has(n) ? '사용 중' : ''}</td></tr>`).join('');
  const { box, close } = modal(`
    <h3>선종류 관리자 (LINETYPE)</h3>
    <p class="hint">줄을 클릭하면 새로 그리는 객체의 현재 선종류가 됩니다. 도면층별 선종류는 도면층 창에서 바꿉니다.</p>
    <div class="tblwrap"><table class="proptable lttable"><thead><tr><th>현재</th><th>선종류</th><th>모양</th><th>설명</th><th></th></tr></thead><tbody>${rows()}</tbody></table></div>
    <div class="form">
      <label>전역 축척 비율 (LTSCALE)<input name="lts" type="number" step="any" min="0.0001" value="${d.ltscale}"/></label>
    </div>
    <div class="row"><button class="primary" data-a="ok">확인</button><button data-a="cancel">취소</button></div>`, 520);
  const tb = box.querySelector('tbody')!;
  const bind = () => tb.querySelectorAll<HTMLTableRowElement>('tr').forEach(tr => { tr.onclick = () => { cur = tr.dataset.n!; tb.innerHTML = rows(); bind(); }; });
  bind();
  box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = close;
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => {
    const lts = parseFloat(box.querySelector<HTMLInputElement>('[name=lts]')!.value);
    d.checkpoint();
    d.currentLt = cur;
    if (lts > 0) d.ltscale = lts;
    close();
    ed.modified(); ed.redraw(); refresh();
    ed.log(`현재 선종류: ${cur}, LTSCALE = ${d.ltscale}`);
  };
}

function textStyleDialog(ed: Editor, refresh: () => void) {
  const d = ed.d;
  let sel = d.textStyle(d.currentTextStyle).name;
  const { box, close } = modal(`
    <h3>문자 스타일 (STYLE)</h3>
    <div class="stylemgr">
      <div><select size="8" name="list" style="width:150px"></select>
        <div class="row" style="margin-top:6px"><button data-a="new">새로 만들기</button><button data-a="del">삭제</button></div></div>
      <div class="form" style="flex:1">
        <label>글꼴<select name="font">${FONTS.map(f => `<option value="${f.id}">${f.label}</option>`).join('')}</select></label>
        <label>높이 (0 = 입력할 때 지정)<input name="height" type="number" step="any" min="0"/></label>
        <label>폭 비율<input name="width" type="number" step="0.05" min="0.1"/></label>
        <label>기울기 각도<input name="oblique" type="number" step="1" min="-85" max="85"/></label>
        <div class="stylepreview" name="pv">AaBb 가나다 123</div>
      </div>
    </div>
    <div class="row"><button class="primary" data-a="cur">현재로 설정</button><button data-a="ok">닫기</button></div>`, 520);
  const q = <T extends HTMLElement>(n: string) => box.querySelector(`[name=${n}]`) as T;
  const list = q<HTMLSelectElement>('list');
  const fill = () => {
    list.innerHTML = d.textStyles.map(s => `<option value="${esc(s.name)}">${s.name === d.textStyle(d.currentTextStyle).name ? '✔ ' : ''}${esc(s.name)}</option>`).join('');
    list.value = sel;
    load();
  };
  const cur = () => d.textStyle(sel);
  const load = () => {
    const s = cur();
    q<HTMLSelectElement>('font').value = s.font;
    q<HTMLInputElement>('height').value = String(s.height);
    q<HTMLInputElement>('width').value = String(s.width);
    q<HTMLInputElement>('oblique').value = String(s.oblique);
    preview();
  };
  const preview = () => {
    const s = cur();
    const pv = box.querySelector<HTMLElement>('.stylepreview')!;
    pv.style.fontFamily = FONTS.find(f => f.id === s.font)?.css ?? '';
    pv.style.transform = `scaleX(${s.width}) skewX(${-s.oblique}deg)`;
  };
  const save = () => {
    const s = cur();
    d.checkpoint();
    s.font = q<HTMLSelectElement>('font').value;
    s.height = Math.max(0, parseFloat(q<HTMLInputElement>('height').value) || 0);
    s.width = Math.max(0.1, parseFloat(q<HTMLInputElement>('width').value) || 1);
    s.oblique = Math.max(-85, Math.min(85, parseFloat(q<HTMLInputElement>('oblique').value) || 0));
    preview();
    ed.modified(); ed.redraw();
  };
  box.querySelectorAll<HTMLElement>('.form input, .form select').forEach(el => { el.onchange = save; });
  list.onchange = () => { sel = list.value; load(); };
  box.querySelector<HTMLButtonElement>('[data-a=new]')!.onclick = async () => {
    let n = 1;
    while (d.textStyles.some(s => s.name.toUpperCase() === `스타일${n}`.toUpperCase())) n++;
    const name = await askName('새 문자 스타일', `스타일${n}`);
    if (!name || d.textStyles.some(s => s.name.toUpperCase() === name.toUpperCase())) return;
    d.checkpoint();
    d.textStyles.push({ ...cur(), name } as TextStyle);
    sel = name; fill(); ed.modified();
  };
  box.querySelector<HTMLButtonElement>('[data-a=del]')!.onclick = () => {
    if (/^standard$/i.test(sel)) { ed.log('Standard 스타일은 삭제할 수 없습니다.'); return; }
    if (d.ents.some(e => e.type === 'text' && e.style?.toUpperCase() === sel.toUpperCase())) { ed.log(`"${sel}" 스타일은 사용 중이라 삭제할 수 없습니다.`); return; }
    d.checkpoint();
    d.textStyles = d.textStyles.filter(s => s.name !== sel);
    if (d.currentTextStyle === sel) d.currentTextStyle = 'Standard';
    sel = 'Standard'; fill(); ed.modified();
  };
  box.querySelector<HTMLButtonElement>('[data-a=cur]')!.onclick = () => { d.currentTextStyle = sel; fill(); refresh(); ed.log(`현재 문자 스타일: ${sel}`); };
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => { close(); refresh(); };
  fill();
}

const DIM_FIELDS: [keyof DimStyle, string, string][] = [
  ['txt', '문자 높이 (DIMTXT)', '0.1'],
  ['asz', '화살표 크기 (DIMASZ)', '0.1'],
  ['gap', '치수선과 문자 간격 (DIMGAP)', '0.1'],
  ['exo', '치수보조선 간격띄우기 (DIMEXO)', '0.1'],
  ['exe', '치수선 너머 연장 (DIMEXE)', '0.1'],
  ['dec', '소수점 자릿수 (DIMDEC)', '1'],
  ['scale', '전체 축척 (DIMSCALE)', 'any'],
];

function dimStyleDialog(ed: Editor, refresh: () => void) {
  const d = ed.d;
  if (!d.dimStyles.length) d.dimStyles.push({ ...DEFAULT_DIMSTYLE });
  let sel = (d.dimStyle(d.currentDimStyle) ?? d.dimStyles[0]).name;
  const { box, close } = modal(`
    <h3>치수 스타일 관리자 (DIMSTYLE)</h3>
    <div class="stylemgr">
      <div><select size="9" name="list" style="width:150px"></select>
        <div class="row" style="margin-top:6px"><button data-a="new">새로 만들기</button><button data-a="del">삭제</button></div></div>
      <div class="form" style="flex:1">
        ${DIM_FIELDS.map(([k, label, step]) => `<label>${label}<input name="${k}" type="number" step="${step}" min="0"/></label>`).join('')}
        <label>접미사 (DIMPOST, 예: mm)<input name="post"/></label>
      </div>
    </div>
    <p class="hint">값을 바꾸면 이 스타일을 쓰는 모든 치수가 바로 바뀝니다. 도면 축척이 1:50 이면 전체 축척을 50 으로 두세요.</p>
    <div class="row"><button class="primary" data-a="cur">현재로 설정</button><button data-a="ok">닫기</button></div>`, 540);
  const q = <T extends HTMLElement>(n: string) => box.querySelector(`[name=${n}]`) as T;
  const list = q<HTMLSelectElement>('list');
  const cur = () => d.dimStyle(sel) ?? d.dimStyles[0];
  const load = () => {
    const s = cur();
    for (const [k] of DIM_FIELDS) q<HTMLInputElement>(k).value = String(s[k]);
    q<HTMLInputElement>('post').value = s.post;
  };
  const fill = () => {
    list.innerHTML = d.dimStyles.map(s => `<option value="${esc(s.name)}">${s.name === d.currentDimStyle ? '✔ ' : ''}${esc(s.name)}</option>`).join('');
    list.value = sel;
    load();
  };
  const save = () => {
    const s = cur() as unknown as Record<string, number | string>;
    d.checkpoint();
    for (const [k] of DIM_FIELDS) {
      const v = parseFloat(q<HTMLInputElement>(k).value);
      if (v >= 0 && !(k === 'scale' && v === 0)) s[k] = k === 'dec' ? Math.min(8, Math.round(v)) : v;
    }
    s.post = q<HTMLInputElement>('post').value;
    refreshLeaders(d);
    ed.modified(); ed.redraw();
  };
  box.querySelectorAll<HTMLInputElement>('.form input').forEach(el => { el.onchange = save; });
  list.onchange = () => { sel = list.value; load(); };
  box.querySelector<HTMLButtonElement>('[data-a=new]')!.onclick = async () => {
    const name = await askName('새 치수 스타일 (선택한 스타일 복사)', `${sel} 사본`);
    if (!name || d.dimStyles.some(s => s.name.toUpperCase() === name.toUpperCase())) return;
    d.checkpoint();
    d.dimStyles.push({ ...cur(), name });
    sel = name; fill(); ed.modified();
  };
  box.querySelector<HTMLButtonElement>('[data-a=del]')!.onclick = () => {
    if (d.dimStyles.length <= 1) return;
    if (d.ents.some(e => e.type === 'dim' && e.style?.toUpperCase() === sel.toUpperCase())) { ed.log(`"${sel}" 치수 스타일은 사용 중이라 삭제할 수 없습니다.`); return; }
    d.checkpoint();
    d.dimStyles = d.dimStyles.filter(s => s.name !== sel);
    if (d.currentDimStyle === sel) d.currentDimStyle = d.dimStyles[0].name;
    sel = d.currentDimStyle; fill(); ed.modified();
  };
  box.querySelector<HTMLButtonElement>('[data-a=cur]')!.onclick = () => { d.currentDimStyle = sel; fill(); refresh(); ed.log(`현재 치수 스타일: ${sel}`); };
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => { close(); refresh(); };
  fill();
}

export function registerStyleCommands(refresh: () => void) {
  const LINETYPE: Cmd = async ed => linetypeDialog(ed, refresh);
  const LTSCALE: Cmd = async ed => {
    const v = await ed.getNumber('새 선종류 축척 비율 입력', ed.d.ltscale);
    if (!v || v <= 0) return;
    ed.d.checkpoint(); ed.d.ltscale = v; ed.modified(); ed.redraw();
  };
  const CELTYPE: Cmd = async ed => {
    const v = (await ed.getString('현재 선종류 (BYLAYER / BYBLOCK / 이름)', ed.d.currentLt))?.trim().toUpperCase();
    if (!v) return;
    if (v !== 'BYLAYER' && v !== 'BYBLOCK' && !LINETYPES[v]) { ed.log(`선종류 "${v}" 를 찾을 수 없습니다. 사용 가능: ${LT_NAMES.join(', ')}`); return; }
    ed.d.currentLt = v; refresh();
  };
  const STYLE: Cmd = async ed => textStyleDialog(ed, refresh);
  const DIMSTYLE: Cmd = async ed => dimStyleDialog(ed, refresh);
  const DIMSCALE: Cmd = async ed => {
    const s = ed.d.dimStyle(ed.d.currentDimStyle);
    if (!s) return;
    const v = await ed.getNumber(`치수 전체 축척 (${s.name})`, s.scale);
    if (!v || v <= 0) return;
    ed.d.checkpoint(); s.scale = v; refreshLeaders(ed.d); ed.modified(); ed.redraw();
    ed.log(`치수와 지시선의 문자 높이: ${s.txt * s.scale}`);
  };
  registerCommand({ name: 'LINETYPE', ko: '선종류 관리자', fn: LINETYPE, aliases: ['LT', 'LTYPE', 'DDLTYPE'] });
  registerCommand({ name: 'LTSCALE', ko: '선종류 축척', fn: LTSCALE, aliases: ['LTS'] });
  registerCommand({ name: 'CELTYPE', ko: '현재 선종류', fn: CELTYPE, aliases: [] });
  registerCommand({ name: 'STYLE', ko: '문자 스타일', fn: STYLE, aliases: ['ST', 'DDSTYLE'] });
  registerCommand({ name: 'DIMSTYLE', ko: '치수 스타일', fn: DIMSTYLE, aliases: ['D', 'DST', 'DDIM'] });
  registerCommand({ name: 'DIMSCALE', ko: '치수 축척', fn: DIMSCALE, aliases: [] });
}
