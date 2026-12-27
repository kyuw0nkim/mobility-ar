"""연구용 기록 그림: research-export.mjs가 만든 폴더를 읽어 figures/ 에 PNG를 만든다.

  pip install matplotlib numpy pandas
  python3 tools/research-plots.py research-data [--min-dur 10] [--with-staff]

직원 기록(visits.csv의 staff 칸이 1)은 빼고 그려요. 넣으려면 --with-staff.

만드는 그림 (모두 디오라마를 위에서 본 도로 좌표 cm, 바탕: 경로·마커·건물):
  1_position_heatmap.png  태블릿이 있던 자리 (10cm 칸, 관람마다 합이 1이 되게 맞춰 긴 관람이 독차지하지 않게)
  2_gaze_heatmap.png      화면 가운데가 비춘 도로 지점
  3_stays.png             머문 자리 (점 크기 = 머문 시간)
  4_paths.png             관람 몇 개의 동선 (색 = 시간)
  5_funnel.png            관람 흐름: 단계마다 남은 관람 수
  6_own_vs_default.png    내 차 vs 기본 차: AR 시간·이동 거리·지붕 연 횟수·차와 가까이 있던 비율
"""
import json
import os
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

BIN = 10  # cm


def load(folder):
    v = pd.read_csv(os.path.join(folder, "visits.csv"), encoding="utf-8-sig")
    p = pd.read_csv(os.path.join(folder, "pose.csv"), encoding="utf-8-sig")
    s = pd.read_csv(os.path.join(folder, "stays.csv"), encoding="utf-8-sig")
    d = None
    dp = os.path.join(folder, "diorama.json")
    if os.path.exists(dp):
        with open(dp, encoding="utf-8") as f:
            d = json.load(f)
    return v, p, s, d


def base_map(ax, d, extent):
    """경로(회색 선)·마커(검은 네모)·건물(연한 면)"""
    if d:
        for b in d.get("buildings", []):
            pts = np.array(b["pts"])
            if len(pts) >= 3:
                ax.fill(pts[:, 0], pts[:, 1], color="#c9d3df", alpha=0.6, lw=0)
        if d.get("path"):
            pts = np.array(d["path"] + d["path"][:1])
            ax.plot(pts[:, 0], pts[:, 1], color="#888", lw=1.5)
        for m in d.get("roadMarkers", []):
            sz = m.get("size", 8)
            ax.add_patch(plt.Rectangle((m["x"] - sz / 2, m["y"] - sz / 2), sz, sz, color="black"))
    ax.set_xlim(extent[0], extent[1])
    ax.set_ylim(extent[2], extent[3])
    ax.set_aspect("equal")
    ax.set_xlabel("x (cm)")
    ax.set_ylabel("y (cm)")


def extent_of(p, d, cols=("x", "y")):
    xs, ys = list(p[cols[0]].dropna()), list(p[cols[1]].dropna())
    if d:
        for q in d.get("path", []):
            xs.append(q[0])
            ys.append(q[1])
        for m in d.get("roadMarkers", []):
            xs.append(m["x"])
            ys.append(m["y"])
    if not xs:
        return (-100, 100, -100, 100)
    pad = 30
    return (min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad)


def heatmap(ax, p, xcol, ycol, extent):
    q = p.dropna(subset=[xcol, ycol]).copy()
    if q.empty:
        return
    # 관람마다 합이 1 (점 하나 = 0.5초)
    q["w"] = 1.0 / q.groupby("sid")[xcol].transform("count")
    xb = np.arange(extent[0], extent[1] + BIN, BIN)
    yb = np.arange(extent[2], extent[3] + BIN, BIN)
    h, _, _ = np.histogram2d(q[xcol], q[ycol], bins=[xb, yb], weights=q["w"])
    h = h / max(1, q["sid"].nunique())
    h[h == 0] = np.nan
    im = ax.imshow(h.T, origin="lower", extent=(xb[0], xb[-1], yb[0], yb[-1]), cmap="magma_r", alpha=0.85, aspect="equal")
    plt.colorbar(im, ax=ax, fraction=0.035, label="관람당 시간 비율")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    folder = sys.argv[1]
    min_dur = float(sys.argv[sys.argv.index("--min-dur") + 1]) if "--min-dur" in sys.argv else 10
    out = os.path.join(folder, "figures")
    os.makedirs(out, exist_ok=True)
    for f in ("NanumGothic", "Noto Sans CJK KR", "AppleGothic", "Malgun Gothic"):
        if any(f in x.name for x in matplotlib.font_manager.fontManager.ttflist):
            plt.rcParams["font.family"] = f
            break
    plt.rcParams["axes.unicode_minus"] = False
    v, p, s, d = load(folder)
    v = v[v["dur_s"].fillna(0) >= min_dur]  # 10초 미만 관람은 뺌
    if "staff" in v.columns and "--with-staff" not in sys.argv:
        n_staff = int((v["staff"] == 1).sum())
        v = v[v["staff"] != 1]  # 직원 기록은 뺌 (태블릿 '직원 시험' + staff.txt)
        if n_staff:
            print(f"직원 기록 {n_staff}번은 뺐어요 (--with-staff로 넣음)")
    keep = set(v["sid"])
    p = p[p["sid"].isin(keep)]
    s = s[s["sid"].isin(keep)]
    print(f"관람 {len(v)}번 (동선 있는 관람 {p['sid'].nunique()}번, 점 {len(p)}개)")

    ext = extent_of(p, d)
    for name, xc, yc, title in (("1_position_heatmap", "x", "y", "태블릿이 있던 자리"), ("2_gaze_heatmap", "gx", "gy", "화면 가운데가 비춘 곳")):
        fig, ax = plt.subplots(figsize=(9, 9))
        base_map(ax, d, ext if name.startswith("1") else extent_of(p, d, ("gx", "gy")))
        heatmap(ax, p, xc, yc, ext if name.startswith("1") else extent_of(p, d, ("gx", "gy")))
        ax.set_title(f"{title} (관람 {p['sid'].nunique()}번)")
        fig.savefig(os.path.join(out, f"{name}.png"), dpi=150, bbox_inches="tight")
        plt.close(fig)

    fig, ax = plt.subplots(figsize=(9, 9))
    base_map(ax, d, ext)
    if not s.empty:
        ax.scatter(s["x"], s["y"], s=s["dur"] * 6, color="#1f77b4", alpha=0.35, edgecolors="none")
    ax.set_title(f"머문 자리 (15cm 안에 3초 넘게, {len(s)}회)")
    fig.savefig(os.path.join(out, "3_stays.png"), dpi=150, bbox_inches="tight")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(9, 9))
    base_map(ax, d, ext)
    for sid in list(p["sid"].unique())[:12]:
        q = p[p["sid"] == sid]
        for _, g in q.groupby("seg"):
            ax.scatter(g["x"], g["y"], c=g["t"], cmap="viridis", s=6)
            ax.plot(g["x"], g["y"], lw=0.6, alpha=0.5)
    ax.set_title("관람 12개의 동선 (색 = 시작부터 시간)")
    fig.savefig(os.path.join(out, "4_paths.png"), dpi=150, bbox_inches="tight")
    plt.close(fig)

    steps = [("시작", v["sid"].notna()), ("도안 스캔 화면", v["t_scanOpen"].notna()), ("한 장 이상 찍음", v["t_page"].notna()),
             ("두 장 찍음", v["t_page2"].notna()), ("미리보기", v["t_preview"].notna()), ("AR 시작", v["t_ar"].notna()),
             ("위치 맞음", v["t_aligned"].notna()), ("자랑하기 화면", v["t_brag"].notna()), ("자랑하기 보냄", v["t_sent"].notna()),
             ("집에서 열어 봄", v["home_opens"].fillna(0) > 0)]
    fig, ax = plt.subplots(figsize=(9, 5))
    names = [a for a, _ in steps]
    vals = [int(b.sum()) for _, b in steps]
    ax.barh(names[::-1], vals[::-1], color="#00448b")
    for i, val in enumerate(vals[::-1]):
        ax.text(val, i, f" {val} ({val / max(1, vals[0]):.0%})", va="center")
    ax.set_title("관람 흐름: 단계마다 남은 관람")
    fig.savefig(os.path.join(out, "5_funnel.png"), dpi=150, bbox_inches="tight")
    plt.close(fig)

    if "own" in v and v["t_ar"].notna().any():
        a = v[v["t_ar"].notna()].copy()
        a["own"] = a["own"].astype(str).str.lower().map({"true": "내 차", "false": "기본 차"})
        cols = [c for c in ("ar_s", "path_cm", "n_peek", "near_frac") if c in a]
        fig, axs = plt.subplots(1, len(cols), figsize=(4 * len(cols), 4))
        for ax, c in zip(np.atleast_1d(axs), cols):
            groups = [a[a["own"] == g][c].dropna() for g in ("내 차", "기본 차")]
            ax.boxplot(groups, tick_labels=[f"내 차\n(n={len(groups[0])})", f"기본 차\n(n={len(groups[1])})"])
            ax.set_title(c)
        fig.suptitle("내 차 vs 기본 차 (자기 선택이라 탐색용)")
        fig.savefig(os.path.join(out, "6_own_vs_default.png"), dpi=150, bbox_inches="tight")
        plt.close(fig)
    print(f"그림: {out}")


if __name__ == "__main__":
    main()
