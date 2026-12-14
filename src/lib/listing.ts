// 다른 사이트(네이버부동산·직방·다방 등)에서 공유한 매물 문구를 읽어 후보로 담기 위한 순수 함수.
// 자동으로 읽은 값은 '추정'이다. 화면에서 사용자가 확인·수정한 뒤 담는다.
import { INCHEON_GU, type HouseType } from "@/config/regions";
import type { DealKind, MarketSummary } from "./market";
import { RULES } from "@/config/rules";
import { emptyInput, type RiskInput } from "./risk";

export type ListingSource = "naver" | "zigbang" | "dabang" | "peterpan" | "kb" | "other";
export type ListingHouse = HouseType | "officetel";

export type ListingDraft = {
  url?: string;
  source: ListingSource;
  kind?: DealKind;
  deposit?: number; // 만원 (매매면 매매가)
  monthlyRent?: number; // 만원
  area?: number; // 전용 ㎡
  areaFromPyeong?: boolean; // 평으로 적힌 값을 ㎡로 바꿨는지
  areaExclusive?: boolean; // 문구에 '전용'으로 적혀 있었거나 사용자가 전용면적으로 확인했는지
  gu?: string;
  guCode?: string;
  dong?: string;
  house?: ListingHouse;
  title: string;
};

export const SOURCE_NAME: Record<ListingSource, string> = {
  naver: "네이버부동산",
  zigbang: "직방",
  dabang: "다방",
  peterpan: "피터팬",
  kb: "KB부동산",
  other: "기타",
};

const HOSTS: [RegExp, ListingSource][] = [
  [/(^|\.)(land\.naver\.com|naver\.me)$/, "naver"],
  [/(^|\.)zigbang\.com$/, "zigbang"],
  [/(^|\.)(dabangapp\.com|dabang\.app)$/, "dabang"],
  [/(^|\.)peterpanz\.com$/, "peterpan"],
  [/(^|\.)kbland\.kr$/, "kb"],
];
const WORDS: [RegExp, ListingSource][] = [
  [/네이버\s*부동산/, "naver"],
  [/직방/, "zigbang"],
  [/다방/, "dabang"],
  [/피터팬/, "peterpan"],
  [/KB\s*부동산/i, "kb"],
];

const PYEONG = 3.3058;
// 금액: '2억 5,000', '1억 5백', '8천5백', '2.5억', '5,000' (뒤에 '만원'이 붙을 수 있음). 단위는 억 → 천 → 백 → 나머지 순서.
const MONEY =
  "((?=\\d)(?:\\d+(?:\\.\\d+)?\\s*억\\s*)?" +
  // 억 뒤에는 '천(백)', '백', 또는 숫자. 숫자 뒤에 평·㎡·층 같은 다른 단위가 오면 금액이 아니다 ('3억 2천 25평').
  "(?:\\d[\\d,]*\\s*천(?:\\s*\\d[\\d,]*\\s*백)?|\\d[\\d,]*\\s*백|\\d[\\d,]*(?![\\d,.]*\\s*(?:평|㎡|m²|m2|제곱|층|동|호|년|세대)))?)" +
  "\\s*(?:만\\s*원?|만)?";

/**
 * '2억 5,000', '2억5천', '1억 5백', '8천5백', '2.5억', '5,000만원', '5천' → 만원.
 * 형식이 맞지 않으면 일부 숫자만 읽어 금액을 줄이지 않도록 undefined(모름)를 돌려준다.
 */
export function parseMan(s: string): number | undefined {
  const t = s.replace(/[\s,]/g, "").replace(/만원?$|원$/, "");
  const m = t.match(/^(?:(\d+(?:\.\d+)?)억)?(?:(\d+)천)?(?:(\d+)백)?(\d+)?$/);
  if (!m || !t) return undefined;
  const [, eok, cheon, baek, rest] = m;
  if (!eok && !cheon && !baek && !rest) return undefined;
  // '8천500'처럼 천·백 뒤의 나머지는 만원 단위로 더한다.
  const total = Number(eok ?? 0) * 10000 + Number(cheon ?? 0) * 1000 + Number(baek ?? 0) * 100 + Number(rest ?? 0);
  return Number.isFinite(total) ? Math.round(total) : undefined;
}

function detectSource(text: string, url?: string): ListingSource {
  if (url) {
    try {
      const host = new URL(url).hostname;
      for (const [re, s] of HOSTS) if (re.test(host)) return s;
    } catch {
      /* 잘못된 링크는 무시 */
    }
  }
  for (const [re, s] of WORDS) if (re.test(text)) return s;
  return "other";
}

function detectHouse(text: string): ListingHouse | undefined {
  if (/오피스텔/.test(text)) return "officetel";
  if (/아파트/.test(text)) return "apt";
  if (/빌라|연립|다세대|투룸|쓰리룸|원룸/.test(text)) return "rh";
  return undefined;
}

function detectPrice(text: string): Pick<ListingDraft, "kind" | "deposit" | "monthlyRent"> {
  // 월세: '월세 1000/50', '보증금 1,000 / 월 50', '1000/50 월세'
  const wolse =
    text.match(new RegExp(`월세\\s*${MONEY}\\s*\\/\\s*(\\d[\\d,]*)`)) ??
    // 보증금 뒤에 '/'나 '월(세)' 표기가 있어야 월세로 읽는다 ('보증금 1억 8천만원'을 1억/8로 쪼개지 않도록).
    text.match(new RegExp(`보증금\\s*${MONEY}\\s*(?:\\/\\s*(?:월\\s*임대료|월세?)?|,?\\s*(?:월\\s*임대료|월세?))\\s*(\\d[\\d,]*)\\s*만?`)) ??
    (/월세/.test(text) ? text.match(new RegExp(`${MONEY}\\s*\\/\\s*(\\d[\\d,]*)`)) : null);
  const first = (re: RegExp) => {
    const m = text.match(re);
    return m ? { at: m.index ?? 0, m } : null;
  };
  const jeonse = first(new RegExp(`전세\\s*(?:보증금\\s*)?${MONEY}`));
  const sale = first(new RegExp(`매매\\s*${MONEY}`));
  const wolseAt = wolse ? (wolse.index ?? 0) : Infinity;
  // 문구에 먼저 나오는 거래 종류를 쓴다.
  const cands = [
    wolse ? { at: wolseAt, kind: "wolse" as const } : null,
    jeonse ? { at: jeonse.at, kind: "jeonse" as const } : null,
    sale ? { at: sale.at, kind: "sale" as const } : null,
  ].filter((x): x is { at: number; kind: DealKind } => !!x);
  if (!cands.length) {
    const kind = /월세/.test(text) ? "wolse" : /전세/.test(text) ? "jeonse" : /매매/.test(text) ? "sale" : undefined;
    // '보증금 1억 8천만원 … 전세'처럼 금액이 거래 종류보다 먼저 나오면 보증금 전체를 그대로 읽는다.
    const dep = kind === "jeonse" ? text.match(new RegExp(`보증금\\s*${MONEY}`)) : null;
    return { kind, deposit: dep ? parseMan(dep[1]) : undefined };
  }
  const pick = cands.sort((a, b) => a.at - b.at)[0];
  if (pick.kind === "wolse" && wolse) {
    return { kind: "wolse", deposit: parseMan(wolse[1]), monthlyRent: Number(wolse[2].replace(/,/g, "")) };
  }
  const m = (pick.kind === "jeonse" ? jeonse : sale)!.m;
  return { kind: pick.kind, deposit: parseMan(m[1]) };
}

/**
 * 면적을 읽는다. 값마다 라벨(전용·공급·계약)을 붙여 모은 뒤 '전용'으로 적힌 값만 전용면적으로 확정한다.
 * 공급·계약면적은 전용보다 커서 시세를 부풀리므로 절대 전용으로 쓰지 않는다.
 */
function detectArea(text: string): Pick<ListingDraft, "area" | "areaFromPyeong" | "areaExclusive"> {
  const round = (x: number) => Math.round(x * 100) / 100;
  const unit = "(?:㎡|m²|m2|제곱미터)";
  const n = "(\\d+(?:\\.\\d+)?)";
  const L = "(전용|공급|계약)(?:면적)?";
  let t = text;
  const exclusive: number[] = [];
  const take = (re: RegExp, on: (m: RegExpMatchArray) => void) => {
    t = t.replace(re, (...args) => {
      on(args as unknown as RegExpMatchArray);
      return " ".repeat(String(args[0]).length);
    });
  };
  // 1) 라벨이 쌍으로 붙은 값: '공급/전용 84㎡/59㎡', '전용/공급 59/84㎡' → 순서대로 짝짓는다.
  take(new RegExp(`${L}\\s*\\/\\s*${L}\\s*:?\\s*${n}\\s*${unit}?\\s*\\/\\s*${n}\\s*${unit}`, "g"), (m) => {
    if (m[1] === "전용") exclusive.push(Number(m[3]));
    if (m[2] === "전용") exclusive.push(Number(m[4]));
  });
  // 라벨만 쌍이고 값이 하나면 ('공급/전용 84㎡') 어느 쪽인지 모르므로 버린다.
  take(new RegExp(`${L}\\s*\\/\\s*${L}\\s*:?\\s*${n}\\s*${unit}`, "g"), () => {});
  // 2) 라벨이 바로 붙은 값: '전용 59㎡', '공급 84㎡', '계약면적: 110㎡'
  take(new RegExp(`${L}\\s*:?\\s*${n}\\s*${unit}`, "g"), (m) => {
    if (m[1] === "전용") exclusive.push(Number(m[2]));
  });
  // 라벨 붙은 평 값도 여기서 소비해 아래에서 다시 읽지 않는다 (전용 평은 환산값이라 확인 필요로 둔다).
  let labeledPyeong: number | undefined;
  take(new RegExp(`${L}\\s*:?\\s*${n}\\s*평`, "g"), (m) => {
    if (m[1] === "전용" && labeledPyeong === undefined) labeledPyeong = Number(m[2]);
  });
  if (exclusive.length) return { area: round(Math.min(...exclusive)), areaExclusive: true };
  // 3) 라벨 없는 쌍 '84/59㎡', '84㎡/59㎡' → 보통 공급/전용. 작은 값을 전용으로 본다.
  const pair = t.match(new RegExp(`(?<![\\d.])${n}\\s*${unit}?\\s*\\/\\s*${n}\\s*${unit}`));
  if (pair) return { area: round(Math.min(Number(pair[1]), Number(pair[2]))), areaExclusive: true };
  // 4) 라벨 없는 ㎡·평 값은 전용인지 알 수 없다 (사용자가 확인해야 시세 자동 추정).
  const one = t.match(new RegExp(`(?<![\\d.])${n}\\s*${unit}`));
  if (one) return { area: round(Number(one[1])), areaExclusive: false };
  const py = labeledPyeong ?? (() => {
    const m = t.match(new RegExp(`(?<![\\d.])${n}\\s*평`));
    return m ? Number(m[1]) : undefined;
  })();
  if (py !== undefined) return { area: round(py * PYEONG), areaFromPyeong: true, areaExclusive: false };
  return {};
}

function detectPlace(text: string): Pick<ListingDraft, "gu" | "guCode" | "dong"> {
  // 이름이 긴 것부터 찾는다 (남동구 안의 '동구' 오인 방지)
  const gus = [...INCHEON_GU].sort((a, b) => b.name.length - a.name.length);
  const gu = gus.find((g) => new RegExp(`(^|[^가-힣])${g.name}`).test(text));
  const dongRe = /(^|[^가-힣\d])([가-힣]{1,5}\d{0,2}(?:동|\d가))(?=[^가-힣]|$)/g;
  let dong: string | undefined;
  if (gu) {
    const after = text.match(new RegExp(`${gu.name}\\s+([가-힣]{1,5}\\d{0,2}(?:동|\\d가))(?=[^가-힣]|$)`));
    dong = after?.[1];
  }
  if (!dong) {
    for (const m of text.matchAll(dongRe)) {
      if (!gus.some((g) => g.name === m[2])) {
        dong = m[2];
        break;
      }
    }
  }
  return { gu: gu?.name, guCode: gu?.code, dong };
}

export function parseListing(text: string): ListingDraft {
  const url = text.match(/https?:\/\/[^\s<>"']+/)?.[0];
  const body = url ? text.replace(url, " ") : text;
  const title = body.split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 60) ?? "";
  return {
    url,
    source: detectSource(text, url),
    title,
    house: detectHouse(body),
    ...detectPrice(body),
    ...detectArea(body),
    ...detectPlace(body),
  };
}

// 여러 사이트 바로가기. 검색 결과로 바로 여는 주소를 공개하지 않은 곳은 첫 화면을 열고 검색어를 복사해 준다.
export const LISTING_SITES: { source: ListingSource; home: string }[] = [
  { source: "naver", home: "https://m.land.naver.com/" },
  { source: "zigbang", home: "https://www.zigbang.com/" },
  { source: "dabang", home: "https://www.dabangapp.com/" },
  { source: "peterpan", home: "https://www.peterpanz.com/" },
  { source: "kb", home: "https://kbland.kr/" },
];

/** 후보에 함께 저장하는 매물 정보 (원래 링크·출처와 공유 문구에서 읽은 값) */
export type ListingMeta = {
  url?: string;
  source: ListingSource;
  title: string;
  kind?: DealKind;
  monthlyRent?: number;
  area?: number;
  house?: ListingHouse;
  addedAt: string; // YYYY-MM-DD
  priceNote?: string; // 시세를 어디서 추정했는지
};

/**
 * 매물로 새 계산 입력을 만든다. 등기부·서류는 아직 안 봤으므로 기본값(미확인)이 그대로 남아
 * 결과는 잠정으로 보인다. 시세는 실거래 조회가 끝나야 채운다 (그 전에는 0 = 모름).
 */
export function inputFromListing(d: Pick<ListingDraft, "kind" | "deposit">): RiskInput {
  // 공유 문구로는 다른 세입자의 선순위 보증금을 알 수 없다. 사용자가 따로 확인하기 전까지 '모름'으로 둔다.
  const base: RiskInput = { ...emptyInput(), seniorDepositsUnknown: true };
  if (d.kind === "sale") return { ...base, marketPrice: d.deposit ?? 0 };
  return { ...base, myDeposit: d.deposit ?? 0 };
}

/**
 * 실거래 시세를 자동으로 추정할 수 있으면 조회 조건을 돌려준다.
 * 구·동·전용면적을 모두 알아야 한다. 동이나 면적이 빠지면 구 전체·모든 평형이 섞인 중앙값이 되어
 * 작은 집의 시세를 부풀리고 위험을 낮게 보이게 하므로 조회하지 않는다.
 * 전용면적으로 확인된 값만 쓴다. 평이나 '전용' 표시 없는 ㎡는 공급면적일 수 있어 (전용보다 큼) 자동 추정에 쓰지 않는다. 오피스텔도 조회하지 않는다.
 */
export function marketQueryFor(d: Pick<ListingDraft, "guCode" | "dong" | "area" | "areaFromPyeong" | "areaExclusive" | "house">) {
  if (!d.guCode || (d.house !== "apt" && d.house !== "rh")) return null;
  if (!d.dong || !d.area || d.area <= 0 || !d.areaExclusive) return null;
  return { type: d.house, lawd: d.guCode, dong: d.dong, area: d.area, name: "", months: 6 };
}

/** 자동 추정을 하지 않는 이유 (화면 안내용) */
export function marketSkipReason(d: Pick<ListingDraft, "guCode" | "dong" | "area" | "areaFromPyeong" | "areaExclusive" | "house">): string {
  if (d.house === "officetel") return "오피스텔은 실거래 자동 추정을 하지 않아요";
  if (d.house !== "apt" && d.house !== "rh") return "주택 유형을 몰라 자동 추정을 하지 않았어요";
  if (!d.guCode) return "구·군을 몰라 자동 추정을 하지 않았어요";
  if (!d.dong) return "동을 몰라 자동 추정을 하지 않았어요";
  if (!d.area || d.area <= 0) return "전용면적을 몰라 자동 추정을 하지 않았어요";
  if (d.areaFromPyeong) return "평으로 적힌 면적은 공급면적일 수 있어 자동 추정을 하지 않았어요";
  if (!d.areaExclusive) return "면적이 전용면적인지 확인되지 않아 자동 추정을 하지 않았어요";
  return "";
}

/** 조회한 매매 중앙값을 시세로 쓸지와, 근거가 약한지 */
export function priceFromSummary(
  s: MarketSummary,
  incomplete = false,
): { price: number; uncertain: boolean; count: number; fewSales: boolean; newBuild: boolean; incomplete: boolean } | null {
  if (!s.saleMedian || s.saleCount === 0) return null;
  const fewSales = s.saleCount < RULES.marketMinSales;
  // 조회 화면(MarketLookup)과 같은 기준: 신축 비중이 높으면 분양가가 부풀려졌을 수 있어 근거 약함
  const newBuild = s.newBuildShare >= RULES.newBuildShareWarn;
  // 거래가 많아 일부만 가져왔으면 빠진 거래 때문에 중앙값이 달라질 수 있다
  return { price: s.saleMedian, uncertain: fewSales || newBuild || incomplete, count: s.saleCount, fewSales, newBuild, incomplete };
}
