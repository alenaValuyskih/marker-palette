"""Demo data for screenshots (?demo=1): page 10 legend from the digital answer, picks made by eye.
Usage: python -I tools/make_demo.py <legend_scan.json> <out tests/demo.json>"""
import json
import sys
import time

leg = json.load(open(sys.argv[1]))
PICKS = {"1": "infiart:S119", "2": "infiart:B1111", "4": "infiart:B276", "5": "infiart:P548", "6": "infiart:P366",
         "8": "infiart:R344", "9": "infiart:R129", "h": "infiart:GY506", "a": "manual:CB906 Languo"}
DONE = {"1", "2", "8"}
now = int(time.time() * 1000)
entries, picks = [], []
for i, (label, v) in enumerate(leg.items()):
    r, g, b = v["disp"]
    pick = None
    if label in PICKS:
        kind, val = PICKS[label].split(":", 1)
        pick = {"markerId": PICKS[label]} if kind != "manual" else {"manual": val}
    eid = f"e{i}"
    entries.append({"id": eid, "label": label, "rgb": v["disp"], "pos": None, "lab": [round(x, 1) for x in v["lab"]],
                    "hex": "#%02x%02x%02x" % (r, g, b), "pick": pick, "done": label in DONE})
    if pick:
        picks.append({"id": f"demo10:{eid}", "lab": entries[-1]["lab"], "markerId": pick.get("markerId"),
                      "manual": pick.get("manual"), "projectId": "demo10", "projectTitle": "Белоснежка, стр. 10",
                      "label": label, "ts": now})
demo = {"projects": [{"id": "demo10", "title": "Белоснежка, стр. 10", "created": now, "updated": now,
                      "entries": entries, "paper": None, "image": None}], "picks": picks}
json.dump(demo, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("demo entries", len(entries), "picks", len(picks))
