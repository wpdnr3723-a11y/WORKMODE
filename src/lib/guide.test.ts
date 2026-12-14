import { describe, expect, it } from "vitest";
import { nextSteps } from "./guide";
import { emptyInput } from "./risk";

describe("nextSteps", () => {
  it("빈 후보는 시세·보증금·서류 확인을 모두 할 일로 보여 준다", () => {
    expect(nextSteps(emptyInput()).map((s) => s.id)).toEqual(["market", "deposit", "registry", "building", "tax", "owner"]);
  });

  it("선순위 보증금을 모르면 할 일로 남는다", () => {
    const ids = nextSteps({ ...emptyInput(), seniorDepositsUnknown: true }).map((s) => s.id);
    expect(ids).toContain("senior");
  });

  it("모든 값을 넣고 서류를 다 확인하면 남은 일이 없다", () => {
    const done = {
      ...emptyInput(),
      marketPrice: 20000,
      myDeposit: 15000,
      registryChecked: true,
      buildingChecked: true,
      taxChecked: true,
      ownerChecked: true,
      seniorDepositsUnknown: false,
    };
    expect(nextSteps(done)).toEqual([]);
  });
});
