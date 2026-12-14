import { describe, expect, it } from "vitest";
import { assessRisk } from "./risk";
import { inputFromListing, marketQueryFor, marketSkipReason, parseListing, parseMan, priceFromSummary } from "./listing";

describe("parseMan", () => {
  it("reads Korean money", () => {
    expect(parseMan("2억 5,000")).toBe(25000);
    expect(parseMan("2억5천")).toBe(25000);
    expect(parseMan("2.5억")).toBe(25000);
    expect(parseMan("2억")).toBe(20000);
    expect(parseMan("5,000만원")).toBe(5000);
    expect(parseMan("1천")).toBe(1000);
    expect(parseMan("1억 5백")).toBe(10500);
    expect(parseMan("8천5백")).toBe(8500);
    expect(parseMan("1억5천5백만원")).toBe(15500);
    expect(parseMan("1억 2,500만원")).toBe(12500);
    // 모르는 형식은 일부만 읽지 않는다
    expect(parseMan("오천")).toBeUndefined();
  });

  it("reads deposits with 백 units in share text", () => {
    expect(parseListing("전세 1억 5백만원 빌라").deposit).toBe(10500);
    expect(parseListing("전세 8천5백만원 빌라").deposit).toBe(8500);
    expect(parseListing("매매 3억 25평").deposit).toBe(30000);
    expect(parseListing("월세 5백/40 원룸")).toMatchObject({ kind: "wolse", deposit: 500, monthlyRent: 40 });
  });
});

describe("parseListing", () => {
  it("reads a jeonse villa share", () => {
    const d = parseListing("[네이버 부동산] 인천 부평구 십정동 빌라 전세 1억 8,000\n전용 49.5㎡ 3/4층\nhttps://naver.me/AbCdEf");
    expect(d).toMatchObject({
      source: "naver", url: "https://naver.me/AbCdEf", kind: "jeonse", deposit: 18000,
      area: 49.5, gu: "부평구", guCode: "28237", dong: "십정동", house: "rh",
    });
  });

  it("reads wolse deposit/rent and supply/exclusive area", () => {
    const d = parseListing("직방 | 미추홀구 주안동 투룸 월세 1000/55 84/59㎡ https://www.zigbang.com/home/villa/items/123");
    expect(d).toMatchObject({ source: "zigbang", kind: "wolse", deposit: 1000, monthlyRent: 55, area: 59, gu: "미추홀구", guCode: "28177", dong: "주안동" });
  });

  it("converts pyeong and does not confuse 남동구 with 동구", () => {
    const d = parseListing("남동구 구월동 아파트 매매 3억 2천 25평");
    expect(d).toMatchObject({ kind: "sale", deposit: 32000, gu: "남동구", guCode: "28200", dong: "구월동", house: "apt", areaFromPyeong: true });
    expect(d.area).toBeCloseTo(82.65, 1);
  });

  it("leaves unknown fields empty instead of guessing", () => {
    const d = parseListing("https://www.dabangapp.com/room/xyz");
    expect(d.source).toBe("dabang");
    expect(d.kind).toBeUndefined();
    expect(d.deposit).toBeUndefined();
    expect(d.guCode).toBeUndefined();
  });

  it("flags officetel as a type without price data", () => {
    expect(parseListing("연수구 송도동 오피스텔 전세 2억").house).toBe("officetel");
  });

  it("ignores building numbers like 101동", () => {
    expect(parseListing("서구 101동 아파트 전세 2억").dong).toBeUndefined();
  });
});


describe("listing → calculator", () => {
  it("does not invent a market price for rentals", () => {
    const x = inputFromListing({ kind: "jeonse", deposit: 18000 });
    expect([x.myDeposit, x.marketPrice, x.registryChecked, x.seniorDepositsUnknown]).toEqual([18000, 0, false, true]);
    // 등기부만 확인해도 선순위 보증금을 모르면 결과는 잠정이어야 한다.
    const checked = { ...x, marketPrice: 30000, registryChecked: true, buildingChecked: true, taxChecked: true, ownerChecked: true };
    expect(assessRisk(checked)?.provisional).toBe(true);
    expect(inputFromListing({ kind: "sale", deposit: 30000 }).marketPrice).toBe(30000);
  });

  it("only queries market data for supported types with a known gu", () => {
    expect(marketQueryFor({ guCode: "28237", dong: "십정동", area: 49.5, areaExclusive: true, house: "rh" })).toMatchObject({ type: "rh", lawd: "28237", dong: "십정동", area: 49.5 });
    expect(marketQueryFor({ guCode: "28237", house: "officetel" })).toBeNull();
    expect(marketQueryFor({ house: "apt" })).toBeNull();
  });

  it("does not auto-estimate the price without dong and exclusive area", () => {
    // 동이나 면적이 빠지면 구 전체·모든 평형 중앙값이 되어 시세를 부풀릴 수 있다.
    expect(marketQueryFor({ guCode: "28237", area: 49.5, house: "rh" })).toBeNull();
    expect(marketQueryFor({ guCode: "28237", dong: "십정동", house: "rh" })).toBeNull();
    expect(marketQueryFor({ guCode: "28237", dong: "십정동", area: 0, house: "rh" })).toBeNull();
    // 평은 공급면적일 수 있다.
    expect(marketQueryFor({ guCode: "28237", dong: "십정동", area: 82.6, areaFromPyeong: true, house: "rh" })).toBeNull();
    expect(marketSkipReason({ guCode: "28237", house: "rh" })).toContain("동");
    // 전용인지 모르는 ㎡도 쓰지 않는다.
    expect(marketQueryFor({ guCode: "28237", dong: "십정동", area: 84, house: "apt" })).toBeNull();
    expect(marketQueryFor({ guCode: "28237", dong: "십정동", area: 84, areaExclusive: false, house: "apt" })).toBeNull();
  });

  it("only treats explicitly exclusive areas as exclusive", () => {
    expect(parseListing("부평구 십정동 아파트 전세 1억 8천 공급면적 84㎡").area).toBeUndefined();
    expect(parseListing("부평구 십정동 아파트 전세 1억 8천 계약면적: 84㎡ 전용 59㎡")).toMatchObject({ area: 59, areaExclusive: true });
    expect(parseListing("빌라 전세 1억 49.5㎡")).toMatchObject({ area: 49.5, areaExclusive: false });
    expect(parseListing("아파트 84/59㎡")).toMatchObject({ area: 59, areaExclusive: true });
    expect(parseListing("아파트 59/84㎡")).toMatchObject({ area: 59, areaExclusive: true });
    expect(parseListing("빌라 공급 25평").area).toBeUndefined();
    expect(parseListing("부평구 십정동 아파트 전세 1억 8천 공급/전용 84㎡/59㎡")).toMatchObject({ area: 59, areaExclusive: true });
    expect(parseListing("아파트 공급 84㎡ / 전용 59㎡")).toMatchObject({ area: 59, areaExclusive: true });
    expect(parseListing("아파트 전용/공급 59/84㎡")).toMatchObject({ area: 59, areaExclusive: true });
    expect(parseListing("아파트 전용 59.9㎡ 공급 84㎡")).toMatchObject({ area: 59.9, areaExclusive: true });
    expect(parseListing("부평구 십정동 아파트 전세 1억 8천 공급 84㎡ / 계약 110㎡ 전용 59㎡")).toMatchObject({ area: 59, areaExclusive: true });
    expect(parseListing("아파트 공급 84㎡ / 계약 110㎡").area).toBeUndefined();
    expect(parseListing("아파트 공급/계약 84/110㎡").area).toBeUndefined();
    expect(parseListing("아파트 계약면적 110㎡ 공급면적 84㎡ 전용면적 59㎡")).toMatchObject({ area: 59, areaExclusive: true });
    // 라벨이 쌍인데 값이 하나뿐이면 어느 쪽인지 모른다.
    expect(parseListing("아파트 공급/전용 84㎡").area).toBeUndefined();
    const d = parseListing("인천 부평구 십정동 아파트 전세 1억 8천 84㎡");
    expect(marketQueryFor(d)).toBeNull();
  });

  it("marks thin sale data as uncertain", () => {
    const s = { saleCount: 2, jeonseCount: 3, saleMedian: 21000, jeonseMedian: 17000, salePerM2Median: 400, marketJeonseRatio: 0.8, newBuildShare: 0, reliability: "low" as const };
    expect(priceFromSummary(s)).toMatchObject({ price: 21000, uncertain: true, count: 2, fewSales: true });
    expect(priceFromSummary({ ...s, saleCount: 8 })).toMatchObject({ uncertain: false });
    expect(priceFromSummary({ ...s, saleCount: 0, saleMedian: null })).toBeNull();
  });

  it("keeps the new-build warning even with enough sales", () => {
    const s = { saleCount: 8, jeonseCount: 3, saleMedian: 30000, jeonseMedian: 17000, salePerM2Median: 500, marketJeonseRatio: 0.6, newBuildShare: 0.75, reliability: "high" as const };
    expect(priceFromSummary(s)).toMatchObject({ uncertain: true, newBuild: true, fewSales: false });
  });

  it("marks a partially fetched sample as uncertain", () => {
    const s = { saleCount: 8, jeonseCount: 3, saleMedian: 30000, jeonseMedian: 17000, salePerM2Median: 500, marketJeonseRatio: 0.6, newBuildShare: 0, reliability: "high" as const };
    expect(priceFromSummary(s)).toMatchObject({ uncertain: false });
    expect(priceFromSummary(s, true)).toMatchObject({ uncertain: true, incomplete: true });
  });

  it("does not split a jeonse deposit into deposit and rent", () => {
    const a = parseListing("전세 보증금 1억 8천만원 인천 부평구 십정동 빌라");
    expect([a.kind, a.deposit, a.monthlyRent]).toEqual(["jeonse", 18000, undefined]);
    const b = parseListing("전세 보증금 18000만원 빌라");
    expect([b.kind, b.deposit, b.monthlyRent]).toEqual(["jeonse", 18000, undefined]);
    const c = parseListing("보증금 1억 8천만원 전세 빌라");
    expect([c.kind, c.deposit, c.monthlyRent]).toEqual(["jeonse", 18000, undefined]);
    // 월세 표기는 여전히 읽는다
    expect(parseListing("월세 보증금 1000 월 55 빌라")).toMatchObject({ kind: "wolse", deposit: 1000, monthlyRent: 55 });
    expect(parseListing("보증금 1,000/55 원룸 월세")).toMatchObject({ kind: "wolse", deposit: 1000, monthlyRent: 55 });
    expect(parseListing("보증금 500 / 월세 40 원룸")).toMatchObject({ kind: "wolse", deposit: 500, monthlyRent: 40 });
  });
});
