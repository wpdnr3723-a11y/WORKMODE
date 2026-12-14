import { NextResponse } from "next/server";
import { INCHEON_GU, type HouseType } from "@/config/regions";
import { incheonAddress } from "@/lib/geo";
import { groupByAddress, type MapPoint } from "@/lib/mapData";
import { cors, preflight } from "@/lib/server/cors";
import { fetchDeals, MissingKeyError } from "@/lib/server/rtms";
import { geocode, mapLimit, vworldKey } from "@/lib/server/vworld";

export const OPTIONS = preflight;

const MAX_GEOCODE = 400; // 한 번에 좌표를 찾는 주소 수 (나머지는 동 중심에 표시)

// GET /api/map?type=rh&lawd=28237&months=3
export async function GET(req: Request) {
  const headers = cors(req);
  const q = new URL(req.url).searchParams;
  const type = (q.get("type") === "apt" ? "apt" : "rh") as HouseType;
  const gu = INCHEON_GU.find((g) => g.code === q.get("lawd"));
  if (!gu) return NextResponse.json({ error: "인천 시군구 코드가 아니에요." }, { status: 400, headers });
  if (!vworldKey()) {
    return NextResponse.json({ error: "서버에 VWorld 인증키(VWORLD_API_KEY)가 설정되지 않았어요." }, { status: 503, headers });
  }
  const months = Math.min(6, Math.max(1, Number(q.get("months")) || 3));

  try {
    const { deals, incomplete } = await fetchDeals(type, gu.code, months);
    // 최근 거래가 있는 주소부터 좌표를 찾는다 (deals는 최신순)
    const groups = [...groupByAddress(deals).entries()];
    const exact = groups.slice(0, MAX_GEOCODE);

    const coords = await mapLimit(exact, 8, ([, ds]) =>
      ds[0].jibun ? geocode(incheonAddress(gu.name, ds[0].dong, ds[0].jibun)) : Promise.resolve(null),
    );

    // 동 중심: 그 동에서 좌표를 찾은 주소들의 평균, 없으면 동 이름으로 한 번 찾아본다.
    const dongCenter = new Map<string, Awaited<ReturnType<typeof geocode>>>();
    for (const dong of new Set(groups.map(([, ds]) => ds[0].dong))) {
      const found = exact.flatMap(([, ds], i) => (ds[0].dong === dong && coords[i] ? [coords[i]!] : []));
      dongCenter.set(
        dong,
        found.length
          ? { lat: found.reduce((s, p) => s + p.lat, 0) / found.length, lng: found.reduce((s, p) => s + p.lng, 0) / found.length }
          : await geocode(incheonAddress(gu.name, dong)),
      );
    }

    const points: MapPoint[] = [];
    let unplaced = 0;
    groups.forEach(([key, ds], i) => {
      const pt = (i < exact.length ? coords[i] : null) ?? null;
      const center = dongCenter.get(ds[0].dong) ?? null;
      const at = pt ?? center;
      if (!at) {
        unplaced += ds.length;
        return;
      }
      points.push({ key, lat: at.lat, lng: at.lng, approx: !pt, dong: ds[0].dong, jibun: ds[0].jibun, deals: ds });
    });

    return NextResponse.json(
      { gu: gu.name, months, points, incomplete, approxCount: points.filter((p) => p.approx).length, unplaced },
      { headers },
    );
  } catch (e) {
    if (e instanceof MissingKeyError) return NextResponse.json({ error: e.message }, { status: 503, headers });
    return NextResponse.json({ error: `지도 데이터를 불러오지 못했어요. (${e instanceof Error ? e.message : "unknown"})` }, { status: 502, headers });
  }
}
