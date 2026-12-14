"use client";

import { useEffect, useState } from "react";
import { INCHEON_GU } from "@/config/regions";
import { RULES, pct } from "@/config/rules";
import { LISTING_SITES, parseListing, SOURCE_NAME, type ListingDraft, type ListingHouse } from "@/lib/listing";
import type { DealKind } from "@/lib/market";
import { assessRisk, fmtMan, type Level } from "@/lib/risk";
import type { Property } from "@/lib/store";

const KIND_LABEL: Record<DealKind, string> = { jeonse: "전세", wolse: "월세", sale: "매매" };
const HOUSE_LABEL: Record<ListingHouse, string> = { rh: "빌라", apt: "아파트", officetel: "오피스텔" };
const LEVEL_LABEL: Record<Level, string> = { ok: "큰 위험 신호 없음", warn: "주의 필요", danger: "위험 신호 있음" };
const DOC_KEYS = ["registryChecked", "buildingChecked", "taxChecked", "ownerChecked"] as const;

export type AddListing = (d: ListingDraft) => Promise<string>;

export default function CompareTab({
  list,
  pick,
  onAdd,
  shared,
  clearShared,
  startBlank,
  goMap,
}: {
  list: Property[];
  pick: (id: string) => void;
  onAdd: AddListing;
  shared: string;
  clearShared: () => void;
  startBlank: () => void;
  goMap: () => void;
}) {
  // 아직 아무 값도 넣은 후보가 없으면 비교 카드 대신 시작 방법을 먼저 보여 준다.
  const started = list.some((p) => p.listing || p.input.marketPrice || p.input.myDeposit);
  return (
    <>
      {!started && (
        <section className="card start">
          <h2>어떻게 시작할까요?</h2>
          <ol className="howto">
            <li><b>매물 앱에서 공유</b> 버튼을 눌러 이 앱을 고르거나, 매물 문구를 아래에 붙여넣으세요. 보증금·면적·위치를 자동으로 읽어요.</li>
            <li>담은 후보의 <b>점검</b> 화면에서 &lsquo;다음 할 일&rsquo;을 하나씩 채우세요. 등기부등본 값을 넣어야 결과가 정확해져요.</li>
            <li>후보가 여러 개면 이 화면에서 <b>한눈에 비교</b>돼요.</li>
          </ol>
          <div className="actions">
            <button onClick={startBlank}>✏️ 직접 입력해서 점검</button>
            <button onClick={goMap}>🗺️ 지도에서 실거래 보기</button>
          </div>
        </section>
      )}
      <ListingImport onAdd={onAdd} shared={shared} clearShared={clearShared} />
      {started && <CompareCards list={list} pick={pick} />}
      <SiteLinks />
    </>
  );
}

function ListingImport({ onAdd, shared, clearShared }: { onAdd: AddListing; shared: string; clearShared: () => void }) {
  const [text, setText] = useState(shared);
  const [form, setForm] = useState<ListingDraft | null>(shared ? parseListing(shared) : null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 다른 앱에서 공유받은 문구가 오면 채운다.
  useEffect(() => {
    if (!shared) return;
    setText(shared);
    setForm(parseListing(shared));
    setStatus(null);
    clearShared();
  }, [shared, clearShared]);

  const read = (t: string) => {
    setText(t);
    setForm(t.trim() ? parseListing(t) : null);
    setStatus(null);
  };
  const paste = async () => {
    try {
      read(await navigator.clipboard.readText());
    } catch {
      setStatus("붙여넣기 권한이 없어요. 입력칸을 길게 눌러 붙여넣어 주세요.");
    }
  };
  const set = (p: Partial<ListingDraft>) => setForm((f) => (f ? { ...f, ...p } : f));
  const num = (s: string) => (s.trim() === "" ? undefined : Number(s.replace(/[^0-9.]/g, "")) || undefined);

  const add = async () => {
    if (!form) return;
    setBusy(true);
    try {
      setStatus(await onAdd(form));
      setText("");
      setForm(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>매물 담기</h2>
      <p className="muted small">
        네이버부동산·직방·다방 등에서 매물 화면의 <b>공유</b>를 눌러 이 앱을 고르거나, 링크·문구를 복사해 아래에 붙여넣으세요.
      </p>
      <textarea rows={3} value={text} placeholder="예: 부평구 십정동 빌라 전세 1억 8,000 전용 49㎡ https://..." onChange={(e) => read(e.target.value)} />
      <p><button className="ghost" onClick={paste}>📋 붙여넣기</button></p>

      {form && (
        <>
          <p className="warnbox small">자동으로 읽은 값이에요. 매물 화면과 같은지 꼭 확인하고 고쳐 주세요.</p>
          <div className="grid">
            <label>거래
              <select value={form.kind ?? ""} onChange={(e) => set({ kind: (e.target.value || undefined) as DealKind | undefined })}>
                <option value="">모름</option>
                {(Object.keys(KIND_LABEL) as DealKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </label>
            <label>{form.kind === "sale" ? "매매가" : "보증금"} (만원)
              <input inputMode="numeric" value={form.deposit ?? ""} onChange={(e) => set({ deposit: num(e.target.value) })} />
            </label>
            {form.kind === "wolse" && (
              <label>월세 (만원)
                <input inputMode="numeric" value={form.monthlyRent ?? ""} onChange={(e) => set({ monthlyRent: num(e.target.value) })} />
              </label>
            )}
            <label>전용면적 (㎡){form.areaFromPyeong ? " · 평에서 환산" : ""}
              <input inputMode="decimal" value={form.area ?? ""} onChange={(e) => set({ area: num(e.target.value), areaFromPyeong: false, areaExclusive: false })} />
            </label>
            {!!form.area && (
              <label className="check">
                <input type="checkbox" checked={!!form.areaExclusive} onChange={(e) => set({ areaExclusive: e.target.checked, areaFromPyeong: e.target.checked ? false : form.areaFromPyeong })} />
                전용면적이 맞아요 (공급·계약면적이 아님). 확인해야 실거래 시세를 자동으로 찾아요.
              </label>
            )}
            <label>구·군
              <select value={form.guCode ?? ""} onChange={(e) => { const g = INCHEON_GU.find((x) => x.code === e.target.value); set({ guCode: g?.code, gu: g?.name }); }}>
                <option value="">모름</option>
                {INCHEON_GU.map((g) => <option key={g.code} value={g.code}>인천 {g.name}</option>)}
              </select>
            </label>
            <label>동
              <input value={form.dong ?? ""} onChange={(e) => set({ dong: e.target.value.trim() || undefined })} />
            </label>
            <label>주택 유형
              <select value={form.house ?? ""} onChange={(e) => set({ house: (e.target.value || undefined) as ListingHouse | undefined })}>
                <option value="">모름</option>
                {(Object.keys(HOUSE_LABEL) as ListingHouse[]).map((h) => <option key={h} value={h}>{HOUSE_LABEL[h]}</option>)}
              </select>
            </label>
          </div>
          {form.house === "officetel" && <p className="muted small">오피스텔은 아직 실거래 시세를 불러오지 못해요. 시세는 점검 화면에서 직접 넣어 주세요.</p>}
          {form.url && <p className="small">출처: {SOURCE_NAME[form.source]} · <a href={form.url} target="_blank" rel="noreferrer">원래 매물 열기 ↗</a></p>}
          <p><button className="primary" disabled={busy || !form.deposit} onClick={add}>{busy ? "담는 중…" : "후보로 담기"}</button></p>
        </>
      )}
      {status && <p className="small">{status}</p>}
    </section>
  );
}

function CompareCards({ list, pick }: { list: Property[]; pick: (id: string) => void }) {
  return (
    <section className="card">
      <h2>내 후보 비교 ({list.length})</h2>
      <p className="muted small">
        같은 기준으로 계산한 결과예요. 시세는 같은 동·비슷한 면적의 최근 실거래(이미 거래된 집) 중앙값으로 추정한 값이라 실제 이 집 값과 다를 수 있어요.
      </p>
      <div className="compare">
        {list.map((p) => {
          const r = assessRisk(p.input);
          const docs = DOC_KEYS.filter((k) => p.input[k]).length;
          const l = p.listing;
          const deposit = p.input.myDeposit ? fmtMan(p.input.myDeposit) : "-";
          return (
            <div key={p.id} className={`cmp ${r?.level ?? ""}`}>
              <div className="cmp-head">
                <b>{p.name}</b>
                {r ? <span className={`pill ${r.level}`}>{LEVEL_LABEL[r.level]}</span> : <span className="pill">입력 필요</span>}
              </div>
              <div className="cmp-grid small">
                <span>보증금</span><b>{deposit}{l?.kind === "wolse" && l.monthlyRent ? ` / 월 ${l.monthlyRent}만` : ""}</b>
                <span>전용면적</span><b>{l?.area ? `${l.area}㎡` : "-"}</b>
                <span>시세</span><b>{p.input.marketPrice ? `${fmtMan(p.input.marketPrice)}${p.input.flags.priceUncertain ? " (근거 약함)" : ""}` : "모름"}</b>
                <span>전세가율</span>
                <b className={r && r.jeonseRatio > RULES.jeonseRatioDanger ? "bad" : ""}>{r ? pct(r.jeonseRatio) : "-"}</b>
                <span>부채비율</span><b>{r ? `${pct(r.totalRatio)}${r.provisional ? " 이상" : ""}` : "-"}</b>
                <span>서류 확인</span><b>{docs} / {DOC_KEYS.length}</b>
              </div>
              {l?.priceNote && <p className="muted small">{l.priceNote}</p>}
              <div className="actions">
                <button className="small primary" onClick={() => pick(p.id)}>점검하기 →</button>
                {l?.url && <a className="btn small" href={l.url} target="_blank" rel="noreferrer">{SOURCE_NAME[l.source]} ↗</a>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function SiteLinks() {
  const [q, setQ] = useState("인천 부평구 빌라 전세");
  const [copied, setCopied] = useState(false);
  const open = async () => {
    try {
      await navigator.clipboard.writeText(q);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section className="card">
      <h2>매물 사이트 바로가기</h2>
      <p className="muted small">검색어를 복사한 뒤 사이트를 열어요. 사이트 검색창에 붙여넣으세요. 마음에 드는 매물은 공유로 이 앱에 담으면 비교할 수 있어요.</p>
      <input value={q} onChange={(e) => { setQ(e.target.value); setCopied(false); }} aria-label="검색어" />
      {copied && <p className="small">검색어를 복사했어요.</p>}
      <div className="actions">
        {LISTING_SITES.map((s) => (
          <a key={s.source} className="btn" href={s.home} target="_blank" rel="noreferrer" onClick={open}>{SOURCE_NAME[s.source]} ↗</a>
        ))}
      </div>
    </section>
  );
}
