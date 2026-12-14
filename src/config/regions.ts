// 인천 시군구 법정동 코드 앞 5자리 (실거래가 API의 LAWD_CD)
export const INCHEON_GU = [
  { code: "28110", name: "중구" },
  { code: "28140", name: "동구" },
  { code: "28177", name: "미추홀구" },
  { code: "28185", name: "연수구" },
  { code: "28200", name: "남동구" },
  { code: "28237", name: "부평구" },
  { code: "28245", name: "계양구" },
  { code: "28260", name: "서구" },
  { code: "28710", name: "강화군" },
  { code: "28720", name: "옹진군" },
] as const;

export type HouseType = "apt" | "rh"; // 아파트 / 연립·다세대(빌라)

export const HOUSE_TYPES: { id: HouseType; name: string }[] = [
  { id: "rh", name: "연립·다세대 (빌라)" },
  { id: "apt", name: "아파트" },
];
