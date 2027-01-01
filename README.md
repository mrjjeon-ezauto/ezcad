# EZCAD

윈도우·맥·리눅스 공용 2D CAD (기계 + 전기 도면). AutoCAD식 명령과 아이콘으로 작도하고 DWG/DXF를 열고 저장합니다.

- 설치파일과 자동 업데이트: [ezcad-releases](https://github.com/mrjjeon-ezauto/ezcad-releases)
- 기술: Tauri 2 (Rust) + TypeScript + Canvas, DWG/DXF 읽기는 LibreDWG(WASM), DWG 저장은 ODA File Converter

## 개발
```bash
npm install
npm run dev          # 브라우저 미리보기 (http://localhost:1420)
npm run tauri dev    # 데스크톱 앱으로 실행
npm test             # 단위 테스트
```

## 릴리스
1. `node scripts/bump.mjs X.Y.Z` 로 버전 올리기 → 커밋, 푸시
2. Actions의 "Release installers" 워크플로 실행 → 윈도우/맥/리눅스 설치파일이 이 저장소의 릴리스 vX.Y.Z에 첨부됨
   - 리눅스만 다시 만들 때는 입력 `platforms` 를 `linux` 로
   - `EZCAD_X.Y.Z_linux-setup.run` 은 Debian 13(EZRUN, EZOS)용이며 필요한 패키지를 모두 담아 인터넷 없이 설치됨 (`scripts/linux/`)
3. "Android APK" 워크플로 실행 → 서명 전 APK. `scripts/apk-sign/README.md` 대로 서명해 `EZCAD_X.Y.Z_android.apk` 로 같은 폴더에 두기
4. 설치파일을 받아 `node scripts/publish.mjs X.Y.Z <폴더> <ezcad-releases 경로> <서명키>` 로 서명하고 ezcad-releases에 커밋·푸시
   → 설치된 앱이 `latest.json`을 보고 자동 업데이트 (안드로이드는 `android` 항목의 APK를 받아 설치 화면을 띄움)

## 구조
- `src/model.ts` 도면 데이터(객체, 도면층, 블록, 실행취소)
- `src/geom.ts` 기하 계산(변환, 교차, 선택)
- `src/view.ts` 화면 그리기
- `src/snap.ts` 객체 스냅
- `src/editor.ts` 입력 처리와 명령 프롬프트
- `src/commands.ts` AutoCAD식 명령
- `src/io.ts` DWG/DXF 읽기, DXF 쓰기
- `src/platform.ts` 파일 대화상자, DWG 저장, 업데이트
- `src-tauri/` 데스크톱 앱(Rust)
