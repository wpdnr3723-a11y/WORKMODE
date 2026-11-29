# /// script
# requires-python = ">=3.10"
# dependencies = ["ezdxf>=1.3", "matplotlib>=3.8", "koreanize-matplotlib>=0.1.1", "setuptools", "opencv-python-headless",
#                 "numpy", "shapely>=2.0", "pypdf>=4"]
# ///
"""최종 출력: 경일대 A3 양식 PDF (1/300) + 출력용 배치가 들어간 DXF.

실행: uv run cleanup.py && uv run final.py
  -> out/final/주차장_평면도_A3.pdf
  -> out/final/B1_주차장평면도.dxf, B2_주차장평면도.dxf  (모형 공간 mm, 배치 'A3 1-300' 표제란 포함)
"""

import io
from pathlib import Path

import ezdxf
import matplotlib

matplotlib.use("Agg")
import koreanize_matplotlib  # noqa: E402,F401
import matplotlib.pyplot as plt  # noqa: E402
from ezdxf.enums import TextEntityAlignment  # noqa: E402
from matplotlib.backends.backend_pdf import PdfPages  # noqa: E402
from matplotlib.patches import Rectangle  # noqa: E402
from pypdf import PdfReader, PdfWriter  # noqa: E402

import cad  # noqa: E402

HERE = Path(__file__).parent
OUT = HERE / "out" / "final"
TEMPLATE = HERE.parent / "house" / "templates" / "kiu_a3_frame.pdf"
SCALE = 300
DRAWN_BY = "연제욱 (20202672)"
DATE = "2026. 11."
TITLE = ("주차장", "평면도", "(현황 재작도)")
SHEETS = {"B1": ("A-101", "지하1층 주차장 평면도"), "B2": ("A-102", "지하2층 주차장 평면도")}
MM = 1000.0 / SCALE                                     # 1 m -> 도면 mm
plt.rcParams.update({"pdf.fonttype": 42})


def counts(d):
    return len(d["stalls"]), len(d.get("stalls_handicap", []))


NOTES = [
    "1. 본 도면은 벽면 피난안내도 사진(원근·렌즈 왜곡 보정)을 재작도한 현황도이다. 실측 도면과 ±2% 차이가 있을 수 있다.",
    "2. 축척 근거: 주차구획 2.3 x 5.0 m (일반형). 차로 폭 약 6.0 m.",
    "3. 주차구획은 2,300 x 5,000 (장애인 3,300 x 5,000) 규격으로 정렬하였다.",
    "4. 기둥 크기는 안내도의 기둥 기호를 개별 측정한 값이다.",
    "5. 외벽 두께 400, 칸막이벽 200은 가정값이다.",
    "6. '추정'·'용도 미상' 실은 현장 확인이 필요하다.",
    "7. 치수 단위 mm.",
]
LEGEND = [("#1b7a1b", "none", "주차구획"), ("#1f4e9c", "#e3ecfb", "장애인 주차구획"), ("#c00000", "#c00000", "기둥"),
          ("#555555", "#9a9a9a", "벽"), ("k", "#e9edf3", "램프"), ("#00808a", "#e0f4f4", "계단실")]


def frame(fig, ax, no, title):
    """양식 표제란 칸 채우기 (house/drawings_a3.py와 같은 위치)."""
    t = lambda x, y, s, size, **k: ax.text(x, y, s, fontsize=size * 3.9, zorder=9, **k)  # noqa: E731
    ax.add_patch(Rectangle((376.4, 257.0), 42.8, 35.6, fc="white", ec="none", zorder=8))
    for i, line in enumerate(TITLE):
        t(397.8, 284.0 - i * 7.3, line, 4.4 if i < 2 else 3.0, ha="center", va="center")
    t(404.0, 251.0, "건축설계", 1.9, ha="center", va="center")
    t(404.0, 35.3, DRAWN_BY, 1.9, ha="center", va="center")
    t(404.0, 28.9, DATE, 2.0, ha="center", va="center")
    t(398.0, 18.4, title, 2.0, ha="center", va="center", weight="bold")
    t(404.0, 9.6, f"1/{SCALE}", 2.2, ha="center", va="center")
    t(404.0, 3.3, no, 2.6, ha="center", va="center", weight="bold")


def note_box(ax, d):
    x0, y = 377.3, 244.5
    n, h = counts(d)
    rows = [("구분", "대수"), ("일반", f"{n}"), ("장애인", f"{h}"), ("합계", f"{n + h}")]
    ax.text(x0, y, "주차대수", fontsize=2.3 * 3.9, weight="bold", va="top", zorder=9)
    y -= 5
    for i, (a, b) in enumerate(rows):
        ax.text(x0 + 1, y - i * 4.2, a, fontsize=1.8 * 3.9, va="top", zorder=9, weight="bold" if i in (0, 3) else "normal")
        ax.text(x0 + 30, y - i * 4.2, b, fontsize=1.8 * 3.9, va="top", ha="right", zorder=9,
                weight="bold" if i in (0, 3) else "normal")
    y -= 4.2 * len(rows) + 4
    ax.text(x0, y, "범례", fontsize=2.3 * 3.9, weight="bold", va="top", zorder=9)
    y -= 5
    for ec, fc, lab in LEGEND:
        ax.add_patch(Rectangle((x0, y - 2.4), 6, 2.4, fc=fc, ec=ec, lw=0.6, zorder=9))
        ax.text(x0 + 8, y - 1.2, lab, fontsize=1.7 * 3.9, va="center", zorder=9)
        y -= 4.0
    y -= 3
    ax.text(x0, y, "일반 사항", fontsize=2.3 * 3.9, weight="bold", va="top", zorder=9)
    y -= 4.5
    import textwrap
    for n_ in NOTES:
        for i, ln in enumerate(textwrap.wrap(n_, 26)):
            ax.text(x0 + (0 if i == 0 else 2.5), y, ln, fontsize=1.4 * 3.9, va="top", zorder=9)
            y -= 2.5
        y -= 0.8


def sheet(pdf, d):
    no, title = SHEETS[d["name"]]
    fig = plt.figure(figsize=(420 / 25.4, 297 / 25.4))
    base = fig.add_axes([0, 0, 1, 1])
    base.set_xlim(0, 420)
    base.set_ylim(0, 297)
    base.axis("off")
    x0, y0, x1, y1 = d["outline"]
    # 도면 영역: x 14~372, y 14~283 (mm). 범위 m = 도면 크기 / MM
    left, bottom, wmm, hmm = 16, 16, 354, 266
    ax = fig.add_axes([left / 420, bottom / 297, wmm / 420, hmm / 297])
    cad.preview(d, ax)
    cx, cy = (x0 + x1) / 2 - 1.5, (y0 + y1) / 2 - 0.5
    ax.set_xlim(cx - wmm / MM / 2, cx + wmm / MM / 2)
    ax.set_ylim(cy - hmm / MM / 2, cy + hmm / MM / 2)
    base.text(18, 286, title, fontsize=4.0 * 3.9, weight="bold", va="center", zorder=9)
    base.text(18 + len(title) * 5.0, 285.6, f"SCALE 1/{SCALE}", fontsize=2.0 * 3.9, va="center", zorder=9)
    frame(fig, base, no, title)
    note_box(base, d)
    pdf.savefig(fig, transparent=True)
    plt.close(fig)


def dxf_layout(d, src, dst):
    """cad.write_dxf 결과에 출력용 배치(A3, 1/300, 표제란)를 더한다."""
    doc = ezdxf.readfile(src)
    no, title = SHEETS[d["name"]]
    lay = doc.layouts.new(f"A3 1-{SCALE}")
    lay.page_setup(size=(420, 297), margins=(0, 0, 0, 0), units="mm")
    for name, color in (("Z-FRAME", 7), ("Z-TITLE", 7)):
        if name not in doc.layers:
            doc.layers.add(name, color=color)
    rect = lambda a, b, c, e, layer: lay.add_lwpolyline([(a, b), (c, b), (c, e), (a, e)], close=True,  # noqa: E731
                                                         dxfattribs={"layer": layer})
    rect(10, 10, 410, 287, "Z-FRAME")
    rect(325, 10, 410, 60, "Z-TITLE")
    for yy in (20, 30, 40, 50):
        lay.add_line((325, yy), (410, yy), dxfattribs={"layer": "Z-TITLE"})
    lay.add_line((350, 10), (350, 60), dxfattribs={"layer": "Z-TITLE"})
    n, h = counts(d)
    for yy, lab, val in ((55, "공사명", "주차장 평면도 (현황 재작도)"), (45, "도면명", title), (35, "도면번호", no),
                         (25, "축척", f"1/{SCALE} (A3)"), (15, "작성", f"{DRAWN_BY}  {DATE}")):
        lay.add_text(lab, height=2.2, dxfattribs={"layer": "Z-TITLE", "style": "KOR"}).set_placement(
            (337.5, yy), align=TextEntityAlignment.MIDDLE_CENTER)
        lay.add_text(val, height=2.4, dxfattribs={"layer": "Z-TITLE", "style": "KOR"}).set_placement(
            (352, yy), align=TextEntityAlignment.MIDDLE_LEFT)
    lay.add_text(f"주차 {n + h}대 (일반 {n}, 장애인 {h})", height=3, dxfattribs={"layer": "Z-TITLE", "style": "KOR"}
                 ).set_placement((325, 64))
    x0, y0, x1, y1 = d["outline"]
    vw, vh = 310, 270
    vp = lay.add_viewport(center=(12 + vw / 2, 14 + vh / 2), size=(vw, vh),
                          view_center_point=(cad.M((x0 + x1) / 2 - 1.5), cad.M((y0 + y1) / 2 - 0.5)),
                          view_height=vh * SCALE)
    vp.dxf.status = 1
    if "Layout1" in doc.layouts.names():
        doc.layouts.delete("Layout1")
    doc.saveas(dst)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    floors = [cad.load("B1"), cad.load("B2")]
    buf = io.BytesIO()
    with PdfPages(buf) as pdf:
        for d in floors:
            sheet(pdf, d)
            src = HERE / "out" / f"{d['name']}_parking_plan.dxf"
            cad.write_dxf(d, src)
            dxf_layout(d, src, OUT / f"{d['name']}_주차장평면도.dxf")
    buf.seek(0)
    w = PdfWriter()
    for ov in PdfReader(buf).pages:
        page = w.add_page(PdfReader(TEMPLATE).pages[0])
        page.merge_page(ov)
    w.add_metadata({"/Title": "주차장 평면도", "/Author": DRAWN_BY})
    with open(OUT / "주차장_평면도_A3.pdf", "wb") as f:
        w.write(f)
    for d in floors:
        n, h = counts(d)
        print(d["name"], f"stalls {n}+{h}")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
