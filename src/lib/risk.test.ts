import { describe, expect, it } from "vitest";
import { assessRisk, emptyInput, fmtMan } from "./risk";

const base = () => ({ ...emptyInput(), marketPrice: 30000, registryChecked: true, buildingChecked: true, taxChecked: true, ownerChecked: true });

describe("assessRisk", () => {
  it("returns null without price or deposit", () => {
    expect(assessRisk(emptyInput())).toBeNull();
  });

  it("low debt is ok when public price given", () => {
    const r = assessRisk({ ...base(), myDeposit: 15000, publicPrice: 25000 })!;
    expect(r.totalRatio).toBeCloseTo(0.5);
    expect(r.level).toBe("ok");
    expect(r.auction.every((a) => a.loss === 0)).toBe(true);
    expect(r.hug?.eligible).toBe(true);
  });

  it("detects kkangtong", () => {
    const r = assessRisk({ ...base(), seniorMortgage: 12000, myDeposit: 20000 })!;
    expect(r.isKkangtong).toBe(true);
    expect(r.netHouseValue).toBe(18000);
    expect(r.level).toBe("danger");
  });

  it("70-80% is a warning with auction loss", () => {
    const r = assessRisk({ ...base(), seniorMortgage: 6000, myDeposit: 16500, publicPrice: 25000 })!;
    expect(r.totalRatio).toBeCloseTo(0.75);
    expect(r.level).toBe("warn");
    // 70% 낙찰: 21000 - 6000 = 15000 회수, 1500 손실
    expect(r.auction[2].loss).toBe(1500);
  });

  it("HUG limit uses public price x 1.26", () => {
    const r = assessRisk({ ...base(), myDeposit: 20000, publicPrice: 15000 })!;
    expect(r.hug!.limit).toBeCloseTo(18900);
    expect(r.hug!.eligible).toBe(false);
  });

  it("unknown senior deposits is danger, provisional, and withholds positive HUG", () => {
    const r = assessRisk({ ...base(), myDeposit: 15000, publicPrice: 25000, seniorDepositsUnknown: true })!;
    expect(r.level).toBe("danger");
    expect(r.provisional).toBe(true);
    expect(r.hug!.eligible).toBeNull();
  });

  it("unknown senior deposits still reports HUG failure when known debt already exceeds", () => {
    const r = assessRisk({ ...base(), myDeposit: 20000, publicPrice: 15000, seniorDepositsUnknown: true })!;
    expect(r.hug!.eligible).toBe(false);
  });

  it("HUG check includes seizures", () => {
    // 한도 20000*1.26 = 25200, 보증금 20000 + 압류 6000 = 26000 > 한도
    const r = assessRisk({ ...base(), myDeposit: 20000, publicPrice: 20000, seizures: 6000 })!;
    expect(r.hug!.limit).toBeCloseTo(25200);
    expect(r.hug!.eligible).toBe(false);
  });
});

describe("registry not checked", () => {
  it("treats zero mortgage as unknown: danger, provisional, HUG withheld", () => {
    const r = assessRisk({ ...base(), registryChecked: false, myDeposit: 15000, publicPrice: 25000 })!;
    expect(r.level).toBe("danger");
    expect(r.provisional).toBe(true);
    expect(r.unknowns).toEqual(["등기부 근저당·압류"]);
    expect(r.hug!.eligible).toBeNull();
  });

  it("unchecked documents keep the result from looking ok", () => {
    const r = assessRisk({ ...base(), taxChecked: false, myDeposit: 15000, publicPrice: 25000 })!;
    expect(r.level).toBe("warn");
    expect(r.provisional).toBe(false);
    expect(r.signals.some((s) => s.text.includes("임대인 납세증명서"))).toBe(true);
  });

  it("fresh input defaults to not checked", () => {
    expect(emptyInput().registryChecked).toBe(false);
  });
});

describe("fmtMan", () => {
  it("formats", () => {
    expect(fmtMan(25000)).toBe("2억 5,000만원");
    expect(fmtMan(20000)).toBe("2억원");
    expect(fmtMan(3500)).toBe("3,500만원");
  });
});

describe("map-filled input", () => {
  it("does not show HUG as eligible before 등기부 values are entered", async () => {
    const { inputFromDeal } = await import("./mapData");
    const x = { ...inputFromDeal({ kind: "jeonse", name: "A", dong: "십정동", jibun: "1", area: 59, floor: "2", buildYear: 2015, date: "2026-11-01", amount: 20000, monthlyRent: 0 }, { price: 30000, count: 6, basis: "building" }), publicPrice: 25000 };
    const r = assessRisk(x)!;
    expect(r.provisional).toBe(true);
    expect(r.hug?.eligible).toBeNull();
  });
});
