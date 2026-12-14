// 웹에서는 같은 서버의 /api, 앱에서는 배포된 웹 서버 주소를 쓴다.
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";
