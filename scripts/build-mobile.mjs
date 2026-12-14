// 앱용 정적 빌드: 서버 전용 API 라우트(src/app/api)를 '_api'(라우팅에서 빠지는 비공개 폴더)로
// 잠시 옮겨 두고 MOBILE=1 next build 를 실행한 뒤, 성공·실패와 상관없이 되돌린다.
import { existsSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";

const api = "src/app/api";
const hidden = "src/app/_api";

// 이전 빌드가 중간에 끊겨 옮긴 채로 남았으면 먼저 되돌린다.
if (existsSync(hidden) && !existsSync(api)) renameSync(hidden, api);
if (existsSync(hidden)) {
  console.error(`${hidden} 폴더가 이미 있어요. 확인 후 지워 주세요.`);
  process.exit(1);
}

renameSync(api, hidden);
let code = 1;
try {
  const r = spawnSync("npx", ["next", "build"], { stdio: "inherit", env: { ...process.env, MOBILE: "1" } });
  code = r.status ?? 1;
} finally {
  renameSync(hidden, api);
}
process.exit(code);
