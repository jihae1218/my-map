# 내 지도 — 설치 순서

## 1. Supabase (5분)
1. 새 프로젝트 만들기
2. **SQL Editor** → `schema.sql` 내용을 통째로 붙여 넣고 **Run**
3. **Authentication → Users → Add user**: 내 이메일과 비밀번호로 계정 만들기 (Auto Confirm 체크)
4. **Authentication → Sign In / Providers**: "Allow new users to sign up" 끄기 → 다른 사람이 가입할 수 없게
5. **Project Settings → API**: `Project URL`과 `anon public` 키를 `config.js`에 넣기
   - `service_role` 키는 절대 넣지 말 것

> 메뉴 이름은 Supabase 화면 개편에 따라 조금 다를 수 있습니다 (예: API Keys, publishable key).

## 2. GitHub Pages (5분)
1. GitHub에서 새 저장소 만들기 (Public. 무료 Pages는 Public 저장소만 지원)
2. 파일 5개 업로드: `index.html`, `app.js`, `geo.js`, `config.js`, `seoul-gu.json`
3. **Settings → Pages → Branch: main / root → Save**
4. 1~2분 뒤 `https://내아이디.github.io/저장소이름/` 접속
5. 폰에서는 브라우저 메뉴의 "홈 화면에 추가"를 누르면 앱처럼 쓸 수 있음

> 저장소가 Public이라도 공개되는 건 코드뿐입니다. 기록과 사진은 Supabase에서 로그인한 본인만 볼 수 있습니다.

## 쓰는 법
- 장소 추가: 오른쪽 아래 버튼 3개 (현재 위치 / 사진 / 지도 탭)
- 이미 찍은 장소: 핀을 누르고 "기록 추가"
- 핀 크기 = 선택한 기간에 쓴 돈, 회색 핀 = 이 기간에는 기록 없음
- "구별 지출": 구를 누르면 지도에서 그 구가 강조됨

## 알려진 한계
- 구 경계는 2013년 통계청 경계를 단순화한 데이터입니다. 구 경계선 바로 위에 찍힌 핀은 다른 구로 잡힐 수 있습니다 (자체 테스트에서 오차 0.4% 미만)
- 사진은 긴 변 1600px JPG로 줄여서 저장합니다 (용량 절약)
- 아이폰 사진은 업로드 방식에 따라 위치 정보가 빠질 수 있습니다. 그럴 때는 지도를 탭해서 위치를 정합니다
- 동네 검색은 OSM 무료 검색(Nominatim)을 씁니다. 가게 이름 검색은 약하고, 역·동 이름으로 이동하는 용도입니다
