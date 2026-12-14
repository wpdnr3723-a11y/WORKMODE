// 국토교통부 실거래가 API 응답 파싱과 시세 요약. 서버·클라이언트 공용(순수 함수).
import type { HouseType } from "@/config/regions";
import { RULES } from "@/config/rules";

export type DealKind = "sale" | "jeonse" | "wolse";

export type Deal = {
  kind: DealKind;
  name: string; // 단지·건물명
  dong: string; // 법정동
  jibun: string;
  area: number; // 전용면적 ㎡
  floor: string;
  buildYear: number | null;
  date: string; // YYYY-MM-DD
  amount: number; // 매매가, 또는 전세·월세 보증금 (만원)
  monthlyRent: number; // 월세 (만원), 매매·전세는 0
};

export const ENDPOINTS: Record<HouseType, { sale: string; rent: string }> = {
  apt: {
    sale: "https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade",
    rent: "https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent",
  },
  rh: {
    sale: "https://apis.data.go.kr/1613000/RTMSDataSvcRHTrade/getRTMSDataSvcRHTrade",
    rent: "https://apis.data.go.kr/1613000/RTMSDataSvcRHRent/getRTMSDataSvcRHRent",
  },
};

// 2024년 개편 후 영문 태그를 쓰고, 예전 한글 태그도 받아준다.
const TAGS = {
  name: ["aptNm", "mhouseNm", "아파트", "연립다세대"],
  dong: ["umdNm", "법정동"],
  jibun: ["jibun", "지번"],
  area: ["excluUseAr", "전용면적"],
  floor: ["floor", "층"],
  buildYear: ["buildYear", "건축년도"],
  year: ["dealYear", "년"],
  month: ["dealMonth", "월"],
  day: ["dealDay", "일"],
  dealAmount: ["dealAmount", "거래금액"],
  deposit: ["deposit", "보증금액"],
  monthlyRent: ["monthlyRent", "월세금액"],
  canceled: ["cdealType", "해제여부"],
} as const;

function pick(item: string, names: readonly string[]): string {
  for (const n of names) {
    const m = item.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`));
    if (m) return m[1].trim();
  }
  return "";
}

const num = (s: string) => Number(s.replace(/[^0-9.]/g, "")) || 0;

export type ApiError = { code: string; message: string };

export function parseApiError(xml: string): ApiError | null {
  const code = pick(xml, ["resultCode", "returnReasonCode"]);
  const msg = pick(xml, ["resultMsg", "returnAuthMsg", "errMsg"]);
  // 정상 코드: "00" 또는 "000"
  if (code && !/^0+$/.test(code)) return { code, message: msg || "알 수 없는 오류" };
  if (!code && msg && /ERROR|KEY/i.test(msg)) return { code: "auth", message: msg };
  return null;
}

export function parseDeals(xml: string, kind: "sale" | "rent"): Deal[] {
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  const deals: Deal[] = [];
  for (const it of items) {
    if (pick(it, TAGS.canceled) === "O") continue; // 해제된 거래 제외
    const base = {
      name: pick(it, TAGS.name),
      dong: pick(it, TAGS.dong),
      jibun: pick(it, TAGS.jibun),
      area: num(pick(it, TAGS.area)),
      floor: pick(it, TAGS.floor),
      buildYear: num(pick(it, TAGS.buildYear)) || null,
      date: [pick(it, TAGS.year), pick(it, TAGS.month).padStart(2, "0"), pick(it, TAGS.day).padStart(2, "0")].join("-"),
    };
    if (kind === "sale") {
      deals.push({ ...base, kind: "sale", amount: num(pick(it, TAGS.dealAmount)), monthlyRent: 0 });
    } else {
      // 월세가 0이면 전세, 아니면 월세
      const rent = num(pick(it, TAGS.monthlyRent));
      deals.push({ ...base, kind: rent === 0 ? "jeonse" : "wolse", amount: num(pick(it, TAGS.deposit)), monthlyRent: rent });
    }
  }
  return deals;
}

export function parseTotalCount(xml: string): number {
  return num(pick(xml, ["totalCount"]));
}

export type MarketFilter = { dong?: string; area?: number; areaTolerance?: number; name?: string };

export function filterDeals(deals: Deal[], f: MarketFilter): Deal[] {
  const tol = f.areaTolerance ?? 0.1;
  return deals.filter(
    (d) =>
      (!f.dong || d.dong.includes(f.dong.trim())) &&
      (!f.name || d.name.includes(f.name.trim())) &&
      (!f.area || Math.abs(d.area - f.area) <= f.area * tol),
  );
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

export type MarketSummary = {
  saleCount: number;
  jeonseCount: number;
  saleMedian: number | null; // 만원
  jeonseMedian: number | null;
  salePerM2Median: number | null; // 만원/㎡
  marketJeonseRatio: number | null; // 지역 전세 중앙값 ÷ 매매 중앙값
  newBuildShare: number; // 최근 3년 내 준공 비율 (매매 기준)
  reliability: "high" | "low" | "none";
};

export function summarize(deals: Deal[], now = new Date()): MarketSummary {
  const sales = deals.filter((d) => d.kind === "sale");
  const jeonse = deals.filter((d) => d.kind === "jeonse");
  const saleMedian = median(sales.map((d) => d.amount));
  const jeonseMedian = median(jeonse.map((d) => d.amount));
  const recent = now.getFullYear() - RULES.newBuildYears;
  const newBuild = sales.filter((d) => d.buildYear && d.buildYear >= recent).length;
  return {
    saleCount: sales.length,
    jeonseCount: jeonse.length,
    saleMedian,
    jeonseMedian,
    salePerM2Median: median(sales.filter((d) => d.area > 0).map((d) => d.amount / d.area)),
    marketJeonseRatio: saleMedian && jeonseMedian ? jeonseMedian / saleMedian : null,
    newBuildShare: sales.length ? newBuild / sales.length : 0,
    reliability: sales.length >= RULES.marketMinSales ? "high" : sales.length >= 1 ? "low" : "none",
  };
}

// 최근 n개월의 YYYYMM 목록 (이번 달 포함)
export function recentMonths(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

// 포털에서 받은 '인코딩' 키를 넣어도 이중 인코딩되지 않게 한 번 풀어준다.
export function normalizeServiceKey(key: string): string {
  const k = key.trim();
  if (!/%[0-9A-Fa-f]{2}/.test(k)) return k;
  try {
    return decodeURIComponent(k);
  } catch {
    return k;
  }
}
