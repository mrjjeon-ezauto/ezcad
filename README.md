# EZCAD

윈도우·맥 공용 2D CAD (기계 + 전기 도면). AutoCAD식 명령과 아이콘으로 작도하고 DWG/DXF를 열고 저장합니다.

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
2. ezcad-releases 의 `release.json` 에 version, ref(커밋), notes 기록 → 푸시하면 윈도우/맥 설치파일이 빌드되어 릴리스에 올라가고, 설치된 앱이 실행 시 자동 업데이트합니다.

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
