# /// script
# requires-python = ">=3.10"
# dependencies = ["ezdxf>=1.3", "matplotlib>=3.8", "koreanize-matplotlib>=0.1.1", "setuptools", "opencv-python-headless", "numpy", "shapely>=2.0"]
# ///
"""cleanup.py 결과(out/B?_clean.json) -> 층별 DXF(mm) + 미리보기 PDF + 사진 겹침 검수 이미지.

실행: python3 cleanup.py && uv run cad.py
"""

import json
from pathlib import Path

import cv2
import ezdxf
import koreanize_matplotlib  # noqa: F401
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from ezdxf.enums import TextEntityAlignment  # noqa: E402
from matplotlib.backends.backend_pdf import PdfPages  # noqa: E402
from matplotlib.patches import Polygon as MPoly, Rectangle  # noqa: E402

HERE = Path(__file__).parent
OUT = HERE / "out"
WALL_T = 0.40                                     # 지하 외벽 두께 (가정)

from labels import LABELS  # noqa: E402  실명 (사진 픽셀 좌표)
TITLES = {"B1": "지하1층 주차장 평면도", "B2": "지하2층 주차장 평면도"}
SOURCE = {"B1": "IMG_6306 (원본 IMG_6295)", "B2": "IMG_6305 (원본 IMG_6296)"}

LAYERS = [("A-WALL", 7, 50), ("A-LINE", 7, 25), ("A-PARK", 3, 18), ("A-PARK-H", 5, 18), ("S-COLM", 1, 25), ("A-RAMP", 5, 25),
          ("A-STAIR", 4, 25), ("A-DOOR", 6, 18), ("A-WALL-INT", 7, 35), ("A-BOOTH", 30, 25), ("A-EQPM", 5, 25), ("A-SHAFT", 8, 18), ("A-PLUM", 4, 18), ("A-EVAC", 1, 35), ("A-TEXT", 7, 18), ("A-DIMS", 2, 13),
          ("S-GRID", 8, 13)]


def px2m(d, px, py):
    """labels.py의 기준 사진 px -> 이 사진 px (외곽선 비례) -> m"""
    from labels import ref2px
    if d.get("outline_px"):
        px, py = ref2px(d["name"], px, py, d["outline_px"])
    ax, ay = d["px_per_m"]
    return px / ax, (d["size_px"][1] - py) / ay


def load(name):
    d = json.load(open(OUT / f"{name}_clean.json"))
    d["labels"] = [(t, *px2m(d, x, y)) for t, x, y in LABELS[name]]
    return d


def stair_lines(rect, tread=0.28, landing=1.2):
    """계단실 상자 -> 두 갈래 계단(디딤판·가운데 벽·오름 화살표) 선분."""
    x0, y0, x1, y1 = rect
    out = []
    if x1 - x0 >= y1 - y0:                              # 긴 쪽이 x
        mid = (y0 + y1) / 2
        out.append(((x0, mid), (x1 - landing, mid)))
        x = x0 + tread
        while x < x1 - landing:
            out.append(((x, y0), (x, y1)))
            x += tread
        arrow = [((x0 + 0.3, (y0 + mid) / 2), (x1 - landing + 0.5, (y0 + mid) / 2)),
                 ((x1 - landing + 0.5, (mid + y1) / 2), (x0 + 0.3, (mid + y1) / 2))]
    else:
        mid = (x0 + x1) / 2
        out.append(((mid, y0), (mid, y1 - landing)))
        y = y0 + tread
        while y < y1 - landing:
            out.append(((x0, y), (x1, y)))
            y += tread
        arrow = [(((x0 + mid) / 2, y0 + 0.3), ((x0 + mid) / 2, y1 - landing + 0.5)),
                 (((mid + x1) / 2, y1 - landing + 0.5), ((mid + x1) / 2, y0 + 0.3))]
    return out, arrow


def door_leaves(dr):
    """문짝 목록 [(경첩, 문짝 끝, 반지름, 호 각도)]. single: 한 짝(a0 쪽 경첩), double: 양쪽 경첩 두 짝."""
    import math
    w = dr["a1"] - dr["a0"]
    s_ = dr.get("swing", 1)
    leaves = []
    if dr.get("kind", "single") == "single":
        hinges = [(dr["a1"], w, -1)] if dr.get("hinge") == "hi" else [(dr["a0"], w, 1)]
    else:
        hinges = [(dr["a0"], w / 2, 1), (dr["a1"], w / 2, -1)]
    for a, r, toward in hinges:
        if dr["horizontal"]:
            hinge = (a, dr["at"])
            leaf = (a, dr["at"] + s_ * r)
            closed = 0 if toward > 0 else 180
            opened = 90 if s_ > 0 else 270
        else:
            hinge = (dr["at"], a)
            leaf = (dr["at"] + s_ * r, a)
            closed = 90 if toward > 0 else 270
            opened = 0 if s_ > 0 else 180
        a1, a2 = sorted([closed, opened])
        if a2 - a1 > 180:
            a1, a2 = a2, a1 + 360
        leaves.append((hinge, leaf, r, (a1 % 360, a2 % 360 if a2 % 360 else 360)))
    return leaves


def door_opening(dr, t=0.6):
    from shapely.geometry import box
    if dr["horizontal"]:
        return box(dr["a0"], dr["at"] - t / 2, dr["a1"], dr["at"] + t / 2)
    return box(dr["at"] - t / 2, dr["a0"], dr["at"] + t / 2, dr["a1"])


def booth_prims(b):
    """요금정산소: 둥근 끝 아일랜드, 부스, 차단기 기둥·팔, 정산기."""
    import math
    x0, y0, x1, y1 = b["island"]
    r = (y1 - y0) / 2
    pts = []
    for i in range(13):                                  # 오른쪽 반원
        a = -math.pi / 2 + i * math.pi / 12
        pts.append((x1 - r + r * math.cos(a), (y0 + y1) / 2 + r * math.sin(a)))
    for i in range(13):                                  # 왼쪽 반원
        a = math.pi / 2 + i * math.pi / 12
        pts.append((x0 + r + r * math.cos(a), (y0 + y1) / 2 + r * math.sin(a)))
    polys = [("A-BOOTH", pts, True)]
    bx0, by0, bx1, by1 = b["booth"]
    polys.append(("A-BOOTH", [(bx0, by0), (bx1, by0), (bx1, by1), (bx0, by1)], True))
    polys.append(("A-BOOTH", [(bx0 + 0.1, by0 + 0.1), (bx1 - 0.1, by0 + 0.1), (bx1 - 0.1, by1 - 0.1), (bx0 + 0.1, by1 - 0.1)], True))
    for px, py0, py1 in b["posts"]:                       # 차단기 팔
        polys.append(("A-BOOTH", [(px, py0), (px, py1)], False))
    for mx, my in b["machines"]:                          # 정산기·차단기 몸체
        polys.append(("A-BOOTH", [(mx - 0.22, my - 0.22), (mx + 0.22, my - 0.22), (mx + 0.22, my + 0.22), (mx - 0.22, my + 0.22)], True))
    return polys


def wall_polys(d):
    """칸막이 벽선 -> 두께 있는 벽 (겹침 합침)."""
    from shapely.geometry import LineString
    from shapely.ops import unary_union
    t = d.get("wall_t", 0.2) / 2
    geoms = [LineString([(a, b), (c, e)]).buffer(t, cap_style=2, join_style=2) for a, b, c, e in d.get("walls", [])]
    u = unary_union(geoms) if geoms else None
    if u is None or u.is_empty:
        return []
    for dr in d.get("doors", []):
        u = u.difference(door_opening(dr))
    return [u] if u.geom_type == "Polygon" else list(u.geoms)


FACE = {"W": (-1, 0), "E": (1, 0), "N": (0, 1), "S": (0, -1)}


def symbol_prims(d):
    """엘리베이터·샤프트·위생기구 기호 -> [(layer, [(x, y), ...] 폴리라인, closed)], [(layer, x, y, 글자, 높이)]"""
    import math
    polys, texts = [], []

    def rect(x0, y0, x1, y1):
        return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]

    for z in d.get("zones", []):
        x0, y0, x1, y1 = z["rect"]
        if z["kind"] == "ev":
            t = 0.15
            dy0 = 0.35 if z["door"] == "S" else t
            dy1 = 0.35 if z["door"] == "N" else t
            cx0, cy0, cx1, cy1 = x0 + t, y0 + dy0, x1 - t, y1 - dy1
            polys.append(("A-EQPM", rect(cx0, cy0, cx1, cy1), True))            # 카
            polys.append(("A-EQPM", [(cx0, cy0), (cx1, cy1)], False))
            polys.append(("A-EQPM", [(cx0, cy1), (cx1, cy0)], False))
            mx = (x0 + x1) / 2
            dy = y0 if z["door"] == "S" else y1                                 # 출입문 (2짝 미닫이)
            for sgn in (-1, 1):
                polys.append(("A-EQPM", rect(mx + sgn * 0.45 - (0.45 if sgn > 0 else 0), dy + 0.03,
                                             mx + (0 if sgn < 0 else 0.45) + (sgn < 0) * 0, dy + 0.09), True))
            texts.append(("A-EQPM", mx, (cy0 + cy1) / 2, "E/V", 0.45))
        elif z["kind"] == "room":
            texts.append(("A-SHAFT", (x0 + x1) / 2, (y0 + y1) / 2, z["door"], 0.4))
        elif z["kind"] in ("shaft", "ps"):
            polys.append(("A-SHAFT", [(x0, y0), (x1, y1)], False))
            polys.append(("A-SHAFT", [(x0, y1), (x1, y0)], False))
            texts.append(("A-SHAFT", (x0 + x1) / 2, (y0 + y1) / 2, "PS" if z["kind"] == "ps" else "샤프트", 0.35))
    for f in d.get("fixtures", []):
        fx, fy = FACE[f["face"]]
        px_, py_ = -fy, fx

        def P(u, v, f=f, fx=fx, fy=fy, px_=px_, py_=py_):
            return (f["x"] + u * fx + v * px_, f["y"] + u * fy + v * py_)
        if f["kind"] == "wc":                       # 양변기: 물탱크 + 타원 변기
            polys.append(("A-PLUM", [P(-0.35, -0.25), P(-0.35, 0.25), P(-0.15, 0.25), P(-0.15, -0.25)], True))
            polys.append(("A-PLUM", [P(-0.15 + 0.28 + 0.28 * math.cos(a), 0.19 * math.sin(a))
                                     for a in [i * 2 * math.pi / 28 for i in range(28)]], True))
        elif f["kind"] == "lav":                    # 세면기: 받침 + 타원 볼
            polys.append(("A-PLUM", [P(-0.25, -0.3), P(-0.25, 0.3), P(0.2, 0.3), P(0.2, -0.3)], True))
            polys.append(("A-PLUM", [P(-0.02 + 0.15 * math.cos(a), 0.2 * math.sin(a))
                                     for a in [i * 2 * math.pi / 24 for i in range(24)]], True))
        else:                                       # 소변기: 벽에 붙은 반원
            polys.append(("A-PLUM", [P(-0.3 + 0.3 * math.sin(a), 0.2 * math.cos(a))
                                     for a in [i * math.pi / 14 for i in range(15)]], True))
    for n in d.get("notes", []):
        texts.append(("A-PLUM", n["x"], n["y"], n["text"], 0.3))
    return polys, texts


def total(d):
    return len(d["stalls"]) + len(d.get("stalls_handicap", []))


def M(v):
    return v * 1000.0


def write_dxf(d, path):
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4                    # mm
    doc.styles.add("KOR", font="malgun.ttf")
    for name, color, lw in LAYERS:
        doc.layers.add(name, color=color, lineweight=lw)
    doc.layers.get("A-EVAC").dxf.linetype = "DASHED"
    msp = doc.modelspace()
    x0, y0, x1, y1 = d["outline"]
    msp.add_lwpolyline([(M(x0), M(y0)), (M(x1), M(y0)), (M(x1), M(y1)), (M(x0), M(y1))], close=True,
                       dxfattribs={"layer": "A-WALL"})
    t = WALL_T
    msp.add_lwpolyline([(M(x0 + t), M(y0 + t)), (M(x1 - t), M(y0 + t)), (M(x1 - t), M(y1 - t)), (M(x0 + t), M(y1 - t))],
                       close=True, dxfattribs={"layer": "A-WALL"})
    for ax_, ay_, bx, by in d["lines"]:
        msp.add_line((M(ax_), M(ay_)), (M(bx), M(by)), dxfattribs={"layer": "A-LINE"})
    for sx0, sy0, sx1, sy1 in d["stalls"]:
        msp.add_lwpolyline([(M(sx0), M(sy0)), (M(sx1), M(sy0)), (M(sx1), M(sy1)), (M(sx0), M(sy1))], close=True,
                           dxfattribs={"layer": "A-PARK"})
    for sx0, sy0, sx1, sy1 in d.get("stalls_handicap", []):
        msp.add_lwpolyline([(M(sx0), M(sy0)), (M(sx1), M(sy0)), (M(sx1), M(sy1)), (M(sx0), M(sy1))], close=True,
                           dxfattribs={"layer": "A-PARK-H"})
        msp.add_text("장애인", height=350, dxfattribs={"layer": "A-PARK-H", "style": "KOR"}).set_placement(
            (M((sx0 + sx1) / 2), M((sy0 + sy1) / 2)), align=TextEntityAlignment.MIDDLE_CENTER)
    for cx, cy, w, h, *_ in d["columns"]:
        pts = [(M(cx - w / 2), M(cy - h / 2)), (M(cx + w / 2), M(cy - h / 2)), (M(cx + w / 2), M(cy + h / 2)),
               (M(cx - w / 2), M(cy + h / 2))]
        msp.add_lwpolyline(pts, close=True, dxfattribs={"layer": "S-COLM"})
        hatch = msp.add_hatch(color=1, dxfattribs={"layer": "S-COLM"})
        hatch.paths.add_polyline_path(pts, is_closed=True)
    for poly in d["ramps"]:
        pts = [(M(px), M(py)) for px, py in poly]
        msp.add_lwpolyline(pts, close=True, dxfattribs={"layer": "A-RAMP"})
        offs = 0.15                                       # 연석(턱) 안쪽 선
        from shapely.geometry import Polygon as SPoly
        inner = SPoly(poly).buffer(-offs, join_style=2)
        if not inner.is_empty and inner.geom_type == "Polygon":
            msp.add_lwpolyline([(M(x), M(y)) for x, y in inner.exterior.coords], close=True, dxfattribs={"layer": "A-RAMP"})
        cx, cy = np.mean(poly, 0)
        msp.add_text("램프 (경사로)", height=600, dxfattribs={"layer": "A-TEXT", "style": "KOR"}).set_placement(
            (M(cx), M(cy) + 900), align=TextEntityAlignment.MIDDLE_CENTER)
    for info in d.get("ramp_info", []):
        for gx0, gy0, gx1, gy1 in info["grooves"]:
            msp.add_line((M(gx0), M(gy0)), (M(gx1), M(gy1)), dxfattribs={"layer": "A-RAMP"})
        for gx0, gy0, gx1, gy1 in info["dividers"]:
            msp.add_line((M(gx0), M(gy0)), (M(gx1), M(gy1)), dxfattribs={"layer": "A-RAMP", "lineweight": 35})
        if info["cut"]:
            cx0, cy0, cx1, cy1 = info["cut"]
            msp.add_line((M(cx0), M(cy0)), (M(cx1), M(cy1)), dxfattribs={"layer": "A-RAMP", "lineweight": 35})
    for i, c in enumerate(d["cores"], 1):
        rx0, ry0, rx1, ry1 = c["rect"]
        msp.add_lwpolyline([(M(rx0), M(ry0)), (M(rx1), M(ry0)), (M(rx1), M(ry1)), (M(rx0), M(ry1))], close=True,
                           dxfattribs={"layer": "A-STAIR"})
        segs, arrow = stair_lines(c["rect"])
        for (p, q) in segs:
            msp.add_line((M(p[0]), M(p[1])), (M(q[0]), M(q[1])), dxfattribs={"layer": "A-STAIR"})
        for (p, q) in arrow:
            msp.add_line((M(p[0]), M(p[1])), (M(q[0]), M(q[1])), dxfattribs={"layer": "A-STAIR", "color": 1})
        msp.add_text(f"계단실{i}", height=500, dxfattribs={"layer": "A-TEXT", "style": "KOR"}).set_placement(
            (M((rx0 + rx1) / 2), M(ry0) - 700), align=TextEntityAlignment.MIDDLE_CENTER)
    for ax_, ay_, bx, by in d["route"]:
        msp.add_line((M(ax_), M(ay_)), (M(bx), M(by)), dxfattribs={"layer": "A-EVAC"})
    for text, lx, ly in d["labels"]:
        msp.add_text(text, height=700, dxfattribs={"layer": "A-TEXT", "style": "KOR"}).set_placement(
            (M(lx), M(ly)), align=TextEntityAlignment.MIDDLE_CENTER)
    for dr in d.get("doors", []):
        for hinge, leaf, w, ang in door_leaves(dr):
            msp.add_line((M(hinge[0]), M(hinge[1])), (M(leaf[0]), M(leaf[1])), dxfattribs={"layer": "A-DOOR"})
            msp.add_arc((M(hinge[0]), M(hinge[1])), M(w), ang[0], ang[1], dxfattribs={"layer": "A-DOOR"})
    for b in d.get("booths", []):
        for layer, pts, closed in booth_prims(b):
            msp.add_lwpolyline([(M(x), M(y)) for x, y in pts], close=closed, dxfattribs={"layer": layer})
        bx0, by0, bx1, by1 = b["island"]
        msp.add_text("요금정산소", height=450, dxfattribs={"layer": "A-TEXT", "style": "KOR"}).set_placement(
            (M((bx0 + bx1) / 2), M(by0) - 700), align=TextEntityAlignment.MIDDLE_CENTER)
    for r in d.get("rooms_extra", []):
        rx0, ry0, rx1, ry1 = r["rect"]
        msp.add_text(r["text"], height=450 if len(r["text"]) > 4 else 600, dxfattribs={"layer": "A-TEXT", "style": "KOR"}).set_placement(
            (M((rx0 + rx1) / 2), M((ry0 + ry1) / 2)), align=TextEntityAlignment.MIDDLE_CENTER)
    for px0, py0, px1, py1 in d.get("pads", []):
        msp.add_lwpolyline([(M(px0), M(py0)), (M(px1), M(py0)), (M(px1), M(py1)), (M(px0), M(py1))], close=True,
                           dxfattribs={"layer": "A-EQPM"})
    sp, stx = symbol_prims(d)
    for layer, pts, closed in sp:
        msp.add_lwpolyline([(M(x), M(y)) for x, y in pts], close=closed, dxfattribs={"layer": layer})
    for layer, tx, ty, txt, h in stx:
        msp.add_text(txt, height=M(h), dxfattribs={"layer": layer, "style": "KOR"}).set_placement(
            (M(tx), M(ty)), align=TextEntityAlignment.MIDDLE_CENTER)
    for poly in wall_polys(d):
        for ring in [poly.exterior, *poly.interiors]:
            msp.add_lwpolyline([(M(x), M(y)) for x, y in ring.coords], close=True, dxfattribs={"layer": "A-WALL-INT"})
        hatch = msp.add_hatch(color=8, dxfattribs={"layer": "A-WALL-INT"})
        hatch.paths.add_polyline_path([(M(x), M(y)) for x, y in poly.exterior.coords], is_closed=True)
        for ring in poly.interiors:
            hatch.paths.add_polyline_path([(M(x), M(y)) for x, y in ring.coords], is_closed=True)
    ov = {"dimtxt": 500, "dimasz": 300, "dimexe": 200, "dimexo": 200}
    for name_, gx in d.get("grid_x", []):
        msp.add_line((M(gx), M(y0) - 1500), (M(gx), M(y1) + 4500), dxfattribs={"layer": "S-GRID", "linetype": "CENTER"})
        msp.add_circle((M(gx), M(y1) + 5200), 700, dxfattribs={"layer": "S-GRID"})
        msp.add_text(name_, height=500, dxfattribs={"layer": "S-GRID", "style": "KOR"}).set_placement(
            (M(gx), M(y1) + 5200), align=TextEntityAlignment.MIDDLE_CENTER)
    for name_, gy in d.get("grid_y", []):
        msp.add_line((M(x0) - 4500, M(gy)), (M(x1) + 1500, M(gy)), dxfattribs={"layer": "S-GRID", "linetype": "CENTER"})
        msp.add_circle((M(x0) - 5200, M(gy)), 700, dxfattribs={"layer": "S-GRID"})
        msp.add_text(name_, height=500, dxfattribs={"layer": "S-GRID", "style": "KOR"}).set_placement(
            (M(x0) - 5200, M(gy)), align=TextEntityAlignment.MIDDLE_CENTER)
    gxs = [g for _, g in d.get("grid_x", [])]
    gys = [g for _, g in d.get("grid_y", [])]
    for a_, b_ in zip(gxs, gxs[1:]):
        msp.add_linear_dim(base=(0, M(y1) + 2500), p1=(M(a_), M(y1)), p2=(M(b_), M(y1)), dimstyle="EZDXF",
                           override=ov, dxfattribs={"layer": "A-DIMS"}).render()
    for a_, b_ in zip(gys, gys[1:]):
        msp.add_linear_dim(base=(M(x0) - 2500, 0), p1=(M(x0), M(a_)), p2=(M(x0), M(b_)), angle=90, dimstyle="EZDXF",
                           override=ov, dxfattribs={"layer": "A-DIMS"}).render()
    # 전체 치수
    dim = msp.add_linear_dim(base=(M(x0), M(y0) - 3000), p1=(M(x0), M(y0)), p2=(M(x1), M(y0)),
                             dimstyle="EZDXF", override={"dimtxt": 700, "dimasz": 400, "dimexe": 300, "dimexo": 300},
                             dxfattribs={"layer": "A-DIMS"})
    dim.render()
    dim = msp.add_linear_dim(base=(M(x0) - 3000, M(y0)), p1=(M(x0), M(y0)), p2=(M(x0), M(y1)), angle=90,
                             dimstyle="EZDXF", override={"dimtxt": 700, "dimasz": 400, "dimexe": 300, "dimexo": 300},
                             dxfattribs={"layer": "A-DIMS"})
    dim.render()
    msp.add_text(TITLES[d["name"]] + f"  (주차 {total(d)}면, 장애인 {len(d.get('stalls_handicap', []))}면 포함)", height=1500,
                 dxfattribs={"layer": "A-TEXT", "style": "KOR"}).set_placement((M(x0), M(y0) - 7000))
    doc.saveas(path)


def preview(d, ax):
    """미리보기 (m). 주차칸은 대각선까지 안내도처럼."""
    x0, y0, x1, y1 = d["outline"]
    ax.add_patch(Rectangle((x0, y0), x1 - x0, y1 - y0, fc="none", ec="k", lw=1.6))
    ax.add_patch(Rectangle((x0 + WALL_T, y0 + WALL_T), x1 - x0 - 2 * WALL_T, y1 - y0 - 2 * WALL_T, fc="none",
                           ec="k", lw=0.6))
    for ax_, ay_, bx, by in d["lines"]:
        ax.plot([ax_, bx], [ay_, by], color="k", lw=0.55)
    for sx0, sy0, sx1, sy1 in d["stalls"]:
        ax.add_patch(Rectangle((sx0, sy0), sx1 - sx0, sy1 - sy0, fc="none", ec="#1b7a1b", lw=0.4))
    for sx0, sy0, sx1, sy1 in d.get("stalls_handicap", []):
        ax.add_patch(Rectangle((sx0, sy0), sx1 - sx0, sy1 - sy0, fc="#e3ecfb", ec="#1f4e9c", lw=0.6))
        ax.text((sx0 + sx1) / 2, (sy0 + sy1) / 2, "장애인", ha="center", va="center", fontsize=3.5, color="#1f4e9c")
    for cx, cy, w, h, *_ in d["columns"]:
        ax.add_patch(Rectangle((cx - w / 2, cy - h / 2), w, h, fc="#c00000", ec="none"))
    for poly in d["ramps"]:
        ax.add_patch(MPoly(poly, closed=True, fc="#e9edf3", ec="k", lw=0.8))
        cx, cy = np.mean(poly, 0)
        ax.text(cx, cy + 1.0, "램프", ha="center", va="center", fontsize=6, color="#1f4e9c",
                bbox=dict(fc="white", ec="none", pad=0.5))
    for info in d.get("ramp_info", []):
        for gx0, gy0, gx1, gy1 in info["grooves"]:
            ax.plot([gx0, gx1], [gy0, gy1], color="#555555", lw=0.3)
        for gx0, gy0, gx1, gy1 in info["dividers"]:
            ax.plot([gx0, gx1], [gy0, gy1], color="k", lw=0.6)
        if info["cut"]:
            cx0, cy0, cx1, cy1 = info["cut"]
            ax.plot([cx0, cx1], [cy0, cy1], color="k", lw=0.8)
    for i, c in enumerate(d["cores"], 1):
        rx0, ry0, rx1, ry1 = c["rect"]
        ax.add_patch(Rectangle((rx0, ry0), rx1 - rx0, ry1 - ry0, fc="#e0f4f4", ec="#00808a", lw=0.8))
        segs, arrow = stair_lines(c["rect"])
        for (p, q) in segs:
            ax.plot([p[0], q[0]], [p[1], q[1]], color="#00808a", lw=0.35)
        for (p, q) in arrow:
            ax.annotate("", xy=q, xytext=p, arrowprops=dict(arrowstyle="-|>", lw=0.5, color="#c00000"))
        ax.text((rx0 + rx1) / 2, (ry0 + ry1) / 2, f"계단실{i}", ha="center", va="center", fontsize=5.5,
                bbox=dict(fc="white", ec="none", pad=0.3))
    from matplotlib.patches import Arc
    for dr in d.get("doors", []):
        for hinge, leaf, w, ang in door_leaves(dr):
            ax.plot([hinge[0], leaf[0]], [hinge[1], leaf[1]], color="#7a1f7a", lw=0.6)
            ax.add_patch(Arc(hinge, 2 * w, 2 * w, theta1=ang[0], theta2=ang[1], color="#7a1f7a", lw=0.4))
    for b in d.get("booths", []):
        for layer, pts, closed in booth_prims(b):
            ax.add_patch(MPoly(pts, closed=closed, fc="none", ec="#8a5a00", lw=0.5))
        bx0, by0, bx1, by1 = b["island"]
        ax.text((bx0 + bx1) / 2, by0 - 0.8, "요금정산소", ha="center", va="center", fontsize=5, color="#8a5a00")
    for r in d.get("rooms_extra", []):
        rx0, ry0, rx1, ry1 = r["rect"]
        ax.text((rx0 + rx1) / 2, (ry0 + ry1) / 2, r["text"], ha="center", va="center", fontsize=4.2 if len(r["text"]) > 4 else 6,
                weight="bold", bbox=dict(fc="white", ec="none", pad=0.3))
    for px0, py0, px1, py1 in d.get("pads", []):
        ax.add_patch(Rectangle((px0, py0), px1 - px0, py1 - py0, fc="none", ec="#1f4e9c", lw=0.5))
    from matplotlib.path import Path as MPath
    from matplotlib.patches import PathPatch
    for poly in wall_polys(d):                           # 벽 (안쪽 구멍 유지)
        verts, codes = [], []
        for ring in [poly.exterior, *poly.interiors]:
            pts = list(ring.coords)
            verts += pts
            codes += [MPath.MOVETO] + [MPath.LINETO] * (len(pts) - 2) + [MPath.CLOSEPOLY]
        ax.add_patch(PathPatch(MPath(verts, codes), fc="#9a9a9a", ec="k", lw=0.4))
    sp, stx = symbol_prims(d)
    for layer, pts, closed in sp:
        col = {"A-EQPM": "#1f4e9c", "A-SHAFT": "#555555", "A-PLUM": "#00708a"}[layer]
        ax.add_patch(MPoly(pts, closed=closed, fc="none", ec=col, lw=0.45))
    for layer, tx, ty, txt, h in stx:
        ax.text(tx, ty, txt, ha="center", va="center", fontsize=4.5, color="#1f4e9c" if layer == "A-EQPM" else "#444444")
    for name_, gx in d.get("grid_x", []):
        ax.plot([gx, gx], [y0 - 1.0, y1 + 2.2], color="#888888", lw=0.3, ls=(0, (8, 3, 2, 3)))
        ax.add_patch(matplotlib.patches.Circle((gx, y1 + 2.9), 0.7, fc="white", ec="k", lw=0.5))
        ax.text(gx, y1 + 2.9, name_, ha="center", va="center", fontsize=4.5)
    for name_, gy in d.get("grid_y", []):
        ax.plot([x0 - 2.2, x1 + 1.0], [gy, gy], color="#888888", lw=0.3, ls=(0, (8, 3, 2, 3)))
        ax.add_patch(matplotlib.patches.Circle((x0 - 2.9, gy), 0.7, fc="white", ec="k", lw=0.5))
        ax.text(x0 - 2.9, gy, name_, ha="center", va="center", fontsize=4.5)
    for ax_, ay_, bx, by in d["route"]:
        ax.plot([ax_, bx], [ay_, by], color="#d00000", lw=0.9, ls=(0, (6, 3)), alpha=0.8)
    for text, lx, ly in d["labels"]:
        ax.text(lx, ly, text, ha="center", va="center", fontsize=6.5, weight="bold",
                bbox=dict(fc="white", ec="none", pad=0.4))
    # 치수
    for (a, b), y in (((x0, x1), y0 - 3.0),):
        ax.annotate("", xy=(b, y), xytext=(a, y), arrowprops=dict(arrowstyle="<->", lw=0.6))
        ax.text((a + b) / 2, y - 1.4, f"{(b - a) * 1000:,.0f}", ha="center", fontsize=6.5)
    ax.annotate("", xy=(x0 - 3.0, y1), xytext=(x0 - 3.0, y0), arrowprops=dict(arrowstyle="<->", lw=0.6))
    ax.text(x0 - 4.4, (y0 + y1) / 2, f"{(y1 - y0) * 1000:,.0f}", ha="center", va="center", rotation=90, fontsize=6.5)
    ax.set_xlim(x0 - 7, x1 + 3)
    ax.set_ylim(y0 - 8, y1 + 5)
    ax.set_aspect("equal")
    ax.axis("off")


def overlay(d, path):
    """검수: 추출 결과를 정방향 사진 위에 겹친다."""
    img = cv2.imread(str(OUT / f"{d['name']}_rot.png"))
    ax_, ay_ = d["px_per_m"]
    H = d["size_px"][1]

    def P(x, y):
        return int(round(x * ax_)), int(round(H - y * ay_))
    for a0, b0, a1, b1 in d["lines"]:
        cv2.line(img, P(a0, b0), P(a1, b1), (255, 0, 255), 1)
    for sx0, sy0, sx1, sy1 in d["stalls"]:
        cv2.rectangle(img, P(sx0, sy1), P(sx1, sy0), (0, 170, 0), 3)
    for sx0, sy0, sx1, sy1 in d.get("stalls_handicap", []):
        cv2.rectangle(img, P(sx0, sy1), P(sx1, sy0), (220, 120, 0), 3)
    for cx, cy, w, h, *_ in d["columns"]:
        cv2.rectangle(img, P(cx - w / 2, cy + h / 2), P(cx + w / 2, cy - h / 2), (0, 0, 255), -1)
    for poly in d["ramps"]:
        cv2.polylines(img, [np.array([P(*p) for p in poly], np.int32)], True, (255, 120, 0), 3)
    x0, y0, x1, y1 = d["outline"]
    cv2.rectangle(img, P(x0, y1), P(x1, y0), (0, 200, 255), 3)
    cv2.imwrite(str(path), img)


def main():
    floors = [load("B1"), load("B2")]
    with PdfPages(OUT / "parking_plans.pdf") as pdf:
        for d in floors:
            write_dxf(d, OUT / f"{d['name']}_parking_plan.dxf")
            overlay(d, OUT / f"{d['name']}_overlay.jpg")
            fig = plt.figure(figsize=(420 / 25.4, 297 / 25.4))
            ax = fig.add_axes([0.03, 0.08, 0.94, 0.86])
            preview(d, ax)
            ax_, ay_ = d["px_per_m"]
            fig.text(0.03, 0.965, TITLES[d["name"]], fontsize=16, weight="bold")
            fig.text(0.03, 0.945, f"원본 사진 {SOURCE[d['name']]} · 원근 보정 후 재작도 · 주차 {total(d)}면 (장애인 {len(d.get('stalls_handicap', []))}면) · "
                                  f"외곽 {d['outline'][2] - d['outline'][0]:.1f} x {d['outline'][3] - d['outline'][1]:.1f} m",
                     fontsize=8.5, color="#444444")
            fig.text(0.03, 0.03, "축척 근거: 주차칸 2.3 x 5.0 m (구 주차장법 일반형)에 맞춤. 같은 축 안의 깊이/폭 비 2.17로 확인, "
                                 "차로 폭 약 6.0 m. 안내도 그림을 따라 그린 것이라 실측 도면과 ±2% 안팎 차이가 있을 수 있습니다. "
                                 "기둥은 사진의 기둥 기호를 하나씩 잰 크기, 외벽 400·칸막이 200은 가정. 주차칸은 2300 x 5000 규격으로 정렬.", fontsize=7, color="#444444")
            pdf.savefig(fig)
            plt.close(fig)
            print(d["name"], "stalls", total(d), "outline", [round(v, 2) for v in d["outline"]])
    print("wrote", OUT / "parking_plans.pdf")


if __name__ == "__main__":
    main()
