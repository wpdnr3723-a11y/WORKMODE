// 앱(Capacitor) WebView 출처에서 오는 요청 허용 (서버 라우트 전용)
const APP_ORIGINS = ["https://localhost", "capacitor://localhost", "http://localhost"];

export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return APP_ORIGINS.includes(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, OPTIONS", Vary: "Origin" }
    : {};
}

export const preflight = (req: Request) => new Response(null, { status: 204, headers: cors(req) });
