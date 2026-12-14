import { NextResponse } from "next/server";
import { INCHEON_GU, type HouseType } from "@/config/regions";
import {
  ENDPOINTS,
  filterDeals,
  normalizeServiceKey,
  parseApiError,
  parseDeals,
  parseTotalCount,
  recentMonths,
  summarize,
  type Deal,
} from "@/lib/market";

// 앱(Capacitor) WebView 출처에서 오는 요청 허용
const APP_ORIGINS = ["https://localhost", "capacitor://localhost", "http://localhost"];

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return APP_ORIGINS.includes(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, OPTIONS", Vary: "Origin" }
    : {};
}

export function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: cors(req) });
}

// GET /api/market?type=rh&lawd=28237&months=6&dong=십정동&area=59
export async function GET(req: Request) {
  const headers = cors(req);
  const key = process.env.DATA_GO_KR_SERVICE_KEY;
  if (!key) {
    return NextResponse.json(
      { error: "서버에 공공데이터포털 인증키(DATA_GO_KR_SERVICE_KEY)가 설정되지 않았어요." },
      { status: 503, headers },
    );
  }

  const q = new URL(req.url).searchParams;
  const type = (q.get("type") === "apt" ? "apt" : "rh") as HouseType;
  const lawd = q.get("lawd") ?? "";
  if (!INCHEON_GU.some((g) => g.code === lawd)) {
    return NextResponse.json({ error: "인천 시군구 코드가 아니에요." }, { status: 400, headers });
  }
  const months = Math.min(12, Math.max(1, Number(q.get("months")) || 6));
  const area = Number(q.get("area")) || undefined;
  const dong = q.get("dong") || undefined;
  const name = q.get("name") || undefined;

  const serviceKey = normalizeServiceKey(key);
  const ep = ENDPOINTS[type];
  // 테스트용: DATA_GO_KR_BASE_URL로 호출 주소를 바꿀 수 있다.
  const base = process.env.DATA_GO_KR_BASE_URL;
  const at = (u: string) => (base ? u.replace("https://apis.data.go.kr", base) : u);

  const PAGE_SIZE = 1000;
  const MAX_PAGES = 10; // 한 달·한 구에 1만 건 넘게는 받지 않는다
  let incomplete = false;

  const page = async (url: string, ymd: string, pageNo: number): Promise<string> => {
    const params = new URLSearchParams({ serviceKey, LAWD_CD: lawd, DEAL_YMD: ymd, pageNo: String(pageNo), numOfRows: String(PAGE_SIZE) });
    const res = await fetch(`${url}?${params}`, { next: { revalidate: 60 * 60 * 12 } });
    const text = await res.text();
    const err = parseApiError(text);
    if (!res.ok || err) throw new Error(err ? `${err.code}: ${err.message}` : `HTTP ${res.status}`);
    return text;
  };

  // 첫 페이지의 totalCount를 보고 남은 페이지까지 모두 받은 뒤에 필터링한다.
  const call = async (url: string, ymd: string, kind: "sale" | "rent"): Promise<Deal[]> => {
    const first = await page(url, ymd, 1);
    const pages = Math.ceil(parseTotalCount(first) / PAGE_SIZE);
    if (pages > MAX_PAGES) incomplete = true;
    const rest = await Promise.all(
      Array.from({ length: Math.min(pages, MAX_PAGES) - 1 }, (_, i) => page(url, ymd, i + 2)),
    );
    return [first, ...rest].flatMap((t) => parseDeals(t, kind));
  };

  try {
    const ymds = recentMonths(months);
    const results = await Promise.all(
      ymds.flatMap((ymd) => [call(at(ep.sale), ymd, "sale"), call(at(ep.rent), ymd, "rent")]),
    );
    const deals = filterDeals(results.flat(), { dong, area, name }).sort((a, b) => b.date.localeCompare(a.date));
    return NextResponse.json({ summary: summarize(deals), deals: deals.slice(0, 200), months, incomplete }, { headers });
  } catch (e) {
    return NextResponse.json(
      { error: `실거래가 조회에 실패했어요. (${e instanceof Error ? e.message : "unknown"})` },
      { status: 502, headers },
    );
  }
}
