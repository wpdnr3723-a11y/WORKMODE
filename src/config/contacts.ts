// 상담 창구. 번호·운영시간은 바뀔 수 있으므로 확인일을 함께 표시한다.
export const CONTACTS_CHECKED_AT = "2026-12-14";

export type Contact = {
  name: string;
  phone?: string;
  desc: string;
  hours?: string;
  address?: string;
  url?: string;
};

export const CONTACTS: Contact[] = [
  {
    name: "인천 전세피해지원센터",
    phone: "032-440-1801",
    desc: "피해확인서 신청, 법률·금융·주거 상담. 계약 전 '안전계약 컨설팅'(전문가가 계약 내용 점검)도 운영. 대표번호는 032-440-1801~1806.",
    hours: "평일 10:00~17:00 (점심 12~13시, 주말·공휴일 휴무). 안전계약 컨설팅은 월·화·목·금",
    address: "인천 부평구 열우물로 90 더샵부평센트럴시티 상가 A동 3층",
    url: "https://www.incheon.go.kr/housing/hou040101",
  },
  {
    name: "인천시 주택정책과",
    phone: "032-440-4749",
    desc: "인천시 전세사기 예방·지원 정책 문의",
  },
  {
    name: "대한법률구조공단",
    phone: "132",
    desc: "주택임대차 무료 법률상담",
  },
  {
    name: "HUG 주택도시보증공사",
    phone: "1566-9009",
    desc: "전세보증금 반환보증 가입 가능 여부 확인",
    url: "https://www.khug.or.kr",
  },
  {
    name: "전세피해 전국 유선상담",
    phone: "1533-8119",
    desc: "전세피해지원센터 유선 상담 (1588-1663도 가능)",
  },
];

export const LINKS = [
  { name: "국토부 실거래가 공개시스템", url: "https://rt.molit.go.kr", desc: "주변 매매·전세 시세" },
  { name: "인터넷등기소", url: "https://www.iros.go.kr", desc: "등기부등본 발급" },
  { name: "정부24", url: "https://www.gov.kr", desc: "건축물대장, 전입신고" },
  { name: "부동산공시가격 알리미", url: "https://www.realtyprice.kr", desc: "공시가격 확인" },
  { name: "국가공간정보포털 (중개업소 조회)", url: "https://www.nsdi.go.kr", desc: "중개사무소 등록 확인" },
];
