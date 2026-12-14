"use client";

import { useRef, useState } from "react";
import { RULES, pct } from "@/config/rules";
import { HOUSE_TYPES, INCHEON_GU, type HouseType } from "@/config/regions";
import type { Deal, MarketSummary } from "@/lib/market";
import { fmtMan } from "@/lib/risk";
import { API_BASE } from "@/lib/api";
import { isNative } from "@/lib/native";

export type MarketQuery = { type: HouseType; lawd: string; dong: string; area?: number; name: string; months: number };

export const defaultQuery = (): MarketQuery => ({ type: "rh", lawd: "28237", dong: "", area: undefined, name: "", months: 6 });

type Resp = { summary: MarketSummary; deals: Deal[]; months: number; incomplete?: boolean };

export default function MarketLookup({
  query,
  setQuery,
  applyPrice,
  markUncertain,
}: {
  query: MarketQuery;
  setQuery: (q: MarketQuery) => void;
  applyPrice: (man: number) => void;
  markUncertain: () => void;
}) {
  // 결과는 조회한 조건과 함께 저장하고, 조건이 바뀌면 보여주지 않는다.
  // (다른 후보로 바꾸면 App에서 key로 이 컴포넌트를 새로 만든다)
  const qKey = JSON.stringify(query);
  const [result, setResult] = useState<{ key: string; data?: Resp; error?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const reqId = useRef(0);
  const current = result?.key === qKey ? result : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;
  const set = (p: Partial<MarketQuery>) => setQuery({ ...query, ...p });

  const run = async () => {
    const id = ++reqId.current;
    const key = qKey;
    setLoading(true);
    setResult(null);
    try {
      const params = new URLSearchParams({ type: query.type, lawd: query.lawd, months: String(query.months) });
      if (query.dong.trim()) params.set("dong", query.dong.trim());
      if (query.name.trim()) params.set("name", query.name.trim());
      if (query.area) params.set("area", String(query.area));
      if (isNative() && !API_BASE) throw new Error("앱에 실거래가 서버 주소(NEXT_PUBLIC_API_BASE)가 설정되지 않았어요.");
      const res = await fetch(`${API_BASE}/api/market?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "조회 실패");
      if (id === reqId.current) setResult({ key, data: json });
    } catch (e) {
      if (id === reqId.current) setResult({ key, error: e instanceof Error ? e.message : "조회 실패" });
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };

  const s = data?.summary;
  const weak = s && (s.reliability !== "high" || s.newBuildShare >= RULES.newBuildShareWarn);

  return (
    <section className="card">
      <h2>실거래가로 시세 불러오기</h2>
      <div className="grid">
        <label>주택 유형
          <select value={query.type} onChange={(e) => set({ type: e.target.value as HouseType })}>
            {HOUSE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label>구·군
          <select value={query.lawd} onChange={(e) => set({ lawd: e.target.value })}>
            {INCHEON_GU.map((g) => <option key={g.code} value={g.code}>인천 {g.name}</option>)}
          </select>
        </label>
        <label>동 (선택)
          <input value={query.dong} placeholder="예: 십정동" onChange={(e) => set({ dong: e.target.value })} />
        </label>
        <label>건물·단지명 (선택)
          <input value={query.name} placeholder="일부만 입력해도 돼요" onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label>전용면적 ㎡ (선택, ±10%)
          <input inputMode="decimal" value={query.area ?? ""} placeholder="예: 59" onChange={(e) => set({ area: Number(e.target.value.replace(/[^0-9.]/g, "")) || undefined })} />
        </label>
        <label>기간
          <select value={query.months} onChange={(e) => set({ months: Number(e.target.value) })}>
            {[3, 6, 12].map((m) => <option key={m} value={m}>최근 {m}개월</option>)}
          </select>
        </label>
      </div>
      <p><button className="primary" onClick={run} disabled={loading}>{loading ? "조회 중…" : "실거래가 조회"}</button></p>

      {error && <p className="errbox">{error}</p>}

      {s && (
        <>
          <div className="stats">
            <div className="stat"><span className="muted small">매매 중앙값 ({s.saleCount}건)</span><b>{s.saleMedian ? fmtMan(s.saleMedian) : "-"}</b></div>
            <div className="stat"><span className="muted small">전세 중앙값 ({s.jeonseCount}건)</span><b>{s.jeonseMedian ? fmtMan(s.jeonseMedian) : "-"}</b></div>
            <div className="stat"><span className="muted small">이 조건의 전세가율</span><b>{s.marketJeonseRatio ? `${Math.round(s.marketJeonseRatio * 100)}%` : "-"}</b></div>
            <div className="stat"><span className="muted small">시세 신뢰도</span><b>{s.reliability === "high" ? "보통 이상" : s.reliability === "low" ? "낮음" : "거래 없음"}</b></div>
          </div>

          {data!.incomplete && (
            <p className="warnbox">거래가 너무 많아 일부만 가져왔어요. 동·면적 조건을 좁히거나 기간을 줄여 보세요.</p>
          )}
          {weak && (
            <p className="warnbox">
              {s.reliability !== "high" && `매매 거래가 ${s.saleCount}건뿐이라 시세를 믿기 어려워요. `}
              {s.newBuildShare >= RULES.newBuildShareWarn && `거래 대부분이 최근 ${RULES.newBuildYears}년 내 신축이에요. 신축 빌라는 분양가가 부풀려진 경우가 많아요. `}
              공시가격으로도 꼭 다시 계산해 보세요.
              <br /><button onClick={markUncertain}>「시세 근거 약함」 체크하기</button>
            </p>
          )}
          {s.marketJeonseRatio && s.marketJeonseRatio > RULES.jeonseRatioDanger && (
            <p className="warnbox">이 지역·조건은 전세가율이 {pct(RULES.jeonseRatioDanger)}를 넘어요. 깡통전세가 많이 나오는 구간이에요.</p>
          )}
          {s.saleMedian && (
            <p><button onClick={() => applyPrice(s.saleMedian!)}>매매 중앙값 {fmtMan(s.saleMedian)}을 시세로 입력</button></p>
          )}

          {data!.deals.length > 0 && (
            <details>
              <summary>최근 거래 {Math.min(20, data!.deals.length)}건 보기</summary>
              <table>
                <thead><tr><th>날짜</th><th>구분</th><th>건물</th><th>㎡</th><th>금액</th></tr></thead>
                <tbody>
                  {data!.deals.slice(0, 20).map((d, i) => (
                    <tr key={i}>
                      <td>{d.date.slice(2)}</td>
                      <td>{d.kind === "sale" ? "매매" : d.kind === "jeonse" ? "전세" : `월세 ${d.monthlyRent}`}</td>
                      <td>{d.name} <span className="muted small">{d.dong}{d.buildYear ? ` · ${d.buildYear}년` : ""}</span></td>
                      <td>{d.area}</td>
                      <td>{fmtMan(d.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          <p className="muted small">출처: 국토교통부 실거래가 공개 자료 (해제 거래 제외, 전세가율은 월세 제외). 계약 신고 기한 때문에 최근 1개월은 덜 잡힐 수 있어요.</p>
        </>
      )}
    </section>
  );
}
