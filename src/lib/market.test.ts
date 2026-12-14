import { describe, expect, it } from "vitest";
import { filterDeals, normalizeServiceKey, parseApiError, parseDeals, recentMonths, summarize } from "./market";

const item = (o: Record<string, string>) =>
  `<item>${Object.entries(o).map(([k, v]) => `<${k}>${v}</${k}>`).join("")}</item>`;

const wrap = (items: string) =>
  `<?xml version="1.0"?><response><header><resultCode>000</resultCode><resultMsg>OK</resultMsg></header><body><items>${items}</items></body></response>`;

const saleXml = wrap(
  [
    item({ mhouseNm: "부평빌라", umdNm: "십정동", jibun: "1-1", excluUseAr: "59.8", floor: "3", buildYear: "2024", dealYear: "2026", dealMonth: "11", dealDay: "3", dealAmount: "21,000", cdealType: " " }),
    item({ mhouseNm: "십정하이츠", umdNm: "십정동", jibun: "2", excluUseAr: "58", floor: "2", buildYear: "2010", dealYear: "2026", dealMonth: "10", dealDay: "21", dealAmount: "18,000" }),
    item({ mhouseNm: "해제건", umdNm: "십정동", excluUseAr: "59", dealYear: "2026", dealMonth: "10", dealDay: "1", dealAmount: "30,000", cdealType: "O" }),
    item({ mhouseNm: "큰집", umdNm: "부평동", excluUseAr: "84", dealYear: "2026", dealMonth: "9", dealDay: "9", dealAmount: "35,000" }),
  ].join(""),
);

const rentXml = wrap(
  [
    item({ mhouseNm: "부평빌라", umdNm: "십정동", excluUseAr: "59.8", dealYear: "2026", dealMonth: "11", dealDay: "5", deposit: "17,500", monthlyRent: "0" }),
    item({ mhouseNm: "월세집", umdNm: "십정동", excluUseAr: "59", dealYear: "2026", dealMonth: "11", dealDay: "6", deposit: "1,000", monthlyRent: "50" }),
  ].join(""),
);

describe("market parsing", () => {
  it("parses sales, skips canceled deals", () => {
    const d = parseDeals(saleXml, "sale");
    expect(d).toHaveLength(3);
    expect(d[0]).toMatchObject({ name: "부평빌라", dong: "십정동", area: 59.8, amount: 21000, date: "2026-11-03", buildYear: 2024 });
  });

  it("splits rent data into jeonse and wolse", () => {
    const d = parseDeals(rentXml, "rent");
    expect(d).toHaveLength(2);
    expect(d[0]).toMatchObject({ kind: "jeonse", amount: 17500, monthlyRent: 0 });
    expect(d[1]).toMatchObject({ kind: "wolse", amount: 1000, monthlyRent: 50 });
  });

  it("reads legacy Korean tags", () => {
    const xml = wrap(item({ 연립다세대: "옛빌라", 법정동: " 십정동", 전용면적: "40", 년: "2023", 월: "1", 일: "2", 거래금액: "  9,500" }));
    expect(parseDeals(xml, "sale")[0]).toMatchObject({ name: "옛빌라", dong: "십정동", amount: 9500, date: "2023-01-02" });
  });

  it("filters by dong and area, then summarizes", () => {
    const all = [...parseDeals(saleXml, "sale"), ...parseDeals(rentXml, "rent")];
    const f = filterDeals(all, { dong: "십정", area: 59 });
    expect(f.map((d) => d.amount).sort()).toEqual([1000, 17500, 18000, 21000]);
    const s = summarize(f, new Date("2026-12-14"));
    expect(s.saleMedian).toBe(19500);
    expect(s.jeonseMedian).toBe(17500);
    expect(s.reliability).toBe("low");
    expect(s.newBuildShare).toBe(0.5);
    expect(s.marketJeonseRatio).toBeCloseTo(17500 / 19500);
  });

  it("detects API errors", () => {
    expect(parseApiError(saleXml)).toBeNull();
    expect(parseApiError("<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>"))
      .toEqual({ code: "30", message: "SERVICE_KEY_IS_NOT_REGISTERED_ERROR" });
  });

  it("helpers", () => {
    expect(recentMonths(3, new Date("2026-01-15T00:00:00Z"))).toEqual(["202601", "202512", "202511"]);
    expect(normalizeServiceKey("abc%2Bdef%3D%3D")).toBe("abc+def==");
    expect(normalizeServiceKey("abc+def==")).toBe("abc+def==");
  });
});

describe("paging", () => {
  it("reads totalCount", async () => {
    const { parseTotalCount } = await import("./market");
    expect(parseTotalCount("<body><items></items><numOfRows>1000</numOfRows><pageNo>1</pageNo><totalCount>2345</totalCount></body>")).toBe(2345);
    expect(parseTotalCount("<body></body>")).toBe(0);
  });
});
