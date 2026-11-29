# /// script
# requires-python = ">=3.10"
# dependencies = ["opencv-python-headless>=4.8", "numpy"]
# ///
"""주차장 피난안내도 사진 -> 평면 요소(m 단위) JSON.

1. 흰 안내판의 네 모서리로 원근(투시) 왜곡을 편다.
2. 90° 돌려 글자를 바로 세운다.
3. 검은 수평·수직 선, 주차칸, 기둥, 램프(검은 채움), 계단실(색칠), 피난동선(빨강)을 뽑는다.
4. 축척: 주차칸 폭·깊이 피치를 2.3 m x 5.0 m(구 주차장법 일반형)에 맞추고, x·y 축을 따로 맞춘다
   (사진 한 장의 원근 보정으로는 가로세로비가 정확히 정해지지 않기 때문).

실행: uv run trace.py <사진> <층 이름> <출력 json>
"""

import json
import sys
from collections import defaultdict

import cv2
import numpy as np

STALL_W, STALL_D = 2.3, 5.0
DEBUG = False
# 사진 속 글자 상자 위치 (정방향 회전 후 px). 기둥으로 오인하지 않게 뺀다.
TEXT_PX = {"B2": [(745, 140), (877, 822), (1305, 113), (1440, 113)],
           "B1": [(565, 65), (930, 867), (790, 128), (355, 305), (350, 1335)]}  # 사무실·주차장·E/V홀·요금정산소 글자


def rectify(img):
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, (0, 0, 170), (180, 60, 255))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
    cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    hull = cv2.convexHull(max(cnts, key=cv2.contourArea)).reshape(-1, 2).astype(np.float32)
    s, d = hull.sum(1), hull[:, 0] - hull[:, 1]
    tl, br, tr, bl = hull[np.argmin(s)], hull[np.argmax(s)], hull[np.argmax(d)], hull[np.argmin(d)]
    w = int((np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)) / 2)
    h = int((np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)) / 2)
    M = cv2.getPerspectiveTransform(np.array([tl, tr, br, bl], np.float32),
                                    np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32))
    out = cv2.warpPerspective(img, M, (w, h), flags=cv2.INTER_CUBIC)
    return cv2.rotate(out, cv2.ROTATE_90_CLOCKWISE), [tl.tolist(), tr.tolist(), br.tolist(), bl.tolist()]


def straighten(img):
    """렌즈 왜곡 보정: 외벽 네 변을 2차 곡선으로 맞춘 뒤, 곧은 직사각형이 되도록 펴는 변위장(Coons patch)."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    dark = gray < np.median(gray) * 0.6
    hl = cv2.morphologyEx(dark.astype(np.uint8) * 255, cv2.MORPH_OPEN, np.ones((1, 25), np.uint8))
    vl = cv2.morphologyEx(dark.astype(np.uint8) * 255, cv2.MORPH_OPEN, np.ones((25, 1), np.uint8))
    rows = np.where((hl > 0).mean(1) > 0.25)[0]
    cols = np.where((vl > 0).mean(0) > 0.25)[0]
    x0, x1, y0, y1 = cols.min(), cols.max(), rows.min(), rows.max()
    fits, sags = {}, {}
    for side in ("L", "R", "T", "B"):
        pos, at = [], []
        if side in "LR":
            c = x0 if side == "L" else x1
            for y in range(int(y0) + 60, int(y1) - 60, 10):
                band = dark[y, max(0, int(c) - 18):int(c) + 18]
                if band.sum() >= 2:
                    pos.append(max(0, int(c) - 18) + np.where(band)[0].mean()); at.append(y)
        else:
            c = y0 if side == "T" else y1
            for x in range(int(x0) + 60, int(x1) - 60, 10):
                band = dark[max(0, int(c) - 18):int(c) + 18, x]
                if band.sum() >= 2:
                    pos.append(max(0, int(c) - 18) + np.where(band)[0].mean()); at.append(x)
        pos, at = np.array(pos), np.array(at)
        k = np.polyfit(at, pos, 2)
        r = np.abs(pos - np.polyval(k, at))                     # 기둥·문 등 튀는 점 빼고 다시
        k = np.polyfit(at[r < 4], pos[r < 4], 2)
        mid = (at.min() + at.max()) / 2
        sag = float(np.polyval(k, mid) - (np.polyval(k, at.min()) + np.polyval(k, at.max())) / 2)
        if abs(sag) > 10 or (r < 4).sum() < 20:              # 엉뚱한 선에 맞은 것: 곧은 변으로 본다
            k = np.append(0.0, np.polyfit(at[r < 4], pos[r < 4], 1))
            sag = 0.0
        fits[side] = k
        sags[side] = sag
    if max(abs(v) for v in sags.values()) < 1.5:
        return img, sags
    H, W = gray.shape
    XL = (np.polyval(fits["L"], y0) + np.polyval(fits["L"], y1)) / 2      # 펴진 뒤의 곧은 변 위치
    XR = (np.polyval(fits["R"], y0) + np.polyval(fits["R"], y1)) / 2
    YT = (np.polyval(fits["T"], x0) + np.polyval(fits["T"], x1)) / 2
    YB = (np.polyval(fits["B"], x0) + np.polyval(fits["B"], x1)) / 2
    gx, gy = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
    u = (gx - XL) / (XR - XL)
    v = (gy - YT) / (YB - YT)
    xl, xr = np.polyval(fits["L"], gy), np.polyval(fits["R"], gy)
    yt, yb = np.polyval(fits["T"], gx), np.polyval(fits["B"], gx)
    map_x = (xl + u * (xr - xl)).astype(np.float32)
    map_y = (yt + v * (yb - yt)).astype(np.float32)
    out = cv2.remap(img, map_x, map_y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    return out, sags


def masks(img):
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    adapt = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 41, 22)
    dark = (((adapt > 0) | (gray < 110)) & (hsv[..., 1] < 90)).astype(np.uint8) * 255
    hh, ss, vv = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    red = (((hh < 8) | (hh > 168)) & (ss > 110) & (vv > 60)).astype(np.uint8) * 255
    blue = ((hh > 95) & (hh < 125) & (ss > 60) & (vv > 90)).astype(np.uint8) * 255
    orange = ((hh >= 8) & (hh < 28) & (ss > 55) & (vv > 120)).astype(np.uint8) * 255
    green = ((hh > 33) & (hh < 85) & (ss > 50) & (vv > 80)).astype(np.uint8) * 255
    return dark, red, {"blue": blue, "orange": orange, "green": green}


def hv_lines(dark, k=25):
    hl = cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, 1)))
    vl = cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, k)))
    return hl, vl


def segments(mask, horizontal, max_thick=9):
    n, _, st, _ = cv2.connectedComponentsWithStats(mask, 8)
    out = []
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if horizontal and h <= max_thick:
            out.append((x, x + w, y + h / 2, h))
        elif not horizontal and w <= max_thick:
            out.append((y, y + h, x + w / 2, w))
    return out          # (a0, a1, at, thickness) along the line


def cluster(vals, tol):
    vals = sorted(vals)
    groups, cur = [], [vals[0]]
    for v in vals[1:]:
        if v - cur[-1] <= tol:
            cur.append(v)
        else:
            groups.append(cur)
            cur = [v]
    groups.append(cur)
    return [float(np.median(g)) for g in groups]


def snap(v, centers):
    return min(centers, key=lambda c: abs(c - v))


def merge(segs, tol_gap=4):
    by = defaultdict(list)
    for a0, a1, at, _ in segs:
        by[at].append((a0, a1))
    out = []
    for at, ivs in by.items():
        ivs.sort()
        c0, c1 = ivs[0]
        for a0, a1 in ivs[1:]:
            if a0 <= c1 + tol_gap:
                c1 = max(c1, a1)
            else:
                out.append((c0, c1, at))
                c0, c1 = a0, a1
        out.append((c0, c1, at))
    return out


def main(path, name, out_json):
    raw = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if raw.ndim == 3 and raw.shape[2] == 4:              # 투명 배경(잘라 낸 안내판): 짙은 배경에 얹는다
        alpha = raw[..., 3:4].astype(np.float32) / 255
        bgc = np.array([100, 30, 20], np.float32)
        raw = (raw[..., :3].astype(np.float32) * alpha + bgc * (1 - alpha)).astype(np.uint8)
        raw = cv2.copyMakeBorder(raw, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=(100, 30, 20))
    img, quad = rectify(raw)
    if max(img.shape[:2]) < 1700:                        # 기준값(px)이 원본 해상도 기준이라 키운다
        f_ = 1800 / max(img.shape[:2])
        img = cv2.resize(img, None, fx=f_, fy=f_, interpolation=cv2.INTER_CUBIC)
    img, sags = straighten(img)                          # 렌즈 왜곡 (외벽을 곧게)
    H, W = img.shape[:2]
    dark, red, cores = masks(img)
    hl, vl = hv_lines(dark)
    rh0, rv0 = hv_lines(red, 41)                     # 빨간 동선의 직선부: 가려진 칸 경계 대신
    lines_all = cv2.bitwise_or(cv2.bitwise_or(hl, vl), cv2.bitwise_or(rh0, rv0))

    # ---- 주차칸 (선으로 둘러싸인 흰 칸). 선 굵기 두 가지로 찾아 겹치지 않게 합친다:
    #      얇게 하면 칸이 덜 깎이고, 두껍게 하면 동선·경계선 사이 틈이 막힌다.
    def find_cells(d):
        hv_ = cv2.dilate(lines_all, np.ones((d, d), np.uint8))
        n_, _, st_, _ = cv2.connectedComponentsWithStats(255 - hv_, 4)
        out_ = []
        for i in range(1, n_):
            x, y, w, h, a = st_[i]
            s, l = min(w, h), max(w, h)
            if a / (w * h) > 0.8 and 30 < s < 75 and 75 < l < 150 and 1.6 < l / s < 3.4:
                g = (d - 3) // 2                       # 두껍게 깎인 만큼 되돌린다
                out_.append((int(x) - g, int(y) - g, int(w) + 2 * g, int(h) + 2 * g))
        return out_

    def overlaps(a, b):
        ix = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
        iy = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
        return ix > 0 and iy > 0 and ix * iy > 0.3 * min(a[2] * a[3], b[2] * b[3])

    cells = find_cells(3)
    for c in find_cells(5):
        if not any(overlaps(c, e) for e in cells):
            cells.append(c)
    hv = cv2.dilate(lines_all, np.ones((3, 3), np.uint8))

    def pitches(group, along, across):
        rows = defaultdict(list)
        for c in group:
            rows[round((c[across] + c[across + 2] / 2) / 20)].append(c)
        p = []
        for rr in rows.values():
            rr.sort(key=lambda c: c[along])
            p += [b[along] - a[along] for a, b in zip(rr, rr[1:]) if 0.8 < (b[along] - a[along]) / (rr[0][along + 2] + 6) < 1.25]
        return p

    horz = [c for c in cells if c[2] > c[3]]      # 깊이가 x 방향
    vert = [c for c in cells if c[3] > c[2]]      # 깊이가 y 방향
    def tmean(v):                                  # 위아래 10% 뺀 평균 (정수 px 중앙값의 튐 방지)
        v = np.sort(np.asarray(v, float))
        k_ = int(len(v) * 0.1)
        return float(v[k_:len(v) - k_].mean()) if len(v) > 4 else float(np.median(v))

    py_w = tmean(pitches(horz, 1, 0))             # 폭 피치 (y)
    # 깊이 피치: 등을 맞댄 두 칸의 x 간격
    cols = defaultdict(list)
    for c in horz:
        cols[round(c[1] / 8)].append(c)
    dx = []
    for cc in cols.values():
        cc.sort(key=lambda c: c[0])
        dx += [b[0] - a[0] for a, b in zip(cc, cc[1:]) if 0.85 < (b[0] - a[0]) / (a[2] + 6) < 1.2]
    px_d = tmean(dx)
    ax = px_d / STALL_D            # px per m, x
    ay = py_w / STALL_W            # px per m, y
    check = {}
    if len(vert) >= 6:
        px_w = np.median(pitches(vert, 0, 1))
        rows = defaultdict(list)
        for c in vert:
            rows[round(c[0] / 8)].append(c)
        dy = []
        for rr in rows.values():
            rr.sort(key=lambda c: c[1])
            dy += [b[1] - a[1] for a, b in zip(rr, rr[1:]) if 0.85 < (b[1] - a[1]) / (a[3] + 6) < 1.2]
        check = {"vert_width_pitch_x": float(px_w), "vert_depth_pitch_y": float(np.median(dy)) if dy else None,
                 "depth_over_width_same_axis_x": float(px_d / px_w),
                 "depth_over_width_same_axis_y": float(np.median(dy) / py_w) if dy else None}

    # 같은 열에서 1~2칸 빠진 자리: 칸 경계선이 사진에 있을 때만 채운다
    seen = cv2.bitwise_or(dark, cv2.dilate(red, np.ones((7, 7), np.uint8)))   # 빨간 동선에 가린 선도 인정

    def line_ok(x0_, x1_, y_, horizontal=True):
        y_ = int(round(y_))
        if horizontal:
            band = seen[max(0, y_ - 3):y_ + 4, int(x0_) + 4:int(x1_) - 4]
            return band.size and (band.max(0) > 0).mean() > 0.6
        band = seen[int(x0_) + 4:int(x1_) - 4, max(0, y_ - 3):y_ + 4]
        return band.size and (band.max(1) > 0).mean() > 0.6

    added = 0
    for group, along in ((horz, 1), (vert, 0)):
        stacks = defaultdict(list)
        for c in group:
            key = (round(c[1 - along] / 6), round(c[3 - along] / 6))
            stacks[key].append(c)
        for cc in stacks.values():
            cc.sort(key=lambda c: c[along])
            for a_, b_ in zip(cc, cc[1:]):
                pitch = (b_[along] - a_[along])
                one = a_[along + 2] + 6
                k = round(pitch / one)
                if k in (2, 3, 4, 5) and abs(pitch / one - k) < 0.12:
                    ok = True
                    for j in range(1, k + 1):
                        pos = a_[along] - 3 + j * pitch / k
                        if along == 1:
                            ok &= bool(line_ok(a_[0], a_[0] + a_[2], pos, True))
                        else:
                            ok &= bool(line_ok(a_[1], a_[1] + a_[3], pos, False))
                    if ok:
                        for j in range(1, k):
                            pos = int(a_[along] + j * pitch / k)
                            c = list(a_)
                            c[along] = pos
                            cells.append(tuple(c))
                            added += 1

    def X(px):
        return px / ax

    def Y(py):
        return (H - py) / ay

    line_t = 3.0                                     # 선 두께 절반쯤 키워 선 중심까지
    # ---- 경계선으로 칸 복원: 같은 열(스택)에서 칸 간격으로 놓인 경계선 사이를 칸으로 본다.
    #      칸 안의 글자·장애인 기호·피난동선과 무관하게 잡힌다.
    edges = cv2.bitwise_or(dark, cv2.dilate(cv2.bitwise_or(rh0, rv0), np.ones((7, 7), np.uint8)))
    handicap = set()

    def runs(prof, thr):
        idx = np.where(prof > thr)[0]
        if not len(idx):
            return []
        out_, start = [], idx[0]
        for a_, b_ in zip(idx, idx[1:]):
            if b_ != a_ + 1:
                out_.append((start + a_) / 2)
                start = b_
        out_.append((start + idx[-1]) / 2)
        return out_

    def rebuild(group, along):
        """along=1: 칸이 y로 늘어섬(가로로 긴 칸). along=0: x로 늘어섬."""
        nonlocal cells
        if not group:
            return 0
        one = float(np.median([c[along + 2] for c in group])) + 6
        stacks = {}
        for c in group:
            key = (round(c[1 - along] / 8), round(c[3 - along] / 8))
            stacks.setdefault(key, c)
        new = 0
        for c in stacks.values():
            p0, plen = c[1 - along], c[3 - along]               # 스택의 가로 범위 (칸 깊이 방향)
            if along == 1:
                band = edges[:, p0 + 4:p0 + plen - 4]
                prof = (band > 0).mean(1)
            else:
                band = edges[p0 + 4:p0 + plen - 4, :]
                prof = (band > 0).mean(0)
            ls = runs(prof, 0.6)
            for a_, b_ in zip(ls, ls[1:]):
                r = (b_ - a_) / one
                wide = 1.3 < r < 1.65
                k = round(r)
                multi = k in (2, 3) and abs(r - k) < 0.15
                if not (0.85 < r < 1.15 or wide or multi):
                    continue
                subs = [(a_, b_)]
                if multi:
                    # 가운데 경계선이 빨간 글자 등에 가려진 경우: 토막이라도 보이거나 빨강에 덮여 있어야 나눈다
                    step = (b_ - a_) / k
                    ok = True
                    for j in range(1, k):
                        pos = int(round(a_ + j * step))
                        if along == 1:
                            e_ = (edges[pos - 3:pos + 4, p0 + 4:p0 + plen - 4] > 0).any(0).mean()
                            r_ = (red[pos - 3:pos + 4, p0 + 4:p0 + plen - 4] > 0).any(0).mean()
                        else:
                            e_ = (edges[p0 + 4:p0 + plen - 4, pos - 3:pos + 4] > 0).any(1).mean()
                            r_ = (red[p0 + 4:p0 + plen - 4, pos - 3:pos + 4] > 0).any(1).mean()
                        if not (e_ > 0.25 or (e_ + r_) > 0.5):
                            ok = False
                    if not ok:
                        continue
                    subs = [(a_ + j * step, a_ + (j + 1) * step) for j in range(k)]
                    wide = False
                for sa, sb in subs:
                    q0, q1 = int(sa + 3), int(sb - 3)
                    # 양옆 경계선이 있어야 칸 (빨간 동선이 덮은 경계도 인정)
                    if along == 1:
                        side = [(edges[q0:q1, max(0, p0 - 7):p0 + 1] > 0).any(1).mean(),
                                (edges[q0:q1, p0 + plen - 1:p0 + plen + 7] > 0).any(1).mean()]
                        cand = (p0, q0, plen, q1 - q0)
                    else:
                        side = [(edges[max(0, p0 - 7):p0 + 1, q0:q1] > 0).any(0).mean(),
                                (edges[p0 + plen - 1:p0 + plen + 7, q0:q1] > 0).any(0).mean()]
                        cand = (q0, p0, q1 - q0, plen)
                    if min(side) < 0.6:
                        continue
                    inner = dark[cand[1] + 3:cand[1] + cand[3] - 3, cand[0] + 3:cand[0] + cand[2] - 3]
                    if inner.size == 0 or (inner > 0).mean() > 0.35:      # 램프·채움 영역 제외
                        continue
                    if any(overlaps(cand, e) for e in cells):
                        continue
                    if wide and not has_symbol(cand):          # 기호 없는 넓은 칸 = 가려진 경계를 건너뛴 것
                        continue
                    cells.append(cand)
                    if wide:
                        handicap.add(cand)
                    new += 1
        return new

    hsv_ = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    hue_b = (hsv_[..., 0] > 85) & (hsv_[..., 0] < 135)
    pale = (hue_b & (hsv_[..., 1] > 25)).astype(np.uint8)
    vivid = (hue_b & (hsv_[..., 1] > 70)).astype(np.uint8)

    def has_symbol(c):
        """휠체어 기호: 연한 하늘색 픽셀이 충분하고 진한 파랑(계단실·사진 색번짐)은 적다."""
        x, y, w, h = c
        sl = (slice(y + 3, y + h - 3), slice(x + 3, x + w - 3))
        return pale[sl].sum() >= 150 and vivid[sl].sum() < 30

    rebuilt = rebuild([c for c in cells if c[2] > c[3]], 1) + rebuild([c for c in cells if c[3] > c[2]], 0)

    # 등을 맞댄 짝 칸: 한쪽만 잡혔고 다른 쪽 경계선이 빨간 글자에 가려진 경우
    def evid(x0_, x1_, y_, horizontal):
        y_ = int(round(y_))
        if horizontal:
            e_ = (edges[y_ - 3:y_ + 4, int(x0_) + 4:int(x1_) - 4] > 0).any(0).mean()
            r_ = (red[y_ - 3:y_ + 4, int(x0_) + 4:int(x1_) - 4] > 0).any(0).mean()
        else:
            e_ = (edges[int(x0_) + 4:int(x1_) - 4, y_ - 3:y_ + 4] > 0).any(1).mean()
            r_ = (red[int(x0_) + 4:int(x1_) - 4, y_ - 3:y_ + 4] > 0).any(1).mean()
        return e_, e_ + r_

    mirrored = 0
    for c in list(cells):
        x, y, w, h = c
        horizontal = w > h                         # 깊이가 x: 짝은 x 방향 옆
        for sgn in (-1, 1):
            if horizontal:
                cand = (x + sgn * (w + 6), y, w, h)
            else:
                cand = (x, y + sgn * (h + 6), w, h)
            # 같은 열의 기존 칸 위치·폭에 맞춘다
            if horizontal:
                same = [e for e in cells if abs(e[0] - cand[0]) < 12 and abs(e[2] - cand[2]) < 10 and e[2] > e[3]]
                if same:
                    cand = (int(np.median([e[0] for e in same])), y, int(np.median([e[2] for e in same])), h)
            else:
                same = [e for e in cells if abs(e[1] - cand[1]) < 12 and abs(e[3] - cand[3]) < 10 and e[3] > e[2]]
                if same:
                    cand = (x, int(np.median([e[1] for e in same])), w, int(np.median([e[3] for e in same])))
            cx, cy, cw, ch = cand
            if cx < 2 or cy < 2 or cx + cw > W - 2 or cy + ch > H - 2:
                continue
            if any(overlaps(cand, e) for e in cells):
                continue
            if horizontal:
                top, bot = evid(cx, cx + cw, cy - 3, True), evid(cx, cx + cw, cy + ch + 3, True)
                outer = evid(cy, cy + ch, cx - 3 if sgn < 0 else cx + cw + 3, False)
            else:
                top, bot = evid(cy, cy + ch, cx - 3, False), evid(cy, cy + ch, cx + cw + 3, False)
                outer = evid(cx, cx + cw, cy - 3 if sgn < 0 else cy + ch + 3, True)
            # 위·아래 중 하나는 실제 선이 보여야 하고, 다른 하나는 선이거나 빨강에 가려져 있어야
            if max(top[0], bot[0]) < 0.6 or min(top[1], bot[1]) < 0.6 or outer[1] < 0.6:
                continue
            inner = dark[cy + 3:cy + ch - 3, cx + 3:cx + cw - 3]
            if inner.size == 0 or (inner > 0).mean() > 0.35:
                continue
            cells.append(cand)
            mirrored += 1
            if DEBUG:
                print("  mirror", cand, "from", c)
    def is_x_box(c):
        """X 표시(샤프트·E/V)는 대각선이 둘. 주차칸은 하나."""
        x, y, w, h = c
        t = np.linspace(0.15, 0.85, 40)
        d1 = [dark[int(y + h * u), int(x + w * u)] > 0 for u in t]
        d2 = [dark[int(y + h * u), int(x + w * (1 - u))] > 0 for u in t]
        return np.mean(d1) > 0.5 and np.mean(d2) > 0.5

    def crossed(c):
        """칸 안을 가로지르는 선이 있으면 칸이 아니라 여러 상자가 묶인 것."""
        x, y, w, h = c
        inner = dark[y + 5:y + h - 5, x + 5:x + w - 5] > 0
        if inner.size == 0:
            return False
        return (inner.mean(1) > 0.7).any() or (inner.mean(0) > 0.7).any()

    keep_cells = []
    for c in cells:
        if is_x_box(c) or crossed(c):
            if DEBUG:
                print("  drop", c, "x" if is_x_box(c) else "crossed")
            continue                                     # 넓은 칸: 기호 있으면 장애인 칸, 없으면 칸 아님
        ref = c[3] if c[2] > c[3] else c[2]
        if ref + 6 > 1.3 * (py_w if c[2] > c[3] else px_d * STALL_W / STALL_D):
            if not has_symbol(c):
                continue
            handicap.add(c)
        keep_cells.append(c)
    cells = keep_cells

    stalls, stalls_h = [], []
    for c in cells:
        x, y, w, h = c
        r_ = [X(x - line_t), Y(y + h + line_t), X(x + w + line_t), Y(y - line_t)]
        (stalls_h if c in handicap else stalls).append(r_)

    # ---- 램프 (검게 칠하거나 촘촘히 빗금친 영역)
    gray_ = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    bg = cv2.GaussianBlur(cv2.morphologyEx(gray_, cv2.MORPH_CLOSE, np.ones((181, 181), np.uint8)), (0, 0), 25)
    solid = ((gray_.astype(np.float32) < bg * 0.5) &
             (cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[..., 1] < 90)).astype(np.uint8) * 255   # 주변보다 확실히 어두운 곳
    solid = cv2.morphologyEx(solid, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    solid = cv2.morphologyEx(solid, cv2.MORPH_OPEN, np.ones((11, 11), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(solid, 8)
    keep = np.zeros_like(solid)
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if a > 1500 and min(w, h) > 20:
            keep[lab == i] = 255
    keep = cv2.morphologyEx(keep, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
    keep = cv2.morphologyEx(keep, cv2.MORPH_CLOSE, np.ones((5, 71), np.uint8))   # 빗금 사이 세로 틈
    # 덜 어둡게 찍힌 부분: 찾은 램프 상자 안에서만 기준을 완화해 붙인다
    loose = ((gray_.astype(np.float32) < bg * 0.7) &
             (cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[..., 1] < 90)).astype(np.uint8) * 255
    loose = cv2.morphologyEx(loose, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    loose = cv2.morphologyEx(loose, cv2.MORPH_OPEN, np.ones((11, 11), np.uint8))
    n_, lab_, st_, _ = cv2.connectedComponentsWithStats(keep, 8)
    for i in range(1, n_):
        x, y, w, h, a_ = st_[i]
        if a_ > 3000 and w > 2.5 * h:
            box_ = np.zeros_like(keep)
            box_[max(0, y - 6):y + h + 6, max(0, x - 6):x + w + 6] = 255
            keep = cv2.bitwise_or(keep, cv2.bitwise_and(loose, box_))
    keep = cv2.morphologyEx(keep, cv2.MORPH_OPEN, np.ones((17, 17), np.uint8))   # 붙은 벽선 떼기
    cnts, _ = cv2.findContours(keep, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    ramps, ramp_mask = [], np.zeros_like(solid)
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if cv2.contourArea(c) > 3000 and w > 2.5 * h:
            hull = cv2.convexHull(c)
            gap = np.zeros_like(keep)
            cv2.drawContours(gap, [hull], -1, 255, -1)
            cv2.drawContours(gap, [c], -1, 0, -1)
            gdark = (gray_[gap > 0] < bg[gap > 0] * 0.6).mean() if (gap > 0).any() else 1.0
            if cv2.contourArea(hull) - cv2.contourArea(c) < 0.12 * cv2.contourArea(c) or gdark > 0.6:
                c = hull                                   # 홈이 작거나 실제로 검게 칠해져 있으면 메운다
            poly = cv2.approxPolyDP(c, 5, True).reshape(-1, 2)
            ramps.append([[px / ax, (H - py) / ay] for px, py in poly])
            cv2.drawContours(ramp_mask, [c], -1, 255, -1)
    ramp_mask = cv2.dilate(ramp_mask, np.ones((9, 9), np.uint8))

    # ---- 선 (수평·수직), 주차칸 테두리와 겹치는 것은 빼고 나머지만 벽·실 선으로
    hs = segments(hl, True)
    vs = segments(vl, False)
    yc = cluster([s[2] for s in hs], 3)
    xc = cluster([s[2] for s in vs], 3)
    hs = merge([(a0, a1, snap(at, yc), t) for a0, a1, at, t in hs])
    vs = merge([(a0, a1, snap(at, xc), t) for a0, a1, at, t in vs])
    st_mask = np.zeros_like(dark)
    for x, y, w, h in cells:
        cv2.rectangle(st_mask, (x - 4, y - 4), (x + w + 4, y + h + 4), 255, 7)

    def covered(p0, p1):
        n_ = max(2, int(np.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 2))
        xs = np.linspace(p0[0], p1[0], n_).astype(int).clip(0, W - 1)
        ys = np.linspace(p0[1], p1[1], n_).astype(int).clip(0, H - 1)
        return (st_mask[ys, xs] > 0).mean()

    def inramp(p0, p1):
        n_ = max(2, int(np.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 2))
        xs = np.linspace(p0[0], p1[0], n_).astype(int).clip(0, W - 1)
        ys = np.linspace(p0[1], p1[1], n_).astype(int).clip(0, H - 1)
        return (ramp_mask[ys, xs] > 0).mean()

    lines = []
    hs = [h_ for h_ in hs if (h_[1] - h_[0]) / ax > 0.5]
    vs = [v_ for v_ in vs if (v_[1] - v_[0]) / ay > 0.5]
    for a0, a1, at in hs:
        if covered((a0, at), (a1, at)) < 0.7 and inramp((a0, at), (a1, at)) < 0.5:
            lines.append([X(a0), Y(at), X(a1), Y(at)])
    for a0, a1, at in vs:
        if covered((at, a0), (at, a1)) < 0.7 and inramp((at, a0), (at, a1)) < 0.5:
            lines.append([X(at), Y(a0), X(at), Y(a1)])

    # ---- 외곽 (가장 바깥의 긴 선)
    rows = np.where((hl > 0).mean(1) > 0.25)[0]       # 선이 폭의 25% 넘게 걸친 행·열
    colz = np.where((vl > 0).mean(0) > 0.25)[0]
    ox0, ox1 = float(colz.min()), float(colz.max())
    oy0, oy1 = float(rows.min()), float(rows.max())
    outline = [X(ox0), Y(oy1), X(ox1), Y(oy0)]

    # ---- 기둥 (닫힌 작은 사각형의 안쪽)
    n, _, st, _ = cv2.connectedComponentsWithStats(255 - dark, 4)
    colsd = []
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if 4 <= w <= 18 and 4 <= h <= 22 and a / (w * h) > 0.6 and max(w, h) / min(w, h) < 3.2:
            if ox0 + 15 < x < ox1 - 15 and oy0 + 15 < y < oy1 - 15:
                colsd.append((x + w / 2, y + h / 2, w + 4, h + 4))
    # 격자 보충: 잡힌 기둥의 x·y 위치를 묶어 교점마다 작은 사각형이 그려져 있는지 본다
    if colsd:
        bw = float(np.median([c[2] for c in colsd])); bh = float(np.median([c[3] for c in colsd]))
        gx = cluster([c[0] for c in colsd], 6)
        gy = cluster([c[1] for c in colsd], 6)
        have = {(snap(c[0], gx), snap(c[1], gy)) for c in colsd}
        raw = 255 - ((gray_ := cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)) > 150).astype(np.uint8) * 255
        for x_ in gx:
            for y_ in gy:
                if (x_, y_) in have:
                    continue
                x0b, x1b = int(x_ - bw / 2), int(x_ + bw / 2)
                y0b, y1b = int(y_ - bh / 2), int(y_ + bh / 2)
                if x0b < 2 or y0b < 2 or x1b >= W - 2 or y1b >= H - 2:
                    continue
                win = raw[y0b - 1:y1b + 2, x0b - 1:x1b + 2] > 0
                inner = win[3:-3, 3:-3]
                ring = np.concatenate([win[:3].ravel(), win[-3:].ravel(), win[:, :3].ravel(), win[:, -3:].ravel()])
                if inner.size and inner.mean() < 0.2 and ring.mean() > 0.5:
                    colsd.append((x_, y_, bw, bh))
    if cells:
        fx0 = min(c[0] for c in cells) - 30; fx1 = max(c[0] + c[2] for c in cells) + 30
        fy0 = min(c[1] for c in cells) - 30; fy1 = max(c[1] + c[3] for c in cells) + 30
        colsd = [c for c in colsd if fx0 < c[0] < fx1 and fy0 < c[1] < fy1]
    from labels import ref2px
    opx = (ox0, oy0, ox1, oy1)
    text_px = [ref2px(name, lx, ly, opx) for lx, ly in TEXT_PX.get(name, [])]
    colsd = [c for c in colsd if all(abs(c[0] - lx) > 45 or abs(c[1] - ly) > 18 for lx, ly in text_px)]
    # 주차칸 끝(위·아래 변 바로 밖)에 붙은 것만 기둥으로 본다
    def at_stall_end(c):
        for x_, y_, w_, h_ in cells:
            if x_ - 25 <= c[0] <= x_ + w_ + 25 and (abs(c[1] - y_) < 22 or abs(c[1] - (y_ + h_)) < 22):
                return True
        return False
    colsd = [c for c in colsd if at_stall_end(c)]
    merged = []
    for c in sorted(colsd):
        if merged and abs(c[0] - merged[-1][0]) < 20 and abs(c[1] - merged[-1][1]) < 12:
            continue
        if any(abs(c[0] - m[0]) < 20 and abs(c[1] - m[1]) < 12 for m in merged):
            continue
        merged.append(c)
    colsd = merged
    columns = [[X(cx), Y(cy), w / ax, h / ay] for cx, cy, w, h in colsd]

    # ---- 계단실 (색칠한 영역)
    core_out = []
    for cname, m in cores.items():
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
        n, _, st, _ = cv2.connectedComponentsWithStats(m, 8)
        for i in range(1, n):
            x, y, w, h, a = st[i]
            if a > 1500 and w > 40 and h > 40:
                core_out.append({"color": cname, "rect": [X(x), Y(y + h), X(x + w), Y(y)]})

    if not core_out:                                   # 색이 지워진 사진: 원본에서 찾은 위치
        from labels import CORES_PX
        for cname, x0r, y0r, x1r, y1r in CORES_PX.get(name, []):
            x0_, y0_ = ref2px(name, x0r, y0r, (ox0, oy0, ox1, oy1))
            x1_, y1_ = ref2px(name, x1r, y1r, (ox0, oy0, ox1, oy1))
            core_out.append({"color": cname, "rect": [X(x0_), Y(y1_), X(x1_), Y(y0_)]})

    # ---- 피난동선 (빨강 굵은 선의 중심선)
    rh, rv = hv_lines(red, 41)
    route = []
    for a0, a1, at, t in segments(rh, True, 40):
        if t > 5:
            route.append([X(a0), Y(at), X(a1), Y(at)])
    for a0, a1, at, t in segments(rv, False, 40):
        if t > 5:
            route.append([X(at), Y(a0), X(at), Y(a1)])

    # 램프 꼭짓점을 외벽 안쪽(0.3 m)으로 눌러 벽선 토막을 정리
    lo_x, lo_y, hi_x, hi_y = outline[0] + 0.3, outline[1] + 0.3, outline[2] - 0.3, outline[3] - 0.3
    clean = []
    for poly in ramps:
        pts = np.array([[min(max(px, lo_x), hi_x), min(max(py, lo_y), hi_y)] for px, py in poly], np.float32)
        pts = cv2.approxPolyDP((pts * 100).reshape(-1, 1, 2).astype(np.int32), 25, True).reshape(-1, 2) / 100.0
        clean.append(pts.round(3).tolist())
    ramps = clean

    data = dict(name=name, image=path, quad=quad, size_px=[W, H], px_per_m=[ax, ay], outline_px=[ox0, oy0, ox1, oy1], lens_sag_px=sags,
                stall_pitch_px={"width_y": float(py_w), "depth_x": float(px_d)}, check=check,
                aisle_note="", outline=outline, stalls=stalls, stalls_handicap=stalls_h, lines=lines, columns=columns,
                ramps=ramps, cores=core_out, route=route)
    json.dump(data, open(out_json, "w"), ensure_ascii=False, indent=1)
    cv2.imwrite(out_json.replace(".json", "_rot.png"), img)
    print(f"{name}: {W}x{H}px, {ax:.2f}/{ay:.2f} px/m (x/y), outline {outline[2] - outline[0]:.1f} x "
          f"{outline[3] - outline[1]:.1f} m, stalls {len(stalls)}+{len(stalls_h)} (rebuilt {rebuilt}, mirrored {mirrored}), lines {len(lines)}, columns {len(columns)}, "
          f"lens sag {dict((k, round(v, 1)) for k, v in sags.items())}, ramps {len(ramps)}, filled {added}, cores {len(core_out)}, route {len(route)}, check {check}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
