// 사용자에게 돌려주는 오류 문구에 인증키가 섞여 나가지 않게 가린다 (서버 전용).
export function safeMessage(e: unknown): string {
  let msg = e instanceof Error ? e.message : "unknown";
  for (const k of [process.env.DATA_GO_KR_SERVICE_KEY, process.env.VWORLD_API_KEY]) {
    if (!k) continue;
    for (const v of new Set([k, encodeURIComponent(k), decodeURIComponentSafe(k)])) if (v) msg = msg.split(v).join("***");
  }
  return msg.slice(0, 200);
}

function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
