import sys, os
from pillow_heif import register_heif_opener
from PIL import Image, ImageOps
register_heif_opener()
out = sys.argv[1]
for pair in sys.argv[2:]:
    name, p = pair.split("=", 1)
    im = Image.open(p); icc = im.info.get("icc_profile")
    print(name, im.size, "icc", len(icc) if icc else None)
    im = ImageOps.exif_transpose(im).convert("RGB")
    im.save(os.path.join(out, name + ".png"), icc_profile=icc)
    pv = im.copy(); pv.thumbnail((1600, 1600)); pv.save(os.path.join(out, name + "_preview.jpg"), quality=90)
