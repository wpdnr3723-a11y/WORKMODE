"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CONTACTS, CONTACTS_CHECKED_AT, LINKS } from "@/config/contacts";
import { RULES, pct } from "@/config/rules";
import { CLAUSES, STAGES } from "@/data/checklist";
import { assessRisk, emptyInput, fmtMan, type Level, type RiskInput } from "@/lib/risk";
import { buildReminders, toIcs } from "@/lib/schedule";
import MarketLookup, { defaultQuery } from "./MarketLookup";
import MapTab, { type UseDeal } from "./MapTab";
import CompareTab, { type AddListing } from "./Listings";
import { cancelNotifications, isNative, onSharedText, saveFile, scheduleNotifications } from "@/lib/native";
import { exportJson, newProperty, normalize, useProperties, type Property } from "@/lib/store";
import { inputFromDeal } from "@/lib/mapData";
import { inputFromListing, marketQueryFor, marketSkipReason, priceFromSummary, SOURCE_NAME } from "@/lib/listing";
import { fetchMarketSummary } from "@/lib/marketClient";
import { nextSteps } from "@/lib/guide";

// 아래쪽 메뉴. 홈(매물 담기·비교)에서 시작해 점검(계산)으로 들어가는 흐름.
const TABS = [
  { id: "홈", icon: "🏠" },
  { id: "점검", icon: "🧮" },
  { id: "지도", icon: "🗺️" },
  { id: "준비", icon: "📋" },
  { id: "상담", icon: "📞" },
] as const;
type Tab = (typeof TABS)[number]["id"];
const PREP = ["체크리스트", "특약", "일정"] as const;
type Prep = (typeof PREP)[number];

const LEVEL_LABEL: Record<Level, string> = {
  ok: "큰 위험 신호 없음",
  warn: "주의 필요",
  danger: "위험 신호 있음",
};

export default function App() {
  const { list, setList, loaded } = useProperties();
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [tab, setTabState] = useState<Tab>("홈");
  const [prep, setPrep] = useState<Prep>("체크리스트");
  const setTab = (t: Tab) => {
    setTabState(t);
    window.scrollTo(0, 0);
  };
  const [shared, setShared] = useState("");
  const clearShared = useCallback(() => setShared(""), []);

  // 다른 앱(네이버부동산·직방 등)에서 공유한 매물 문구를 받으면 홈 화면의 '매물 담기'로 보낸다.
  useEffect(
    () =>
      onSharedText((text) => {
        setShared(text);
        setTabState("홈");
        window.scrollTo(0, 0);
      }),
    [],
  );

  const current = list.find((p) => p.id === currentId) ?? list[0];

  const update = (patch: Partial<Property>) =>
    setList((l) => l.map((p) => (p.id === current.id ? { ...p, ...patch } : p)));

  // 지도에서 고른 거래로 새 후보를 만들어 계산 값을 채운다.
  const applyMapDeal: UseDeal = (deal, ref, address) => {
    const priceText = deal.kind === "sale"
      ? `매매 시세 ${fmtMan(deal.amount)}`
      : `보증금 ${fmtMan(deal.amount)}, ` +
        (ref
          ? `시세 ${fmtMan(ref.price)}(${ref.basis === "building" ? "같은 건물" : "같은 동"} 매매 ${ref.count}건 중앙값${ref.count < RULES.marketMinSales ? ", 거래가 적어 '시세 근거 약함' 체크" : ""})`
          : "시세는 비슷한 매매 거래가 없어 비워 둠");

    // 실거래가에는 호수가 없어 같은 세대인지 알 수 없다.
    // 이전 후보의 공시가격·근저당·압류·체크 값이 섞이지 않게 항상 새 후보로 만든다 (빈 후보면 그 자리에 채움).
    const fresh = {
      ...newProperty(list.length + 1),
      name: `${deal.name || address.split(" ").slice(2, 4).join(" ")}${deal.floor ? ` ${deal.floor}층` : ""}`,
      address,
      input: inputFromDeal(deal, ref),
    };
    if (isBlank(current)) {
      setList((l) => l.map((p) => (p.id === current.id ? { ...fresh, id: p.id } : p)));
    } else {
      setList((l) => [...l, fresh]);
      setCurrentId(fresh.id);
    }
    alert(
      `'${fresh.name}' 후보를 ${isBlank(current) ? "채웠어요" : "새로 만들었어요"}: ${priceText}.\n` +
        "등기부를 아직 확인하지 않아 근저당·선순위 보증금·공시가격이 비어 있어요. 결과는 잠정이니 등기부 값을 꼭 넣어 주세요.",
    );
    setTab("점검");
  };

  // 다른 사이트에서 담은 매물을 새 후보로 만들고, 가능하면 같은 동 실거래 매매 중앙값을 시세로 채운다.
  const addListing: AddListing = async (d) => {
    const typeWord = d.house === "apt" ? "아파트" : d.house === "officetel" ? "오피스텔" : d.house === "rh" ? "빌라" : "";
    const kindWord = d.kind === "sale" ? "매매" : d.kind === "wolse" ? "월세" : d.kind === "jeonse" ? "전세" : "";
    const q = marketQueryFor(d);
    const fresh: Property = {
      ...newProperty(list.length + 1),
      name: [d.dong ?? d.gu ?? SOURCE_NAME[d.source], typeWord, kindWord].filter(Boolean).join(" "),
      address: ["인천", d.gu, d.dong].filter(Boolean).join(" "),
      input: inputFromListing(d),
      market: q ?? undefined,
      listing: {
        url: d.url, source: d.source, title: d.title, kind: d.kind, monthlyRent: d.monthlyRent,
        area: d.area, house: d.house, addedAt: new Date().toISOString().slice(0, 10),
      },
    };
    const reuse = isBlank(current);
    const id = reuse ? current.id : fresh.id;
    setList((l) => (reuse ? l.map((p) => (p.id === id ? { ...fresh, id } : p)) : [...l, { ...fresh, id }]));
    setCurrentId(id);

    if (d.kind === "sale") return `후보로 담았어요: '${fresh.name}'.`;
    if (!q) {
      const note = `${marketSkipReason(d)}. 시세는 점검 화면에서 직접 넣어 주세요.`;
      setList((l) => l.map((p) => (p.id === id && p.listing ? { ...p, listing: { ...p.listing, priceNote: note } } : p)));
      return `후보로 담았어요: '${fresh.name}'. ${note}`;
    }
    const where = `${d.gu} ${q.dong} ${typeWord} 전용 ${q.area}㎡±10%`;
    try {
      const { summary, incomplete } = await fetchMarketSummary(q);
      const pr = priceFromSummary(summary, incomplete);
      const note = pr
        ? `시세 추정: ${where} 최근 ${q.months}개월 매매 ${pr.count}건 중앙값${pr.fewSales ? " (거래가 적어 근거 약함)" : ""}${pr.newBuild ? ` (거래 대부분이 최근 ${RULES.newBuildYears}년 내 신축: 분양가가 부풀려졌을 수 있어 근거 약함)` : ""}${pr.incomplete ? " (거래가 너무 많아 일부만 가져와 근거 약함)" : ""}`
        : `시세 추정 실패: ${where} 최근 ${q.months}개월 매매 거래가 없어요. 시세를 직접 넣어 주세요.`;
      setList((l) =>
        l.map((p) =>
          p.id !== id
            ? p
            : {
                ...p,
                listing: p.listing && { ...p.listing, priceNote: note },
                // 사용자가 그새 시세를 직접 넣었으면 덮어쓰지 않는다.
                input: pr && !p.input.marketPrice
                  ? { ...p.input, marketPrice: pr.price, flags: { ...p.input.flags, priceUncertain: p.input.flags.priceUncertain || pr.uncertain } }
                  : p.input,
              },
        ),
      );
      return `후보로 담았어요: '${fresh.name}'. ${note}`;
    } catch (e) {
      const note = `시세 조회 실패 (${e instanceof Error ? e.message : "알 수 없음"}). 시세를 직접 넣어 주세요.`;
      setList((l) => l.map((p) => (p.id === id && p.listing ? { ...p, listing: { ...p.listing, priceNote: note } } : p)));
      return `후보로 담았어요: '${fresh.name}'. ${note}`;
    }
  };

  if (!loaded || !current) return <main className="wrap">불러오는 중…</main>;

  return (
    <main className="wrap">
      <header className="top">
        <h1>전세 안심 체크 <small>인천</small></h1>
        <p className="muted small">계약 전에 위험 신호를 걸러내는 도구예요. 법률 자문이 아니며, 최종 판단은 전문가 상담을 받으세요.</p>
      </header>

      {(tab === "점검" || tab === "준비") && (
        <section className="propbar">
          <select value={current.id} onChange={(e) => setCurrentId(e.target.value)} aria-label="후보 집 선택">
            {list.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <button
            onClick={() => {
              const p = newProperty(list.length + 1);
              setList((l) => [...l, p]);
              setCurrentId(p.id);
            }}
          >+ 새 후보</button>
          {list.length > 1 && (
            <button
              className="ghost"
              onClick={() => {
                if (!confirm(`'${current.name}'을(를) 삭제할까요?`)) return;
                void cancelNotifications([current.id]);
                setList((l) => l.filter((p) => p.id !== current.id));
                setCurrentId(null);
              }}
            >삭제</button>
          )}
        </section>
      )}

      {tab === "홈" && (
        <CompareTab
          list={list}
          pick={(id) => { setCurrentId(id); setTab("점검"); }}
          onAdd={addListing}
          shared={shared}
          clearShared={clearShared}
          startBlank={() => {
            if (!isBlank(current)) {
              const p = newProperty(list.length + 1);
              setList((l) => [...l, p]);
              setCurrentId(p.id);
            }
            setTab("점검");
          }}
          goMap={() => setTab("지도")}
        />
      )}
      {tab === "점검" && <Calculator key={current.id} p={current} update={update} goContacts={() => setTab("상담")} />}
      {tab === "지도" && <MapTab onUseDeal={applyMapDeal} />}
      {tab === "준비" && (
        <>
          <nav className="seg" aria-label="준비 메뉴">
            {PREP.map((x) => (
              <button key={x} className={x === prep ? "on" : ""} onClick={() => setPrep(x)}>{x}</button>
            ))}
          </nav>
          {prep === "체크리스트" && <Checklist p={current} update={update} />}
          {prep === "특약" && <Clauses />}
          {prep === "일정" && <Schedule p={current} update={update} />}
        </>
      )}
      {tab === "상담" && <Contacts />}

      <nav className="bottomnav" aria-label="메뉴">
        {TABS.map((t) => (
          <button key={t.id} className={t.id === tab ? "on" : ""} onClick={() => setTab(t.id)} aria-current={t.id === tab ? "page" : undefined}>
            <span aria-hidden>{t.icon}</span>
            {t.id}
          </button>
        ))}
      </nav>

      <footer className="foot">
        <button className="ghost" onClick={() => exportJson(list)}>백업 내보내기</button>
        <label className="ghost filebtn">
          백업 불러오기
          <input
            type="file"
            accept="application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = ""; // 같은 파일을 다시 고를 수 있게
              if (!f) return;
              try {
                const data = JSON.parse(await f.text());
                // 빈 목록이나 후보 형식이 아닌 파일은 기존 목록을 건드리기 전에 거부
                const valid =
                  Array.isArray(data) &&
                  data.length > 0 &&
                  data.every((x) => x && typeof x === "object" && typeof x.id === "string" && x.id);
                if (!valid) throw new Error();
                const next = data.map(normalize);
                // 백업은 목록 전체를 바꾸므로, 날짜가 같든 다르든 기존 예약 알림은 모두 취소한다.
                const cancelled = await cancelNotifications(list.map((p) => p.id));
                setList(next);
                setCurrentId(null);
                if (cancelled > 0) alert(`백업을 불러오면서 예약했던 휴대폰 알림 ${cancelled}개를 취소했어요. 일정 탭에서 다시 예약해 주세요.`);
              } catch {
                alert("백업 파일을 읽지 못했어요.");
              }
            }}
          />
        </label>
        <p className="muted">입력한 내용은 이 기기에만 저장돼요. 기준값 확인일 {RULES.checkedAt}.</p>
      </footer>
    </main>
  );
}

function Money({ label, value, onChange, hint }: { label: string; value: number | undefined; onChange: (v: number) => void; hint?: string }) {
  return (
    <label>
      {label}
      <span className="money">
        <input
          inputMode="numeric"
          value={value ? String(value) : ""}
          placeholder="0"
          onChange={(e) => onChange(Number(e.target.value.replace(/[^0-9]/g, "")) || 0)}
        />
        <span>만원</span>
      </span>
      <span className="hint">{value ? fmtMan(value) : hint ?? " "}</span>
    </label>
  );
}

type CheckKey = "registryChecked" | "buildingChecked" | "taxChecked" | "ownerChecked";
// 서류별로 '확인했다'와 거기서 찾을 수 있는 위험을 묶는다. 확인 전에는 위험 체크가 비어 있어도 '문제 없음'이 아니다.
const DOC_GROUPS: { check: CheckKey; doc: string; flags: [keyof RiskInput["flags"], string][] }[] = [
  { check: "registryChecked", doc: "등기부등본 (근저당·압류·신탁)", flags: [["trust", "신탁등기가 있다"]] },
  { check: "buildingChecked", doc: "건축물대장", flags: [["nonResidential", "용도가 주택이 아니다 (근린생활시설 등)"], ["illegalBuilding", "위반건축물로 등재되어 있다"]] },
  { check: "taxChecked", doc: "임대인 납세증명서 (국세·지방세)", flags: [["taxArrears", "체납이 있다"]] },
  { check: "ownerChecked", doc: "신분증과 등기부 소유자 대조", flags: [["ownerMismatch", "계약하는 사람이 소유자와 다르다 (대리인 등)"]] },
];

function Calculator({ p, update, goContacts }: { p: Property; update: (x: Partial<Property>) => void; goContacts: () => void }) {
  const i = p.input;
  const set = (patch: Partial<RiskInput>) => update({ input: { ...i, ...patch } });
  const r = useMemo(() => assessRisk(i), [i]);
  const steps = nextSteps(i);
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <>
      <section className="card row2">
        <label>이름<input value={p.name} onChange={(e) => update({ name: e.target.value })} /></label>
        <label>주소<input value={p.address} placeholder="예: 인천 부평구 …" onChange={(e) => update({ address: e.target.value })} /></label>
      </section>

      <section className={`card summary ${r ? r.level : ""}`}>
        {r ? (
          <p className="sumline">
            <b>{LEVEL_LABEL[r.level]}{r.provisional ? " (잠정)" : ""}</b>
            <span>전세가율 {Math.round(r.jeonseRatio * 100)}%</span>
            <button className="small" onClick={() => go("result")}>결과 보기 ↓</button>
          </p>
        ) : (
          <p className="sumline"><b>결과를 보려면 매매 시세와 내 보증금이 필요해요</b></p>
        )}
        {r?.provisional && <p className="small">아직 모르는 값이 있어 실제로는 더 나쁠 수 있어요. 아래 할 일을 채우면 정확해져요.</p>}
        {steps.length > 0 ? (
          <>
            <h3>다음 할 일 ({steps.length})</h3>
            <ol className="steps">
              {steps.map((s) => (
                <li key={s.id}><button className="linkbtn" onClick={() => go(s.where)}>{s.text}</button></li>
              ))}
            </ol>
          </>
        ) : (
          <p className="small">입력과 서류 확인을 마쳤어요. 결과와 위험 신호를 보고, 계약 전에 전문가 점검도 받아 보세요.</p>
        )}
      </section>

      <details id="market" className="card fold" open={!i.marketPrice}>
        <summary><h2>실거래가로 시세 불러오기</h2></summary>
        <MarketLookup
          query={p.market ?? defaultQuery()}
          setQuery={(market) => update({ market })}
          applyPrice={(v) => set({ marketPrice: v })}
          markUncertain={() => set({ flags: { ...i.flags, priceUncertain: true } })}
        />
      </details>
      <section id="money" className="card">
        <h2>금액 입력</h2>
        <div className="grid">
          <Money label="매매 시세" value={i.marketPrice} onChange={(v) => set({ marketPrice: v })} hint="실거래가 기준" />
          <Money label="공시가격 (선택)" value={i.publicPrice} onChange={(v) => set({ publicPrice: v || undefined })} hint="보증보험 추정용" />
          <Money label="내 보증금" value={i.myDeposit} onChange={(v) => set({ myDeposit: v })} />
          <Money label="선순위 근저당 (채권최고액)" value={i.seniorMortgage} onChange={(v) => set({ seniorMortgage: v })} hint="등기부 을구" />
          <Money label="선순위 보증금 합계" value={i.seniorDeposits} onChange={(v) => set({ seniorDeposits: v })} hint="다가구·먼저 들어온 세입자" />
          <Money label="압류·가압류 채권" value={i.seizures} onChange={(v) => set({ seizures: v })} hint="등기부 갑구" />
        </div>
        <label className="check">
          <input type="checkbox" checked={i.registryChecked} onChange={(e) => set({ registryChecked: e.target.checked })} />
          등기부등본을 떼서 근저당·압류를 확인했다 (없으면 0 그대로)
        </label>
        <label className="check">
          <input type="checkbox" checked={i.seniorDepositsUnknown} onChange={(e) => set({ seniorDepositsUnknown: e.target.checked })} />
          선순위 보증금이 얼마인지 모른다
        </label>
        <p className="muted small">근저당은 실제 대출액이 아니라 등기부의 채권최고액(보통 대출의 120~130%)을 넣어요. 그만큼 보수적으로 계산돼요.</p>
      </section>

      <section id="docs" className="card">
        <h2>서류에서 확인한 것</h2>
        {DOC_GROUPS.map((g) => (
          <div key={g.check} className="docgroup">
            <label className="check">
              <input type="checkbox" checked={i[g.check]} onChange={(e) => set({ [g.check]: e.target.checked })} />
              <b>{g.doc}</b> 확인함
            </label>
            {g.flags.map(([k, label]) => (
              <label key={k} className="check sub">
                <input type="checkbox" checked={i.flags[k]} onChange={(e) => set({ flags: { ...i.flags, [k]: e.target.checked } })} />
                {label}
              </label>
            ))}
          </div>
        ))}
        <label className="check">
          <input type="checkbox" checked={i.flags.priceUncertain} onChange={(e) => set({ flags: { ...i.flags, priceUncertain: e.target.checked } })} />
          신축이거나 실거래가 적어 시세 근거가 약하다
        </label>
      </section>

      {!r ? (
        <section className="card muted">매매 시세와 내 보증금을 넣으면 결과가 나와요.</section>
      ) : (
        <section id="result" className={`card result ${r.level}`}>
          <h2>결과: {LEVEL_LABEL[r.level]}</h2>
          {r.provisional && (
            <p className="errbox">
              아직 모르는 항목이 있어요 ({r.unknowns.join(", ")}). 아래 부채비율·순주택가액·경매 회수액은 <b>알려진 채권만 넣은 잠정 수치</b>라
              실제로는 더 나쁠 수 있어요.
            </p>
          )}
          <div className="stats">
            <Stat label="전세가율" value={`${Math.round(r.jeonseRatio * 100)}%`} sub={`내 보증금 ÷ 시세 (${pct(RULES.jeonseRatioDanger)} 초과 위험)`} />
            <Stat label="선순위 포함 부채비율" value={`${Math.round(r.totalRatio * 100)}%${r.provisional ? " 이상" : ""}`} sub={`${pct(RULES.totalRatioWarn)} 이하 권장`} />
            <Stat label="순주택가액" value={`${fmtMan(r.netHouseValue)}${r.provisional ? " 이하" : ""}`} sub="시세 − 선순위 채권" />
            <Stat label="깡통전세" value={r.isKkangtong ? "해당" : r.provisional ? "확인 불가" : "아님"} sub="선순위 + 보증금 > 시세" />
          </div>

          <h3>경매로 넘어가면</h3>
          <table>
            <thead><tr><th>낙찰가율</th><th>낙찰가</th><th>돌려받는 돈{r.provisional ? " (최대)" : ""}</th><th>손실{r.provisional ? " (최소)" : ""}</th></tr></thead>
            <tbody>
              {r.auction.map((a) => (
                <tr key={a.rate} className={a.loss > 0 ? "lossrow" : ""}>
                  <td>{Math.round(a.rate * 100)}%</td>
                  <td>{fmtMan(a.salePrice)}</td>
                  <td>{fmtMan(a.recoverable)}</td>
                  <td>{a.loss > 0 ? fmtMan(a.loss) : r.provisional ? "확인 불가" : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">경매 비용, 당해세, 최우선변제 소액임차인은 빼고 단순하게 계산했어요. 실제 회수액은 더 적을 수 있어요.</p>

          {r.hug && (
            <p>
              HUG 보증 추정 한도: <b>{fmtMan(r.hug.limit)}</b> (공시가격 × {pct(RULES.hugPublicPriceMultiplier * RULES.hugLtvLimit)}) →{" "}
              <b>{r.hug.eligible === true ? "가입 가능성 있음" : r.hug.eligible === false ? "가입 어려울 수 있음" : `판단 보류 (${r.unknowns.join(", ")} 미확인)`}</b>
              <br /><span className="muted small">추정치예요. 실제 가입 가능 여부는 HUG(1566-9009)에서 확인하세요.</span>
            </p>
          )}

          <h3>위험 신호</h3>
          {r.signals.length === 0 ? (
            <p>계산상 큰 위험 신호는 없어요. 그래도 체크리스트는 끝까지 확인하세요.</p>
          ) : (
            <ul className="signals">
              {r.signals.map((s, idx) => (
                <li key={idx} className={s.level}>{s.text}</li>
              ))}
            </ul>
          )}
          {r.level !== "ok" && (
            <button className="primary" onClick={goContacts}>계약 전에 전문가 상담 받기 →</button>
          )}
        </section>
      )}
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="stat">
      <span className="muted small">{label}</span>
      <b>{value}</b>
      <span className="muted small">{sub}</span>
    </div>
  );
}

function Checklist({ p, update }: { p: Property; update: (x: Partial<Property>) => void }) {
  const total = STAGES.reduce((n, s) => n + s.items.length, 0);
  const done = STAGES.reduce((n, s) => n + s.items.filter((it) => p.checks[`${s.id}.${it.id}`]).length, 0);
  return (
    <>
      <section className="card">
        <div className="progress"><div style={{ width: `${(done / total) * 100}%` }} /></div>
        <p className="small">{done} / {total} 완료</p>
      </section>
      {STAGES.map((s) => (
        <section key={s.id} className="card">
          <h2>{s.title}</h2>
          {s.items.map((it) => {
            const key = `${s.id}.${it.id}`;
            return (
              <details key={key} className="item">
                <summary>
                  <input
                    type="checkbox"
                    checked={!!p.checks[key]}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => update({ checks: { ...p.checks, [key]: e.target.checked } })}
                    aria-label={it.title}
                  />
                  <span className={p.checks[key] ? "done" : ""}>{it.title}</span>
                </summary>
                <p>{it.how}</p>
                {it.why && <p className="muted small">왜? {it.why}</p>}
              </details>
            );
          })}
        </section>
      ))}
      <section className="card">
        <h2>메모</h2>
        <textarea rows={4} value={p.memo} placeholder="중개사 이름, 통화 내용, 이상한 점 등" onChange={(e) => update({ memo: e.target.value })} />
      </section>
    </>
  );
}

function Clauses() {
  const [copied, setCopied] = useState<number | null>(null);
  return (
    <section className="card">
      <h2>보호 특약 문구</h2>
      <p className="muted small">계약서 특약란에 넣을 수 있는 예시예요. 상황에 맞게 고치고, 애매하면 전세피해지원센터 안전계약 컨설팅에서 점검받으세요.</p>
      {CLAUSES.map((c, idx) => (
        <div key={idx} className="clause">
          <b>{c.title}</b>
          <p>{c.text}</p>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(c.text);
              setCopied(idx);
              setTimeout(() => setCopied(null), 1500);
            }}
          >{copied === idx ? "복사됨 ✓" : "복사"}</button>
        </div>
      ))}
    </section>
  );
}

const DATE_FIELDS: [keyof Property["dates"], string][] = [
  ["contract", "계약일"],
  ["balance", "잔금일"],
  ["moveIn", "이사일"],
  ["end", "계약 만료일"],
];

function Schedule({ p, update }: { p: Property; update: (x: Partial<Property>) => void }) {
  const reminders = buildReminders(p.dates, p.name);
  const [notice, setNotice] = useState<string | null>(null);

  // 날짜가 바뀌면 예전 날짜로 잡힌 휴대폰 알림은 틀린 알림이 되므로 취소한다.
  const changeDate = async (k: keyof Property["dates"], v: string) => {
    update({ dates: { ...p.dates, [k]: v || undefined } });
    if (!isNative()) return;
    const n = await cancelNotifications([p.id]);
    if (n > 0) setNotice(`날짜가 바뀌어 예약했던 알림 ${n}개를 취소했어요. 아래 버튼으로 다시 예약해 주세요.`);
  };

  return (
    <section className="card">
      <h2>일정 알림</h2>
      {notice && <p className="warnbox">{notice}</p>}
      <div className="grid">
        {DATE_FIELDS.map(([k, label]) => (
          <label key={k}>
            {label}
            <input type="date" value={p.dates[k] ?? ""} onChange={(e) => void changeDate(k, e.target.value)} />
          </label>
        ))}
      </div>
      {reminders.length === 0 ? (
        <p className="muted">날짜를 넣으면 챙길 일정이 만들어져요.</p>
      ) : (
        <>
          <ul className="reminders">
            {reminders.map((r, idx) => (
              <li key={idx}><b>{r.date}</b> {r.title}<br /><span className="muted small">{r.detail}</span></li>
            ))}
          </ul>
          {isNative() ? (
            <button
              className="primary"
              onClick={async () => {
                try {
                  const n = await scheduleNotifications(p.id, reminders);
                  setNotice(null);
                  alert(n ? `알림 ${n}개를 예약했어요. 그날 오전 9시에 알려드려요.` : "예약할 앞으로의 일정이 없어요.");
                } catch (e) {
                  alert(e instanceof Error ? e.message : "알림 예약에 실패했어요.");
                }
              }}
            >휴대폰 알림 예약</button>
          ) : (
            <button className="primary" onClick={() => saveFile(`${p.name}_전세일정.ics`, toIcs(reminders, p.id), "text/calendar")}>
              휴대폰 캘린더에 추가 (.ics)
            </button>
          )}
        </>
      )}
    </section>
  );
}

function Contacts() {
  return (
    <>
      <section className="card">
        <h2>인천 상담 창구</h2>
        <p className="muted small">연락처 확인일 {CONTACTS_CHECKED_AT}. 바뀌었을 수 있으니 방문 전 전화로 확인하세요.</p>
        {CONTACTS.map((c) => (
          <div key={c.name} className="contact">
            <b>{c.name}</b>
            <p>{c.desc}</p>
            {c.hours && <p className="small">🕘 {c.hours}</p>}
            {c.address && <p className="small">📍 {c.address}</p>}
            <div className="actions">
              {c.phone && <a className="btn primary" href={`tel:${c.phone.replace(/-/g, "")}`}>📞 {c.phone}</a>}
              {c.url && <a className="btn" href={c.url} target="_blank" rel="noreferrer">홈페이지</a>}
            </div>
          </div>
        ))}
      </section>
      <section className="card">
        <h2>직접 확인하는 사이트</h2>
        <ul className="links">
          {LINKS.map((l) => (
            <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer">{l.name}</a> <span className="muted small">{l.desc}</span></li>
          ))}
        </ul>
      </section>
    </>
  );
}

// 아무것도 입력하지 않은 후보인지 (지도에서 고른 집으로 그대로 채워도 되는지)
function isBlank(p: Property) {
  return (
    !p.address &&
    !p.memo &&
    JSON.stringify(p.input) === JSON.stringify(emptyInput()) &&
    !Object.values(p.checks).some(Boolean) &&
    !Object.values(p.dates).some(Boolean)
  );
}
