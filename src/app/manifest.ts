import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "전세 안심 체크 · 인천",
    short_name: "전세안심",
    start_url: "/",
    display: "standalone",
    background_color: "#f5f7fb",
    theme_color: "#1f5fbf",
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}
