"use client";

import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { HOUSE_TYPES, INCHEON_GU, type HouseType } from "@/config/regions";
import { RULES, pct } from "@/config/rules";
import { API_BASE } from "@/lib/api";
import {
  defaultFilter,
  dongStats,
  filterMapDeals,
  groupByCoord,
  listingSearchUrl,
  priceReference,
  ROOM_PRESETS,
  type MapFilter,
  type MapPoint,
  type PointGroup,
  type PriceRef,
  type Range,
  type RoomPreset,
} from "@/lib/mapData";
import type { Deal, DealKind } from "@/lib/market";
import { isNative } from "@/lib/native";
import { fmtMan } from "@/lib/risk";

type Resp = { gu: string; type: HouseType; months: number; points: MapPoint[]; incomplete: boolean; approxCount: number; unplaced: number };

const KIND_LABEL: Record<DealKind, string> = { sale: "매매", jeonse: "전세", wolse: "월세" };
const KIND_COLOR: Record<DealKind, string> = { sale: "#1f5fbf", jeonse: "#1a7f4b", wolse: "#d9822b" };

export type UseDeal = (deal: Deal, ref: PriceRef, address: string) => void;

export default function MapTab({ onUseDeal }: { onUseDeal: UseDeal }) {
  const [type, setType] = useState<HouseType>("rh");
  const [lawd, setLawd] = useState("28237");
  const [months, setMonths] = useState(3);
  const [filter, setFilter] = useState<MapFilter>(defaultFilter);
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [dong, setDong] = useState<string | undefined>();
  const reqId = useRef(0);

  const allDeals = useMemo(() => data?.points.flatMap((p) => p.deals) ?? [], [data]);
  const visible = useMemo(
    () =>
      (data?.points ?? [])
        .map((p) => ({ ...p, deals: filterMapDeals(p.deals, filter) }))
        .filter((p) => p.deals.length > 0),
    [data, filter],
  );
  const stats = useMemo(() => dongStats(allDeals), [allDeals]);
  const groups = useMemo(() => groupByCoord(visible), [visible]);
  const sel = visible.find((p) => p.key === selected);
  const selGroup = groups.find((g) => g.id === group && g.points.length > 1);
  const gu = INCHEON_GU.find((g) => g.code === lawd)!;

  // 조회 조건이 바뀌면 이전 결과를 지운다 (다른 구·유형의 결과가 새 조건으로 보이지 않게)
  const changeQuery = (fn: () => void) => {
    fn();
    reqId.current++;
    setData(null);
    setLoading(false);
    setSelected(null);
    setGroup(null);
    setDong(undefined);
  };
  const onPick = useCallback((g: PointGroup) => {
    setGroup(g.id);
    setSelected(g.points.length === 1 ? g.points[0].key : null);
  }, []);

  const run = async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    setSelected(null);
    setGroup(null);
    setDong(undefined);
    try {
      if (isNative() && !API_BASE) throw new Error("앱에 서버 주소(NEXT_PUBLIC_API_BASE)가 설정되지 않았어요.");
      const res = await fetch(`${API_BASE}/api/map?${new URLSearchParams({ type, lawd, months: String(months) })}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "조회 실패");
      if (id === reqId.current) setData({ ...json, type });
    } catch (e) {
      if (id === reqId.current) {
        setData(null);
        setError(e instanceof Error ? e.message : "조회 실패");
      }
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };

  return (
    <>
      <section className="card">
        <h2>실거래 지도</h2>
        <p className="muted small">최근 실제로 거래된 집이에요. 지금 나와 있는 매물은 아래 &lsquo;매물 찾아보기&rsquo;로 확인하세요.</p>
        <div className="grid">
          <label>구·군
            <select value={lawd} onChange={(e) => changeQuery(() => setLawd(e.target.value))}>
              {INCHEON_GU.map((g) => <option key={g.code} value={g.code}>인천 {g.name}</option>)}
            </select>
          </label>
          <label>주택 유형
            <select value={type} onChange={(e) => changeQuery(() => setType(e.target.value as HouseType))}>
              {HOUSE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>기간
            <select value={months} onChange={(e) => changeQuery(() => setMonths(Number(e.target.value)))}>
              {[1, 3, 6].map((m) => <option key={m} value={m}>최근 {m}개월</option>)}
            </select>
          </label>
        </div>
        <p><button className="primary" onClick={run} disabled={loading}>{loading ? "불러오는 중…" : "지도에 표시"}</button></p>
        {error && <p className="errbox">{error}</p>}
      </section>

      <Filters filter={filter} setFilter={setFilter} />

      <section className="card mapcard">
        <LeafletView groups={groups} selected={selected} onPick={onPick} fitKey={data ? `${data.gu}-${data.type}-${data.months}-${reqId.current}` : ""} />
        <div className="legend small">
          {(Object.keys(KIND_LABEL) as DealKind[]).map((k) => (
            <span key={k}><i style={{ background: KIND_COLOR[k] }} /> {KIND_LABEL[k]}</span>
          ))}
          <span><i className="approx" /> 위치 대략 (동 중심)</span>
        </div>
        {data && (
          <p className="muted small">
            거래 {visible.reduce((n, p) => n + p.deals.length, 0)}건 / 전체 {allDeals.length}건 표시
            {data.approxCount > 0 && ` · ${data.approxCount}곳은 정확한 위치를 못 찾아 동 중심에 표시`}
            {data.unplaced > 0 && ` · ${data.unplaced}건은 위치를 못 찾아 지도에서 뺐어요`}
            {data.incomplete && " · 거래가 너무 많아 일부만 가져왔어요"}
          </p>
        )}
      </section>

      {selGroup && (
        <section className="card">
          <h2>같은 위치에 {selGroup.points.length}곳</h2>
          <p className="muted small">한 점에 겹쳐 있어 하나를 고르세요.{selGroup.points.some((p) => p.approx) && " '위치 대략'은 정확한 위치를 못 찾아 동 중심에 표시한 곳이에요."}</p>
          <div className="chips">
            {selGroup.points.map((p) => (
              <button key={p.key} className={`chip ${p.key === selected ? "on" : ""}`} onClick={() => setSelected(p.key)}>
                {p.deals[0].name || "이름 없음"} {p.jibun} · {p.deals.length}건{p.approx ? " (위치 대략)" : ""}
              </button>
            ))}
          </div>
        </section>
      )}

      {sel && data && <PointDetail point={sel} all={allDeals} gu={data.gu} onUseDeal={onUseDeal} onDong={setDong} />}

      {data && (
        <section className="card">
          <h2>동별 전세가율</h2>
          <p className="muted small">전세 ㎡당 중앙값 ÷ 매매 ㎡당 중앙값. {pct(RULES.jeonseRatioDanger)}를 넘으면 깡통전세 위험이 큰 동네예요.</p>
          <table>
            <thead><tr><th>동</th><th>전세가율</th><th>매매</th><th>전세</th></tr></thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.dong} className={`clickable ${s.ratio !== null && s.ratio > RULES.jeonseRatioDanger ? "lossrow" : ""}`} onClick={() => setDong(s.dong)}>
                  <td>{s.dong}{dong === s.dong ? " ✓" : ""}</td>
                  <td>{s.ratio === null ? "-" : pct(s.ratio)}{s.ratio !== null && !s.reliable ? " (거래 적음)" : ""}</td>
                  <td>{s.saleCount}건</td>
                  <td>{s.jeonseCount}건</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <h2>지금 나온 매물 찾아보기</h2>
        <p className="muted small">
          매물 정보는 공개 데이터가 없어서 같은 조건으로 네이버 검색을 열어요. 마음에 드는 매물은 매물 화면의 &lsquo;공유&rsquo;로 이 앱에 담으면 &lsquo;비교&rsquo; 탭에서 같은 기준으로 비교할 수 있어요.
        </p>
        <a className="btn primary" href={listingSearchUrl(gu.name, dong, type, filter.kinds)} target="_blank" rel="noreferrer">
          인천 {gu.name} {dong ?? ""} 매물 검색 ↗
        </a>
      </section>
    </>
  );
}

function Filters({ filter, setFilter }: { filter: MapFilter; setFilter: (f: MapFilter) => void }) {
  const set = (p: Partial<MapFilter>) => setFilter({ ...filter, ...p });
  const toggle = (k: DealKind) =>
    set({ kinds: filter.kinds.includes(k) ? filter.kinds.filter((x) => x !== k) : [...filter.kinds, k] });
  const has = (k: DealKind) => filter.kinds.includes(k);
  return (
    <section className="card">
      <h2>조건</h2>
      <div className="chips">
        {(Object.keys(KIND_LABEL) as DealKind[]).map((k) => (
          <label key={k} className={`chip ${has(k) ? "on" : ""}`}>
            <input type="checkbox" checked={has(k)} onChange={() => toggle(k)} /> {KIND_LABEL[k]}
          </label>
        ))}
      </div>
      <div className="grid">
        {has("sale") && <RangeInput label="매매가" unit="만원" value={filter.sale} onChange={(sale) => set({ sale })} />}
        {has("jeonse") && <RangeInput label="전세 보증금" unit="만원" value={filter.jeonse} onChange={(jeonse) => set({ jeonse })} />}
        {has("wolse") && <RangeInput label="월세 보증금" unit="만원" value={filter.wolseDeposit} onChange={(wolseDeposit) => set({ wolseDeposit })} />}
        {has("wolse") && <RangeInput label="월세" unit="만원" value={filter.rent} onChange={(rent) => set({ rent })} />}
        <RangeInput label="전용면적" unit="㎡" value={filter.area} onChange={(area) => set({ area })} />
        <label>방 개수 (면적으로 추정)
          <select value={filter.rooms} onChange={(e) => set({ rooms: e.target.value as RoomPreset })}>
            {ROOM_PRESETS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        <label>건축연도
          <select value={filter.buildYearMin ?? ""} onChange={(e) => set({ buildYearMin: Number(e.target.value) || undefined })}>
            <option value="">전체</option>
            {[2020, 2015, 2010, 2000].map((y) => <option key={y} value={y}>{y}년 이후</option>)}
          </select>
        </label>
      </div>
      <p className="muted small">실거래가에는 방 개수가 없어서 전용면적으로 대략 나눠요. 실제 방 개수는 매물에서 확인하세요.</p>
      <button className="ghost" onClick={() => setFilter(defaultFilter())}>조건 초기화</button>
    </section>
  );
}

function RangeInput({ label, unit, value, onChange }: { label: string; unit: string; value: Range; onChange: (r: Range) => void }) {
  const parse = (s: string) => (s.trim() === "" ? undefined : Number(s.replace(/[^0-9.]/g, "")) || 0);
  return (
    <label>{label} ({unit})
      <span className="range">
        <input inputMode="numeric" placeholder="최소" value={value.min ?? ""} onChange={(e) => onChange({ ...value, min: parse(e.target.value) })} />
        <span>~</span>
        <input inputMode="numeric" placeholder="최대" value={value.max ?? ""} onChange={(e) => onChange({ ...value, max: parse(e.target.value) })} />
      </span>
    </label>
  );
}

function dealText(d: Deal) {
  if (d.kind === "sale") return `매매 ${fmtMan(d.amount)}`;
  if (d.kind === "jeonse") return `전세 ${fmtMan(d.amount)}`;
  return `월세 ${fmtMan(d.amount)} / ${d.monthlyRent}만원`;
}

function PointDetail({ point, all, gu, onUseDeal, onDong }: { point: MapPoint; all: Deal[]; gu: string; onUseDeal: UseDeal; onDong: (d: string) => void }) {
  const first = point.deals[0];
  const address = `인천 ${gu} ${point.dong} ${point.jibun} ${first.name}`.trim();
  useEffect(() => onDong(point.dong), [point.dong, onDong]);
  return (
    <section className="card">
      <h2>{first.name || "이름 없음"} <small className="muted">{point.dong} {point.jibun}</small></h2>
      {point.approx && <p className="warnbox small">정확한 위치를 찾지 못해 동 중심에 표시했어요.</p>}
      <table>
        <thead><tr><th>날짜</th><th>거래</th><th>㎡·층</th><th></th></tr></thead>
        <tbody>
          {point.deals.map((d, i) => (
            <tr key={i}>
              <td>{d.date.slice(2)}</td>
              <td style={{ color: KIND_COLOR[d.kind] }}>{dealText(d)}</td>
              <td>{d.area}㎡ {d.floor && `${d.floor}층`}{d.buildYear ? ` · ${d.buildYear}년` : ""}</td>
              <td>
                <button className="small" onClick={() => onUseDeal(d, d.kind === "sale" ? null : priceReference(d, all), address)}>
                  계산하기
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">&lsquo;계산하기&rsquo;를 누르면 새 후보로 점검 화면에 값이 채워져요 (기존 후보 값은 그대로 둬요). 전·월세는 같은 건물(없으면 같은 동)·비슷한 면적의 매매 중앙값을 시세로 넣어요.</p>
    </section>
  );
}

function LeafletView({ groups, selected, onPick, fitKey }: { groups: PointGroup[]; selected: string | null; onPick: (g: PointGroup) => void; fitKey: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const fitted = useRef("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !el.current || map.current) return;
      map.current = L.map(el.current, { center: [37.47, 126.7], zoom: 12, minZoom: 8, maxZoom: 19 });
      L.tileLayer(`${API_BASE}/api/tiles/{z}/{x}/{y}`, { minZoom: 6, maxZoom: 19, attribution: "© VWorld (국토교통부)" }).addTo(map.current);
      layer.current = L.layerGroup().addTo(map.current);
      setReady(true);
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !map.current || !layer.current) return;
    (async () => {
      const L = (await import("leaflet")).default;
      layer.current!.clearLayers();
      for (const g of groups) {
        const deals = g.points.flatMap((p) => p.deals);
        const kinds = new Set(deals.map((d) => d.kind));
        const color = kinds.size === 1 ? KIND_COLOR[[...kinds][0]] : "#6b3fa0";
        const approx = g.points.some((p) => p.approx);
        const isSel = g.points.some((p) => p.key === selected);
        const first = g.points[0];
        L.circleMarker([g.lat, g.lng], {
          radius: Math.min(14, 5 + deals.length),
          color: isSel ? "#000" : color,
          weight: isSel ? 3 : 1,
          fillColor: color,
          fillOpacity: approx ? 0.35 : 0.8,
          dashArray: approx ? "3" : undefined,
        })
          .bindTooltip(g.points.length > 1 ? `${first.dong} ${g.points.length}곳 · ${deals.length}건` : `${first.deals[0].name || first.dong} · ${deals.length}건`)
          .on("click", () => onPick(g))
          .addTo(layer.current!);
      }
      // 새로 불러온 데이터일 때만 화면을 맞춘다 (필터 바꿀 때마다 움직이지 않게)
      if (groups.length && fitKey && fitted.current !== fitKey) {
        map.current!.fitBounds(L.latLngBounds(groups.map((g) => [g.lat, g.lng] as [number, number])), { padding: [20, 20], maxZoom: 16 });
        fitted.current = fitKey;
      }
    })();
  }, [groups, ready, selected, onPick, fitKey]);

  return <div ref={el} className="map" />;
}
