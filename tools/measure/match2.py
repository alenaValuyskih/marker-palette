"""Prototype v2: one photo with legend + swatch card + white sheet. Config-driven.

Usage: python -I match2.py <config.json> <outdir>
Config (coordinates in DISPLAY px of the Read preview, multiplied by disp_scale to original px):
{
  "image": "...", "disp_scale": 3.57,
  "white": [[x, y], ...],                      # patches on the white reference sheet
  "white_r": 12,                               # patch half-size, display px
  "cards": [{"name": "page2", "codes": "row\nrow", "corners": {"TL": [x,y], "TR":..., "BL":..., "BR":...},
             "r": 48}],                         # swatch radius, ORIGINAL px
  "legend": {"labels": "1234567890abcdefhjkmnpqr", "first": [x,y], "last": [x,y], "half": 30},  # half = square half-size, ORIGINAL px
  "black_label": "1", "marker_black": "S119", "exclude_prefix": ["M"], "title": "..."
}
Fixes vs v1: Display P3 aware, black point compensation, neutral-grey rule, metallics excluded.
"""
import sys, json, os, io
import numpy as np
from PIL import Image, ImageOps, ImageDraw, ImageCms

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from match import de2000, srgb_to_lin  # noqa: E402  (de2000 self-tested on import)

M_SRGB = np.array([[0.4124564, 0.3575761, 0.1804375],
                   [0.2126729, 0.7151522, 0.0721750],
                   [0.0193339, 0.1191920, 0.9503041]])
M_P3 = np.array([[0.4865709, 0.2656677, 0.1982173],
                 [0.2289746, 0.6917385, 0.0792869],
                 [0.0000000, 0.0451134, 1.0439444]])
WHITE_XYZ = M_SRGB @ np.ones(3)  # D65
PAPER_TARGET = 0.88


def xyz_to_lab(xyz):
    t = np.asarray(xyz) / WHITE_XYZ
    d = 6 / 29
    f = np.where(t > d ** 3, np.cbrt(np.maximum(t, 0)), t / (3 * d * d) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def xyz_to_srgb8(xyz):
    lin = np.clip(np.linalg.solve(M_SRGB, np.asarray(xyz, float)), 0, 1)
    s = np.where(lin <= 0.0031308, 12.92 * lin, 1.055 * lin ** (1 / 2.4) - 0.055)
    return np.round(s * 255).astype(int).tolist()


def load(path):
    if path.lower().endswith((".heic", ".heif")):
        from pillow_heif import register_heif_opener
        register_heif_opener()
    im = Image.open(path)
    icc = im.info.get("icc_profile")
    desc = ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(icc))).strip() if icc else "none"
    im = ImageOps.exif_transpose(im).convert("RGB")
    space = M_P3 if "P3" in desc else M_SRGB
    force = os.environ.get("FORCE_SPACE")  # diagnostic: interpret a profile-less JPEG as P3 or sRGB
    if force:
        space, desc = (M_P3 if force == "P3" else M_SRGB), desc + f" (forced {force})"
    return np.asarray(im).astype(np.float64), space, desc


def main():
    cfg = json.load(open(sys.argv[1], encoding="utf-8"))
    out = sys.argv[2]; os.makedirs(out, exist_ok=True)
    img, MS, desc = load(cfg["image"])
    S = cfg["disp_scale"]
    o = lambda v: v * S
    rep = {"profile": desc, "size": list(img.shape[:2])}

    # ---- white reference (same light for everything in the frame)
    wr = int(o(cfg.get("white_r", 12)))
    wp = []
    for (x, y) in cfg["white"]:
        cx, cy = int(o(x)), int(o(y))
        wp.append(np.median(img[cy - wr:cy + wr, cx - wr:cx + wr].reshape(-1, 3), axis=0))
    wp = np.array(wp)
    white = np.median(wp, axis=0)
    rep["white_patches_rgb8"] = wp.round(1).tolist()
    white_lin = srgb_to_lin(white)
    W = MS @ (PAPER_TARGET * np.ones(3))  # XYZ of the normalised white

    # white field: plane fit of the sheet's linear RGB over the frame (sheet must surround the card)
    FIELD = cfg.get("white_mode") == "field"
    if FIELD:
        feat = lambda X, Y: np.array([X / 1e3, Y / 1e3, 1.0, (X / 1e3) ** 2, (Y / 1e3) ** 2, X * Y / 1e6][: 6 if cfg.get("field_order", 2) == 2 else 3])
        P = np.array([feat(o(x), o(y)) for x, y in cfg["white"]])
        Wl = np.array([srgb_to_lin(c) for c in wp])
        coef, *_ = np.linalg.lstsq(P, Wl, rcond=None)
        resid = Wl - P @ coef
        rep["white_field_resid_pct"] = (np.abs(resid) / Wl * 100).max(0).round(2).tolist()

    def to_xyz(rgb8, at=None):
        wl = (feat(at[0], at[1]) @ coef) if (FIELD and at is not None) else white_lin
        return MS @ (srgb_to_lin(rgb8) / wl * PAPER_TARGET)

    ov = Image.fromarray(img.astype(np.uint8)); dr = ImageDraw.Draw(ov)
    for (x, y) in cfg["white"]:
        dr.rectangle([o(x) - wr, o(y) - wr, o(x) + wr, o(y) + wr], outline=(255, 0, 255), width=8)

    def paper_dist_mask(win, ref):
        return np.linalg.norm(win - ref, axis=-1) > 40

    # ---- local white (v3): paper next to each sample, corrected by the paper's tint vs the white sheet
    LOCAL = bool(cfg.get("local_white"))

    def patch(pt, r):
        cx, cy, rr = int(o(pt[0])), int(o(pt[1])), int(o(r))
        return np.median(img[cy - rr:cy + rr, cx - rr:cx + rr].reshape(-1, 3), axis=0)

    def tint(pairs):  # pairs: [[paper_pt, sheet_pt], ...] adjacent points under the same light
        if not pairs: return np.ones(3)
        pa = np.median([srgb_to_lin(patch(a, 4)) for a, _ in pairs], axis=0)
        sh = np.median([srgb_to_lin(patch(b, 4)) for _, b in pairs], axis=0)
        return pa / sh

    tint_card = tint(cfg.get("card_tint_pairs"))
    tint_book = tint(cfg.get("book_tint_pairs"))
    rep["tint_card"] = tint_card.round(3).tolist(); rep["tint_book"] = tint_book.round(3).tolist()

    def to_xyz_local(rgb8, paper8, t):
        wl = srgb_to_lin(paper8) / t
        return MS @ (srgb_to_lin(rgb8) / wl * PAPER_TARGET)

    # ---- cards
    markers = []
    for card in cfg["cards"]:
        R = card["r"]
        rows = [r.split() for r in card["codes"].strip().splitlines()]
        nr, nc = len(rows), len(rows[0])
        c = {k: np.array(v, float) for k, v in card["corners"].items()}
        # homography grid (models perspective foreshortening, unlike bilinear interpolation)
        src = [(0, 0), (nc - 1, 0), (0, nr - 1), (nc - 1, nr - 1)]
        dst = [c["TL"], c["TR"], c["BL"], c["BR"]]
        A = []
        for (u0, v0), (x0_, y0_) in zip(src, dst):
            A.append([u0, v0, 1, 0, 0, 0, -x0_ * u0, -x0_ * v0, -x0_])
            A.append([0, 0, 0, u0, v0, 1, -y0_ * u0, -y0_ * v0, -y0_])
        Hm = np.linalg.svd(np.array(A, float))[2][-1].reshape(3, 3)
        for i, row in enumerate(rows):
            for j, code in enumerate(row):
                hp = Hm @ np.array([j, i, 1.0])
                p = hp[:2] / hp[2]
                cx, cy = o(p[0]), o(p[1])
                cx0, cy0 = cx, cy
                ok = False
                for _ in range(4 if card.get("refine", True) else 0):  # refine on the swatch blob
                    x0, x1, y0, y1 = int(cx - 1.15 * R), int(cx + 1.15 * R), int(cy - 1.15 * R), int(cy + 1.15 * R)
                    win = img[y0:y1, x0:x1]
                    yy, xx = np.mgrid[y0:y1, x0:x1]
                    inside = (xx - cx) ** 2 + (yy - cy) ** 2 <= (1.15 * R) ** 2
                    ref = np.median(win[~inside], axis=0) if (~inside).any() else white
                    m = paper_dist_mask(win, ref) & inside
                    if m.sum() < 0.45 * np.pi * R * R:
                        break
                    cx, cy, ok = xx[m].mean(), yy[m].mean(), True
                if np.hypot(cx - cx0, cy - cy0) > 0.6 * R:  # drifted towards a neighbour: trust the grid
                    cx, cy, ok = cx0, cy0, False
                r = 0.5 * R
                x0, x1, y0, y1 = int(cx - r), int(cx + r) + 1, int(cy - r), int(cy + r) + 1
                win = img[y0:y1, x0:x1]; yy, xx = np.mgrid[y0:y1, x0:x1]
                px = win[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r]
                lum = px @ np.array([0.2126, 0.7152, 0.0722])
                lo, hi = np.percentile(lum, [5, 70])
                keep = px[(lum >= lo) & (lum <= hi)]
                rgb = np.median(keep if len(keep) > 20 else px, axis=0)
                if LOCAL:  # ring of card paper just outside the swatch
                    rr0, rr1 = 1.1 * R, 1.35 * R
                    x0, x1, y0, y1 = int(cx - rr1), int(cx + rr1) + 1, int(cy - rr1), int(cy + rr1) + 1
                    win = img[y0:y1, x0:x1]; yy, xx = np.mgrid[y0:y1, x0:x1]
                    d2 = (xx - cx) ** 2 + (yy - cy) ** 2
                    ring = win[(d2 >= rr0 ** 2) & (d2 <= rr1 ** 2)]
                    rl = ring @ np.array([0.2126, 0.7152, 0.0722])
                    ring = ring[rl >= np.percentile(rl, 50)]  # brightest half = paper, not paint overflow
                    xyz = to_xyz_local(rgb, np.median(ring, axis=0), tint_card)
                else:
                    xyz = to_xyz(rgb, at=(cx, cy))
                markers.append(dict(code=code, card=card["name"], refined=ok, raw_rgb8=rgb.round(1).tolist(),
                                    clipped_dark=bool(rgb.max() < 8), xyz=xyz.tolist(),
                                    lab=xyz_to_lab(xyz).round(2).tolist(), disp_rgb8=xyz_to_srgb8(xyz)))
                dr.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(0, 255, 0) if ok else (255, 0, 0), width=6)

    if "legend" not in cfg:  # cards-only photo: library measurement
        ov.thumbnail((1800, 1800)); ov.save(os.path.join(out, "overlay.jpg"), quality=85)
        json.dump(dict(report=rep, legend=[], markers=markers), open(os.path.join(out, "result.json"), "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
        print(json.dumps(rep, ensure_ascii=False))
        print("not refined:", [m["code"] for m in markers if not m["refined"]])
        return

    # ---- legend
    lg = cfg["legend"]
    labels = list(lg["labels"]); n = len(labels)
    f0, f1 = np.array(lg["first"], float), np.array(lg["last"], float)
    h = lg["half"]
    legend = []
    for k, lab_txt in enumerate(labels):
        p = f0 + (f1 - f0) * k / (n - 1)
        cx, cy = o(p[0]), o(p[1])
        for _ in range(3):  # refine on the square
            x0, x1, y0, y1 = int(cx - 1.3 * h), int(cx + 1.3 * h), int(cy - 1.3 * h), int(cy + 1.3 * h)
            win = img[y0:y1, x0:x1]
            yy, xx = np.mgrid[y0:y1, x0:x1]
            border = np.concatenate([win[0], win[-1], win[:, 0], win[:, -1]])
            ref = np.median(border, axis=0)
            m = paper_dist_mask(win, ref)
            if m.sum() < 0.5 * (2 * h) ** 2:
                break
            cx, cy = xx[m].mean(), yy[m].mean()
        s = 0.6 * h
        px = img[int(cy - s):int(cy + s), int(cx - s):int(cx + s)].reshape(-1, 3)
        lum = px @ np.array([0.2126, 0.7152, 0.0722])
        cA, cB = px[lum.argmin()], px[lum.argmax()]
        sel = np.ones(len(px), bool)
        for _ in range(10):
            sel = np.linalg.norm(px - cA, axis=1) < np.linalg.norm(px - cB, axis=1)
            if sel.all() or (~sel).all(): break
            cA, cB = px[sel].mean(0), px[~sel].mean(0)
        major = px[sel] if sel.sum() >= (~sel).sum() else px[~sel]
        rgb = np.median(major, axis=0)
        if LOCAL:  # book paper right next to this square (offset given in original px)
            off = lg.get("white_offset", [0, -(h + 26)])
            wx, wy = int(cx + off[0]), int(cy + off[1])
            lw = np.median(img[wy - 10:wy + 10, wx - 10:wx + 10].reshape(-1, 3), axis=0)
            dr.rectangle([wx - 10, wy - 10, wx + 10, wy + 10], outline=(255, 0, 255), width=4)
            xyz = to_xyz_local(rgb, lw, tint_book)
        else:
            xyz = to_xyz(rgb)
        legend.append(dict(label=lab_txt, raw_rgb8=rgb.round(1).tolist(), xyz=xyz.tolist(),
                           lab=xyz_to_lab(xyz).round(2).tolist(), disp_rgb8=xyz_to_srgb8(xyz)))
        dr.rectangle([cx - s, cy - s, cx + s, cy + s], outline=(0, 255, 0), width=6)
        dr.text((cx - s, cy - s - 40), lab_txt, fill=(255, 0, 255))

    ov.thumbnail((1800, 1800)); ov.save(os.path.join(out, "overlay.jpg"), quality=85)

    # ---- black point compensation: legend black -> marker black
    mk = {m["code"]: m for m in markers}
    lgd = {L["label"]: L for L in legend}
    k_src = lgd[cfg["black_label"]]["xyz"][1] / W[1]
    k_dst = mk[cfg["marker_black"]]["xyz"][1] / W[1]
    rep["bpc"] = dict(legend_black_L=lgd[cfg["black_label"]]["lab"][0], marker_black_L=mk[cfg["marker_black"]]["lab"][0],
                      k_src=round(k_src, 4), k_dst=round(k_dst, 4))
    for L in legend:
        xyz = np.array(L["xyz"])
        xyz_b = W * k_dst + (xyz - W * k_src) * (1 - k_dst) / (1 - k_src)
        L["lab_bpc"] = xyz_to_lab(xyz_b).round(2).tolist()
        L["disp_rgb8_bpc"] = xyz_to_srgb8(xyz_b)

    # ---- matching: v1 method vs v2 method on the same photo
    excl = tuple(cfg.get("exclude_prefix", []))
    allm = markers
    pool = [m for m in markers if not m["code"].startswith(excl)]
    lab_all = np.array([m["lab"] for m in allm]); lab_pool = np.array([m["lab"] for m in pool])
    chroma_pool = np.hypot(lab_pool[:, 1], lab_pool[:, 2])
    for L in legend:
        d = de2000(np.array(L["lab"])[None, :], lab_all)
        L["top_v1"] = [dict(code=allm[i]["code"], de=round(float(d[i]), 2)) for i in np.argsort(d)[:5]]
        lb = np.array(L["lab_bpc"])
        C = float(np.hypot(lb[1], lb[2]))
        if C < 6:  # near-neutral: treat as true grey, search only low-chroma markers
            idx = np.where(chroma_pool < 10)[0]
            q = np.array([lb[0], 0.0, 0.0])
            L["rule"] = "neutral"
        else:
            idx = np.arange(len(pool)); q = lb; L["rule"] = ""
        d = de2000(q[None, :], lab_pool[idx])
        L["top"] = [dict(code=pool[idx[i]]["code"], de=round(float(d[i]), 2)) for i in np.argsort(d)[:5]]

    res = dict(report=rep, legend=legend, markers=markers, notes=cfg.get("notes", []))
    json.dump(res, open(os.path.join(out, "result.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(rep, ensure_ascii=False))
    for L in legend:
        v1 = ", ".join(f"{t['code']} {t['de']}" for t in L["top_v1"][:3])
        v2 = ", ".join(f"{t['code']} {t['de']}" for t in L["top"][:3])
        print(f"{L['label']} Lab={L['lab']} bpc={L['lab_bpc']} {L['rule']:7s} | v1: {v1} | v2: {v2}")
    print("not refined:", [m["code"] for m in markers if not m["refined"]],
          "clipped dark:", [m["code"] for m in markers if m["clipped_dark"]])


if __name__ == "__main__":
    main()

