// 판정 기준값. 정책이 바뀌면 이 파일만 고치면 된다.
export const RULES = {
  checkedAt: "2026-12-14",
  // (선순위 채권 + 선순위 보증금 + 압류 채권 + 내 보증금) ÷ 시세
  totalRatioWarn: 0.7,
  totalRatioDanger: 0.8,
  // 전세가율(내 보증금 ÷ 매매가) 경고선
  jeonseRatioDanger: 0.8,
  // 경매 시뮬레이션에 쓰는 낙찰가율
  auctionRates: [0.9, 0.8, 0.7],
  // HUG 전세보증 추정: 주택가격 = 공시가격 × 140%, (선순위 + 보증금) ≤ 주택가격 × 90%
  hugPublicPriceMultiplier: 1.4,
  hugLtvLimit: 0.9,
  // 실거래가 신뢰도: 매매 거래가 이보다 적으면 '낮음'
  marketMinSales: 5,
  // 최근 N년 내 준공 거래 비율이 이 값 이상이면 신축 경고
  newBuildYears: 3,
  newBuildShareWarn: 0.5,
} as const;

export const pct = (n: number) => `${Math.round(n * 100)}%`;
