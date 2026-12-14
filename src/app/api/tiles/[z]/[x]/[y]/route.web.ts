import { cors, preflight } from "@/lib/server/cors";
import { vworldBase, vworldDomain, vworldKey } from "@/lib/server/vworld";

export const OPTIONS = preflight;

// VWorld 배경지도 타일을 서버에서 받아 전달한다. 인증키가 앱·브라우저에 나가지 않는다.
// GET /api/tiles/{z}/{x}/{y}
export async function GET(req: Request, ctx: { params: Promise<{ z: string; x: string; y: string }> }) {
  const headers = cors(req);
  const { z, x, y } = await ctx.params;
  const [zi, xi, yi] = [z, x, y.replace(/\.png$/, "")].map(Number);
  const ok = [zi, xi, yi].every(Number.isInteger) && zi >= 6 && zi <= 19 && xi >= 0 && yi >= 0 && xi < 2 ** zi && yi < 2 ** zi;
  if (!ok) return new Response("bad tile", { status: 400, headers });
  const key = vworldKey();
  if (!key) return new Response("no key", { status: 503, headers });

  const domain = vworldDomain();
  const res = await fetch(`${vworldBase()}/req/wmts/1.0.0/${key}/Base/${zi}/${yi}/${xi}.png`, {
    headers: domain ? { Referer: domain } : undefined,
    next: { revalidate: 60 * 60 * 24 * 7 },
  });
  if (!res.ok) return new Response("tile error", { status: 502, headers });
  return new Response(await res.arrayBuffer(), {
    headers: { ...headers, "Content-Type": res.headers.get("content-type") ?? "image/png", "Cache-Control": "public, max-age=604800" },
  });
}
