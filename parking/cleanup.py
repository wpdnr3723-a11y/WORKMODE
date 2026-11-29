# /// script
# requires-python = ">=3.10"
# dependencies = ["opencv-python-headless>=4.8", "numpy", "shapely>=2.0"]
# ///
"""trace.py 결과(out/B?.json)를 도면답게 정리 -> out/B?_clean.json

1. 주차칸: 같은 열(스택)을 2300 x 5000 (장애인 3300 x 5000) 규격으로 맞추고,
   등을 맞댄 두 열은 경계를 공유하게 한다. 칸 수와 순서는 그대로.
2. 기둥: 검출된 기둥으로 격자(x·y)를 만들고, 주차 블록 끝의 격자 교점과
   외벽 위(주 격자선)에 기둥을 채운다.
3. 벽선: 같은 선 위의 토막을 잇고, 짧은 토막을 버리고, 끝점을 가까운 선에 붙인다.
4. 문: 실 영역 벽의 0.8~1.8 m 틈에 여닫이문 기호.
5. 격자: 기둥이 3개 이상 놓인 선을 주 격자로 X1.., Y1.. 번호.

실행: uv run cleanup.py
"""

import json
import statistics as st
from pathlib import Path

from labels import LABELS, SYMBOLS, ref2px

OUT = Path(__file__).parent / "out"
W, D, WH = 2.3, 5.0, 3.3          # 일반 폭, 깊이, 장애인 폭
COL_X, COL_Y = 0.8, 0.6           # 기둥 크기: 안내도의 기둥 상자를 잰 값 (B1 0.81x0.56, B2 0.85x0.60)
PART_T = 0.2                      # 실 칸막이벽 두께 (가정)
WALL_T = 0.40


def cluster(vals, tol):
    vals = sorted(vals)
    if not vals:
        return []
    groups, cur = [], [vals[0]]
    for v in vals[1:]:
        if v - cur[-1] <= tol:
            cur.append(v)
        else:
            groups.append(cur)
            cur = [v]
    groups.append(cur)
    return [(st.median(g), len(g)) for g in groups]


def nearest(v, centers):
    return min(centers, key=lambda c: abs(c - v))


# ---------------------------------------------------------------- 주차칸
def regularize(stalls, handicap):
    """stalls: [(x0, y0, x1, y1, is_h)]. 깊이 방향별로 스택을 묶어 규격화."""
    out, blocks = [], []
    for horizontal in (True, False):
        # horizontal: 깊이가 x (칸이 y로 늘어섬)
        group = []
        for x0, y0, x1, y1, h in stalls:
            dx, dy = x1 - x0, y1 - y0
            if (dx > dy) == horizontal:
                d0, d1, a0, a1 = (x0, x1, y0, y1) if horizontal else (y0, y1, x0, x1)
                group.append([d0, d1, a0, a1, h])
        if not group:
            continue
        # 스택: 깊이 시작점으로 묶기
        keys = cluster([g[0] for g in group], 0.8)
        stacks = {k: [] for k, _ in keys}
        for g in group:
            stacks[nearest(g[0], [k for k, _ in keys])].append(g)
        starts = sorted(stacks)
        # 등을 맞댄 스택: 시작점 차가 약 5 m면 경계를 공유
        fixed = {}
        for s in starts:
            prev = [p for p in fixed if abs(s - (fixed[p] + D)) < 0.8]
            fixed[s] = fixed[prev[0]] + D if prev else round(s, 2)
        for s in starts:
            d0 = fixed[s]
            items = []
            for g in sorted(stacks[s], key=lambda g: g[2]):   # 겹치는 중복 칸은 하나만
                if items and g[2] < items[-1][3] - 0.6:
                    continue
                items.append(g)
            # 연속 구간(run): 칸 사이 틈 < 0.35 m
            runs, cur = [], [items[0]]
            for g in items[1:]:
                if g[2] - cur[-1][3] < 0.35:
                    cur.append(g)
                else:
                    runs.append(cur)
                    cur = [g]
            runs.append(cur)
            for run in runs:
                a = st.median([g[2] - sum(WH if q[4] else W for q in run[:i]) for i, g in enumerate(run)])
                a0 = a
                for g in run:
                    wdt = WH if g[4] else W
                    if horizontal:
                        out.append((d0, a0, d0 + D, a0 + wdt, g[4]))
                    else:
                        out.append((a0, d0, a0 + wdt, d0 + D, g[4]))
                    a0 += wdt
                blocks.append(dict(horizontal=horizontal, d0=d0, d1=d0 + D, a0=a, a1=a0))
    return out, blocks


def merge_blocks(blocks):
    """등을 맞댄 두 스택을 한 블록으로 (기둥 배치용)."""
    merged = []
    for b in blocks:
        for m in merged:
            if m["horizontal"] == b["horizontal"] and (abs(m["d1"] - b["d0"]) < 0.05 or abs(b["d1"] - m["d0"]) < 0.05) \
                    and min(m["a1"], b["a1"]) - max(m["a0"], b["a0"]) > 1.0:
                m["d0"], m["d1"] = min(m["d0"], b["d0"]), max(m["d1"], b["d1"])
                m["a0"], m["a1"] = min(m["a0"], b["a0"]), max(m["a1"], b["a1"])
                m.setdefault("ends", []).extend([b["a0"], b["a1"]])
                break
        else:
            nb = dict(b)
            nb["ends"] = [b["a0"], b["a1"]]
            merged.append(nb)
    return merged


# ---------------------------------------------------------------- 기둥
def columns(detected, blocks, stalls, outline):
    """블록(등 맞댄 두 열) 끝마다 기둥 3개: 양쪽 0.45 m 안쪽과 가운데. 칸 사이 틈에는 가운데에."""
    def in_stall(x, y):
        return any(s[0] + 0.15 < x < s[2] - 0.15 and s[1] + 0.15 < y < s[3] - 0.15 for s in stalls)

    pts = []

    def add(x, y):
        if in_stall(x, y):
            return
        for p in pts:
            if abs(p[0] - x) < 0.8 and abs(p[1] - y) < 0.8:
                return
        pts.append((round(x, 2), round(y, 2)))

    for b in blocks:
        if b["d1"] - b["d0"] < 2 * D - 0.1:               # 한 열짜리(벽 쪽)는 검출된 것만
            continue
        depth_pos = [b["d0"] + 0.45, (b["d0"] + b["d1"]) / 2, b["d1"] - 0.45]
        ends = sorted(b["ends"])
        along_pos = []
        for e in ends:                                      # 블록 바깥 끝은 바깥으로 0.35 m
            if abs(e - b["a0"]) < 0.05:
                along_pos.append(e - 0.35)
            elif abs(e - b["a1"]) < 0.05:
                along_pos.append(e + 0.35)
            else:
                along_pos.append(e)
        merged = []
        for a in sorted(along_pos):
            if merged and a - merged[-1] < 1.2:
                merged[-1] = (merged[-1] + a) / 2           # 칸 사이 틈: 가운데
            else:
                merged.append(a)
        for a in merged:
            for dpos in depth_pos:
                add(*((dpos, a) if b["horizontal"] else (a, dpos)))
    for c in detected:                                      # 검출된 기둥도 (겹치지 않게)
        add(c[0], c[1])
    gx = cluster([p[0] for p in pts], 1.5)
    gy = cluster([p[1] for p in pts], 1.5)
    xs, ys = [g for g, _ in gx], [g for g, _ in gy]
    pts = sorted({(round(nearest(x, xs), 2), round(nearest(y, ys), 2)) for x, y in pts})   # 격자에 맞춤
    pts = set(pts)
    # 주 격자: 기둥 3개 이상 놓인 선
    cnt_x = {x: sum(1 for p in pts if abs(p[0] - x) < 0.05) for x in xs}
    cnt_y = {y: sum(1 for p in pts if abs(p[1] - y) < 0.05) for y in ys}
    major_x = sorted(x for x, n in cnt_x.items() if n >= 3)
    major_y = sorted(y for y, n in cnt_y.items() if n >= 3)
    x0, y0, x1, y1 = outline
    h = WALL_T / 2
    for x in major_x:                                  # 외벽 기둥
        if x0 + 1 < x < x1 - 1:
            pts.add((round(x, 2), round(y0 + h, 2)))
            pts.add((round(x, 2), round(y1 - h, 2)))
    for y in major_y:
        if y0 + 1 < y < y1 - 1:
            pts.add((round(x0 + h, 2), round(y, 2)))
            pts.add((round(x1 - h, 2), round(y, 2)))
    return sorted(pts), major_x, major_y


def probe_columns(name, pts, d):
    """기둥 자리마다 사진에서 속 빈 사각형(기둥 기호)을 찾아 바깥 크기를 잰다. 못 찾으면 None."""
    import cv2
    import numpy as np
    img = cv2.imread(str(OUT / f"{name}_rot.png"), 0)
    if img is None:
        return [None] * len(pts)
    ax, ay = d["px_per_m"]
    H = d["size_px"][1]
    bg = cv2.GaussianBlur(cv2.morphologyEx(img, cv2.MORPH_CLOSE, np.ones((31, 31), np.uint8)), (0, 0), 9)
    dark = (img.astype(np.float32) < bg * 0.72).astype(np.uint8)
    out = []
    for x, y in pts:
        px, py = int(round(x * ax)), int(round(H - y * ay))
        r = 26
        win = dark[max(0, py - r):py + r, max(0, px - r):px + r]
        if win.size == 0:
            out.append(None)
            continue
        n, lab, st_, cen = cv2.connectedComponentsWithStats(1 - win, 4)
        best = None
        for i in range(1, n):
            bx, by, bw, bh, a = st_[i]
            if not (3 <= bw <= 32 and 3 <= bh <= 24 and a / (bw * bh) > 0.6):
                continue
            if bx == 0 or by == 0 or bx + bw >= win.shape[1] or by + bh >= win.shape[0]:
                continue
            ring = win[max(0, by - 3):by + bh + 3, max(0, bx - 3):bx + bw + 3]
            inner = np.zeros_like(ring)
            inner[3:3 + bh, 3:3 + bw] = 1
            if ring[inner == 0].mean() < 0.75:                       # 둘레가 거의 다 검어야 기둥 기호
                continue
            dist = (bx + bw / 2 - r) ** 2 + (by + bh / 2 - r) ** 2
            if best is None or dist < best[0]:
                best = (dist, bx, by, bw, bh)
        if best is None or best[0] > 22 ** 2:
            out.append(None)
            continue
        _, bx, by, bw, bh = best
        t = 3                                                          # 선 굵기 (px)
        cx = (max(0, px - r) + bx + bw / 2) / ax
        cy = (H - (max(0, py - r) + by + bh / 2)) / ay
        out.append((cx, cy, (bw + 2 * t) / ax, (bh + 2 * t) / ay))
    return out


def scan_columns(name, d, stalls):
    """사진 전체에서 기둥 기호(속 빈 작은 사각형)를 찾아 위치·바깥 크기를 그대로 쓴다 (m)."""
    import cv2
    import numpy as np
    img = cv2.imread(str(OUT / f"{name}_rot.png"), 0)
    ax, ay = d["px_per_m"]
    H, W = img.shape
    bg = cv2.GaussianBlur(cv2.morphologyEx(img, cv2.MORPH_CLOSE, np.ones((31, 31), np.uint8)), (0, 0), 9)
    dark = (img.astype(np.float32) < bg * 0.72).astype(np.uint8)
    n, lab, st_, _ = cv2.connectedComponentsWithStats(1 - dark, 4)
    ox0, oy0, ox1, oy1 = d["outline"]
    out = []
    for i in range(1, n):
        bx, by, bw, bh, a = st_[i]
        if not (4 <= bw <= 34 and 3 <= bh <= 22 and a / (bw * bh) > 0.7 and 0.6 <= bw / bh <= 4.5):
            continue
        y0_, y1_, x0_, x1_ = max(0, by - 3), min(H, by + bh + 3), max(0, bx - 3), min(W, bx + bw + 3)
        ring = dark[y0_:y1_, x0_:x1_].copy()
        ring[by - y0_:by - y0_ + bh, bx - x0_:bx - x0_ + bw] = 2
        edge = ring[ring != 2]
        if edge.size == 0 or edge.mean() < 0.8:
            continue
        # 둘레 바깥은 대체로 밝아야 (선이 교차하는 칸 모서리 제외)
        o0, o1, q0, q1 = max(0, by - 7), min(H, by + bh + 7), max(0, bx - 7), min(W, bx + bw + 7)
        outer = dark[o0:o1, q0:q1].copy()
        outer[max(0, by - 3 - o0):by + bh + 3 - o0, max(0, bx - 3 - q0):bx + bw + 3 - q0] = 0
        if outer.mean() > 0.35:
            continue
        cx, cy = (bx + bw / 2) / ax, (H - (by + bh / 2)) / ay
        if not (ox0 + 0.3 < cx < ox1 - 0.3 and oy0 + 0.3 < cy < oy1 - 0.3):
            continue
        if any(s_[0] + 0.1 < cx < s_[2] - 0.1 and s_[1] + 0.1 < cy < s_[3] - 0.1 for s_ in stalls):
            continue
        out.append((cx, cy, (bw + 6) / ax, (bh + 6) / ay))
    return out


def ramp_details(name, d):
    """램프마다 사진에서: 줄눈(밝은 세로줄), 중앙 분리선(밝은 가로줄), 경사 절단선(가장 긴 비스듬한 변)."""
    import cv2
    import numpy as np
    from shapely.geometry import LineString, Polygon
    img = cv2.imread(str(OUT / f"{name}_rot.png"), 0)
    ax, ay = d["px_per_m"]
    H = d["size_px"][1]
    out = []
    for poly in d["ramps"]:
        P_ = Polygon(poly)
        pts = np.array([[x * ax, H - y * ay] for x, y in poly], np.int32)
        mask = np.zeros_like(img)
        cv2.fillPoly(mask, [pts], 255)
        mask = cv2.erode(mask, np.ones((7, 7), np.uint8))
        vals = img[mask > 0]
        thr, _ = cv2.threshold(vals.reshape(-1, 1), 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        bright = (img > thr) & (mask > 0)                  # 램프 안에서 밝은 쪽 (Otsu)
        ys, xs = np.where(mask > 0)
        if len(xs) == 0:
            out.append(dict(grooves=[], dividers=[], cut=None))
            continue
        # 세로 줄눈: 열마다 램프 안 밝은 비율
        cols = []
        for x in range(xs.min(), xs.max() + 1):
            m_ = mask[:, x] > 0
            if m_.sum() > 10:
                cols.append((x, bright[:, x][m_].mean()))
        xs_ = [x for x, f in cols if f > 0.3]
        grooves = []
        for g in np.split(np.array(xs_), np.where(np.diff(xs_) > 2)[0] + 1) if xs_ else []:
            xm = g.mean() / ax
            seg = P_.intersection(LineString([(xm, -1e3), (xm, 1e3)]))
            if not seg.is_empty and seg.length > 0.8:
                c = list(seg.coords) if seg.geom_type == "LineString" else list(max(seg.geoms, key=lambda q: q.length).coords)
                grooves.append([c[0][0], min(c[0][1], c[-1][1]) + 0.15, c[0][0], max(c[0][1], c[-1][1]) - 0.15])
        # 가로 분리선
        rows = []
        for y in range(ys.min(), ys.max() + 1):
            m_ = mask[y, :] > 0
            if m_.sum() > 30:
                rows.append((y, bright[y, :][m_].mean()))
        ys_ = [y for y, f in rows if f > 0.55]
        dividers = []
        for g in np.split(np.array(ys_), np.where(np.diff(ys_) > 2)[0] + 1) if ys_ else []:
            ym = H / ay - g.mean() / ay
            seg = P_.intersection(LineString([(-1e3, ym), (1e3, ym)]))
            if not seg.is_empty and seg.length > 2.0:
                c = list(seg.coords) if seg.geom_type == "LineString" else list(max(seg.geoms, key=lambda q: q.length).coords)
                dividers.append([c[0][0], ym, c[-1][0], ym])
        # 절단선: 가장 긴 비스듬한 변을 양쪽으로 0.8 m 늘림
        cut, best = None, 0
        for (x0, y0), (x1, y1) in zip(poly, poly[1:] + poly[:1]):
            L = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
            if L > 1.0 and abs(x1 - x0) > 0.15 * L and abs(y1 - y0) > 0.15 * L and L > best:
                ux, uy = (x1 - x0) / L, (y1 - y0) / L
                cut, best = [x0 - 0.8 * ux, y0 - 0.8 * uy, x1 + 0.8 * ux, y1 + 0.8 * uy], L
        # 너무 촘촘하면(0.25 m 미만) 줄눈은 대표 간격으로 솎는다
        grooves.sort(key=lambda g: g[0])
        thin = []
        for g in grooves:
            if not thin or g[0] - thin[-1][0] >= 0.25:
                thin.append(g)
        out.append(dict(grooves=thin, dividers=dividers, cut=cut))
    return out


def column_sizes(pts, detected, line_px_m, probed=None):
    """기둥마다 크기: 사진에서 잡힌 기둥(1 m 안)의 바깥 크기, 없으면 같은 행의 중앙값. 0.05 m 단위."""
    det = [(c[0], c[1], c[2] + 2 * line_px_m[0], c[3] + 2 * line_px_m[1]) for c in detected]
    out = []
    for i, (x, y) in enumerate(pts):
        pr = probed[i] if probed else None
        if pr:
            out.append([x, y, round(pr[2] / 0.05) * 0.05, round(pr[3] / 0.05) * 0.05, True])
            continue
        near = [c for c in det if abs(c[0] - x) < 1.0 and abs(c[1] - y) < 1.0]
        if near:
            c = min(near, key=lambda c: (c[0] - x) ** 2 + (c[1] - y) ** 2)
            w, h = c[2], c[3]
        else:
            row = [c for c in det if abs(c[1] - y) < 1.0] or det
            w, h = st.median([c[2] for c in row]), st.median([c[3] for c in row])
        out.append([x, y, round(w / 0.05) * 0.05, round(h / 0.05) * 0.05, bool(near)])
    return out


# ---------------------------------------------------------------- 벽선·문
def clean_lines(lines, stalls, ramps_bbox, rooms, label_pts):
    hz, vt = [], []
    for x0, y0, x1, y1 in lines:
        if abs(y1 - y0) < 0.05:
            hz.append([min(x0, x1), max(x0, x1), (y0 + y1) / 2])
        elif abs(x1 - x0) < 0.05:
            vt.append([min(y0, y1), max(y0, y1), (x0 + x1) / 2])

    def merge(segs):
        segs.sort(key=lambda s: (round(s[2] / 0.15), s[0]))
        out = []
        for s in segs:
            if out and abs(out[-1][2] - s[2]) < 0.15 and s[0] - out[-1][1] < 0.3:
                out[-1][1] = max(out[-1][1], s[1])
                out[-1][2] = (out[-1][2] + s[2]) / 2
            else:
                out.append(list(s))
        return [s for s in out if s[1] - s[0] >= 0.6]

    hz, vt = merge(hz), merge(vt)

    def snap(segs, others):                            # 끝점을 가까운 수직선에 붙인다
        for s in segs:
            for i in (0, 1):
                best = None
                for o in others:
                    if o[0] - 0.35 <= s[2] <= o[1] + 0.35 and abs(o[2] - s[i]) < 0.35:
                        if best is None or abs(o[2] - s[i]) < abs(best - s[i]):
                            best = o[2]
                if best is not None:
                    s[i] = best
    snap(hz, vt)
    snap(vt, hz)

    def in_parking(x, y):
        return any(s[0] - 0.5 < x < s[2] + 0.5 and s[1] - 0.5 < y < s[3] + 0.5 for s in stalls) or \
            any(b[0] < x < b[2] and b[1] < y < b[3] for b in ramps_bbox)

    doors = []
    for segs, horizontal in ((hz, True), (vt, False)):
        segs.sort(key=lambda s: (round(s[2] / 0.15), s[0]))
        for a, b in zip(segs, segs[1:]):
            if abs(a[2] - b[2]) < 0.15 and 0.8 <= b[0] - a[1] <= 1.8 and a[1] - a[0] >= 1.0 and b[1] - b[0] >= 1.0:
                mid = (a[1] + b[0]) / 2
                x, y = (mid, a[2]) if horizontal else (a[2], mid)
                near = [(rx, ry) for rx, ry in rooms if abs(x - rx) < 7 and abs(y - ry) < 7]
                if near and not in_parking(x, y):
                    rx, ry = min(near, key=lambda r: (r[0] - x) ** 2 + (r[1] - y) ** 2)
                    side = (ry - y) if horizontal else (rx - x)          # 실 쪽으로 열림
                    doors.append(dict(horizontal=horizontal, a0=a[1], a1=b[0], at=a[2], swing=1 if side >= 0 else -1))
    lines_out = [[s[0], s[2], s[1], s[2]] for s in hz] + [[s[2], s[0], s[2], s[1]] for s in vt]
    # 주차 구역 밖, 1 m 이상, 실명 글자 상자가 아닌 선 -> 두께 있는 벽
    walls, thin = [], []
    for l in lines_out:
        mx, my = (l[0] + l[2]) / 2, (l[1] + l[3]) / 2
        length = abs(l[2] - l[0]) + abs(l[3] - l[1])
        label_box = length < 3.0 and any(abs(mx - rx) < 1.6 and abs(my - ry) < 1.0 for rx, ry in label_pts)
        if length >= 1.0 and not in_parking(mx, my) and not label_box:
            walls.append(l)
        else:
            thin.append(l)
    return thin, walls, doors


def main():
    for name in ("B1", "B2"):
        d = json.load(open(OUT / f"{name}.json"))
        raw = [(*s, False) for s in d["stalls"]] + [(*s, True) for s in d.get("stalls_handicap", [])]
        stalls, blocks = regularize(raw, None)
        blocks = merge_blocks(blocks)
        plain = [s[:4] for s in stalls if not s[4]]
        hand = [s[:4] for s in stalls if s[4]]
        ax0_, ay0_ = d["px_per_m"]
        # 지하1층 사진은 위쪽이 안내판 테두리에 잘려 있다: 같은 건물의 지하2층과 기둥 행을 맞춰 위 외벽을 올린다
        if name == "B1" and (OUT / "B2.json").exists():
            d2 = json.load(open(OUT / "B2.json"))
            r1 = sorted({round(c[1] - d["outline"][1], 1) for c in d["columns"]})
            r2 = sorted({round(c[1] - d2["outline"][1], 1) for c in d2["columns"]})
            diffs = [min(r2, key=lambda b: abs(b - a)) - a for a in r1 if min(abs(b - a) for b in r2) < 0.6]
            off = st.median(diffs)
            h2 = d2["outline"][3] - d2["outline"][1]
            new_top = d["outline"][1] - off + h2
            if new_top > d["outline"][3] + 0.2:
                old_top = d["outline"][3]
                d["outline"][3] = new_top
                for c in d["cores"]:                      # 위 테두리에 닿아 잘린 계단실을 새 외벽까지 늘린다
                    if c["rect"][3] > old_top - 0.3:
                        c["rect"][3] = new_top - 0.2
                d["top_extended"] = [old_top, new_top]
                print(f"  B1 top wall raised {new_top - old_top:.2f} m (column rows match B2 within {off:+.2f} m)")
        scanned = scan_columns(name, d, plain + hand)
        lp = [(lx, ly) for t_, lx, ly in [(t, *((lambda p_: (p_[0] / d["px_per_m"][0], (d["size_px"][1] - p_[1]) / d["px_per_m"][1]))(
            ref2px(name, px, py, d["outline_px"]) if d.get("outline_px") else (px, py)))) for t, px, py in LABELS[name]]]
        scanned = [c for c in scanned if all(abs(c[0] - lx) > 2.0 or abs(c[1] - ly) > 0.8 for lx, ly in lp)]
        core_rects = [c_["rect"] for c_ in d["cores"]]
        sym_rects = []
        for kind, (zx0, zy0, zx1, zy1), _ in SYMBOLS.get(name, {}).get("zones", []):
            p0 = ref2px(name, zx0, zy0, d["outline_px"]) if d.get("outline_px") else (zx0, zy0)
            p1 = ref2px(name, zx1, zy1, d["outline_px"]) if d.get("outline_px") else (zx1, zy1)
            ax_, ay_ = d["px_per_m"]
            Hh = d["size_px"][1]
            sym_rects.append((p0[0] / ax_, (Hh - p1[1]) / ay_, p1[0] / ax_, (Hh - p0[1]) / ay_))
        scanned = [c for c in scanned if not any(r[0] - 0.3 < c[0] < r[2] + 0.3 and r[1] - 0.3 < c[1] < r[3] + 0.3
                                                  for r in core_rects + sym_rects)]
        # 기둥끼리 0.8 m 안에 붙어 있으면 기둥이 아니라 문·기호 조각
        scanned = [c for c in scanned if all(o is c or abs(o[0] - c[0]) > 0.8 or abs(o[1] - c[1]) > 0.8 for o in scanned)]
        # 기둥은 줄을 맞춰 선다: 같은 행이나 열에 다른 기둥이 2개 이상
        scanned = [c for c in scanned
                   if sum(abs(o[1] - c[1]) < 0.4 for o in scanned) >= 3 or sum(abs(o[0] - c[0]) < 0.4 for o in scanned) >= 3]
        cols, gx, gy = columns([c[:2] for c in scanned] or [c[:2] for c in d["columns"]], blocks, plain + hand, d["outline"])
        colsz = column_sizes(cols, d["columns"], (1.0 / ax0_, 1.0 / ay0_), probe_columns(name, cols, d))
        # 사진에서 찾은 기둥은 위치·크기를 그대로 (격자 맞춤 대신)
        exact = []
        for c in scanned:
            if all(abs(c[0] - e[0]) > 0.5 or abs(c[1] - e[1]) > 0.5 for e in exact):
                exact.append([c[0], c[1], round(c[2] / 0.05) * 0.05, round(c[3] / 0.05) * 0.05, True])
        colsz = exact + [c for c in colsz if all(abs(c[0] - e[0]) > 1.0 or abs(c[1] - e[1]) > 1.0 for e in exact)]
        ox0, oy0, ox1, oy1 = d["outline"]
        on_wall = lambda c: min(c[0] - ox0, ox1 - c[0], c[1] - oy0, oy1 - c[1]) < 1.0   # noqa: E731
        dropped = [c for c in colsz if not c[4] and not on_wall(c)]
        colsz = [c for c in colsz if c[4] or on_wall(c)]       # 안쪽 기둥은 사진에 기호가 있는 것만
        print(f"  columns: {sum(c[4] for c in colsz)} measured on photo, {sum(not c[4] for c in colsz)} on outer wall "
              f"(size from row), {len(dropped)} unconfirmed interior dropped")
        ramps_bbox = [(min(p[0] for p in r), min(p[1] for p in r), max(p[0] for p in r), max(p[1] for p in r))
                      for r in d["ramps"]]
        ax, ay = d["px_per_m"]
        H = d["size_px"][1]
        opx = d.get("outline_px")

        def RX(px, py):                                  # 기준 사진 px -> 이 사진 px -> m
            if opx:
                px, py = ref2px(name, px, py, opx)
            return px / ax, (H - py) / ay
        rooms = [RX(px, py) for t, px, py in LABELS[name] if t != "주차장"]
        rooms += [((c["rect"][0] + c["rect"][2]) / 2, (c["rect"][1] + c["rect"][3]) / 2) for c in d["cores"]]
        label_pts = [RX(px, py) for t, px, py in LABELS[name]]
        lines, walls, doors = clean_lines(d["lines"], plain + hand, ramps_bbox, rooms, label_pts)
        # 기호 영역: 안의 추적선·벽 지우고 기호로
        sym = SYMBOLS.get(name, {})
        zones = []
        for kind, (zx0, zy0, zx1, zy1), door in sym.get("zones", []):
            (ax0, ay0), (ax1, ay1) = RX(zx0, zy1), RX(zx1, zy0)
            zones.append(dict(kind=kind, rect=[ax0, ay0, ax1, ay1], door=door))

        def inside(l):
            mx, my = (l[0] + l[2]) / 2, (l[1] + l[3]) / 2
            return any(z["rect"][0] + 0.15 < mx < z["rect"][2] - 0.15 and z["rect"][1] + 0.15 < my < z["rect"][3] - 0.15
                       for z in zones)
        walls = [l for l in walls if not inside(l)]
        lines = [l for l in lines if not inside(l)]
        for zx0, zy0, zx1, zy1 in sym.get("walls", []):
            walls.append([*RX(zx0, zy0), *RX(zx1, zy1)])
        for z in zones:                                  # 기호 영역 테두리는 벽으로 (화장실·실은 walls로 따로)
            if z["kind"] in ("toilet", "room"):
                continue
            rx0, ry0, rx1, ry1 = z["rect"]
            walls += [[rx0, ry0, rx1, ry0], [rx1, ry0, rx1, ry1], [rx1, ry1, rx0, ry1], [rx0, ry1, rx0, ry0]]
        # 문: 원본을 읽은 목록(labels.DOORS)으로 바꾼다. 벽의 문 자리는 cad.py에서 뚫는다
        from labels import DOORS, BOOTHS, ROOMS_EXTRA, PADS, EXTRA_SHAFTS
        doors = []
        for kind_, wall_, a0_, a1_, at_, sw_, hg_ in DOORS.get(name, []):
            if wall_ == "h":
                (p0x, p0y), (p1x, _) = RX(a0_, at_), RX(a1_, at_)
                doors.append(dict(kind=kind_, horizontal=True, a0=min(p0x, p1x), a1=max(p0x, p1x), at=p0y, swing=-sw_, hinge=hg_))
            else:
                (p0x, p0y), (_, p1y) = RX(at_, a0_), RX(at_, a1_)
                doors.append(dict(kind=kind_, horizontal=False, a0=min(p0y, p1y), a1=max(p0y, p1y), at=p0x, swing=sw_,
                                  hinge="hi" if hg_ == "lo" else "lo"))   # 사진 y는 아래로, 도면 y는 위로

        def mrect(r):
            (x0_, y1_), (x1_, y0_) = RX(r[0], r[1]), RX(r[2], r[3])
            return [x0_, y0_, x1_, y1_]
        booths = []
        for b_ in BOOTHS.get(name, []):
            booths.append(dict(island=mrect(b_["island"]), booth=mrect(b_["booth"]),
                               posts=[[RX(px_, py0)[0], RX(px_, py1)[1], RX(px_, py0)[1]] for px_, py0, py1 in b_["posts"]],
                               machines=[list(RX(mx, my)) for mx, my in b_["machines"]]))
        # 요금정산소 영역 안의 추적선은 지운다 (기호로 다시 그림)
        def in_booth(l):
            mx, my = (l[0] + l[2]) / 2, (l[1] + l[3]) / 2
            for b_ in booths:
                x0_, y0_, x1_, y1_ = b_["island"]
                ys_ = [p_[1] for p_ in b_["posts"]] + [p_[2] for p_ in b_["posts"]]
                if x0_ - 0.4 < mx < x1_ + 0.4 and min(ys_ + [y0_]) - 0.3 < my < max(ys_ + [y1_]) + 0.3:
                    return True
            return False
        walls = [l for l in walls if not in_booth(l)]
        lines = [l for l in lines if not in_booth(l)]
        rooms_extra = [dict(text=t_, rect=mrect(r_)) for t_, *r_ in ROOMS_EXTRA.get(name, [])]
        from labels import WALLS_EXTRA
        for wx0, wy0, wx1, wy1 in WALLS_EXTRA.get(name, []):
            walls.append([*RX(wx0, wy0), *RX(wx1, wy1)])
        pads = [mrect(r_) for r_ in PADS.get(name, [])]
        for r_ in EXTRA_SHAFTS.get(name, []):
            zones.append(dict(kind="shaft", rect=mrect(r_), door=""))
        # 지하1층: 위 외벽을 올렸으면 그 아래 붙어 있던 벽·실을 새 외벽까지 늘린다
        if d.get("top_extended"):
            old_top, new_top = d["top_extended"]
            walls = [l for l in walls if not (abs(l[1] - l[3]) < 0.05 and abs(l[1] - old_top) < 0.45)]
            for l in walls:
                if abs(l[0] - l[2]) < 0.05:
                    if max(l[1], l[3]) > old_top - 0.45:
                        if l[1] > l[3]:
                            l[1] = new_top
                        else:
                            l[3] = new_top
            for z in zones:
                if z["rect"][3] > old_top - 0.45:
                    z["rect"][3] = new_top - 0.2
            for r_ in rooms_extra:
                if r_["rect"][3] > old_top - 0.45:
                    r_["rect"][3] = new_top
        fixtures = [dict(kind=k, x=RX(fx, fy)[0], y=RX(fx, fy)[1], face=f) for k, fx, fy, f in sym.get("fixtures", [])]
        notes = [dict(text=t, x=RX(nx, ny)[0], y=RX(nx, ny)[1]) for t, nx, ny in sym.get("notes", [])]
        # 최종 정리: 실 근처가 아닌 1.5 m 미만 벽 조각과 2 m 미만 잔선은 사진 잡음으로 보고 버린다
        def near_room(l, r=6.0):
            mx, my = (l[0] + l[2]) / 2, (l[1] + l[3]) / 2
            return any(abs(mx - rx) < r and abs(my - ry) < r for rx, ry in rooms) or any(
                z["rect"][0] - 1 < mx < z["rect"][2] + 1 and z["rect"][1] - 1 < my < z["rect"][3] + 1 for z in zones)
        L_ = lambda l: ((l[2] - l[0]) ** 2 + (l[3] - l[1]) ** 2) ** 0.5   # noqa: E731
        n0 = len(walls) + len(lines)
        walls = [l for l in walls if L_(l) >= 1.5 or near_room(l)]
        lines = [l for l in lines if L_(l) >= 2.0]
        print(f"  final tidy: dropped {n0 - len(walls) - len(lines)} short fragments")
        ramp_info = ramp_details(name, d)
        print(f"  ramps: " + ", ".join(f"grooves {len(r['grooves'])} dividers {len(r['dividers'])} cut {'yes' if r['cut'] else 'no'}" for r in ramp_info))
        d.update(stalls=plain, stalls_handicap=hand, columns=colsz, lines=lines, walls=walls, wall_t=PART_T, zones=zones, fixtures=fixtures, notes=notes, booths=booths, rooms_extra=rooms_extra, ramp_info=ramp_info, pads=pads,
                 doors=doors, grid_x=[[f"X{i + 1}", x] for i, x in enumerate(gx)],
                 grid_y=[[f"Y{i + 1}", y] for i, y in enumerate(gy)])
        json.dump(d, open(OUT / f"{name}_clean.json", "w"), ensure_ascii=False, indent=1)
        ws = [min(s[2] - s[0], s[3] - s[1]) for s in plain]
        print(f"{name}: stalls {len(plain)}+{len(hand)} (width {min(ws):.2f}~{max(ws):.2f}), "
              f"columns {len(d['columns'])} (was {len(json.load(open(OUT / f'{name}.json'))['columns'])}), "
              f"grid {len(gx)}x{len(gy)}, walls {len(walls)}, thin lines {len(lines)}, doors {len(doors)}")


if __name__ == "__main__":
    main()
