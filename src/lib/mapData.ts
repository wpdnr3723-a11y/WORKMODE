import { emptyInput, type RiskInput } from "./risk";
// 지도 화면용 데이터 가공 (순수 함수)
import type { HouseType } from "@/config/regions";
import { RULES } from "@/config/rules";
import type { Deal, DealKind } from "./market";

export type MapPoint = {
  key: string; // 동|지번
  lat: number;
  lng: number;
  approx: boolean; // 지번 좌표를 못 찾아 동 중심에 찍었는지
  dong: string;
  jibun: string;
  deals: Deal[];
};

export const addrKey = (d: Pick<Deal, "dong" | "jibun">) => `${d.dong}|${d.jibun}`;

export function groupByAddress(deals: Deal[]): Map<string, Deal[]> {
  const m = new Map<string, Deal[]>();
  for (const d of deals) {
    const k = addrKey(d);
    const arr = m.get(k);
    if (arr) arr.push(d);
    else m.set(k, [d]);
  }
  return m;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export type DongStat = {
  dong: string;
  saleCount: number;
  jeonseCount: number;
  // ㎡당 중앙값 비율이라 면적 구성이 달라도 비교할 수 있다
  ratio: number | null;
  reliable: boolean; // 매매 거래가 충분한지
};

export function dongStats(deals: Deal[]): DongStat[] {
  const by = new Map<string, Deal[]>();
  for (const d of deals) by.set(d.dong, [...(by.get(d.dong) ?? []), d]);
  return [...by.entries()]
    .map(([dong, ds]) => {
      const sale = ds.filter((d) => d.kind === "sale" && d.area > 0);
      const jeonse = ds.filter((d) => d.kind === "jeonse" && d.area > 0);
      const s = median(sale.map((d) => d.amount / d.area));
      const j = median(jeonse.map((d) => d.amount / d.area));
      return {
        dong,
        saleCount: sale.length,
        jeonseCount: jeonse.length,
        ratio: s && j ? j / s : null,
        reliable: sale.length >= RULES.marketMinSales,
      };
    })
    .sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1));
}

// 방 개수 정보는 실거래가에 없어서 전용면적으로 추정한다.
export const ROOM_PRESETS = [
  { id: "all", label: "전체" },
  { id: "1", label: "원룸 (약 33㎡ 미만)", max: 33 },
  { id: "2", label: "투룸 (약 33~60㎡)", min: 33, max: 60 },
  { id: "3", label: "쓰리룸 이상 (약 60㎡ 이상)", min: 60 },
] as const;
export type RoomPreset = (typeof ROOM_PRESETS)[number]["id"];

export type Range = { min?: number; max?: number };

export type MapFilter = {
  kinds: DealKind[];
  sale: Range; // 매매가 (만원)
  jeonse: Range; // 전세 보증금
  wolseDeposit: Range; // 월세 보증금
  rent: Range; // 월세
  area: Range; // ㎡
  rooms: RoomPreset;
  buildYearMin?: number;
};

export const defaultFilter = (): MapFilter => ({
  kinds: ["sale", "jeonse", "wolse"],
  sale: {},
  jeonse: {},
  wolseDeposit: {},
  rent: {},
  area: {},
  rooms: "all",
});

const inRange = (v: number, r: Range) => (r.min === undefined || v >= r.min) && (r.max === undefined || v <= r.max);

export function filterMapDeals(deals: Deal[], f: MapFilter): Deal[] {
  const room = ROOM_PRESETS.find((p) => p.id === f.rooms);
  return deals.filter((d) => {
    if (!f.kinds.includes(d.kind)) return false;
    if (d.kind === "sale" && !inRange(d.amount, f.sale)) return false;
    if (d.kind === "jeonse" && !inRange(d.amount, f.jeonse)) return false;
    if (d.kind === "wolse" && (!inRange(d.amount, f.wolseDeposit) || !inRange(d.monthlyRent, f.rent))) return false;
    if (!inRange(d.area, f.area)) return false;
    if (room && "min" in room && d.area < room.min) return false;
    if (room && "max" in room && d.area >= room.max) return false;
    if (f.buildYearMin && (!d.buildYear || d.buildYear < f.buildYearMin)) return false;
    return true;
  });
}

export type PriceRef = { price: number; count: number; basis: "building" | "dong" } | null;

// 전·월세 거래의 매매 시세 기준: 같은 건물·비슷한 면적 → 없으면 같은 동·비슷한 면적
export function priceReference(deal: Deal, all: Deal[], tol = 0.1): PriceRef {
  const near = (d: Deal) => d.kind === "sale" && Math.abs(d.area - deal.area) <= deal.area * tol;
  // 같은 건물 = 같은 동·지번 (이름만 같은 다른 건물이 섞이지 않게). 이름이 둘 다 있으면 이름도 같아야 한다.
  const sameBuilding = (d: Deal) =>
    deal.jibun !== "" && d.dong === deal.dong && d.jibun === deal.jibun && (!d.name || !deal.name || d.name === deal.name);
  const building = all.filter((d) => near(d) && sameBuilding(d));
  const pick = building.length ? building : all.filter((d) => near(d) && d.dong === deal.dong);
  const m = median(pick.map((d) => d.amount));
  return m === null ? null : { price: Math.round(m), count: pick.length, basis: building.length ? "building" : "dong" };
}

const KIND_WORD: Record<DealKind, string> = { sale: "매매", jeonse: "전세", wolse: "월세" };
const TYPE_WORD: Record<HouseType, string> = { apt: "아파트", rh: "빌라" };

// 지금 나와 있는 매물은 공개 데이터가 없어서, 같은 조건으로 외부 검색을 연다.
export function listingSearchUrl(gu: string, dong: string | undefined, type: HouseType, kinds: DealKind[]): string {
  const kind = kinds.length === 1 ? KIND_WORD[kinds[0]] : "전월세";
  const q = ["인천", gu, dong, TYPE_WORD[type], kind, "매물"].filter(Boolean).join(" ");
  return `https://search.naver.com/search.naver?query=${encodeURIComponent(q)}`;
}

/** 같은 좌표에 겹치는 지점들을 묶는다 (동 중심 대체 좌표 등). */
export type PointGroup = { id: string; lat: number; lng: number; points: MapPoint[] };
export function groupByCoord(points: MapPoint[]): PointGroup[] {
  const m = new Map<string, PointGroup>();
  for (const p of points) {
    const id = `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
    const g = m.get(id);
    if (g) g.points.push(p);
    else m.set(id, { id, lat: p.lat, lng: p.lng, points: [p] });
  }
  return [...m.values()];
}

/**
 * 지도에서 고른 다른 집의 거래로 새 계산 입력을 만든다.
 * 이전 집의 공시가격·근저당·압류·서류 확인 값은 가져오지 않는다.
 * 등기부를 아직 안 봤으므로 선순위 보증금은 '모름'으로 두어 결과가 잠정(최소치)으로 보이게 한다.
 */
export function inputFromDeal(deal: Deal, ref: PriceRef): RiskInput {
  const base = emptyInput();
  base.seniorDepositsUnknown = true;
  if (deal.kind === "sale") return { ...base, marketPrice: deal.amount };
  return {
    ...base,
    myDeposit: deal.amount,
    marketPrice: ref ? ref.price : 0,
    flags: { ...base.flags, priceUncertain: !ref || ref.count < RULES.marketMinSales },
  };
}
