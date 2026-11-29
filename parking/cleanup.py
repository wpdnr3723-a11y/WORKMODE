"""trace.py 결과(out/B?.json)를 도면답게 정리 -> out/B?_clean.json

1. 주차칸: 같은 열(스택)을 2300 x 5000 (장애인 3300 x 5000) 규격으로 맞추고,
   등을 맞댄 두 열은 경계를 공유하게 한다. 칸 수와 순서는 그대로.
2. 기둥: 검출된 기둥으로 격자(x·y)를 만들고, 주차 블록 끝의 격자 교점과
   외벽 위(주 격자선)에 기둥을 채운다.
3. 벽선: 같은 선 위의 토막을 잇고, 짧은 토막을 버리고, 끝점을 가까운 선에 붙인다.
4. 문: 실 영역 벽의 0.8~1.8 m 틈에 여닫이문 기호.
5. 격자: 기둥이 3개 이상 놓인 선을 주 격자로 X1.., Y1.. 번호.

실행: python3 cleanup.py   (표준 라이브러리만 사용)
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
        cols, gx, gy = columns([c[:2] for c in d["columns"]], blocks, plain + hand, d["outline"])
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
        doors = [dr for dr in doors if not any(                              # 화장실 안 자동 문 제외
            z["kind"] == "toilet" and z["rect"][0] < ((dr["a0"] + dr["a1"]) / 2 if dr["horizontal"] else dr["at"]) < z["rect"][2]
            and z["rect"][1] < (dr["at"] if dr["horizontal"] else (dr["a0"] + dr["a1"]) / 2) < z["rect"][3] for z in zones)]
        sym_doors = []
        for (dx0, dx1, dy) in sym.get("doors", []):
            (da0, dat), (da1, _) = RX(dx0, dy), RX(dx1, dy)
            sym_doors.append(dict(horizontal=True, a0=da0, a1=da1, at=dat, swing=1))
        doors += sym_doors
        fixtures = [dict(kind=k, x=RX(fx, fy)[0], y=RX(fx, fy)[1], face=f) for k, fx, fy, f in sym.get("fixtures", [])]
        notes = [dict(text=t, x=RX(nx, ny)[0], y=RX(nx, ny)[1]) for t, nx, ny in sym.get("notes", [])]
        d.update(stalls=plain, stalls_handicap=hand, columns=[[x, y, COL_X, COL_Y] for x, y in cols], lines=lines, walls=walls, wall_t=PART_T, zones=zones, fixtures=fixtures, notes=notes,
                 doors=doors, grid_x=[[f"X{i + 1}", x] for i, x in enumerate(gx)],
                 grid_y=[[f"Y{i + 1}", y] for i, y in enumerate(gy)])
        json.dump(d, open(OUT / f"{name}_clean.json", "w"), ensure_ascii=False, indent=1)
        ws = [min(s[2] - s[0], s[3] - s[1]) for s in plain]
        print(f"{name}: stalls {len(plain)}+{len(hand)} (width {min(ws):.2f}~{max(ws):.2f}), "
              f"columns {len(d['columns'])} (was {len(json.load(open(OUT / f'{name}.json'))['columns'])}), "
              f"grid {len(gx)}x{len(gy)}, walls {len(walls)}, thin lines {len(lines)}, doors {len(doors)}")


if __name__ == "__main__":
    main()
