"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { Reminder } from "./schedule";

export const isNative = () => Capacitor.isNativePlatform();

// 앱: 파일로 저장한 뒤 공유 시트로 내보낸다. 웹: 바로 다운로드.
export async function saveFile(filename: string, text: string, type: string) {
  if (!isNative()) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
  const { Share } = await import("@capacitor/share");
  const res = await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: filename, url: res.uri });
}

// 일정마다 그날 오전 9시 알림을 예약한다. 지난 일정은 건너뛴다.
export async function scheduleNotifications(propertyId: string, reminders: Reminder[]): Promise<number> {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  const perm = await LocalNotifications.requestPermissions();
  if (perm.display !== "granted") throw new Error("알림 권한이 꺼져 있어요. 설정에서 허용해 주세요.");

  // 같은 집의 예전 예약은 지우고 다시 건다.
  const base = idBase(propertyId);
  const pending = await LocalNotifications.getPending();
  const mine = pending.notifications.filter((n) => n.id >= base && n.id < base + 100);
  if (mine.length) await LocalNotifications.cancel({ notifications: mine.map((n) => ({ id: n.id })) });

  const now = Date.now();
  const list = reminders
    .map((r, i) => {
      const [y, m, d] = r.date.split("-").map(Number);
      return { id: base + i, title: r.title, body: r.detail, schedule: { at: new Date(y, m - 1, d, 9, 0, 0), allowWhileIdle: true } };
    })
    .filter((n) => n.schedule.at.getTime() > now);
  if (list.length) await LocalNotifications.schedule({ notifications: list });
  return list.length;
}

// 후보를 지우거나 날짜가 바뀔 때 그 후보의 예약 알림을 모두 취소한다. 취소한 개수를 돌려준다.
export async function cancelNotifications(propertyIds: string[]): Promise<number> {
  if (!isNative() || propertyIds.length === 0) return 0;
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  const pending = await LocalNotifications.getPending();
  const bases = propertyIds.map(idBase);
  const mine = pending.notifications.filter((n) => bases.some((b) => n.id >= b && n.id < b + 100));
  if (mine.length) await LocalNotifications.cancel({ notifications: mine.map((n) => ({ id: n.id })) });
  return mine.length;
}

// 집마다 겹치지 않는 알림 id 구간 (Android는 32비트 정수만 허용)
function idBase(propertyId: string): number {
  let h = 0;
  for (const c of propertyId) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (Math.abs(h) % 20_000_000) * 100;
}

// Android: 다른 앱의 '공유'로 받은 글(매물 링크·문구). 네이티브 쪽은 ShareReceiverPlugin.java.
type ShareReceiver = {
  getPending(): Promise<{ text?: string }>;
  addListener(event: "shared", cb: (d: { text: string }) => void): Promise<PluginListenerHandle>;
};
const ShareReceiver = registerPlugin<ShareReceiver>("ShareReceiver");

/** 공유받은 글을 받으면 cb를 부른다. 앱이 공유로 처음 열린 경우도 처리한다. 해제 함수를 돌려준다. */
export function onSharedText(cb: (text: string) => void): () => void {
  if (Capacitor.getPlatform() !== "android") return () => {};
  let handle: PluginListenerHandle | undefined;
  let stopped = false;
  ShareReceiver.addListener("shared", (d) => d.text && cb(d.text))
    .then((h) => {
      if (stopped) void h.remove();
      else handle = h;
    })
    .catch(() => {});
  ShareReceiver.getPending()
    .then((d) => !stopped && d.text && cb(d.text))
    .catch(() => {});
  return () => {
    stopped = true;
    handle?.remove();
  };
}
