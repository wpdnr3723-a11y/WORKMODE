// 공개 데이터 API(실거래·지도·타일)의 CORS 헤더 (서버 라우트 전용).
// 응답이 CDN에 공개 캐시되므로 Origin마다 다른 헤더를 주면, 웹에서 먼저 캐시된 응답(헤더 없음)이
// 앱(Capacitor WebView) 요청에 그대로 재사용되어 막힐 수 있다. 쿠키·인증 없는 공개 데이터라 '*'로 고정한다.
export function cors(): Record<string, string> {
  return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };
}

export const preflight = () => new Response(null, { status: 204, headers: cors() });
