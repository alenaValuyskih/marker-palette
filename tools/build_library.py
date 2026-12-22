"""Build data/library.json from measurement results (tools/measure/match2.py outputs).

Usage:
  python -I tools/build_library.py <out_dir> <set_id>=<result.json> [<set_id>=<result.json> ...]

Colours are approximate (phone photos, ΔE ~5): the app uses them only to shortlist candidates.
"""
import json
import os
import sys
from datetime import date

SETS = {
    "infiart": dict(brand="Infiart", name="Infiart 288", note="Liquid Acrylic Marker EMM52001-288"),
    "flysea": dict(brand="Flysea", name="Flysea 240", note="240-color chart"),
}


def flags_for(set_id, code):
    if set_id == "infiart":
        if code.startswith("M"):
            return ["metallic"]          # confirmed: M01 changes colour with viewing angle
        if code.startswith("F"):
            return ["fluo"]              # F*/FP*: looks fluorescent, not confirmed
    return []


def main():
    out_dir = sys.argv[1]
    sets, markers = [], []
    seen = set()
    for arg in sys.argv[2:]:
        set_id, path = arg.split("=", 1)
        res = json.load(open(path, encoding="utf-8"))
        if set_id not in seen:
            sets.append(dict(id=set_id, **SETS[set_id]))
            seen.add(set_id)
        for m in res["markers"]:
            r, g, b = m["disp_rgb8"]
            markers.append(dict(
                set=set_id, code=m["code"],
                lab=[round(v, 1) for v in m["lab"]],
                hex="#%02x%02x%02x" % (r, g, b),
                flags=flags_for(set_id, m["code"]),
            ))
    for s in sets:
        s["count"] = sum(1 for m in markers if m["set"] == s["id"])
    lib = dict(version=date.today().isoformat(), sets=sets, markers=markers)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "library.json"), "w", encoding="utf-8") as f:
        json.dump(lib, f, ensure_ascii=False, separators=(",", ":"))
    print({s["id"]: s["count"] for s in sets}, "markers:", len(markers))


if __name__ == "__main__":
    main()
