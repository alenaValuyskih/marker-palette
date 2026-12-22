"""Prototype: match Hachette legend swatches against an Infiart swatch card.

Usage: python -I match.py <page1.jpg> <page2.jpg> <legend.jpg> <outdir>
All coordinates below are in DISPLAY pixels of the Read preview (scale 1.1573 to original).
"""
import sys, json, os
import numpy as np
from PIL import Image, ImageOps, ImageDraw, ImageFont

DISP = 1920 / 1659.0  # display -> original pixel scale (same for portrait and landscape)

# ---------------------------------------------------------------- color math
M = np.array([[0.4124564, 0.3575761, 0.1804375],
              [0.2126729, 0.7151522, 0.0721750],
              [0.0193339, 0.1191920, 0.9503041]])
WHITE = M @ np.ones(3)
PAPER_TARGET = 0.88  # linear value the paper is normalised to (≈ L* 95)


def srgb_to_lin(c):
    c = np.asarray(c, dtype=np.float64) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_to_srgb8(lin):
    c = np.clip(np.asarray(lin, dtype=np.float64), 0, 1)
    s = np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)
    return np.round(s * 255).astype(int)


def lin_to_lab(lin):
    xyz = np.asarray(lin) @ M.T
    t = xyz / WHITE
    d = 6 / 29
    f = np.where(t > d ** 3, np.cbrt(t), t / (3 * d * d) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def de2000(lab1, lab2):
    lab1 = np.asarray(lab1, dtype=np.float64); lab2 = np.asarray(lab2, dtype=np.float64)
    L1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    L2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]
    C1 = np.hypot(a1, b1); C2 = np.hypot(a2, b2)
    Cb = (C1 + C2) / 2
    G = 0.5 * (1 - np.sqrt(Cb ** 7 / (Cb ** 7 + 25.0 ** 7)))
    a1p = (1 + G) * a1; a2p = (1 + G) * a2
    C1p = np.hypot(a1p, b1); C2p = np.hypot(a2p, b2)
    h1p = np.degrees(np.arctan2(b1, a1p)) % 360
    h2p = np.degrees(np.arctan2(b2, a2p)) % 360
    dLp = L2 - L1
    dCp = C2p - C1p
    dhp = h2p - h1p
    dhp = np.where(dhp > 180, dhp - 360, np.where(dhp < -180, dhp + 360, dhp))
    dhp = np.where(C1p * C2p == 0, 0, dhp)
    dHp = 2 * np.sqrt(C1p * C2p) * np.sin(np.radians(dhp / 2))
    Lbp = (L1 + L2) / 2
    Cbp = (C1p + C2p) / 2
    hs = h1p + h2p
    hbp = np.where(np.abs(h1p - h2p) <= 180, hs / 2, np.where(hs < 360, (hs + 360) / 2, (hs - 360) / 2))
    hbp = np.where(C1p * C2p == 0, hs, hbp)
    T = (1 - 0.17 * np.cos(np.radians(hbp - 30)) + 0.24 * np.cos(np.radians(2 * hbp))
         + 0.32 * np.cos(np.radians(3 * hbp + 6)) - 0.20 * np.cos(np.radians(4 * hbp - 63)))
    dth = 30 * np.exp(-(((hbp - 275) / 25) ** 2))
    Rc = 2 * np.sqrt(Cbp ** 7 / (Cbp ** 7 + 25.0 ** 7))
    Sl = 1 + 0.015 * (Lbp - 50) ** 2 / np.sqrt(20 + (Lbp - 50) ** 2)
    Sc = 1 + 0.045 * Cbp
    Sh = 1 + 0.015 * Cbp * T
    Rt = -np.sin(np.radians(2 * dth)) * Rc
    return np.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


# Sharma et al. reference pairs
_t = de2000([50, 2.6772, -79.7751], [50, 0, -82.7485]); assert abs(_t - 2.0425) < 1e-3, _t
_t = de2000([50, 2.5, 0], [73, 25, -18]); assert abs(_t - 27.1492) < 1e-3, _t

# ---------------------------------------------------------------- card data
PAGE1 = """R279 F05 R525 R108 FP02 Y311 Y108 Y461 G227 G427 G108 B364
R389 FP03 Ra409 R207 F04 Ya213 GY307 GY376 G212 G448 BG262 B564
R264 R209 R425 R121 O111 Y209 Y105 GY188 G250 G478 BG344 B578
R179 R107 F06 O323 Oa415 Y208 Y104 GY107 G155 G378 BG325 B379
R166 R407 FP05 O423 Oa513 Y109 GY409 Ga508 G148 BG562 BG445 B149
O538 R309 F12 O405 O226 F03 GY310 GY209 BG548 G176 BG425 B166
R129 R409 Ra425 R146 O216 Y115 G508 F02 G183 G4109 BG446 F01
O548 FP04 R448 O311 O116 GY510 GY425 FP01 BG390 BG5109 BG589 B126
O416 Ra489 F07 O510 Y415 GYa411 GY224 GY213 G323 BG144 BG254 B123
O415 R544 R426 O411 Y329 GY411 G545 G511 G225 BG322 BG165 P525
R127 R508 R548 O308 Y410 GY524 GY362 G326 G425 BG307 BG148 B125
O513 Ra524 R327 O522 Y316 GY506 GY578 G328 G325 BG524 B425 B124"""
PAGE2 = """B209 B483 P108 P164 Y344 O107 Y564 O299 O169 P520 N39 M01
B408 P489 P223 Ra564 Y408 O222 O177 O4109 Y169 B105 B153 M02
B409 P579 P244 R546 Y505 O121 Y579 O3100 Y160 B244 B186 M03
B224 P4100 P245 P145 Y443 Y524 O399 O489 Y332 P460 B359 M04
B222 P5115 P246 P124 Y522 Y507 O289 O5115 Y333 P443 P543 M05
B261 P509 F08 R344 Y534 Y508 O388 O1115 Na17 B242 B276 M06
P588 P436 P264 Y320 Y520 Y543 O376 O1108 G289 BG342 B288 M07
P548 P445 P270 Y406 O242 O108 O587 Y488 Y277 GY504 BG398 M08
P455 P348 Pa164 Y146 O305 O224 O363 O187 Y263 GY153 GY193 M09
P471 P345 Pa290 Y143 O104 O124 O479 O186 Y123 P420 P497 M10
P366 P224 P290 Y442 O105 Y562 O490 O193 GY404 N52 B1111 M11
P380 P207 P179 Y422 Y405 Y445 O398 Y153 W01 P442 S119 M12"""

CARDS = [
    dict(name="page1", codes=PAGE1, corners=dict(TL=(260, 313), TR=(1280, 345), BL=(243, 1900), BR=(1325, 1888)),
         paper=[(1372, 700), (1372, 1250), (700, 2035), (1100, 2035), (650, 250)]),
    dict(name="page2", codes=PAGE2, corners=dict(TL=(375, 208), TR=(1484, 210), BL=(345, 1897), BR=(1482, 1897)),
         paper=[(500, 100), (700, 100), (800, 2060), (1200, 2060), (1570, 900)]),
]
LEGEND_LABELS = list("1234567890abcdefhjkmnpqr")
LEGEND_PAPER = [(600, 1480), (1500, 1480), (2090, 1400)]
LEGEND_STRIP_Y = (1368, 1428)
LEGEND_STRIP_X = (100, 2060)

R_CIRCLE = 48  # original px


def load(p):
    im = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
    return np.asarray(im).astype(np.float64)


def o(v):
    return v * DISP


def patch_median(img, pts, r=14):
    px = []
    for (x, y) in pts:
        cx, cy, rr = int(o(x)), int(o(y)), int(o(r))
        px.append(img[cy - rr:cy + rr, cx - rr:cx + rr].reshape(-1, 3))
    return np.median(np.concatenate(px), axis=0)


def refine(img, cx, cy, paper, iters=4):
    R = R_CIRCLE
    h, w, _ = img.shape
    ok = False
    for _ in range(iters):
        x0, x1 = max(0, int(cx - 1.15 * R)), min(w, int(cx + 1.15 * R))
        y0, y1 = max(0, int(cy - 1.15 * R)), min(h, int(cy + 1.15 * R))
        win = img[y0:y1, x0:x1]
        yy, xx = np.mgrid[y0:y1, x0:x1]
        inside = (xx - cx) ** 2 + (yy - cy) ** 2 <= (1.15 * R) ** 2
        m = (np.linalg.norm(win - paper, axis=-1) > 40) & inside
        if m.sum() < 0.45 * np.pi * R * R:
            return cx, cy, ok
        cx, cy, ok = xx[m].mean(), yy[m].mean(), True
    return cx, cy, ok


def sample_disk(img, cx, cy, r):
    h, w, _ = img.shape
    x0, x1, y0, y1 = int(cx - r), int(cx + r) + 1, int(cy - r), int(cy + r) + 1
    win = img[y0:y1, x0:x1]
    yy, xx = np.mgrid[y0:y1, x0:x1]
    px = win[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r]
    lum = px @ np.array([0.2126, 0.7152, 0.0722])
    lo, hi = np.percentile(lum, [5, 70])  # drop glare highlights
    keep = px[(lum >= lo) & (lum <= hi)]
    return np.median(keep if len(keep) > 20 else px, axis=0), float(np.std(lum))


def lab_to_lin(lab):
    L, a, b = lab
    fy = (L + 16) / 116; fx = fy + a / 500; fz = fy - b / 200
    d = 6 / 29
    finv = lambda t: t ** 3 if t > d else 3 * d * d * (t - 4 / 29)
    return np.linalg.solve(M, np.array([finv(fx), finv(fy), finv(fz)]) * WHITE)


# Assumed true colour of the swatch-card paper. Default: neutral white like the colouring page.
# CARD_PAPER_LAB="95.2,1,7" simulates a cream card stock.
_cp = os.environ.get("CARD_PAPER_LAB")
CARD_TARGET = lab_to_lin([float(v) for v in _cp.split(",")]) if _cp else np.full(3, PAPER_TARGET)


def normalise(rgb8, paper8, target=None):
    t = np.full(3, PAPER_TARGET) if target is None else target
    return srgb_to_lin(rgb8) / srgb_to_lin(paper8) * t


def main():
    p1, p2, leg, out = sys.argv[1:5]
    os.makedirs(out, exist_ok=True)
    markers = []
    report = {}
    for card, path in zip(CARDS, [p1, p2]):
        img = load(path)
        paper = patch_median(img, card["paper"])
        report[card["name"] + "_paper_rgb8"] = paper.round(1).tolist()
        rows = [r.split() for r in card["codes"].splitlines()]
        c = {k: np.array(v, float) for k, v in card["corners"].items()}
        ov = Image.fromarray(img.astype(np.uint8)); dr = ImageDraw.Draw(ov)
        for i, row in enumerate(rows):
            for j, code in enumerate(row):
                u, v = j / 11, i / 11
                p = (1 - v) * ((1 - u) * c["TL"] + u * c["TR"]) + v * ((1 - u) * c["BL"] + u * c["BR"])
                cx, cy, ok = refine(img, o(p[0]), o(p[1]), paper)
                rgb, sd = sample_disk(img, cx, cy, 0.5 * R_CIRCLE)
                lin = normalise(rgb, paper, CARD_TARGET)
                markers.append(dict(code=code, card=card["name"], row=i, col=j, refined=ok,
                                    raw_rgb8=rgb.round(1).tolist(), lum_sd=round(sd, 1),
                                    lab=lin_to_lab(lin).round(2).tolist(),
                                    disp_rgb8=lin_to_srgb8(lin).tolist()))
                rr = 0.5 * R_CIRCLE
                dr.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=(0, 255, 0) if ok else (255, 0, 0), width=4)
                dr.text((cx - rr, cy - rr - 14), code, fill=(0, 0, 0))
        ov.thumbnail((1400, 1400)); ov.save(os.path.join(out, f"overlay_{card['name']}.png"))
    codes = [m["code"] for m in markers]
    report["duplicate_codes"] = sorted({x for x in codes if codes.count(x) > 1})

    # ---- legend
    img = load(leg)
    paper = patch_median(img, LEGEND_PAPER)
    report["legend_paper_rgb8"] = paper.round(1).tolist()
    # The legend row is tilted in the photo: rectify a slanted band (original px, measured on overlay).
    X0, X1, H = 120, 2375, 122
    xs = np.arange(X0, X1)
    tops = np.round(1556 - 0.01786 * (xs - 137)).astype(int)
    rowsidx = tops[None, :] + np.arange(H)[:, None]
    strip = img[rowsidx, xs[None, :]]
    mask = np.linalg.norm(strip - paper, axis=-1) > 35
    on = mask.sum(axis=0) > 32
    runs, start = [], None
    for k, f in enumerate(on):
        if f and start is None: start = k
        if not f and start is not None:
            runs.append((start, k)); start = None
    if start is not None: runs.append((start, len(on)))
    runs = [(a, b) for a, b in runs if b - a > 40]
    report["legend_runs"] = len(runs)
    ov = Image.fromarray(img.astype(np.uint8)); dr = ImageDraw.Draw(ov)
    legend = []
    for lab_txt, (a, b) in zip(LEGEND_LABELS, runs):
        wpx = b - a
        ia, ib = int(a + 0.15 * wpx), int(b - 0.15 * wpx)
        rf = mask[:, ia:ib].mean(axis=1) > 0.6
        rws = np.where(rf)[0]
        top, bot = rws.min(), rws.max()
        hh = bot - top
        ya, yb = int(top + 0.12 * hh), int(bot - 0.12 * hh)
        px = strip[ya:yb, ia:ib].reshape(-1, 3)
        y0 = tops[ia]  # for the overlay only
        oy, ox = tops[ia], X0
        # 2-means: keep the majority cluster (drops the printed glyph)
        lum = px @ np.array([0.2126, 0.7152, 0.0722])
        cA, cB = px[lum.argmin()], px[lum.argmax()]
        for _ in range(10):
            dA = np.linalg.norm(px - cA, axis=1); dB = np.linalg.norm(px - cB, axis=1)
            sel = dA < dB
            if sel.all() or (~sel).all(): break
            cA, cB = px[sel].mean(0), px[~sel].mean(0)
        major = px[sel] if sel.sum() >= (~sel).sum() else px[~sel]
        rgb = np.median(major, axis=0)
        lin = normalise(rgb, paper)
        legend.append(dict(label=lab_txt, raw_rgb8=rgb.round(1).tolist(), major_frac=round(max(sel.mean(), 1 - sel.mean()), 2),
                           lab=lin_to_lab(lin).round(2).tolist(), disp_rgb8=lin_to_srgb8(lin).tolist()))
        dr.rectangle([ox + ia, oy + ya, ox + ib, oy + yb], outline=(0, 255, 0), width=3)
        dr.text((ox + ia, oy + ya - 14), lab_txt, fill=(255, 0, 0))
    ov.crop((0, 1383, img.shape[1], 1772)).save(os.path.join(out, "overlay_legend.png"))

    # ---- matching
    mlab = np.array([m["lab"] for m in markers])
    for L in legend:
        d = de2000(np.array(L["lab"])[None, :], mlab)
        idx = np.argsort(d)[:5]
        L["top"] = [dict(code=markers[k]["code"], de=round(float(d[k]), 2)) for k in idx]

    json.dump(dict(report=report, legend=legend, markers=markers), open(os.path.join(out, "result.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False))
    for L in legend:
        print(L["label"], L["disp_rgb8"], "maj", L["major_frac"], " | ", ", ".join(f"{t['code']} {t['de']}" for t in L["top"][:3]))
    bad = [m["code"] for m in markers if not m["refined"]]
    print("not refined:", len(bad), bad)


if __name__ == "__main__":
    main()
