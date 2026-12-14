// VWorld 지오코딩 (서버 전용: 인증키 사용). 같은 주소는 다시 묻지 않도록 캐시한다.
import { parseGeocode, type LatLng } from "@/lib/geo";

export const vworldBase = () => process.env.VWORLD_BASE_URL ?? "https://api.vworld.kr";

export function vworldKey(): string | undefined {
  return process.env.VWORLD_API_KEY || undefined;
}

// 등록한 서비스 URL (VWorld는 키를 도메인에 묶는다)
export const vworldDomain = () => process.env.VWORLD_DOMAIN || undefined;

const cache = new Map<string, LatLng | null>();

// onError: 일시 오류(HTTP 오류, 한도 초과 등)로 답을 못 받았을 때 알린다. '없는 주소'와 구분하기 위해.
export async function geocode(address: string, type: "parcel" | "road" = "parcel", onError?: () => void): Promise<LatLng | null> {
  const key = vworldKey();
  if (!key) return null;
  const ck = `${type}:${address}`;
  if (cache.has(ck)) return cache.get(ck)!;
  const params = new URLSearchParams({
    service: "address", request: "getcoord", version: "2.0", crs: "epsg:4326",
    address, refine: "true", simple: "false", format: "json", type, key,
  });
  const domain = vworldDomain();
  if (domain) params.set("domain", domain);
  try {
    // 프레임워크 캐시는 쓰지 않는다: 일시 오류(ERROR, 한도 초과)까지 오래 저장되면 안 된다.
    const res = await fetch(`${vworldBase()}/req/address?${params}`, { cache: "no-store" });
    if (!res.ok) {
      onError?.();
      return null;
    }
    const json = await res.json();
    const pt = parseGeocode(json);
    // 찾았거나(OK) 확실히 없는(NOT_FOUND) 결과만 캐시한다.
    const status = (json as { response?: { status?: string } })?.response?.status;
    if (pt || status === "NOT_FOUND") {
      if (cache.size > 50_000) cache.clear();
      cache.set(ck, pt);
    } else onError?.();
    return pt;
  } catch {
    onError?.();
    return null;
  }
}

// 동시에 너무 많이 묻지 않도록 n개씩 처리
export async function mapLimit<T, R>(items: T[], n: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await f(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}
