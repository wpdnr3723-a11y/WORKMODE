// VWorld 주소 → 좌표 응답 파싱 (순수 함수)
export type LatLng = { lat: number; lng: number };

export function parseGeocode(json: unknown): LatLng | null {
  const r = (json as { response?: { status?: string; result?: { point?: { x?: string | number; y?: string | number } } } })?.response;
  if (!r || r.status !== "OK") return null;
  const lng = Number(r.result?.point?.x);
  const lat = Number(r.result?.point?.y);
  // 인천 대략 범위 밖이면 잘못 찾은 것으로 본다 (강화·옹진 포함)
  if (!(lat > 36.9 && lat < 38.0 && lng > 124.5 && lng < 127.0)) return null;
  return { lat, lng };
}

export function incheonAddress(gu: string, dong: string, jibun?: string): string {
  return ["인천광역시", gu, dong, jibun].filter(Boolean).join(" ");
}
