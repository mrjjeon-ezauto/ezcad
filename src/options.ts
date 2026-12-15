// OPTIONS dialog (AutoCAD-style tabs: 화면, 열기 및 저장, 제도, 선택, 사용자 기본 설정) and the right-click
// behaviour / shortcut menus it controls.
import { modal } from './dialogs';

export type RcIdle = 'repeat' | 'menu' | 'none';
export type RcEdit = 'repeat' | 'menu' | 'clear';
export type RcCmd = 'enter' | 'menu';

export interface Prefs {
  // 화면
  bg: string; crossPct: number; crossColor: string; markerColor: string; markerSize: number;
  gridSpacing: number; showGrid: boolean; layoutPaperShadow: boolean;
  // 열기 및 저장
  saveFormat: 'dwg' | 'dxf'; autosaveMin: number;
  // 제도
  aperture: number;
  // 선택
  pickbox: number; gripSize: number; gripColor: string; selColor: string; hoverHighlight: boolean; pickadd: boolean;
  // 사용자 기본 설정
  rcTime: boolean; rcLongMs: number; rcIdle: RcIdle; rcEdit: RcEdit; rcCmd: RcCmd;
  dblclickEdit: boolean; wheelReverse: boolean; wheelSpeed: number; middleDblExtents: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  bg: '#212830', crossPct: 5, crossColor: '#ffffff', markerColor: '#2dff6a', markerSize: 7,
  gridSpacing: 10, showGrid: true, layoutPaperShadow: true,
  saveFormat: 'dwg', autosaveMin: 10,
  aperture: 12,
  pickbox: 4.5, gripSize: 4, gripColor: '#3c78ff', selColor: '#4da3ff', hoverHighlight: true, pickadd: true,
  rcTime: false, rcLongMs: 250, rcIdle: 'repeat', rcEdit: 'menu', rcCmd: 'enter',
  dblclickEdit: true, wheelReverse: false, wheelSpeed: 1, middleDblExtents: true,
};

const KEY = 'ezcad.prefs';
export function loadPrefs(): Prefs {
  try {
    const s = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    return { ...DEFAULT_PREFS, ...(s ? JSON.parse(s) : {}) };
  } catch { return { ...DEFAULT_PREFS }; }
}
export function savePrefs(p: Prefs) { localStorage.setItem(KEY, JSON.stringify(p)); }

const BG_PRESETS: [string, string][] = [['#212830', '진회색 (기본)'], ['#000000', '검정 (AutoCAD 고전)'], ['#33393f', '회색'], ['#ffffff', '흰색'], ['#0b1e3a', '남색']];
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export interface OptionsHost {
  prefs: Prefs;
  apply: () => void;
  odaPath: string; dwgVersion: string; odaFound: string | null;
  saveOda: (path: string, version: string) => void;
  drafting: () => void; // opens DSETTINGS
  shortcuts: () => void; // opens ALIASEDIT
  units: () => void;
}

/** Right-click section, shared by OPTIONS and the shortcut window. */
export function rightClickHtml(p: Prefs): string {
  const opt = (v: string, cur: string, label: string) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
  return `
    <fieldset class="optset"><legend>마우스 오른쪽 버튼</legend>
      <label class="chk"><input type="checkbox" name="rcTime" ${p.rcTime ? 'checked' : ''}> 시간 감지: 짧게 누르면 Enter, 길게 누르면 바로가기 메뉴</label>
      <label>길게 누르는 시간 (ms)<input name="rcLongMs" type="number" min="100" max="2000" value="${p.rcLongMs}"></label>
      <label>기본 모드 (선택한 객체 없음, 명령 없음)<select name="rcIdle">${opt('repeat', p.rcIdle, '마지막 명령 반복')}${opt('menu', p.rcIdle, '바로가기 메뉴')}${opt('none', p.rcIdle, '아무 동작 안 함')}</select></label>
      <label>편집 모드 (객체 선택됨)<select name="rcEdit">${opt('menu', p.rcEdit, '바로가기 메뉴 (지우기·이동·복사…)')}${opt('repeat', p.rcEdit, '마지막 명령 반복')}${opt('clear', p.rcEdit, '선택 해제')}</select></label>
      <label>명령 모드 (명령 실행 중)<select name="rcCmd">${opt('enter', p.rcCmd, 'Enter (AutoCAD 기본)')}${opt('menu', p.rcCmd, '바로가기 메뉴 (옵션·객체 스냅 재지정)')}</select></label>
    </fieldset>
    <fieldset class="optset"><legend>마우스 기타</legend>
      <label class="chk"><input type="checkbox" name="dblclickEdit" ${p.dblclickEdit ? 'checked' : ''}> 더블클릭으로 편집 (문자·속성·뷰포트)</label>
      <label class="chk"><input type="checkbox" name="middleDblExtents" ${p.middleDblExtents ? 'checked' : ''}> 휠 버튼 더블클릭 = 전체 보기 (줌 범위)</label>
      <label class="chk"><input type="checkbox" name="wheelReverse" ${p.wheelReverse ? 'checked' : ''}> 휠 확대 방향 반대로</label>
      <label>휠 확대 속도 (0.3 ~ 3)<input name="wheelSpeed" type="number" step="0.1" min="0.3" max="3" value="${p.wheelSpeed}"></label>
    </fieldset>`;
}
/** Read the fields written by rightClickHtml (and any other prefs fields) from a form. */
export function readPrefFields(box: HTMLElement, p: Prefs) {
  box.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[name]').forEach(el => {
    const k = el.getAttribute('name') as keyof Prefs;
    if (!(k in p)) return;
    const cur = p[k];
    if (typeof cur === 'boolean') (p as unknown as Record<string, unknown>)[k] = (el as HTMLInputElement).checked;
    else if (typeof cur === 'number') { const n = parseFloat(el.value); if (isFinite(n)) (p as unknown as Record<string, unknown>)[k] = n; }
    else (p as unknown as Record<string, unknown>)[k] = el.value;
  });
}

export function optionsDialog(h: OptionsHost) {
  const p = h.prefs;
  const tabs: [string, string][] = [['disp', '화면표시'], ['save', '열기 및 저장'], ['draft', '제도'], ['sel', '선택'], ['user', '사용자 기본 설정']];
  const { box, close } = modal(`
    <h3>옵션 (OPTIONS)</h3>
    <div class="opttabs">${tabs.map(([k, t], i) => `<button data-tab="${k}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div>
    <div class="optpane" data-pane="disp">
      <fieldset class="optset"><legend>색상</legend>
        <label>모형 공간 배경<select name="bgPreset">${BG_PRESETS.map(([c, n]) => `<option value="${c}" ${c === p.bg ? 'selected' : ''}>${n}</option>`).join('')}<option value="custom" ${BG_PRESETS.some(b => b[0] === p.bg) ? '' : 'selected'}>직접 지정</option></select></label>
        <label>배경색 직접 지정<input type="color" name="bg" value="${p.bg}"></label>
        <label>십자선 색<input type="color" name="crossColor" value="${p.crossColor}"></label>
        <label>객체 스냅 표식 색<input type="color" name="markerColor" value="${p.markerColor}"></label>
      </fieldset>
      <fieldset class="optset"><legend>십자선·그리드</legend>
        <label>십자선 크기 (화면의 %, 100 = 전체)<input type="range" name="crossPct" min="1" max="100" value="${p.crossPct}"><span class="val">${p.crossPct}</span></label>
        <label class="chk"><input type="checkbox" name="showGrid" ${p.showGrid ? 'checked' : ''}> 그리드 표시 (F7)</label>
        <label>그리드 간격<input type="number" name="gridSpacing" min="0.01" step="any" value="${p.gridSpacing}"></label>
      </fieldset>
    </div>
    <div class="optpane hidden" data-pane="save">
      <fieldset class="optset"><legend>파일 저장</legend>
        <label>기본 저장 형식<select name="saveFormat"><option value="dwg" ${p.saveFormat === 'dwg' ? 'selected' : ''}>DWG (AutoCAD 도면)</option><option value="dxf" ${p.saveFormat === 'dxf' ? 'selected' : ''}>DXF</option></select></label>
        <label>DWG 버전<select name="dwgVersion">${['ACAD2018', 'ACAD2013', 'ACAD2010', 'ACAD2007', 'ACAD2004', 'ACAD2000'].map(v => `<option ${v === h.dwgVersion ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>ODA File Converter 경로 (비우면 자동 검색)<input name="odaPath" value="${esc(h.odaPath)}" placeholder="${esc(h.odaFound ?? '찾을 수 없음')}"></label>
      </fieldset>
      <fieldset class="optset"><legend>파일 안전 장치</legend>
        <label>자동 저장 간격 (분, 0 = 끔)<input type="number" name="autosaveMin" min="0" max="120" value="${p.autosaveMin}"></label>
        <p class="hint">자동 저장본은 원본 파일과 따로 보관됩니다. 프로그램이 갑자기 꺼졌다면 명령 AUTOSAVERESTORE(자동 저장 복구)로 되살립니다.</p>
      </fieldset>
    </div>
    <div class="optpane hidden" data-pane="draft">
      <fieldset class="optset"><legend>자동 스냅</legend>
        <label>조준창(Aperture) 크기 px<input type="range" name="aperture" min="4" max="40" value="${p.aperture}"><span class="val">${p.aperture}</span></label>
        <label>스냅 표식 크기 px<input type="range" name="markerSize" min="3" max="16" value="${p.markerSize}"><span class="val">${p.markerSize}</span></label>
      </fieldset>
      <div class="row left"><button data-a="dsettings">제도 설정 (객체 스냅·극좌표·추적)…</button><button data-a="units">단위…</button></div>
    </div>
    <div class="optpane hidden" data-pane="sel">
      <fieldset class="optset"><legend>선택</legend>
        <label>선택 상자(Pickbox) 크기 px<input type="range" name="pickbox" min="2" max="15" value="${p.pickbox}"><span class="val">${p.pickbox}</span></label>
        <label class="chk"><input type="checkbox" name="pickadd" ${p.pickadd ? 'checked' : ''}> 클릭할 때마다 선택에 추가 (끄면 Shift+클릭으로 추가)</label>
        <label class="chk"><input type="checkbox" name="hoverHighlight" ${p.hoverHighlight ? 'checked' : ''}> 선택 미리보기 (마우스를 올리면 강조)</label>
        <label>선택한 객체 색<input type="color" name="selColor" value="${p.selColor}"></label>
      </fieldset>
      <fieldset class="optset"><legend>그립</legend>
        <label>그립 크기 px<input type="range" name="gripSize" min="2" max="10" value="${p.gripSize}"><span class="val">${p.gripSize}</span></label>
        <label>그립 색<input type="color" name="gripColor" value="${p.gripColor}"></label>
      </fieldset>
    </div>
    <div class="optpane hidden" data-pane="user">
      ${rightClickHtml(p)}
      <div class="row left"><button data-a="shortcuts">단축키 설정 (ALIASEDIT)…</button></div>
    </div>
    <div class="row"><button data-a="reset">기본값으로</button><span style="flex:1"></span><button class="primary" data-a="ok">확인</button><button data-a="apply">적용</button><button data-a="cancel">취소</button></div>`, 560);
  box.classList.add('optdlg');
  box.querySelectorAll<HTMLButtonElement>('.opttabs button').forEach(b => b.onclick = () => {
    box.querySelectorAll('.opttabs button').forEach(x => x.classList.toggle('on', x === b));
    box.querySelectorAll<HTMLElement>('.optpane').forEach(pn => pn.classList.toggle('hidden', pn.dataset.pane !== b.dataset.tab));
  });
  box.querySelectorAll('input,select').forEach(i => i.addEventListener('keydown', ev => ev.stopPropagation()));
  box.querySelectorAll<HTMLInputElement>('input[type=range]').forEach(r => r.addEventListener('input', () => { const v = r.parentElement?.querySelector('.val'); if (v) v.textContent = r.value; }));
  const preset = box.querySelector<HTMLSelectElement>('[name=bgPreset]')!, bgIn = box.querySelector<HTMLInputElement>('[name=bg]')!;
  preset.onchange = () => { if (preset.value !== 'custom') bgIn.value = preset.value; };
  const apply = () => {
    readPrefFields(box, p);
    const oda = box.querySelector<HTMLInputElement>('[name=odaPath]')!.value.trim();
    const ver = box.querySelector<HTMLSelectElement>('[name=dwgVersion]')!.value;
    h.saveOda(oda, ver);
    savePrefs(p);
    h.apply();
  };
  box.querySelector<HTMLButtonElement>('[data-a=apply]')!.onclick = apply;
  box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = () => { apply(); close(); };
  box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
  box.querySelector<HTMLButtonElement>('[data-a=reset]')!.onclick = () => { Object.assign(p, DEFAULT_PREFS); savePrefs(p); h.apply(); close(); optionsDialog(h); };
  box.querySelector<HTMLButtonElement>('[data-a=dsettings]')!.onclick = () => { apply(); close(); h.drafting(); };
  box.querySelector<HTMLButtonElement>('[data-a=units]')!.onclick = () => { apply(); close(); h.units(); };
  box.querySelector<HTMLButtonElement>('[data-a=shortcuts]')!.onclick = () => { apply(); close(); h.shortcuts(); };
}

// ---------------- shortcut (context) menu ----------------
export type MenuItem = { label: string; fn?: () => void; hint?: string; disabled?: boolean } | '-';
let openMenu: HTMLElement | null = null;
export function closeMenu() { openMenu?.remove(); openMenu = null; }
export function showMenu(x: number, y: number, items: MenuItem[]) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'ctxmenu';
  for (const it of items) {
    if (it === '-') { const s = document.createElement('div'); s.className = 'sep'; m.appendChild(s); continue; }
    const b = document.createElement('button');
    b.innerHTML = `<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}`;
    b.disabled = !!it.disabled;
    b.onclick = () => { closeMenu(); it.fn?.(); };
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(x, window.innerWidth - r.width - 4)}px`;
  m.style.top = `${Math.min(y, window.innerHeight - r.height - 4)}px`;
  openMenu = m;
}
if (typeof window !== 'undefined') {
  window.addEventListener('mousedown', ev => { if (openMenu && !openMenu.contains(ev.target as Node)) closeMenu(); }, true);
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeMenu(); }, true);
}
