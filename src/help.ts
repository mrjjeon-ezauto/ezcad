// HELP (F1): EZCAD help window. Topics on how to work, plus a searchable command reference built from the live
// command list (names, aliases, keyboard shortcuts, where the command sits on the ribbon). F1 during a command
// opens that command's page.
import { COMMANDS, type CmdDef } from './commands';
import { TABS } from './ribbon';
import { keyMap } from './shortcuts';
import { modal } from './dialogs';
import { DESC } from './desc';


interface Topic { id: string; title: string; html: string }
const k = (s: string) => `<kbd>${s}</kbd>`;
const c = (s: string) => `<a class="hcmd" data-cmd="${s}">${s}</a>`;

const TOPICS: Topic[] = [
  {
    id: 'start', title: '시작하기', html: `
    <p>EZCAD 는 AutoCAD 와 같은 방식으로 쓰는 2D CAD 입니다. 명령은 세 가지 방법으로 실행합니다.</p>
    <ol><li>위쪽 <b>리본</b>의 아이콘을 누릅니다 (홈 · 삽입 · 주석 · 전기 · 기계 …).</li>
    <li>아래쪽 <b>명령창</b>에 명령 이름이나 별칭을 입력하고 ${k('Enter')} 또는 ${k('Space')} 를 누릅니다. 예: <code>L</code> 선, <code>C</code> 원, <code>TR</code> 자르기, <code>CO</code> 복사.</li>
    <li>단축키를 누릅니다. 예: ${k('Ctrl+S')} 저장, ${k('Ctrl+Z')} 되돌리기, ${k('Ctrl+1')} 특성.</li></ol>
    <p>명령은 명령창 위의 안내(프롬프트)대로 점을 찍거나 값을 입력하면 됩니다. ${k('Esc')} 는 취소, 명령이 없을 때 ${k('Enter')}/${k('Space')} 는 마지막 명령 반복입니다.</p>
    <p>모르는 명령은 이 창 왼쪽의 <b>명령 찾아보기</b>에서 한글로 검색할 수 있습니다 (예: "자르기", "치수"). 명령을 쓰는 도중 ${k('F1')} 을 누르면 그 명령 설명이 바로 열립니다.</p>` },
  {
    id: 'screen', title: '화면 구성', html: `
    <ul><li><b>리본</b>: 탭별로 명령 묶음이 있습니다. ▾ 를 누르면 더 많은 명령이 나옵니다. 아이콘을 끌어 순서를 바꾸거나, 오른쪽 클릭으로 사용자 설정할 수 있습니다. ${c('RIBBON')} 으로 크기 변경.</li>
    <li><b>도면 탭</b>: 여러 도면을 동시에 열어 탭으로 오갑니다 (${k('Ctrl+Tab')}). 탭끼리 복사·붙여넣기가 됩니다.</li>
    <li><b>명령창 / 명령 기록</b>: 아래쪽. 경계선을 끌어 높이를 바꾸고, 더블클릭이나 ${k('Ctrl+9')} 로 접습니다.</li>
    <li><b>상태 표시줄</b>: 맨 아래. 좌표, 버전, 스냅·직교 등 제도 도구 버튼.</li>
    <li><b>특성 · 도면층 패널</b>: 옆쪽. 가장자리를 끌어 폭을 바꾸고, 띄우거나 좌우에 붙일 수 있습니다. 배치가 엉키면 ${c('RESETUI')}.</li>
    <li>${k('Ctrl+0')} (${c('CLEANSCREEN')}) 은 도면 영역을 넓게 씁니다.</li></ul>` },
  {
    id: 'mouse', title: '마우스와 화면 이동', html: `
    <table class="htab">
    <tr><td>휠 굴리기</td><td>커서 위치를 중심으로 확대·축소 (방향·속도는 ${c('OPTIONS')})</td></tr>
    <tr><td>가운데 버튼 끌기</td><td>화면 이동 (초점 이동)</td></tr>
    <tr><td>가운데 버튼 두 번 클릭</td><td>도면 전체 보기</td></tr>
    <tr><td>왼쪽 클릭</td><td>객체 선택 / 점 찍기</td></tr>
    <tr><td>왼쪽 → 오른쪽 끌기</td><td>윈도우 선택 (창 안에 완전히 들어간 것만)</td></tr>
    <tr><td>오른쪽 → 왼쪽 끌기</td><td>크로싱 선택 (창에 걸친 것도 모두)</td></tr>
    <tr><td>${k('Shift')} + 클릭</td><td>선택에서 빼기</td></tr>
    <tr><td>오른쪽 클릭</td><td>Enter (명령 중) / 바로가기 메뉴. 동작은 ${c('ALIASEDIT')} 에서 정합니다.</td></tr>
    <tr><td>문자 더블클릭</td><td>그 자리에서 문자 고치기</td></tr>
    <tr><td>선택 후 파란 그립 클릭</td><td>점 끌어 늘이기·이동</td></tr></table>` },
  {
    id: 'input', title: '좌표와 값 입력', html: `
    <p>점을 물을 때 마우스 대신 명령창에 입력할 수 있습니다.</p>
    <table class="htab">
    <tr><td><code>100,50</code></td><td>절대 좌표 (X=100, Y=50)</td></tr>
    <tr><td><code>@100,50</code></td><td>마지막 점에서 X로 100, Y로 50 떨어진 점</td></tr>
    <tr><td><code>@200&lt;30</code></td><td>마지막 점에서 거리 200, 각도 30° 인 점</td></tr>
    <tr><td><code>150</code></td><td>직접 거리 입력: 마우스 방향으로 150 (직교 ${k('F8')} 와 함께 쓰면 편합니다)</td></tr></table>
    <p>[ ] 안의 옵션은 괄호 속 글자만 입력하면 됩니다. 예: "[지름(D)]" 이면 <code>D</code>. &lt; &gt; 안의 값은 ${k('Enter')} 만 누르면 그대로 씁니다.</p>` },
  {
    id: 'aids', title: '제도 도구 (스냅·직교)', html: `
    <table class="htab">
    <tr><td>${k('F3')}</td><td>객체 스냅 켜기/끄기 (끝점, 중간점, 중심, 교차점, 수직, 접점 …)</td></tr>
    <tr><td>${k('F7')}</td><td>그리드 표시</td></tr>
    <tr><td>${k('F8')}</td><td>직교 모드 (수평·수직으로만)</td></tr>
    <tr><td>${k('F9')}</td><td>그리드 스냅</td></tr>
    <tr><td>${k('F10')}</td><td>극좌표 추적 (정해진 각도로 끌림)</td></tr>
    <tr><td>${k('F11')}</td><td>객체 스냅 추적</td></tr></table>
    <p>스냅 종류와 간격은 ${c('DSETTINGS')} 에서, 상태 표시줄 버튼을 오른쪽 클릭해서도 바꿀 수 있습니다.</p>` },
  {
    id: 'find', title: '찾기 및 바꾸기', html: `
    <p>${c('FIND')} (별칭 <code>FND</code>, 리본 홈 › 주석 ▾ / 주석 › 문자) 는 도면 안의 글자를 찾아 바꿉니다.</p>
    <h4>찾는 곳</h4>
    <ul><li><b>문자·여러 줄 문자</b>: TEXT, MTEXT</li>
    <li><b>치수 문자</b>: 측정값 대신 직접 써 넣은(재지정한) 치수 문자</li>
    <li><b>블록 속성 값</b>: 심볼의 TAG, SPEC 같은 속성 값 (전기 심볼 번호 일괄 변경에 편리)</li>
    <li><b>블록·표 안의 문자</b>: 표, 도곽, 블록 정의 안의 문자. 바꾸면 그 블록의 <u>모든 사본</u>이 함께 바뀝니다.</li></ul>
    <p>찾을 위치는 <b>현재 도면 전체</b> 또는 <b>선택한 객체</b>입니다. 창을 열기 전에 객체를 골라 두면 선택 범위로 시작합니다. 문자 하나를 골라 두면 그 내용이 찾을 문자로 미리 들어갑니다.</p>
    <h4>버튼</h4>
    <table class="htab">
    <tr><td>찾기</td><td>모든 결과를 목록으로 보여 주고 첫 결과로 화면을 옮깁니다.</td></tr>
    <tr><td>◀ 이전 / 다음 ▶</td><td>결과를 하나씩 오가며 화면을 옮깁니다. 입력칸에서 ${k('Enter')} = 다음, ${k('Shift+Enter')} = 이전.</td></tr>
    <tr><td>바꾸기</td><td>지금 결과 하나만 바꾸고 다음으로 갑니다. (찾아 바꾸기)</td></tr>
    <tr><td>모두 바꾸기</td><td>목록의 모든 결과를 한 번에 바꿉니다. (일괄 바꾸기) ${k('Ctrl+Z')} 한 번으로 전부 되돌립니다.</td></tr>
    <tr><td>모두 선택</td><td>찾은 객체를 모두 선택하고 창을 닫습니다 → 이어서 이동·특성 변경 등을 할 수 있습니다.</td></tr></table>
    <h4>옵션</h4>
    <ul><li><b>대소문자 구분</b>: 끄면 <code>mc</code> 로 <code>MC</code> 도 찾습니다.</li>
    <li><b>단어 단위로만</b>: <code>MC1</code> 을 찾을 때 <code>MC10</code>, <code>MC11</code> 은 빼고 찾습니다.</li>
    <li><b>와일드카드</b>: <code>*</code> = 아무 문자열, <code>?</code> = 아무 한 글자. 예: <code>MC-?</code> → MC-1, MC-A …, <code>R*V</code> → R24V, R220V …</li></ul>
    <p>잠기거나 꺼진 도면층의 문자는 찾기만 하고 바꾸지 않습니다. 찾기 창은 화면 오른쪽에 떠 있어서, 열어 둔 채로 휠로 확대·이동하며 확인할 수 있습니다.</p>` },
  {
    id: 'layers', title: '도면층과 특성', html: `
    <p>${c('LAYER')} 창이나 리본의 도면층 목록에서 현재 도면층을 고르고, 켜기(💡)·잠금(🔒)·색을 바꿉니다. 꺼진 도면층은 보이지 않고, 잠긴 도면층은 보이지만 고칠 수 없습니다.</p>
    <p>객체를 고르고 ${k('Ctrl+1')} (${c('PROPERTIES')}) 로 도면층·색·선종류·문자 내용·크기를 고칩니다. ${c('MATCHPROP')} 은 다른 객체의 특성을 그대로 복사합니다. 빠른 도면층 명령: ${c('LAYOFF')} ${c('LAYISO')} ${c('LAYON')} ${c('LAYMCH')}.</p>` },
  {
    id: 'blocks', title: '블록과 속성', html: `
    <p>${c('BLOCK')} 으로 여러 객체를 한 덩어리(블록)로 만들고 ${c('INSERT')} 로 넣습니다. ${c('ATTDEF')} 로 블록에 속성(부품번호, 규격 등)을 넣을 수 있고, 삽입한 블록의 값은 ${c('ATTEDIT')} 또는 블록 더블클릭으로 고칩니다.</p>
    <p>여러 블록의 속성 값을 한꺼번에 바꾸려면 ${c('FIND')} 에서 "블록 속성 값"을 켜고 모두 바꾸기를 쓰세요.</p>` },
  {
    id: 'elec', title: '전기 도면', html: `
    <p>리본 <b>전기</b> 탭: ${c('SYMPALETTE')} 심볼 팔레트, 차단기·접점·코일·PLC 등 심볼 버튼, ${c('WIRE')} 전선, ${c('WIRENO')} 선번호, ${c('LADDER')} 래더, ${c('JUNCTION')} 접속점.</p>
    <p>심볼은 TAG(번호)·SPEC(규격) 속성을 가진 블록입니다. ${c('BOM')} 부품표, ${c('IOLIST')} I/O 리스트, ${c('CROSSREF')} 교차 참조가 이 값을 씁니다. 자주 쓰는 모양은 ${c('SYMNEW')} 로 등록하고 ${c('SYMLIB')} 에서 관리합니다.</p>` },
  {
    id: 'mech', title: '기계 도면', html: `
    <p>리본 <b>기계</b> 탭: 볼트·너트·와셔·베어링·구멍, ${c('CENTERMARK')} 중심 표시, ${c('CENTERLINE')} 중심선, ${c('TOLERANCE')} 기하공차, ${c('ROUGHNESS')} 표면 거칠기, ${c('WELD')} 용접, ${c('BALLOON')} 부품 번호, ${c('DRAWFRAME')} 도면 양식, ${c('PARTSLIST')} 부품란.</p>` },
  {
    id: 'plot', title: '출력과 PDF', html: `
    <p>${k('Ctrl+P')} (${c('PLOT')}) 로 출력 창을 엽니다. 프린터 또는 PDF 저장, 용지·방향, 출력 영역(도면 범위 / 화면 / 창 / 도곽 / 모든 도곽), 축척, 흑백·컬러를 고르고 미리보기로 확인합니다. 설정은 도면에 함께 저장됩니다.</p>
    <p>여러 장을 한 번에: ${c('PUBLISH')}. PDF 를 CAD 로 가져오기: ${c('PDFIMPORT')}.</p>` },
  {
    id: 'files', title: '파일 (DWG · DXF)', html: `
    <p>DWG·DXF 를 바로 엽니다 (${k('Ctrl+O')}). 저장은 DXF 를 기본으로 하고, DWG 로 저장하려면 무료 프로그램 <b>ODA File Converter</b> 가 한 번 설치되어 있어야 합니다 (처음 DWG 저장 때 안내가 나옵니다).</p>
    <p>자동 저장 간격은 ${c('OPTIONS')} › 열기 및 저장에서 정합니다. 프로그램이 갑자기 꺼졌다면 ${c('AUTOSAVERESTORE')} 로 복구합니다.</p>` },
  {
    id: 'keys', title: '단축키와 별칭 바꾸기', html: `
    <p>${c('ALIASEDIT')} 에서 명령 별칭(예: L = LINE)과 ${k('Ctrl')} 단축키를 바꿀 수 있습니다. AutoCAD 의 acad.pgp 파일을 가져오거나 내보낼 수도 있습니다. 맥에서는 ${k('Ctrl')} 대신 ${k('⌘ Cmd')} 를 써도 됩니다.</p>
    <p>현재 설정된 단축키 목록은 왼쪽 <b>단축키 목록</b>에서 볼 수 있습니다.</p>` },
  {
    id: 'update', title: '업데이트와 버전', html: `
    <p>EZCAD 는 실행할 때마다 새 버전을 확인해 자동으로 업데이트합니다. 태블릿(안드로이드)에서는 내려받은 뒤 안드로이드 설치 화면에서 '업데이트'를 누르면 됩니다. 현재 버전은 제목 표시줄과 상태 표시줄에 보입니다 (${c('ABOUT')}).</p>` },
];

// ---------- command reference ----------
/** Where each command is on the ribbon: "홈 › 그리기" (first place found). */
function ribbonPlaces(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const t of TABS) for (const p of t.panels) for (const n of [...(p.large ?? []), ...(p.small ?? []), ...(p.more ?? [])]) {
    const l = m.get(n) ?? []; const where = `${t.title} › ${p.title}`;
    if (!l.includes(where)) l.push(where);
    m.set(n, l);
  }
  return m;
}
function keysFor(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const [key, cmd] of Object.entries(keyMap)) m.set(cmd, [...(m.get(cmd) ?? []), key]);
  return m;
}
const ROLE_TABS = ['home', 'insert', 'annotate', 'elec', 'mech', 'output', 'layout', 'solid', 'view'];

const escH = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
/** Lower-case text a search box matches against. */
const hay = (def: CmdDef, places: string[]) => [def.name, def.ko, ...def.aliases, DESC[def.name] ?? '', ...places].join(' ').toLowerCase();

let runner: ((name: string) => void) | null = null;
/** main.ts tells help how to start a command (the "실행" buttons). */
export function setHelpRunner(fn: (name: string) => void) { runner = fn; }

/** Open the help window, at a topic id, a command name, or the start page. */
export function showHelp(at?: string) {
  const places = ribbonPlaces(), keys = keysFor();
  const cmds = COMMANDS.filter(cd => cd.name !== 'GRIP' && cd.name !== 'PROPERTIESCLOSE');
  const { box, close } = modal(`
    <div class="helpwin">
      <div class="hhead"><h3>EZCAD 도움말</h3><input name="hq" placeholder="검색: 명령 이름, 한글, 별칭 (예: 자르기, TR, 치수)"/></div>
      <div class="hbody"><nav class="hnav"></nav><article class="hart"></article></div>
      <div class="row"><span class="hint left">F1 = 도움말 · 명령 중 F1 = 그 명령 설명</span><button data-a="close">닫기</button></div>
    </div>`, 980);
  box.classList.add('helpdlg');
  const nav = box.querySelector('.hnav') as HTMLElement, art = box.querySelector('.hart') as HTMLElement;
  const qi = box.querySelector('[name=hq]') as HTMLInputElement;
  box.querySelector<HTMLButtonElement>('[data-a=close]')!.onclick = close;

  const navItems: [string, string][] = [...TOPICS.map(t => [t.id, t.title] as [string, string]), ['cmds', '명령 찾아보기'], ['shortcuts', '단축키 목록']];
  nav.innerHTML = navItems.map(([id, title]) => `<a data-id="${id}">${title}</a>`).join('');
  nav.querySelectorAll<HTMLElement>('a').forEach(a => (a.onclick = () => { qi.value = ''; show(a.dataset.id!); }));

  const run = (name: string) => { close(); runner?.(name); };
  const wire = () => {
    art.querySelectorAll<HTMLElement>('.hcmd').forEach(a => (a.onclick = () => show('cmd:' + a.dataset.cmd)));
    art.querySelectorAll<HTMLElement>('[data-run]').forEach(b => (b.onclick = () => run(b.dataset.run!)));
    art.scrollTop = 0;
  };
  const cmdRow = (cd: CmdDef) => `<tr><td>${c(cd.name)}</td><td>${escH(cd.ko)}</td><td>${cd.aliases.map(escH).join(', ')}</td><td class="hdesc">${escH(DESC[cd.name] ?? '')}</td></tr>`;
  const cmdTable = (list: CmdDef[]) => list.length
    ? `<table class="htab cmdt"><tr><th>명령</th><th>이름</th><th>별칭</th><th>설명</th></tr>${list.map(cmdRow).join('')}</table>`
    : '<p class="hint">찾는 명령이 없습니다.</p>';

  const show = (id: string) => {
    nav.querySelectorAll('a').forEach(a => a.classList.toggle('on', a.dataset.id === id || (id.startsWith('cmd:') && a.dataset.id === 'cmds')));
    if (id.startsWith('cmd:')) {
      const cd = cmds.find(x => x.name === id.slice(4));
      if (!cd) { show('cmds'); return; }
      const pl = places.get(cd.name) ?? [], ks = keys.get(cd.name) ?? [];
      const topics = TOPICS.filter(t => t.html.includes(`data-cmd="${cd.name}"`));
      art.innerHTML = `<h2>${cd.name} <span class="ko">${escH(cd.ko)}</span></h2>
        <p>${escH(DESC[cd.name] ?? `${cd.ko} 명령입니다. 실행한 뒤 명령창의 안내를 따르세요.`)}</p>
        <table class="htab">
          <tr><td>명령창 입력</td><td><code>${cd.name}</code>${cd.aliases.map(a => ` 또는 <code>${escH(a)}</code>`).join('')}</td></tr>
          ${ks.length ? `<tr><td>단축키</td><td>${ks.map(k).join(' ')}</td></tr>` : ''}
          ${pl.length ? `<tr><td>리본 위치</td><td>${pl.map(escH).join('<br>')}</td></tr>` : ''}
          ${topics.length ? `<tr><td>관련 항목</td><td>${topics.map(t => `<a class="htopic" data-id="${t.id}">${t.title}</a>`).join(', ')}</td></tr>` : ''}
        </table>
        <div class="row left"><button class="primary" data-run="${cd.name}">지금 실행</button><button data-back>← 명령 목록</button></div>`;
      art.querySelector<HTMLElement>('[data-back]')!.onclick = () => show('cmds');
      art.querySelectorAll<HTMLElement>('.htopic').forEach(a => (a.onclick = () => show(a.dataset.id!)));
    } else if (id === 'cmds') {
      const groups = ROLE_TABS.map(tid => TABS.find(t => t.id === tid)).filter(Boolean).map(t => {
        const names = new Set(t!.panels.flatMap(p => [...(p.large ?? []), ...(p.small ?? []), ...(p.more ?? [])]));
        return { title: t!.title, list: cmds.filter(cd => names.has(cd.name) && !cd.name.startsWith('S_')) };
      });
      const placed = new Set(groups.flatMap(g => g.list.map(cd => cd.name)));
      const sym = cmds.filter(cd => cd.name.startsWith('S_'));
      const other = cmds.filter(cd => !placed.has(cd.name) && !cd.name.startsWith('S_'));
      art.innerHTML = `<h2>명령 찾아보기</h2><p class="hint">명령을 누르면 자세한 설명과 실행 버튼이 나옵니다. 위 검색칸에 한글로 찾아도 됩니다.</p>`
        + groups.map(g => `<h4>${g.title} 탭</h4>${cmdTable(g.list)}`).join('')
        + (other.length ? `<h4>그 밖의 명령</h4>${cmdTable(other)}` : '')
        + (sym.length ? `<h4>전기 심볼 (${sym.length}개)</h4><p>${sym.map(cd => `${c(cd.name)} ${escH(cd.ko)}`).join(' · ')}</p>` : '');
    } else if (id === 'shortcuts') {
      const rows = Object.entries(keyMap).sort().map(([key, cmd]) => `<tr><td>${k(key)}</td><td>${c(cmd)}</td><td>${escH(cmds.find(x => x.name === cmd)?.ko ?? '')}</td></tr>`).join('');
      const fk: [string, string][] = [['F1', '도움말'], ['F3', '객체 스냅'], ['F7', '그리드'], ['F8', '직교'], ['F9', '그리드 스냅'], ['F10', '극좌표 추적'], ['F11', '객체 스냅 추적'], ['Ctrl+Tab', '다음 도면'], ['Esc', '취소'], ['Enter / Space', '확인 · 마지막 명령 반복']];
      const aliases = cmds.filter(cd => cd.aliases.length && !cd.name.startsWith('S_')).sort((a, b) => a.aliases[0].localeCompare(b.aliases[0]));
      art.innerHTML = `<h2>단축키 목록</h2><p class="hint">${c('ALIASEDIT')} 에서 바꿀 수 있습니다.</p>
        <h4>키보드</h4><table class="htab">${fk.map(([a, b]) => `<tr><td>${k(a)}</td><td colspan="2">${b}</td></tr>`).join('')}${rows}</table>
        <h4>명령 별칭</h4><table class="htab cmdt"><tr><th>별칭</th><th>명령</th><th>이름</th></tr>${aliases.map(cd => `<tr><td><code>${cd.aliases.map(escH).join(', ')}</code></td><td>${c(cd.name)}</td><td>${escH(cd.ko)}</td></tr>`).join('')}</table>`;
    } else {
      const t = TOPICS.find(x => x.id === id) ?? TOPICS[0];
      art.innerHTML = `<h2>${t.title}</h2>${t.html}`;
    }
    wire();
  };
  const search = () => {
    const s = qi.value.trim().toLowerCase();
    if (!s) { show('start'); return; }
    const words = s.split(/\s+/);
    const hitC = cmds.filter(cd => { const h = hay(cd, places.get(cd.name) ?? []); return words.every(w => h.includes(w)); });
    // exact name/alias first
    hitC.sort((a, b) => Number(!(a.name.toLowerCase() === s || a.aliases.some(x => x.toLowerCase() === s))) - Number(!(b.name.toLowerCase() === s || b.aliases.some(x => x.toLowerCase() === s))));
    const hitT = TOPICS.filter(t => { const h = (t.title + ' ' + t.html.replace(/<[^>]+>/g, ' ')).toLowerCase(); return words.every(w => h.includes(w)); });
    nav.querySelectorAll('a').forEach(a => a.classList.remove('on'));
    art.innerHTML = `<h2>"${escH(qi.value.trim())}" 검색 결과</h2>`
      + (hitT.length ? `<h4>도움말 항목</h4><p>${hitT.map(t => `<a class="htopic" data-id="${t.id}">${t.title}</a>`).join(' · ')}</p>` : '')
      + `<h4>명령 (${hitC.length})</h4>${cmdTable(hitC.slice(0, 80))}`;
    art.querySelectorAll<HTMLElement>('.htopic').forEach(a => (a.onclick = () => show(a.dataset.id!)));
    wire();
  };
  qi.addEventListener('input', search);
  qi.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Enter') { const first = art.querySelector<HTMLElement>('.cmdt .hcmd'); if (first) show('cmd:' + first.dataset.cmd); }
  });

  const up = at?.toUpperCase();
  if (at && TOPICS.some(t => t.id === at)) show(at);
  else if (at === 'cmds' || at === 'shortcuts') show(at);
  else if (up && cmds.some(cd => cd.name === up)) show('cmd:' + up);
  else show('start');
  setTimeout(() => qi.focus(), 0);
}
