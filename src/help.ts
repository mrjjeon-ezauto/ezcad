// HELP (F1): EZCAD help window. Topics on how to work, plus a searchable command reference built from the live
// command list (names, aliases, keyboard shortcuts, where the command sits on the ribbon). F1 during a command
// opens that command's page.
import { COMMANDS, type CmdDef } from './commands';
import { TABS } from './ribbon';
import { keyMap } from './shortcuts';
import { modal } from './dialogs';

/** Short description of what a command does and how it asks (Korean). Commands without one show their name only. */
export const DESC: Record<string, string> = {
  LINE: '두 점을 찍어 선을 그립니다. 계속 점을 찍으면 이어서 그리고, Enter·Space·Esc 로 끝냅니다. C = 닫기, U = 마지막 선 취소.',
  PLINE: '하나로 이어진 폴리선을 그립니다. A = 호 모드, L = 선 모드, C = 닫기, U = 취소.',
  CIRCLE: '중심점과 반지름(또는 지름)으로 원을 그립니다. 2P = 지름의 두 끝점으로 그리기.',
  ARC: '세 점(시작점, 두 번째 점, 끝점)을 지나는 호를 그립니다.',
  RECTANG: '두 구석점으로 직사각형(닫힌 폴리선)을 그립니다. @가로,세로 로 크기를 바로 넣을 수 있습니다.',
  POLYGON: '변의 수, 중심, 반지름으로 정다각형을 그립니다.',
  ELLIPSE: '축의 끝점들로 타원을 그립니다.',
  SPLINE: '여러 점을 지나는 부드러운 곡선을 그립니다.',
  HATCH: '닫힌 영역 안을 찍거나 경계를 골라 해치(빗금·채우기)를 넣습니다.',
  POINT: '점을 찍습니다.',
  XLINE: '양쪽으로 끝없는 구성선을 그립니다 (작도 보조선).',
  RAY: '한쪽으로 끝없는 광선을 그립니다.',
  DONUT: '안지름·바깥지름으로 채워진 도넛(접속점 등)을 그립니다.',
  REVCLOUD: '수정 부분을 표시하는 구름 모양 선을 그립니다.',
  DIVIDE: '객체를 N등분하는 위치에 점(또는 블록)을 놓습니다.',
  MEASURE: '객체를 정해진 길이마다 나눈 위치에 점을 놓습니다.',
  BOUNDARY: '닫힌 영역 안을 찍어 그 경계를 폴리선으로 만듭니다.',
  WIPEOUT: '뒤에 있는 객체를 가리는 빈 영역을 만듭니다.',
  TABLE: '행·열 수와 내용을 넣어 표를 만듭니다. 표 안 문자도 찾기 및 바꾸기로 바꿀 수 있습니다.',
  MTEXT: '두 구석점으로 영역을 정하고 여러 줄 문자를 입력합니다.',
  TEXT: '삽입점, 높이, 각도를 정하고 한 줄 문자를 입력합니다. 문자를 더블클릭하면 그 자리에서 고칠 수 있습니다.',
  TEXTEDIT: '문자를 골라 내용을 고칩니다 (문자 더블클릭과 같음).',
  FIND: '도면의 문자·치수 문자·블록 속성·표 안 문자를 찾고 바꿉니다. 결과 목록에서 위치로 이동, 하나씩 바꾸기, 모두 바꾸기(한 번에 되돌리기 가능)를 할 수 있습니다. 자세한 사용법은 "찾기 및 바꾸기" 항목을 보세요.',
  ERASE: '선택한 객체를 지웁니다 (Delete 키).',
  MOVE: '선택한 객체를 기준점에서 목표점으로 옮깁니다.',
  COPY: '선택한 객체를 기준점에서 여러 위치로 복사합니다.',
  ROTATE: '기준점을 중심으로 객체를 회전합니다. 각도를 입력하거나 마우스로 정합니다.',
  SCALE: '기준점을 중심으로 객체 크기를 바꿉니다.',
  MIRROR: '두 점으로 정한 대칭선에 대해 객체를 뒤집어 복사(또는 이동)합니다.',
  OFFSET: '거리를 넣고 객체를 고른 뒤 방향을 찍어 평행하게 복사합니다.',
  TRIM: '다른 객체와 만나는 곳을 경계로, 찍은 부분을 잘라냅니다 (모든 객체가 경계). Enter 로 끝냅니다.',
  EXTEND: '객체를 경계까지 늘립니다.',
  FILLET: '두 선을 반지름 R 의 호로 둥글게 잇습니다. R 0 이면 모서리를 딱 맞춥니다.',
  CHAMFER: '두 선의 모서리를 거리만큼 비스듬히 자릅니다.',
  ARRAY: '객체를 직사각형(행·열) 또는 원형으로 여러 개 배열합니다.',
  STRETCH: '크로싱 창(오른쪽→왼쪽)으로 고른 부분만 늘이거나 줄입니다.',
  BREAK: '객체의 두 점 사이를 끊어 없앱니다.',
  BREAKATPOINT: '객체를 한 점에서 두 개로 나눕니다.',
  JOIN: '끝이 맞닿은 선·호·폴리선을 하나로 합칩니다.',
  EXPLODE: '블록·폴리선·치수 등을 낱개 객체로 분해합니다.',
  LENGTHEN: '선·호의 길이를 바꿉니다.',
  PEDIT: '폴리선을 편집합니다 (닫기, 결합, 폭 등).',
  ALIGN: '두 쌍의 점으로 객체를 이동·회전(·축척)해 맞춥니다.',
  OVERKILL: '겹친 중복 객체를 지웁니다.',
  PURGE: '쓰지 않는 블록·도면층·스타일을 정리합니다.',
  DRAWORDER: '객체를 앞이나 뒤로 보냅니다.',
  MATCHPROP: '원본 객체의 도면층·색·선종류를 다른 객체에 그대로 적용합니다.',
  PROPERTIES: '특성 창을 열어 선택한 객체의 도면층·색·크기·문자 등을 고칩니다 (Ctrl+1).',
  CHPROP: '선택한 객체의 특성(도면층·색 등)을 명령창에서 바꿉니다.',
  LIST: '선택한 객체의 정보를 명령 기록에 보여 줍니다.',
  DIST: '두 점 사이의 거리와 각도를 잽니다.',
  AREA: '점들로 둘러싼 영역(또는 객체)의 면적과 둘레를 잽니다.',
  ID: '찍은 점의 좌표를 보여 줍니다.',
  QSELECT: '종류·도면층·색 등 조건으로 객체를 한꺼번에 선택합니다.',
  SELECTALL: '보이는 모든 객체를 선택합니다 (Ctrl+A).',
  GROUP: '선택한 객체를 그룹으로 묶어 한 번에 선택되게 합니다.',
  UNGROUP: '그룹을 풉니다.',
  DIMLINEAR: '두 점을 찍고 치수선 위치를 정해 수평·수직 치수를 넣습니다.',
  DIMALIGNED: '두 점을 잇는 방향 그대로 치수를 넣습니다.',
  DIMRADIUS: '원·호의 반지름 치수를 넣습니다.',
  DIMDIAMETER: '원·호의 지름 치수를 넣습니다.',
  DIMANGULAR: '두 선 사이의 각도 치수를 넣습니다.',
  DIMCONTINUE: '마지막 치수에 이어 연속 치수를 넣습니다.',
  DIMBASELINE: '마지막 치수의 기준선에서 병렬 치수를 넣습니다.',
  DIMORDINATE: '원점 기준 X·Y 세로좌표 치수를 넣습니다.',
  QDIM: '여러 객체를 골라 연속 치수를 한 번에 넣습니다.',
  LEADER: '화살표 지시선과 설명 문자를 넣습니다.',
  STYLE: '문자 스타일(글꼴, 높이, 폭 비율)을 만들고 고칩니다.',
  DIMSTYLE: '치수 스타일(문자 높이, 화살표, 소수 자릿수)을 만들고 고칩니다.',
  DIMSCALE: '치수 전체 축척을 바꿉니다.',
  LINETYPE: '선종류(점선, 일점쇄선 등)를 불러오고 현재 선종류를 정합니다.',
  LTSCALE: '선종류 패턴 크기를 바꿉니다.',
  LAYER: '도면층 창을 엽니다. 켜기/끄기, 잠금, 색, 선종류를 바꿉니다.',
  LAYOFF: '찍은 객체의 도면층을 끕니다.',
  LAYISO: '선택한 객체의 도면층만 남기고 나머지를 끕니다.',
  LAYON: '모든 도면층을 켭니다.',
  LAYLCK: '찍은 객체의 도면층을 잠급니다 (보이지만 고칠 수 없음).',
  LAYULK: '찍은 객체의 도면층 잠금을 풉니다.',
  LAYCUR: '선택한 객체를 현재 도면층으로 옮깁니다.',
  LAYMCUR: '찍은 객체의 도면층을 현재 도면층으로 정합니다.',
  LAYMCH: '선택한 객체를 대상 객체의 도면층으로 옮깁니다.',
  BLOCK: '선택한 객체를 이름 붙인 블록으로 만듭니다.',
  INSERT: '블록을 골라 도면에 삽입합니다.',
  WBLOCK: '블록이나 선택한 객체를 별도 도면 파일로 저장합니다.',
  ATTDEF: '블록에 넣을 속성(태그·프롬프트·기본값)을 정의합니다.',
  ATTEDIT: '블록을 골라 속성 값(TAG, SPEC 등)을 고칩니다.',
  BATTMAN: '블록의 속성 정의를 관리합니다.',
  ATTSYNC: '블록 정의의 속성 변경을 삽입된 블록들에 반영합니다.',
  XATTACH: '다른 도면을 외부참조로 붙입니다.',
  XREF: '외부참조 목록을 보고 다시 불러오거나 분리합니다.',
  COPYCLIP: '선택한 객체를 클립보드에 복사합니다 (Ctrl+C). 다른 도면 탭에 붙여 넣을 수 있습니다.',
  CUTCLIP: '선택한 객체를 잘라 클립보드에 넣습니다 (Ctrl+X).',
  COPYBASE: '기준점을 정해 복사합니다 (Ctrl+Shift+C).',
  PASTECLIP: '클립보드 내용을 찍은 위치에 붙여 넣습니다 (Ctrl+V).',
  PASTEORIG: '복사한 도면과 같은 좌표에 붙여 넣습니다 (Ctrl+Shift+V).',
  UNDO: '마지막 작업을 되돌립니다 (Ctrl+Z).',
  REDO: '되돌린 작업을 다시 합니다 (Ctrl+Y).',
  ZOOM: '창으로 확대합니다. E = 도면 범위 전체, W = 윈도우.',
  ZOOMEXTENTS: '도면 전체가 보이게 맞춥니다 (가운데 버튼 두 번 클릭).',
  PAN: '화면을 끌어 옮깁니다 (가운데 버튼 끌기).',
  REGEN: '화면을 다시 그립니다.',
  NEW: '새 도면 탭을 엽니다 (Ctrl+N).',
  OPEN: 'DWG·DXF 도면을 엽니다 (Ctrl+O). 여러 도면을 탭으로 함께 열 수 있습니다.',
  QSAVE: '현재 도면을 저장합니다 (Ctrl+S).',
  SAVEAS: '다른 이름이나 형식(DWG/DXF)으로 저장합니다 (Ctrl+Shift+S).',
  CLOSE: '현재 도면 탭을 닫습니다 (Ctrl+W).',
  CLOSEALL: '열린 도면을 모두 닫습니다.',
  QUIT: 'EZCAD를 종료합니다 (Ctrl+Q). 저장하지 않은 도면이 있으면 도면마다 저장 여부를 묻습니다. 창 닫기 버튼도 같습니다.',
  NEXTDOC: '다음 도면 탭으로 (Ctrl+Tab).',
  PREVDOC: '이전 도면 탭으로 (Ctrl+Shift+Tab).',
  PLOT: '출력 창을 엽니다 (Ctrl+P). 프린터·PDF, 용지, 영역(범위·창·도곽), 축척, 미리보기를 정합니다.',
  PREVIEW: '출력 미리보기를 봅니다.',
  PUBLISH: '여러 도곽·여러 도면을 한 번에 출력하거나 한 PDF로 묶습니다.',
  PDFIMPORT: 'PDF 파일의 선과 문자를 CAD 객체로 가져옵니다 (스캔 이미지 PDF는 안 됨).',
  ALIASEDIT: '명령 별칭(L, C, TR…)과 Ctrl 단축키, 오른쪽 클릭 동작을 바꿉니다.',
  OPTIONS: '화면 색, 마우스 휠, 자동 저장, 더블클릭 편집 등 프로그램 설정을 바꿉니다.',
  DSETTINGS: '객체 스냅 종류, 그리드·스냅 간격, 극좌표 각도를 정합니다.',
  UNITS: '도면 단위(mm 등)를 정합니다.',
  AUTOSAVERESTORE: '자동 저장된 도면을 불러옵니다 (프로그램이 갑자기 꺼졌을 때).',
  RESETUI: '리본·패널 배치를 처음 상태로 되돌립니다.',
  RIBBON: '리본 크기를 전체/작게/숨김으로 바꿉니다.',
  COMMANDLINE: '명령 기록 창을 접거나 폅니다 (Ctrl+9).',
  CLEANSCREEN: '리본·패널을 숨겨 도면 영역을 넓힙니다 (Ctrl+0).',
  HELP: '이 도움말을 엽니다 (F1). 명령 중에 F1 을 누르면 그 명령 설명이 바로 열립니다.',
  ABOUT: 'EZCAD 버전 정보를 봅니다.',
  SYMPALETTE: '전기 심볼 팔레트를 엽니다. 심볼을 눌러 도면에 놓습니다.',
  SYMBOL: '이름으로 전기 심볼을 삽입합니다.',
  WIRE: '전선(WIRE 도면층)을 그립니다.',
  WIRENO: '전선에 선번호를 차례로 붙입니다.',
  JUNCTION: '전선 접속점(●)을 놓습니다.',
  LADDER: '래더(시퀀스) 도면의 모선과 가로줄을 그립니다.',
  BOM: '도면의 심볼에서 부품표를 만들어 표나 CSV 로 냅니다.',
  IOLIST: 'PLC 입출력 심볼로 I/O 리스트를 만듭니다.',
  CROSSREF: '코일과 접점의 교차 참조 번호를 붙입니다.',
  TITLEBLOCK: 'A3 도곽(표제란)을 넣습니다.',
  SYMNEW: '선택한 객체로 새 심볼을 등록합니다.',
  SYMEDIT: '등록한 심볼 모양을 고칩니다.',
  SYMSAVE: '편집한 심볼을 저장합니다.',
  SYMREPLACE: '도면에 놓인 심볼을 다른 모양으로 바꿉니다.',
  SYMLIB: '내 심볼 라이브러리를 보고 내보내기(.ezsym)·가져오기 합니다.',
  MBOLT: '규격(M 호칭)과 길이로 육각 볼트를 그립니다.',
  MSCREW: '렌치볼트를 그립니다.',
  MNUT: '육각 너트를 그립니다.',
  MWASHER: '평와셔를 그립니다.',
  MBEARING: '베어링 단면을 그립니다.',
  MHOLE: '탭·보어 구멍을 그립니다.',
  CENTERMARK: '원·호에 중심 표시를 넣습니다.',
  CENTERLINE: '두 선 사이에 중심선을 그립니다.',
  TOLERANCE: '기하공차 틀을 넣습니다.',
  DATUM: '데이텀 기호를 넣습니다.',
  ROUGHNESS: '표면 거칠기 기호를 넣습니다.',
  WELD: '용접 기호를 넣습니다.',
  BALLOON: '부품 번호 풍선을 넣습니다.',
  SECTIONMARK: '단면 표시(A-A)를 넣습니다.',
  DRAWFRAME: '용지 크기별 도면 양식을 넣습니다.',
  PARTSLIST: '부품란 표를 넣습니다.',
  LAYOUT: '배치(종이 공간) 탭으로 갑니다.',
  MODEL: '모형 공간으로 돌아갑니다.',
  NEWLAYOUT: '새 배치를 만듭니다.',
  PAGESETUP: '배치의 용지와 출력 설정을 정합니다.',
  MVIEW: '배치에 뷰포트를 만듭니다.',
  VPSCALE: '뷰포트 축척을 정합니다.',
  MSPACE: '뷰포트 안으로 들어가 모형을 고칩니다.',
  PSPACE: '종이 공간으로 나옵니다.',
  VPMAX: '뷰포트를 화면 가득 키웁니다.',
  BOX: '3D 상자 솔리드를 만듭니다.',
  CYLINDER: '3D 원통 솔리드를 만듭니다.',
  SPHERE: '3D 구 솔리드를 만듭니다.',
  CONE: '3D 원뿔 솔리드를 만듭니다.',
  WEDGE: '3D 쐐기 솔리드를 만듭니다.',
  TORUS: '3D 토러스 솔리드를 만듭니다.',
  EXTRUDE: '닫힌 2D 도형을 높이만큼 돌출해 솔리드로 만듭니다.',
  REVOLVE: '2D 도형을 축 둘레로 회전해 솔리드로 만듭니다.',
  UNION: '솔리드를 합칩니다.',
  SUBTRACT: '솔리드에서 다른 솔리드를 뺍니다.',
  INTERSECT: '솔리드의 겹친 부분만 남깁니다.',
  '3DORBIT': '3D 화면을 돌려 봅니다.',
  VIEWBASE: '3D 솔리드에서 2D 정면·평면·측면도를 만듭니다.',
  FLATSHOT: '현재 3D 보기를 2D 선으로 투영합니다.',
  MASSPROP: '솔리드의 부피·질량·무게중심을 보여 줍니다.',
};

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
