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
# 사진 속 글자 상자 위치 (정방향 회전 후 px). 기둥으로 오인하지 않게 뺀다.
TEXT_PX = {"B2": [(745, 140), (877, 822), (1305, 113), (1440, 113)],
           "B1": [(565, 65), (930, 867), (790, 128), (355, 305), (350, 1335)]}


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
    img, quad = rectify(cv2.imread(path))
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
    py_w = np.median(pitches(horz, 1, 0))         # 폭 피치 (y)
    # 깊이 피치: 등을 맞댄 두 칸의 x 간격
    cols = defaultdict(list)
    for c in horz:
        cols[round(c[1] / 8)].append(c)
    dx = []
    for cc in cols.values():
        cc.sort(key=lambda c: c[0])
        dx += [b[0] - a[0] for a, b in zip(cc, cc[1:]) if 0.85 < (b[0] - a[0]) / (a[2] + 6) < 1.2]
    px_d = np.median(dx)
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
    stalls = []
    for x, y, w, h in cells:
        stalls.append([X(x - line_t), Y(y + h + line_t), X(x + w + line_t), Y(y - line_t)])

    # ---- 램프 (검게 칠하거나 촘촘히 빗금친 영역)
    gray_ = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    solid = ((gray_ < 110) & (cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[..., 1] < 90)).astype(np.uint8) * 255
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
    keep = cv2.morphologyEx(keep, cv2.MORPH_OPEN, np.ones((17, 17), np.uint8))   # 붙은 벽선 떼기
    cnts, _ = cv2.findContours(keep, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    ramps, ramp_mask = [], np.zeros_like(solid)
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if cv2.contourArea(c) > 3000 and w > 2.5 * h:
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
    colsd = [c for c in colsd if all(abs(c[0] - lx) > 45 or abs(c[1] - ly) > 18 for lx, ly in TEXT_PX.get(name, []))]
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

    # ---- 피난동선 (빨강 굵은 선의 중심선)
    rh, rv = hv_lines(red, 41)
    route = []
    for a0, a1, at, t in segments(rh, True, 40):
        if t > 5:
            route.append([X(a0), Y(at), X(a1), Y(at)])
    for a0, a1, at, t in segments(rv, False, 40):
        if t > 5:
            route.append([X(at), Y(a0), X(at), Y(a1)])

    data = dict(name=name, image=path, quad=quad, size_px=[W, H], px_per_m=[ax, ay],
                stall_pitch_px={"width_y": float(py_w), "depth_x": float(px_d)}, check=check,
                aisle_note="", outline=outline, stalls=stalls, lines=lines, columns=columns,
                ramps=ramps, cores=core_out, route=route)
    json.dump(data, open(out_json, "w"), ensure_ascii=False, indent=1)
    cv2.imwrite(out_json.replace(".json", "_rot.png"), img)
    print(f"{name}: {W}x{H}px, {ax:.2f}/{ay:.2f} px/m (x/y), outline {outline[2] - outline[0]:.1f} x "
          f"{outline[3] - outline[1]:.1f} m, stalls {len(stalls)}, lines {len(lines)}, columns {len(columns)}, "
          f"ramps {len(ramps)}, filled {added}, cores {len(core_out)}, route {len(route)}, check {check}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
