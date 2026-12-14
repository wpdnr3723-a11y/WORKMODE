// 앱·웹에서 실거래가 요약을 서버(/api/market)로 조회한다. 인증키는 서버에만 있다.
import type { MarketQuery } from "@/app/MarketLookup";
import { API_BASE } from "./api";
import type { MarketSummary } from "./market";
import { isNative } from "./native";

/** incomplete: 거래가 많아 서버가 일부만 가져왔는지 (그러면 중앙값 근거가 약하다) */
export async function fetchMarketSummary(q: MarketQuery): Promise<{ summary: MarketSummary; incomplete: boolean }> {
  if (isNative() && !API_BASE) throw new Error("앱에 실거래가 서버 주소(NEXT_PUBLIC_API_BASE)가 설정되지 않았어요.");
  const params = new URLSearchParams({ type: q.type, lawd: q.lawd, months: String(q.months) });
  if (q.dong.trim()) params.set("dong", q.dong.trim());
  if (q.area) params.set("area", String(q.area));
  const res = await fetch(`${API_BASE}/api/market?${params}`);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "조회 실패");
  return { summary: json.summary as MarketSummary, incomplete: json.incomplete === true };
}
