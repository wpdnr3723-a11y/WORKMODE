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
} as const;
