import type { Dates } from "./store";

export type Reminder = { kind: string; date: string; title: string; detail: string };

// 날짜는 UTC 기준으로만 계산해서 시간대 때문에 하루 밀리는 일을 막는다.
const shift = (iso: string, f: (d: Date) => void) => {
  const d = new Date(iso + "T00:00:00Z");
  f(d);
  return d.toISOString().slice(0, 10);
};
const addDays = (iso: string, days: number) => shift(iso, (d) => d.setUTCDate(d.getUTCDate() + days));
// 대상 월에 같은 날짜가 없으면(예: 4/30의 2개월 전 → 2/30) 그 달 말일로 맞춘다.
const addMonths = (iso: string, months: number) =>
  shift(iso, (d) => {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  });

export function buildReminders(dates: Dates, name: string): Reminder[] {
  const r: Reminder[] = [];
  if (dates.contract)
    r.push({ kind: "contract", date: dates.contract, title: `[${name}] 계약 당일 등기부 재발급`, detail: "계약서 쓰기 직전 등기부등본을 다시 떼서 변동을 확인하세요. 보증금은 소유자 계좌로." });
  if (dates.balance) {
    r.push({ kind: "balance-prep", date: addDays(dates.balance, -1), title: `[${name}] 내일 잔금: 서류 준비`, detail: "납세증명서, 선순위 보증금 자료, 특약 반영 여부를 다시 확인하세요." });
    r.push({ kind: "balance", date: dates.balance, title: `[${name}] 잔금 직전 등기부 최종 확인`, detail: "새 근저당·압류가 생겼으면 잔금을 멈추세요." });
  }
  if (dates.moveIn)
    r.push({ kind: "movein", date: dates.moveIn, title: `[${name}] 전입신고 + 확정일자`, detail: "이사 당일 주민센터 또는 정부24에서 바로 하세요. 보증보험 가입도 챙기세요." });
  if (dates.end) {
    r.push({ kind: "end-6m", date: addMonths(dates.end, -6), title: `[${name}] 만료 6개월 전`, detail: "갱신·퇴거 의사 통지 기간이 시작됐어요 (만료 2개월 전까지)." });
    r.push({ kind: "end-2m", date: addMonths(dates.end, -2), title: `[${name}] 의사 통지 마감`, detail: "오늘까지 갱신 거절·퇴거 의사를 기록이 남게 알리세요." });
  }
  return r.sort((a, b) => a.date.localeCompare(b.date));
}

// UID는 후보 id + 일정 종류로 만들어, 후보가 달라도 겹치지 않고 다시 내보내면 같은 일정으로 갱신되게 한다.
export function toIcs(reminders: Reminder[], propertyId: string): string {
  const esc = (s: string) => s.replace(/[\\,;]/g, (m) => "\\" + m);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const events = reminders.map((r) => {
    const d = r.date.replace(/-/g, "");
    return [
      "BEGIN:VEVENT",
      `UID:${propertyId}-${r.kind}@jeonse-guard`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${d}`,
      `SUMMARY:${esc(r.title)}`,
      `DESCRIPTION:${esc(r.detail)}`,
      "BEGIN:VALARM",
      "TRIGGER:-PT15H",
      "ACTION:DISPLAY",
      `DESCRIPTION:${esc(r.title)}`,
      "END:VALARM",
      "END:VEVENT",
    ].join("\r\n");
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//jeonse-guard//KO", ...events, "END:VCALENDAR"].join("\r\n");
}
