import { describe, expect, it } from "vitest";
import { parseGeocode } from "./geo";
import type { Deal } from "./market";
import { defaultFilter, dongStats, filterMapDeals, groupByAddress, groupByCoord, inputFromDeal, listingSearchUrl, priceReference } from "./mapData";

const d = (o: Partial<Deal>): Deal => ({
  kind: "sale", name: "A빌라", dong: "십정동", jibun: "1", area: 59, floor: "2", buildYear: 2015,
  date: "2026-11-01", amount: 20000, monthlyRent: 0, ...o,
});

const deals: Deal[] = [
  d({ kind: "sale", amount: 20000 }),
  d({ kind: "sale", amount: 22000, jibun: "2", name: "B빌라" }),
  d({ kind: "jeonse", amount: 17000 }),
  d({ kind: "wolse", amount: 1000, monthlyRent: 60, area: 25, buildYear: 2005 }),
  d({ kind: "sale", amount: 30000, dong: "부평동", area: 84 }),
];

describe("filterMapDeals", () => {
  it("filters by kind and ranges", () => {
    const f = { ...defaultFilter(), kinds: ["jeonse", "wolse"] as Deal["kind"][] };
    expect(filterMapDeals(deals, f).map((x) => x.kind)).toEqual(["jeonse", "wolse"]);
    expect(filterMapDeals(deals, { ...f, rent: { max: 50 } }).map((x) => x.kind)).toEqual(["jeonse"]);
    expect(filterMapDeals(deals, { ...defaultFilter(), sale: { min: 21000 } }).filter((x) => x.kind === "sale")).toHaveLength(2);
  });

  it("estimates rooms from area and filters build year", () => {
    expect(filterMapDeals(deals, { ...defaultFilter(), rooms: "1" }).map((x) => x.area)).toEqual([25]);
    expect(filterMapDeals(deals, { ...defaultFilter(), rooms: "3" }).map((x) => x.area)).toEqual([84]);
    expect(filterMapDeals(deals, { ...defaultFilter(), buildYearMin: 2010 })).toHaveLength(4);
  });
});

describe("aggregation", () => {
  it("groups by address", () => {
    expect([...groupByAddress(deals).keys()]).toEqual(["십정동|1", "십정동|2", "부평동|1"]);
  });

  it("computes dong jeonse ratio per m2 and reliability", () => {
    const s = dongStats(deals);
    const sip = s.find((x) => x.dong === "십정동")!;
    expect(sip.ratio).toBeCloseTo(17000 / 21000);
    expect(sip.reliable).toBe(false);
  });

  it("price reference prefers same building", () => {
    expect(priceReference(deals[2], deals)).toEqual({ price: 20000, count: 1, basis: "building" });
    expect(priceReference(d({ kind: "jeonse", name: "C빌라" }), deals)).toEqual({ price: 21000, count: 2, basis: "dong" });
    expect(priceReference(d({ kind: "jeonse", dong: "없는동" }), deals)).toBeNull();
  });

  it("does not treat same-name buildings at other jibun as same building", () => {
    const all = [d({ amount: 50000, jibun: "99" }), d({ amount: 20000, jibun: "2", name: "B빌라" })];
    expect(priceReference(d({ kind: "jeonse", jibun: "1" }), all)).toEqual({ price: 35000, count: 2, basis: "dong" });
    expect(priceReference(d({ kind: "jeonse", jibun: "99" }), all)).toEqual({ price: 50000, count: 1, basis: "building" });
  });

  it("groups points with identical coordinates", () => {
    const pt = (key: string, lat: number) => ({ key, lat, lng: 126.7, approx: true, dong: "십정동", jibun: key, deals: [] });
    const g = groupByCoord([pt("a", 37.5), pt("b", 37.5), pt("c", 37.6)]);
    expect(g.map((x) => x.points.map((p) => p.key))).toEqual([["a", "b"], ["c"]]);
  });

  it("builds listing search url", () => {
    expect(decodeURIComponent(listingSearchUrl("부평구", "십정동", "rh", ["jeonse"]))).toContain("인천 부평구 십정동 빌라 전세 매물");
  });
});

describe("parseGeocode", () => {
  it("parses ok and rejects outside Incheon", () => {
    expect(parseGeocode({ response: { status: "OK", result: { point: { x: "126.70", y: "37.48" } } } })).toEqual({ lat: 37.48, lng: 126.7 });
    expect(parseGeocode({ response: { status: "OK", result: { point: { x: "129.0", y: "35.1" } } } })).toBeNull();
    expect(parseGeocode({ response: { status: "NOT_FOUND" } })).toBeNull();
  });
});

describe("inputFromDeal", () => {
  it("starts fresh for another house and stays provisional", () => {
    const x = inputFromDeal(d({ kind: "jeonse", amount: 20000 }), { price: 25000, count: 2, basis: "dong" });
    expect(x.publicPrice).toBeUndefined();
    expect(x.seniorMortgage).toBe(0);
    expect(x.seniorDepositsUnknown).toBe(true);
    expect(x.flags.priceUncertain).toBe(true);
    expect([x.myDeposit, x.marketPrice]).toEqual([20000, 25000]);
    expect(inputFromDeal(d({ kind: "wolse", amount: 1000 }), null).marketPrice).toBe(0);
    expect(inputFromDeal(d({ kind: "sale", amount: 30000 }), null)).toMatchObject({ marketPrice: 30000, myDeposit: 0 });
  });
});
