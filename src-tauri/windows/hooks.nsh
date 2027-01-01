; EZCAD additions to the Tauri installer (bundle.windows.nsis.installerHooks).
; Smart App Control blocks unsigned programs and has no per-app exception. While it is on, explain this
; before the files are copied, on a first install and on every update. The setting is only shown to the
; user, never changed. Silent installs (/S) skip the messages.
; Keep this file UTF-8 with BOM: makensis needs it for the Korean text.

!macro NSIS_HOOK_PREINSTALL
  Push $R9
  ezcad_sac_check:
    ; 0 or missing = off, 1 = on, 2 = evaluation (does not block yet)
    ClearErrors
    ReadRegDWORD $R9 HKLM "SYSTEM\CurrentControlSet\Control\CI\Policy" "VerifiedAndReputablePolicyState"
    IfErrors ezcad_sac_done
    IntCmp $R9 1 0 ezcad_sac_done ezcad_sac_done
    MessageBox MB_YESNO|MB_ICONEXCLAMATION "이 PC는 Windows의 '스마트 앱 컨트롤'이 켜져 있어, 설치해도 EZCAD 실행이 차단될 수 있습니다.$\r$\n$\r$\n실행하려면 아래 순서로 꺼 주세요.$\r$\n  1. Windows 보안 > 앱 및 브라우저 컨트롤$\r$\n  2. 스마트 앱 컨트롤 설정 > 끔$\r$\n$\r$\n끄면 이 PC에서 모르는 프로그램을 막아 주는 보호가 모두 꺼지고, Windows 버전에 따라 다시 켜지 못할 수 있습니다.$\r$\n$\r$\n지금 설정 화면을 열까요?$\r$\n(아니요 = 설정을 바꾸지 않고 설치 계속)" /SD IDNO IDNO ezcad_sac_done
    ExecShell "open" "windowsdefender://appbrowser"
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Windows 보안 창에서 '스마트 앱 컨트롤 설정'을 누르고 '끔'을 고른 뒤, 확인을 눌러 주세요. 꺼졌는지 다시 확인합니다.$\r$\n$\r$\n(취소 = 확인하지 않고 설치 계속)" /SD IDCANCEL IDOK ezcad_sac_check
  ezcad_sac_done:
  Pop $R9
!macroend
