import type { NextConfig } from "next";

// MOBILE=1 이면 앱(Capacitor)에 넣을 정적 파일만 out/ 에 만든다.
// 서버가 필요한 src/app/api 는 scripts/build-mobile.mjs 가 빌드하는 동안 잠시 빼 둔다.
// 앱의 실거래가·지도 조회는 배포된 웹 서버(NEXT_PUBLIC_API_BASE)로 보낸다.
const mobile = process.env.MOBILE === "1";

const nextConfig: NextConfig = mobile ? { output: "export", images: { unoptimized: true } } : {};

export default nextConfig;
