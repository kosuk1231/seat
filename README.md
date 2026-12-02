# 테이블 좌석 편집기 (1~11번 테이블)

내빈 테이블 좌석 배치를 웹에서 입력하면 구글 스프레드시트에 자동 저장되는 편집기입니다.

```
화면(정적 사이트)  ──fetch──▶  Apps Script 웹앱(JSON API)  ──▶  구글 스프레드시트
GitHub → Vercel                gas/Code.gs                    좌석배정 · 테이블요약
```

## 폴더 구조

```
seat-editor/
├─ index.html        화면 구조
├─ config.js         ★ Apps Script 웹앱 주소(API_URL) 설정
├─ css/style.css     디자인
├─ js/app.js         편집·저장·동기화 로직
├─ vercel.json       Vercel 설정
├─ .vercelignore     gas/·README는 배포에서 제외
└─ gas/
   ├─ Code.gs        Apps Script 서버 코드(시트 저장 API)
   └─ appsscript.json  Apps Script 설정(clasp 사용 시)
```

## 1. Apps Script 준비

1. 새 구글 스프레드시트 → **확장 프로그램 → Apps Script**
2. `gas/Code.gs` 내용을 붙여 넣고 저장
3. 함수 `setup` 실행 → 권한 승인 (시트 `좌석배정`·`테이블요약` 생성)
4. **배포 → 새 배포 → 웹 앱**  
   실행: **나** / 액세스: **모든 사용자** → `/exec` 주소 복사

## 2. GitHub → Vercel 배포

1. `config.js`의 `API_URL`에 `/exec` 주소 입력
2. GitHub 저장소에 push
3. Vercel → **Add New → Project → 저장소 Import**  
   Framework Preset: **Other**, Build Command·Output Directory: 비워 둠 → Deploy

## 시트 구성

| 시트 | 내용 |
|---|---|
| 좌석배정 | 좌석 1개 = 1행 (테이블번호·테이블명·좌석수·좌석번호·성함/배정명·구분·최종수정). 이름은 직접 고쳐도 됨 → 편집기에서 "시트에서 불러오기" |
| 테이블요약 | 테이블별 배정 수·상태·명단. 저장할 때마다 새로 써지므로 직접 수정 금지 |

## Code.gs를 고쳤을 때

**배포 → 배포 관리 → 연필(수정) → 버전: 새 버전 → 배포**  
이렇게 하면 `/exec` 주소가 바뀌지 않아 `config.js`를 다시 고칠 필요가 없습니다.
("새 배포"를 하면 주소가 바뀝니다.)
