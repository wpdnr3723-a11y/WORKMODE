import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { INCHEON_GU, type HouseType } from "@/config/regions";
import { incheonAddress } from "@/lib/geo";
import { groupByAddress, type MapPoint } from "@/lib/mapData";
import { cors, preflight } from "@/lib/server/cors";
import { fetchDeals, MissingKeyError } from "@/lib/server/rtms";
import { safeMessage } from "@/lib/server/safe";
import { geocode, mapLimit, vworldKey } from "@/lib/server/vworld";

export const OPTIONS = preflight;
export const maxDuration = 60;

const MAX_GEOCODE = 400; // 한 번에 좌표를 찾는 주소 수 (나머지는 동 중심에 표시)
const CACHE_SECONDS = 60 * 60 * 12;

type MapResult = { gu: string; months: number; points: MapPoint[]; incomplete: boolean; approxCount: number; unplaced: number };

// 좌표 검색이 일시 오류로 일부 실패한 결과는 캐시하지 않고 그대로 돌려준다.
class PartialResult extends Error {
  constructor(public result: MapResult) {
    super("partial");
  }
}

async function build(type: HouseType, code: string, months: number): Promise<MapResult> {
  const gu = INCHEON_GU.find((g) => g.code === code)!;
  const { deals, incomplete } = await fetchDeals(type, gu.code, months);
  let errors = 0;
  const onError = () => void errors++;
  // 최근 거래가 있는 주소부터 좌표를 찾는다 (deals는 최신순)
  const groups = [...groupByAddress(deals).entries()];
  const exact = groups.slice(0, MAX_GEOCODE);

  const coords = await mapLimit(exact, 8, ([, ds]) =>
    ds[0].jibun ? geocode(incheonAddress(gu.name, ds[0].dong, ds[0].jibun), "parcel", onError) : Promise.resolve(null),
  );

  // 동 중심: 그 동에서 좌표를 찾은 주소들의 평균, 없으면 동 이름으로 한 번 찾아본다.
  const dongCenter = new Map<string, Awaited<ReturnType<typeof geocode>>>();
  for (const dong of new Set(groups.map(([, ds]) => ds[0].dong))) {
    const found = exact.flatMap(([, ds], i) => (ds[0].dong === dong && coords[i] ? [coords[i]!] : []));
    dongCenter.set(
      dong,
      found.length
        ? { lat: found.reduce((s, p) => s + p.lat, 0) / found.length, lng: found.reduce((s, p) => s + p.lng, 0) / found.length }
        : await geocode(incheonAddress(gu.name, dong), "parcel", onError),
    );
  }

  const points: MapPoint[] = [];
  let unplaced = 0;
  groups.forEach(([key, ds], i) => {
    const pt = (i < exact.length ? coords[i] : null) ?? null;
    const at = pt ?? dongCenter.get(ds[0].dong) ?? null;
    if (!at) {
      unplaced += ds.length;
      return;
    }
    points.push({ key, lat: at.lat, lng: at.lng, approx: !pt, dong: ds[0].dong, jibun: ds[0].jibun, deals: ds });
  });

  const result = { gu: gu.name, months, points, incomplete, approxCount: points.filter((p) => p.approx).length, unplaced };
  if (errors > 0) throw new PartialResult(result);
  return result;
}

const cached = unstable_cache(build, ["map-v1"], { revalidate: CACHE_SECONDS });

// GET /api/map?type=rh&lawd=28237&months=3
// 조건 값은 정해진 것만 받는다 (값을 조금씩 바꿔 캐시를 우회하며 인증키 사용량을 쓰지 못하게).
export async function GET(req: Request) {
  const headers = cors(req);
  const q = new URL(req.url).searchParams;
  const type = q.get("type");
  const code = q.get("lawd");
  const monthsRaw = q.get("months");
  const allowed = new Set(["type", "lawd", "months"]);
  if (
    [...q.keys()].some((k) => !allowed.has(k)) ||
    (type !== "rh" && type !== "apt") ||
    !INCHEON_GU.some((g) => g.code === code) ||
    !["1", "3", "6"].includes(monthsRaw ?? "")
  ) {
    return NextResponse.json({ error: "조회 조건이 올바르지 않아요." }, { status: 400, headers });
  }
  if (!vworldKey()) {
    return NextResponse.json({ error: "서버에 VWorld 인증키(VWORLD_API_KEY)가 설정되지 않았어요." }, { status: 503, headers });
  }

  try {
    const result = await cached(type, code!, Number(monthsRaw));
    return NextResponse.json(result, { headers: { ...headers, "Cache-Control": `public, s-maxage=${CACHE_SECONDS / 2}, stale-while-revalidate=${CACHE_SECONDS}` } });
  } catch (e) {
    if (e instanceof PartialResult) return NextResponse.json(e.result, { headers: { ...headers, "Cache-Control": "no-store" } });
    if (e instanceof MissingKeyError) return NextResponse.json({ error: e.message }, { status: 503, headers });
    return NextResponse.json({ error: `지도 데이터를 불러오지 못했어요. (${safeMessage(e)})` }, { status: 502, headers });
  }
}
