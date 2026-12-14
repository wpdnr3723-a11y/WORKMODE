import type { NextConfig } from "next";

// 서버가 필요한 라우트는 *.web.ts 로 이름을 붙인다.
// MOBILE=1 이면 그 파일들을 빼고 앱(Capacitor)에 넣을 정적 파일만 out/ 에 만든다.
// 앱의 실거래가 조회는 배포된 웹 서버(NEXT_PUBLIC_API_BASE)로 보낸다.
const mobile = process.env.MOBILE === "1";

const nextConfig: NextConfig = mobile
  ? { output: "export", pageExtensions: ["tsx", "ts"], images: { unoptimized: true } }
  : { pageExtensions: ["tsx", "ts", "web.ts"] };

export default nextConfig;
