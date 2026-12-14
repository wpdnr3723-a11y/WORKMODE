import { describe, expect, it } from "vitest";
import { buildReminders, toIcs } from "./schedule";

describe("buildReminders", () => {
  it("computes dates without timezone drift", () => {
    const r = buildReminders({ balance: "2027-03-01", end: "2029-03-01" }, "A");
    expect(r.map((x) => x.date)).toEqual(["2027-02-28", "2027-03-01", "2028-09-01", "2029-01-01"]);
    expect(toIcs(r)).toContain("DTSTART;VALUE=DATE:20270228");
  });
});
