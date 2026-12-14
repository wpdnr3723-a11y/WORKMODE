"use client";

import { useEffect, useState } from "react";
import { emptyInput, type RiskInput } from "./risk";
import type { MarketQuery } from "@/app/MarketLookup";

export type Dates = {
  contract?: string; // 계약일
  balance?: string; // 잔금일
  moveIn?: string; // 이사일
  end?: string; // 계약 만료일
};

export type Property = {
  id: string;
  name: string;
  address: string;
  input: RiskInput;
  checks: Record<string, boolean>;
  memo: string;
  dates: Dates;
  market?: MarketQuery;
};

const KEY = "jeonse-guard:v1";

export const newProperty = (n: number): Property => ({
  id: Math.random().toString(36).slice(2, 10),
  name: `후보 ${n}`,
  address: "",
  input: emptyInput(),
  checks: {},
  memo: "",
  dates: {},
});

export function useProperties() {
  const [list, setList] = useState<Property[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      const parsed = raw ? (JSON.parse(raw) as Property[]) : [];
      setList(parsed.length ? parsed.map(normalize) : [newProperty(1)]);
    } catch {
      setList([newProperty(1)]);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) localStorage.setItem(KEY, JSON.stringify(list));
  }, [list, loaded]);

  return { list, setList, loaded };
}

// 예전 저장본에 없는 필드를 채워 넣는다.
export function normalize(p: Partial<Property>): Property {
  const base = newProperty(1);
  const input = { ...base.input, ...(p.input ?? {}) };
  input.flags = { ...base.input.flags, ...(p.input?.flags ?? {}) };
  return { ...base, ...p, input, checks: p.checks ?? {}, dates: p.dates ?? {} } as Property;
}

export function exportJson(list: Property[]) {
  download(
    `전세안심_백업_${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(list, null, 2),
    "application/json",
  );
}

export function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
