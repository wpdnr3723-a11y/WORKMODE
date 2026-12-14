import { RULES, pct } from "@/config/rules";

// 금액 단위: 만원
export type RiskInput = {
  marketPrice: number; // 매매 시세
  publicPrice?: number; // 공시가격 (선택)
  seniorMortgage: number; // 선순위 근저당 채권최고액 합계
  seniorDeposits: number; // 선순위 임차보증금 합계
  seniorDepositsUnknown: boolean; // 다가구 등에서 선순위 보증금을 모름
  seizures: number; // 압류·가압류 등 채권액
  myDeposit: number; // 내 보증금
  flags: {
    trust: boolean; // 신탁등기
    nonResidential: boolean; // 근린생활시설 등 비주거
    illegalBuilding: boolean; // 위반건축물
    ownerMismatch: boolean; // 계약자 ≠ 등기부 소유자
    priceUncertain: boolean; // 신축·실거래 부족 등 시세 근거 약함
    taxArrears: boolean; // 임대인 세금 체납 확인됨
  };
};

export type Level = "ok" | "warn" | "danger";

export type Signal = { level: Level; text: string };

export type AuctionRow = {
  rate: number;
  salePrice: number;
  recoverable: number;
  loss: number;
};

export type RiskResult = {
  level: Level;
  jeonseRatio: number; // 내 보증금 ÷ 시세
  totalRatio: number; // 선순위 전부 + 내 보증금 ÷ 시세
  netHouseValue: number; // 순주택가액
  isKkangtong: boolean; // 깡통전세
  auction: AuctionRow[];
  hug?: { limit: number; eligible: boolean };
  signals: Signal[];
};

export const emptyInput = (): RiskInput => ({
  marketPrice: 0,
  publicPrice: undefined,
  seniorMortgage: 0,
  seniorDeposits: 0,
  seniorDepositsUnknown: false,
  seizures: 0,
  myDeposit: 0,
  flags: {
    trust: false,
    nonResidential: false,
    illegalBuilding: false,
    ownerMismatch: false,
    priceUncertain: false,
    taxArrears: false,
  },
});


export function assessRisk(input: RiskInput): RiskResult | null {
  const { marketPrice, myDeposit } = input;
  if (!(marketPrice > 0) || !(myDeposit > 0)) return null;

  const seniorTotal = input.seniorMortgage + input.seniorDeposits + input.seizures;
  const jeonseRatio = myDeposit / marketPrice;
  const totalRatio = (seniorTotal + myDeposit) / marketPrice;
  const netHouseValue = marketPrice - seniorTotal;
  const isKkangtong = seniorTotal + myDeposit > marketPrice;

  // 경매로 넘어가면 낙찰가에서 선순위가 먼저 가져가고 남는 만큼만 돌려받는다.
  // (경매 비용, 당해세, 최우선변제 소액임차인은 반영하지 않은 단순 계산)
  const auction: AuctionRow[] = RULES.auctionRates.map((rate) => {
    const salePrice = marketPrice * rate;
    const recoverable = Math.max(0, Math.min(myDeposit, salePrice - seniorTotal));
    return { rate, salePrice, recoverable, loss: myDeposit - recoverable };
  });

  let hug: RiskResult["hug"];
  if (input.publicPrice && input.publicPrice > 0) {
    const limit = input.publicPrice * RULES.hugPublicPriceMultiplier * RULES.hugLtvLimit;
    hug = { limit, eligible: input.seniorMortgage + input.seniorDeposits + myDeposit <= limit };
  }

  const signals: Signal[] = [];
  const add = (level: Level, text: string) => signals.push({ level, text });

  if (isKkangtong) add("danger", "깡통전세: 선순위 채권과 내 보증금을 합치면 집값보다 많아요.");
  if (totalRatio > RULES.totalRatioDanger)
    add("danger", `선순위 포함 부채비율이 ${pct(totalRatio)}로 ${pct(RULES.totalRatioDanger)}를 넘어요.`);
  else if (totalRatio > RULES.totalRatioWarn)
    add("warn", `선순위 포함 부채비율이 ${pct(totalRatio)}로 ${pct(RULES.totalRatioWarn)}~${pct(RULES.totalRatioDanger)} 구간이에요. 경매 시 손실 가능성이 있어요.`);
  if (jeonseRatio > RULES.jeonseRatioDanger)
    add("danger", `전세가율이 ${pct(jeonseRatio)}로 ${pct(RULES.jeonseRatioDanger)}를 넘어요.`);

  const worst = auction[auction.length - 1];
  if (worst.loss > 0)
    add(
      worst.loss === myDeposit ? "danger" : "warn",
      `낙찰가율 ${pct(worst.rate)}로 경매되면 보증금 중 약 ${fmtMan(worst.loss)}을 못 돌려받을 수 있어요.`,
    );

  if (hug && !hug.eligible)
    add("danger", `HUG 보증 추정 한도(${fmtMan(hug.limit)})를 넘어 보증보험 가입이 어려울 수 있어요.`);
  if (!hug) add("warn", "공시가격을 넣으면 HUG 보증 가입 가능성을 추정해 드려요.");

  const f = input.flags;
  if (input.seniorDepositsUnknown)
    add("danger", "선순위 보증금을 몰라요. 모르는 상태는 위험으로 봐야 해요 (전입세대 확인서·확정일자 현황 확인).");
  if (f.trust) add("danger", "신탁등기가 있어요. 신탁원부와 수탁사 동의서 없이 계약하면 안 돼요.");
  if (f.ownerMismatch) add("danger", "계약하는 사람이 등기부상 소유자와 달라요.");
  if (f.taxArrears) add("danger", "임대인의 세금 체납이 있어요. 체납 세금은 내 보증금보다 먼저 가져갈 수 있어요.");
  if (f.nonResidential) add("danger", "건축물대장상 주거용이 아니에요 (근린생활시설 등). 대출·보증보험이 어려워요.");
  if (f.illegalBuilding) add("warn", "위반건축물로 등재되어 있어요. 보증보험·대출이 제한될 수 있어요.");
  if (f.priceUncertain)
    add("warn", "시세 근거가 약해요 (신축·거래 부족). 공시가격 기준으로도 다시 계산해 보세요.");

  const level: Level = signals.some((s) => s.level === "danger")
    ? "danger"
    : signals.some((s) => s.level === "warn")
      ? "warn"
      : "ok";

  return { level, jeonseRatio, totalRatio, netHouseValue, isKkangtong, auction, hug, signals };
}

export function fmtMan(man: number): string {
  const v = Math.round(man);
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  const eok = Math.floor(a / 10000);
  const rest = a % 10000;
  if (eok && rest) return `${sign}${eok}억 ${rest.toLocaleString("ko-KR")}만원`;
  if (eok) return `${sign}${eok}억원`;
  return `${sign}${rest.toLocaleString("ko-KR")}만원`;
}
