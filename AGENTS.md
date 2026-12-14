# AGENTS.md

인천 지역 전세사기 예방 앱. Next.js(웹) + Capacitor(Android/iOS). 사용자 화면과 리뷰는 한국어로 쓴다.

## 구조
- `src/lib/risk.ts` 위험도 계산 (전세가율, 부채비율, 순주택가액, 깡통전세, 경매 손실, HUG 추정). 금액 단위는 만원.
- `src/lib/market.ts`, `src/app/api/market/route.ts` 국토부 실거래가 조회. `src/app/api`는 웹 서버 전용이고 모바일 정적 빌드(`scripts/build-mobile.mjs`)에서는 빠진다.
- `src/lib/mapData.ts`, `src/app/MapTab.tsx`, `src/app/api/map/route.ts`, `src/app/api/tiles/...` 실거래 지도 (VWorld 지오코딩·타일 프록시)
- `src/lib/server/*` 서버 전용 (인증키 사용): 실거래가 조회, VWorld, CORS
- `src/lib/listing.ts`, `src/app/Listings.tsx` 다른 사이트 매물 공유 문구 읽기·후보 담기·비교 (Android 공유 받기: `android/.../ShareReceiverPlugin.java`). 매물 사이트 자동 수집(크롤링)은 하지 않는다.
- `src/lib/schedule.ts` 일정 계산, `src/lib/native.ts` 앱 전용 기능 (알림, 공유)
- `src/config/*` 판정 기준값, 인천 상담 연락처, 구·군 코드
- 확인: `npm test`, `npm run lint`, `npm run build`, `npm run build:mobile`

## Code Review Rules
- 계산 결과가 사용자를 **실제보다 안전하다고 믿게 만드는** 버그나 문구는 가장 심각한(P0) 문제로 본다. 예: 선순위 채권 누락, 비율 분모 오류, 모르는 값을 0으로 처리해 위험을 낮추는 경우.
- "안전합니다"처럼 단정하는 표현은 쓰지 않는다. 결과는 위험 신호와 전문가 상담 연결로 표현한다.
- 날짜는 시간대(한국 UTC+9) 때문에 하루 밀리지 않는지 확인한다.
- 공공데이터포털 인증키(`DATA_GO_KR_SERVICE_KEY`)와 VWorld 키(`VWORLD_API_KEY`)가 클라이언트 번들이나 응답, 로그에 나가면 안 된다. `NEXT_PUBLIC_` 변수에 비밀 값을 넣지 않는다.
- 사용자 데이터는 기기 안(localStorage)에만 둔다. 외부로 보내는 코드가 생기면 지적한다.
- 모바일(Capacitor)에서 동작하지 않는 웹 전용 API(파일 다운로드 링크, 서버 라우트 호출 등)를 쓰는지 확인한다.
- 정책 기준값(80%, HUG 126% 등)은 `src/config/rules.ts`에만 두고 코드에 직접 박지 않는다.
- 연락처·정책 정보를 바꾸면 확인일도 함께 바꿨는지 본다.
- 실거래가는 '이미 거래된 집'이다. 지금 나온 매물처럼 보이게 하는 문구, 면적으로 추정한 방 개수를 확정값처럼 보이게 하는 표시는 지적한다.
