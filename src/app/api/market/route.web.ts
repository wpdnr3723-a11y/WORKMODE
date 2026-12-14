import { NextResponse } from "next/server";
import { INCHEON_GU, type HouseType } from "@/config/regions";
import { filterDeals, summarize } from "@/lib/market";
import { cors, preflight } from "@/lib/server/cors";
import { fetchDeals, MissingKeyError } from "@/lib/server/rtms";
import { safeMessage } from "@/lib/server/safe";

export const OPTIONS = preflight;
export const maxDuration = 60;

// GET /api/market?type=rh&lawd=28237&months=6&dong=십정동&area=59
export async function GET(req: Request) {
  const headers = cors(req);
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

  try {
    const { deals: all, incomplete } = await fetchDeals(type, lawd, months);
    const deals = filterDeals(all, { dong, area, name });
    return NextResponse.json({ summary: summarize(deals), deals: deals.slice(0, 200), months, incomplete }, { headers });
  } catch (e) {
    if (e instanceof MissingKeyError) return NextResponse.json({ error: e.message }, { status: 503, headers });
    return NextResponse.json(
      { error: `실거래가 조회에 실패했어요. (${safeMessage(e)})` },
      { status: 502, headers },
    );
  }
}
