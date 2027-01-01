// Texts of the update guide (before installing) and of the check shown once after an install or update.

/** Smart App Control on Windows: 0 off, 1 on, 2 evaluation, null = not there. */
export type SacState = number | null;
export interface UpdateSteps { mobile: boolean; windows: boolean; linux?: boolean; sac: SacState }

export const SAC_HOWTO = "Windows 보안 > 앱 및 브라우저 컨트롤 > 스마트 앱 컨트롤 설정 > '끔'";

/** What the user will see while updating, shown before they agree to it. */
export function updateGuide(o: UpdateSteps): string {
  const steps = o.mobile
    ? ['저장하지 않은 도면이 있으면 저장할지 묻습니다.', "내려받은 뒤 안드로이드 설치 화면이 나오면 '업데이트'를 누릅니다.", 'EZCAD를 다시 열면 업데이트 완료 창이 나옵니다.']
    : ['저장하지 않은 도면이 있으면 저장할지 묻습니다.', '내려받아 설치한 뒤 EZCAD가 자동으로 다시 열립니다.', '다시 열리면 업데이트 완료 창이 나옵니다.'];
  let t = '진행 순서\n' + steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
  if (o.linux) t += '\n\n설치할 때 이 컴퓨터의 암호를 묻는 창이 나오면 입력하세요.';
  if (o.windows) t += "\n\n'Windows의 PC 보호' 창이 나오면 '추가 정보' → '실행'을 누르세요.";
  if (o.windows && o.sac === 1) t += `\n\n주의: 스마트 앱 컨트롤이 켜져 있어 업데이트 후 EZCAD 실행이 차단될 수 있습니다.\n끄는 곳: ${SAC_HOWTO}\n끄면 모르는 프로그램을 막아 주는 보호가 모두 꺼지고, Windows 버전에 따라 다시 켜지 못할 수 있습니다.`;
  return t;
}

export interface DoneInfo { version: string; previous: string | null; notes: string; windows: boolean; sac: SacState }

/** The window shown on the first start of a version; null when this version was already confirmed. */
export function doneMessage(o: DoneInfo): { title: string; body: string } | null {
  if (o.previous === o.version) return null;
  const title = o.previous ? '업데이트 완료' : '설치 완료';
  const lines = [o.previous ? `EZCAD가 v${o.previous}에서 v${o.version}(으)로 바뀌었습니다.` : `EZCAD v${o.version} 을(를) 쓸 준비가 되었습니다.`];
  if (o.notes) lines.push(`바뀐 내용\n${o.notes}`);
  if (o.windows) {
    if (o.sac === 1) lines.push(`스마트 앱 컨트롤: 켜짐. 지금은 실행되었지만 다음 업데이트 뒤에 차단될 수 있습니다.\n끄는 곳: ${SAC_HOWTO}`);
    else if (o.sac === 2) lines.push('스마트 앱 컨트롤: 평가 중. 지금은 막지 않지만 Windows가 나중에 켤 수 있습니다.');
    else lines.push('스마트 앱 컨트롤: 꺼짐. EZCAD 실행을 막지 않습니다.');
  }
  lines.push('새 버전이 나오면 EZCAD를 열 때 다시 안내합니다.');
  return { title, body: lines.join('\n\n') };
}
