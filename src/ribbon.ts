// AutoCAD-style ribbon: tabs in the top bar, each tab shows its panels.
// A panel has a few large buttons, stacks of small buttons (3 per column) and a ▾ overflow with more commands,
// so many commands are available while the visible part stays simple.
import { COMMANDS } from './commands';
import { icon } from './icons';

export interface Panel {
  title: string;
  large?: string[];
  small?: string[];
  more?: string[];
  /** Custom content (e.g. layer selectors). */
  custom?: () => HTMLElement;
}
export interface Tab { id: string; title: string; panels: Panel[] }

export const TABS: Tab[] = [
  {
    id: 'home', title: '홈', panels: [
      { title: '그리기', large: ['LINE', 'PLINE', 'CIRCLE', 'ARC'], small: ['RECTANG', 'POLYGON', 'ELLIPSE', 'HATCH', 'SPLINE', 'POINT'], more: ['XLINE', 'RAY', 'DONUT', 'REVCLOUD', 'DIVIDE', 'MEASURE', 'BOUNDARY', 'WIPEOUT', 'TABLE'] },
      { title: '수정', large: ['MOVE', 'COPY', 'STRETCH'], small: ['ROTATE', 'MIRROR', 'SCALE', 'TRIM', 'EXTEND', 'OFFSET', 'FILLET', 'CHAMFER', 'ARRAY'], more: ['PEDIT', 'ALIGN', 'OVERKILL', 'BREAK', 'BREAKATPOINT', 'JOIN', 'EXPLODE', 'LENGTHEN', 'ERASE', 'DRAWORDER'] },
      { title: '주석', large: ['TEXT', 'DIMLINEAR'], small: ['MTEXT', 'LEADER', 'DIMRADIUS'], more: ['DIMALIGNED', 'DIMDIAMETER', 'DIMANGULAR', 'DIMORDINATE', 'QDIM', 'DIMCONTINUE', 'DIMBASELINE', 'TEXTEDIT', 'FIND', 'TABLE'] },
      { title: '도면층', small: ['LAYOFF', 'LAYISO', 'LAYON'], more: ['LAYLCK', 'LAYULK', 'LAYCUR', 'LAYMCUR', 'LAYMCH'] },
      { title: '블록', large: ['INSERT'], small: ['BLOCK', 'ATTEDIT'] },
      { title: '특성', large: ['PROPERTIES', 'MATCHPROP'], small: ['LINETYPE', 'LTSCALE', 'LIST', 'CHPROP'] },
      { title: '클립보드', large: ['PASTECLIP'], small: ['COPYCLIP', 'CUTCLIP', 'COPYBASE'], more: ['PASTEORIG'] },
      { title: '그룹', large: ['GROUP'], small: ['UNGROUP'] },
      { title: '유틸리티', small: ['DIST', 'AREA', 'QSELECT'], more: ['ID', 'FIND', 'PURGE', 'OVERKILL', 'SELECTALL', 'ZOOM', 'ZOOMEXTENTS', 'PAN'] },
    ],
  },
  {
    id: 'insert', title: '삽입', panels: [
      { title: '블록', large: ['INSERT', 'BLOCK'], small: ['WBLOCK', 'EXPLODE'] },
      { title: '블록 정의', large: ['ATTDEF', 'BATTMAN'], small: ['ATTEDIT', 'ATTSYNC'] },
      { title: '참조', large: ['XATTACH', 'XREF'] },
      { title: '가져오기', large: ['PDFIMPORT', 'OPEN'] },
      { title: '클립보드', large: ['PASTECLIP'], small: ['PASTEORIG', 'COPYCLIP', 'COPYBASE'] },
    ],
  },
  {
    id: 'annotate', title: '주석', panels: [
      { title: '문자', large: ['MTEXT', 'TEXT'], small: ['TEXTEDIT', 'FIND'] },
      { title: '치수', large: ['DIMLINEAR', 'QDIM'], small: ['DIMALIGNED', 'DIMRADIUS', 'DIMDIAMETER', 'DIMANGULAR', 'DIMORDINATE', 'DIMCONTINUE'], more: ['DIMBASELINE'] },
      { title: '스타일', large: ['STYLE', 'DIMSTYLE'], small: ['LINETYPE', 'LTSCALE', 'DIMSCALE'] },
      { title: '지시선', large: ['LEADER'] },
      { title: '마크업', large: ['REVCLOUD', 'WIPEOUT'], small: ['HATCH', 'BOUNDARY'] },
      { title: '표 · 도곽', large: ['TABLE', 'TITLEBLOCK'], small: ['BOM', 'IOLIST', 'CROSSREF'] },
    ],
  },
  {
    id: 'elec', title: '전기', panels: [
      { title: '회로', large: ['SYMPALETTE', 'WIRE', 'WIRENO'], small: ['LADDER', 'JUNCTION', 'ATTEDIT'], more: ['SYMBOL'] },
      { title: '전원·보호', large: ['S_MCCB', 'S_MCCB3'], small: ['S_ELB', 'S_FUSE', 'S_THR', 'S_THR3', 'S_MC3', 'S_TR'], more: ['S_DS', 'S_CT', 'S_SPD', 'S_GND', 'S_PE'] },
      { title: '접점·스위치', large: ['S_NO', 'S_NC'], small: ['S_PB_NO', 'S_PB_NC', 'S_EMG', 'S_SS', 'S_TIMER_NO', 'S_TIMER_NC'], more: ['S_THR_NC', 'S_LS', 'S_PS', 'S_TS', 'S_FLS', 'S_FOOT', 'S_PROX', 'S_PHOTO'] },
      { title: '코일·부하', large: ['S_COIL', 'S_MC'], small: ['S_TIMER', 'S_LAMP', 'S_MOTOR', 'S_SOL', 'S_HEATER', 'S_BUZZER'], more: ['S_SSR', 'S_INV', 'S_FAN', 'S_BRAKE', 'S_HORN'] },
      { title: 'PLC·계측', large: ['S_PLC_IN', 'S_PLC_OUT'], small: ['S_PLC_AI', 'S_PLC_AO', 'S_AM', 'S_VM', 'S_TC', 'S_PSU'], more: ['S_WHM', 'S_TCPL', 'S_RES', 'S_CAP', 'S_DIODE', 'S_LED', 'S_BATT', 'S_TERM', 'S_CONN', 'S_OFFPAGE'] },
      { title: '보고서', large: ['BOM'], small: ['IOLIST', 'CROSSREF'] },
      { title: '도면', large: ['TITLEBLOCK', 'DRAWFRAME'] },
    ],
  },
  {
    id: 'output', title: '출력', panels: [
      { title: '출력', large: ['PLOT'] },
      { title: '변환', large: ['PDFIMPORT'], small: ['SAVEAS'] },
    ],
  },
  {
    id: 'layout', title: '배치', panels: [
      { title: '배치', large: ['NEWLAYOUT', 'PAGESETUP'], small: ['LAYOUT', 'MODEL', 'TITLEBLOCK'] },
      { title: '뷰포트', large: ['MVIEW', 'VPSCALE'], small: ['MSPACE', 'PSPACE', 'VPMAX'] },
      { title: '출력', large: ['PLOT'], small: [] },
    ],
  },
  {
    id: 'mech', title: '기계', panels: [
      { title: '체결 부품', large: ['MBOLT', 'MSCREW'], small: ['MNUT', 'MWASHER', 'MHOLE'] },
      { title: '기계 요소', large: ['MBEARING'], small: ['FILLET', 'CHAMFER', 'HATCH'] },
      { title: '중심선', large: ['CENTERMARK', 'CENTERLINE'] },
      { title: '치수', large: ['DIMLINEAR', 'QDIM'], small: ['DIMDIAMETER', 'DIMRADIUS', 'DIMANGULAR', 'DIMORDINATE', 'DIMBASELINE', 'DIMCONTINUE'] },
      { title: '기호', large: ['TOLERANCE', 'ROUGHNESS', 'WELD'], small: ['DATUM', 'BALLOON', 'SECTIONMARK'], more: ['LEADER', 'REVCLOUD'] },
      { title: '도면', large: ['DRAWFRAME', 'PARTSLIST'], small: ['VIEWBASE', 'TABLE', 'MASSPROP'] },
    ],
  },
  {
    id: 'solid', title: '3D', panels: [
      { title: '기본 솔리드', large: ['BOX', 'CYLINDER', 'SPHERE'], small: ['CONE', 'WEDGE', 'TORUS'] },
      { title: '솔리드 만들기', large: ['EXTRUDE', 'REVOLVE'], small: ['BOUNDARY'] },
      { title: '부울', large: ['UNION', 'SUBTRACT'], small: ['INTERSECT'] },
      { title: '3D 수정', large: ['3DMOVE', 'ROTATE3D'], small: ['MASSPROP', 'PROPERTIES'] },
      { title: '3D 보기', large: ['3DORBIT', 'PLAN'], small: ['VSCURRENT', 'VIEWSW', 'VIEWFRONT'] },
      { title: '2D 도면 만들기', large: ['VIEWBASE', 'FLATSHOT'] },
    ],
  },
  {
    id: 'view', title: '보기', panels: [
      { title: '탐색', large: ['ZOOMEXTENTS', 'PAN'], small: ['ZOOM', 'REGEN'] },
      { title: '도면', large: ['NEW'], small: ['NEXTDOC', 'PREVDOC', 'CLOSE'], more: ['CLOSEALL'] },
      { title: '팔레트', large: ['PROPERTIES', 'LAYER'], small: ['SYMPALETTE'] },
      { title: '화면', large: ['CLEANSCREEN'], small: ['RIBBON', 'COMMANDLINE'] },
      { title: '조회', large: ['LIST'], small: ['DIST', 'AREA', 'ID'] },
      { title: '도구', large: ['ALIASEDIT', 'OPTIONS'], small: ['HELP', 'ABOUT'] },
    ],
  },
];

/** Items of the application menu (EZCAD ▾). */
export const APP_MENU = ['NEW', 'OPEN', 'QSAVE', 'SAVEAS', '-', 'PLOT', 'PDFIMPORT', '-', 'CLOSE', 'CLOSEALL', '-', 'ALIASEDIT', 'OPTIONS', 'ABOUT'];
/** Quick access toolbar. */
export const QUICK = ['NEW', 'OPEN', 'QSAVE', 'UNDO', 'REDO', 'PLOT'];

const def = (name: string) => COMMANDS.find(c => c.name === name);
const tip = (name: string) => { const d = def(name); return d ? `${d.ko} (${name}${d.aliases.length ? ', ' + d.aliases[0] : ''})` : name; };

export interface RibbonHost {
  run: (name: string) => void;
  layerPanel: () => HTMLElement;
  active: () => string | null;
  /** Called when docked panels change the drawing area size. */
  layoutChanged?: () => void;
}

let current = localStorage.getItem('ezcad.ribtab') || 'home';
let popup: HTMLElement | null = null;
const closePopup = () => { popup?.remove(); popup = null; };
window.addEventListener('mousedown', ev => { if (popup && !popup.contains(ev.target as Node) && !(ev.target as HTMLElement).closest?.('.rmore, .appmenu-btn')) closePopup(); }, true);
window.addEventListener('keydown', ev => { if (ev.key === 'Escape') closePopup(); }, true);

function bigBtn(name: string, h: RibbonHost): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'rbtn big';
  b.dataset.cmd = name;
  b.title = tip(name);
  b.innerHTML = icon(name) + `<span>${def(name)?.ko ?? name}</span>`;
  b.onclick = () => { closePopup(); h.run(name); };
  return b;
}
function smallBtn(name: string, h: RibbonHost): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'rbtn small';
  b.dataset.cmd = name;
  b.title = tip(name);
  b.innerHTML = icon(name) + `<span>${def(name)?.ko ?? name}</span>`;
  b.onclick = () => { closePopup(); h.run(name); };
  return b;
}

function showPopup(anchor: HTMLElement, items: string[], h: RibbonHost, cls = 'rpopup') {
  closePopup();
  const p = document.createElement('div');
  p.className = cls;
  for (const it of items) {
    if (it === '-') { const s = document.createElement('div'); s.className = 'sep'; p.appendChild(s); continue; }
    p.appendChild(smallBtn(it, h));
  }
  const r = anchor.getBoundingClientRect();
  p.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - 230))}px`;
  p.style.top = `${r.bottom + 2}px`;
  document.body.appendChild(p);
  popup = p;
}

export function renderTabs(h: RibbonHost, onTabClick: (sameTab: boolean) => void) {
  const bar = document.querySelector('#ribtabs') as HTMLElement;
  bar.innerHTML = '';
  for (const t of TABS) {
    const b = document.createElement('button');
    b.className = 'ribtab' + (t.id === current ? ' on' : '');
    b.textContent = t.title;
    b.onclick = () => {
      const same = t.id === current;
      current = t.id;
      localStorage.setItem('ezcad.ribtab', current);
      renderTabs(h, onTabClick);
      renderRibbon(h);
      onTabClick(same);
    };
    bar.appendChild(b);
  }
}

export function renderRibbon(h: RibbonHost) {
  closePopup();
  const rib = document.querySelector('#ribbon') as HTMLElement;
  rib.innerHTML = '';
  const tab = TABS.find(t => t.id === current) ?? TABS[0];
  for (const p of tab.panels) {
    if (floats.some(f => f.tab === tab.id && f.title === p.title)) continue;
    const grp = document.createElement('div');
    grp.className = 'rgroup';
    const body = document.createElement('div');
    body.className = 'rbody';
    if (p.title === '도면층' && !p.large) body.appendChild(h.layerPanel());
    for (const n of p.large ?? []) if (def(n)) body.appendChild(bigBtn(n, h));
    const small = (p.small ?? []).filter(def);
    for (let i = 0; i < small.length; i += 3) {
      const col = document.createElement('div');
      col.className = 'rcol';
      for (const n of small.slice(i, i + 3)) col.appendChild(smallBtn(n, h));
      body.appendChild(col);
    }
    grp.appendChild(body);
    const t = document.createElement('div');
    t.className = 'rtitle';
    t.textContent = p.title;
    const more = (p.more ?? []).filter(def);
    if (more.length) {
      const m = document.createElement('button');
      m.className = 'rmore';
      m.textContent = '▾';
      m.title = '명령 더 보기';
      m.onclick = () => (popup ? closePopup() : showPopup(grp, more, h));
      t.appendChild(m);
    }
    const tear = document.createElement('button');
    tear.className = 'rtear';
    tear.textContent = '⇱';
    tear.title = '이 그룹을 떠 있는 창으로 떼어내기 (끌어서 왼쪽·오른쪽 가장자리에 붙일 수 있음)';
    tear.onclick = ev => {
      const r = grp.getBoundingClientRect();
      floats.push({ tab: tab.id, title: p.title, mode: 'float', x: Math.round(r.left), y: Math.round(r.bottom + 8), w: 200, h: 0 });
      saveFloats(); renderRibbon(h); renderFloats(h); void ev;
    };
    t.prepend(tear);
    grp.appendChild(t);
    rib.appendChild(grp);
  }
  highlight(h);
}

// ---------------- floating / docked panels (AutoCAD floating ribbon panels) ----------------
export interface FloatState { tab: string; title: string; mode: 'float' | 'left' | 'right'; x: number; y: number; w: number; h: number }
const FLOAT_KEY = 'ezcad.floats';
let floats: FloatState[] = (() => { try { const v = JSON.parse(localStorage.getItem(FLOAT_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } })();
const saveFloats = () => localStorage.setItem(FLOAT_KEY, JSON.stringify(floats));
export function resetFloats(h: RibbonHost) { floats = []; saveFloats(); renderRibbon(h); renderFloats(h); }

export function renderFloats(h: RibbonHost) {
  document.querySelectorAll('.fpanel').forEach(x => x.remove());
  const docks = { left: document.querySelector('#dockL') as HTMLElement | null, right: document.querySelector('#dockR') as HTMLElement | null };
  for (const f of floats) {
    const tab = TABS.find(t => t.id === f.tab);
    const p = tab?.panels.find(x => x.title === f.title);
    if (!tab || !p) continue;
    const el = document.createElement('div');
    el.className = `fpanel ${f.mode}`;
    const head = document.createElement('div');
    head.className = 'fhead';
    head.innerHTML = `<span title="${tab.title} 탭">${p.title}</span>`;
    const btn = (txt: string, title: string, fn: () => void) => {
      const b = document.createElement('button'); b.textContent = txt; b.title = title;
      b.onmousedown = ev => ev.stopPropagation();
      b.onclick = () => { fn(); saveFloats(); renderRibbon(h); renderFloats(h); };
      head.appendChild(b);
    };
    btn('◀', '왼쪽에 붙이기', () => { f.mode = 'left'; });
    btn('▶', '오른쪽에 붙이기', () => { f.mode = 'right'; });
    if (f.mode !== 'float') btn('⧉', '떠 있는 창으로', () => { f.mode = 'float'; });
    btn('✕', '리본으로 되돌리기', () => { floats = floats.filter(x => x !== f); });
    const body = document.createElement('div');
    body.className = 'fbody';
    for (const n of [...(p.large ?? []), ...(p.small ?? []), ...(p.more ?? [])]) if (def(n)) body.appendChild(smallBtn(n, h));
    el.append(head, body);
    if (f.mode === 'float' || !docks[f.mode]) {
      el.style.left = `${Math.max(0, Math.min(f.x, window.innerWidth - 80))}px`;
      el.style.top = `${Math.max(30, Math.min(f.y, window.innerHeight - 40))}px`;
      el.style.width = `${f.w}px`;
      if (f.h) el.style.height = `${f.h}px`;
      document.body.appendChild(el);
      new ResizeObserver(() => { if (el.isConnected && el.offsetWidth) { f.w = el.offsetWidth; f.h = el.offsetHeight; saveFloats(); } }).observe(el);
    } else {
      el.style.width = `${f.w}px`;
      docks[f.mode]!.appendChild(el);
      new ResizeObserver(() => { if (el.isConnected && el.offsetWidth) { f.w = el.offsetWidth; saveFloats(); } }).observe(el);
    }
    // drag the title bar: move; drop at the left / right edge of the drawing area to dock
    head.onmousedown = ev => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      if (f.mode !== 'float') { f.mode = 'float'; f.x = r.left; f.y = r.top; saveFloats(); renderFloats(h); h.layoutChanged?.(); }
      const cur = [...document.querySelectorAll<HTMLElement>('.fpanel')].find(x => x.querySelector('.fhead span')?.textContent === p.title && x.classList.contains('float')) ?? el;
      const wa = (document.querySelector('#workarea') as HTMLElement).getBoundingClientRect();
      const hint = document.createElement('div'); hint.className = 'dockhint'; document.body.appendChild(hint);
      let side: 'left' | 'right' | null = null;
      const move = (e: MouseEvent) => {
        f.x = e.clientX - dx; f.y = e.clientY - dy;
        cur.style.left = `${f.x}px`; cur.style.top = `${f.y}px`;
        side = e.clientX < wa.left + 40 ? 'left' : e.clientX > wa.right - 40 ? 'right' : null;
        hint.style.display = side ? 'block' : 'none';
        if (side) Object.assign(hint.style, { left: `${side === 'left' ? wa.left : wa.right - 60}px`, top: `${wa.top}px`, height: `${wa.height}px` });
      };
      const up = () => {
        window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); hint.remove();
        if (side) f.mode = side;
        saveFloats(); renderFloats(h); h.layoutChanged?.();
      };
      window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    };
  }
  for (const d of Object.values(docks)) d?.classList.toggle('empty', !d.children.length);
  highlight(h);
  h.layoutChanged?.();
}

export function renderAppBar(h: RibbonHost) {
  const m = document.querySelector('#appmenu') as HTMLElement;
  m.innerHTML = '';
  const b = document.createElement('button');
  b.className = 'appmenu-btn';
  b.innerHTML = 'EZCAD <small>▾</small>';
  b.title = '파일 메뉴';
  b.onclick = () => (popup ? closePopup() : showPopup(b, APP_MENU.filter(n => n === '-' || def(n)), h, 'rpopup appmenu'));
  m.appendChild(b);
  const q = document.querySelector('#qat') as HTMLElement;
  q.innerHTML = '';
  for (const n of QUICK) {
    if (!def(n)) continue;
    const x = document.createElement('button');
    x.className = 'qbtn';
    x.title = tip(n);
    x.innerHTML = icon(n);
    x.onclick = () => h.run(n);
    q.appendChild(x);
  }
}

export function highlight(h: RibbonHost) {
  const a = h.active();
  document.querySelectorAll<HTMLElement>('.rbtn').forEach(b => b.classList.toggle('active', b.dataset.cmd === a));
}
