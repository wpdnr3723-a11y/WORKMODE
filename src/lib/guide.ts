import type { RiskInput } from "./risk";

export type Step = { id: string; text: string; where: "market" | "money" | "docs" };

// 점검 화면 맨 위에 보여 줄 '다음 할 일'. 위험을 낮게 보이게 할 수 있는 빈칸(모르는 값)부터 앞에 둔다.
export function nextSteps(i: RiskInput): Step[] {
  const s: Step[] = [];
  if (!i.marketPrice) s.push({ id: "market", where: "market", text: "매매 시세 넣기 (아래 '실거래가로 시세 불러오기'를 쓰면 쉬워요)" });
  if (!i.myDeposit) s.push({ id: "deposit", where: "money", text: "내 보증금 넣기" });
  if (!i.registryChecked) s.push({ id: "registry", where: "money", text: "등기부등본 떼서 근저당(채권최고액)·압류 넣고 '확인했다' 체크 (인터넷등기소에서 열람)" });
  if (i.seniorDepositsUnknown) s.push({ id: "senior", where: "money", text: "먼저 들어온 세입자 보증금(선순위 보증금) 확인하기 (전입세대확인서·확정일자 부여현황)" });
  if (!i.buildingChecked) s.push({ id: "building", where: "docs", text: "건축물대장에서 용도·위반건축물 확인 (정부24)" });
  if (!i.taxChecked) s.push({ id: "tax", where: "docs", text: "집주인 국세·지방세 납세증명서 받아 확인" });
  if (!i.ownerChecked) s.push({ id: "owner", where: "docs", text: "계약하는 사람 신분증과 등기부 소유자가 같은지 대조" });
  return s;
}
