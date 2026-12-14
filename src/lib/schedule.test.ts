import { describe, expect, it } from "vitest";
import { buildReminders, toIcs } from "./schedule";

describe("buildReminders", () => {
  it("computes dates without timezone drift", () => {
    const r = buildReminders({ balance: "2027-03-01", end: "2029-03-01" }, "A");
    expect(r.map((x) => x.date)).toEqual(["2027-02-28", "2027-03-01", "2028-09-01", "2029-01-01"]);
    expect(toIcs(r, "p1")).toContain("DTSTART;VALUE=DATE:20270228");
  });
});

describe("month shift at month end", () => {
  it("clamps to the last day of the target month", () => {
    const r = buildReminders({ end: "2027-04-30" }, "A");
    expect(r.map((x) => x.date)).toEqual(["2026-10-30", "2027-02-28"]);
    const leap = buildReminders({ end: "2028-08-31" }, "B");
    expect(leap.map((x) => x.date)).toEqual(["2028-02-29", "2028-06-30"]);
  });
});

describe("ics uid", () => {
  it("is unique per property and stable per kind", () => {
    const dates = { balance: "2027-03-01", end: "2029-03-01" };
    const uids = (id: string) => toIcs(buildReminders(dates, id), id).match(/UID:.*/g)!;
    const a = uids("A"), b = uids("B");
    expect(new Set([...a, ...b]).size).toBe(a.length + b.length);
    expect(uids("A")).toEqual(a);
  });
});
