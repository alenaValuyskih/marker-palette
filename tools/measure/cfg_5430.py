"""Config: IMG_5430 (HEIC) — Infiart card alone, rotated, white sheet on the right. Preview 1200x1600."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from match import PAGE1, PAGE2

base = os.path.dirname(os.path.abspath(__file__))
S = 4284 / 1200.0
cfg = dict(
    image=os.path.join(base, "heic", "IMG_5430.png"), disp_scale=S,
    white=[[1060, 600], [1100, 900], [1060, 1200], [1120, 700]], white_r=10,
    cards=[
        dict(name="page1", codes=PAGE1, r=60, corners=dict(TL=[835, 320], TR=[838, 780], BL=[195, 345], BR=[195, 765])),
        dict(name="page2", codes=PAGE2, r=60, corners=dict(TL=[822, 858], TR=[822, 1315], BL=[185, 840], BR=[155, 1280])),
    ],
    local_white=True,
    card_tint_pairs=[[[930, 560], [990, 560]], [[930, 650], [990, 650]], [[930, 740], [990, 740]]],
)
json.dump(cfg, open(os.path.join(base, "cfg_5430.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("ok")
