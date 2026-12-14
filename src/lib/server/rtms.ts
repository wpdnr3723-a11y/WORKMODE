// 국토부 실거래가 조회 (서버 전용: 인증키 사용)
import type { HouseType } from "@/config/regions";
import { ENDPOINTS, normalizeServiceKey, parseApiError, parseDeals, parseTotalCount, recentMonths, type Deal } from "@/lib/market";

const PAGE_SIZE = 1000;
const MAX_PAGES = 10; // 한 달·한 구에 1만 건 넘게는 받지 않는다

export class MissingKeyError extends Error {}

export async function fetchDeals(type: HouseType, lawd: string, months: number): Promise<{ deals: Deal[]; incomplete: boolean }> {
  const key = process.env.DATA_GO_KR_SERVICE_KEY;
  if (!key) throw new MissingKeyError("서버에 공공데이터포털 인증키(DATA_GO_KR_SERVICE_KEY)가 설정되지 않았어요.");
  const serviceKey = normalizeServiceKey(key);
  // 테스트용: DATA_GO_KR_BASE_URL로 호출 주소를 바꿀 수 있다.
  const base = process.env.DATA_GO_KR_BASE_URL;
  const at = (u: string) => (base ? u.replace("https://apis.data.go.kr", base) : u);
  const ep = ENDPOINTS[type];
  let incomplete = false;

  const page = async (url: string, ymd: string, pageNo: number): Promise<string> => {
    const params = new URLSearchParams({ serviceKey, LAWD_CD: lawd, DEAL_YMD: ymd, pageNo: String(pageNo), numOfRows: String(PAGE_SIZE) });
    const res = await fetch(`${url}?${params}`, { next: { revalidate: 60 * 60 * 12 } });
    const text = await res.text();
    const err = parseApiError(text);
    if (!res.ok || err) throw new Error(err ? `${err.code}: ${err.message}` : `HTTP ${res.status}`);
    return text;
  };

  // 첫 페이지의 totalCount를 보고 남은 페이지까지 모두 받은 뒤에 쓴다.
  const call = async (url: string, ymd: string, kind: "sale" | "rent"): Promise<Deal[]> => {
    const first = await page(url, ymd, 1);
    const pages = Math.ceil(parseTotalCount(first) / PAGE_SIZE);
    if (pages > MAX_PAGES) incomplete = true;
    const rest = await Promise.all(
      Array.from({ length: Math.max(0, Math.min(pages, MAX_PAGES) - 1) }, (_, i) => page(url, ymd, i + 2)),
    );
    return [first, ...rest].flatMap((t) => parseDeals(t, kind));
  };

  const ymds = recentMonths(months);
  const results = await Promise.all(ymds.flatMap((ymd) => [call(at(ep.sale), ymd, "sale"), call(at(ep.rent), ymd, "rent")]));
  return { deals: results.flat().sort((a, b) => b.date.localeCompare(a.date)), incomplete };
}
