"""Draw the app icons: three glossy acrylic dabs on brightened paper. Usage: python -I tools/make_icons.py <icons_dir>"""
import os
import sys
from PIL import Image, ImageDraw, ImageFilter

PAPER = (238, 241, 245)
DABS = [((91, 75, 219), (0.36, 0.40)), ((232, 182, 40), (0.64, 0.40)), ((214, 58, 66), (0.50, 0.64))]


def icon(size):
    s = size * 4  # supersample
    img = Image.new("RGB", (s, s), PAPER)
    r = int(s * 0.17)
    for color, (cx, cy) in DABS:
        x, y = int(cx * s), int(cy * s)
        shadow = Image.new("L", (s, s), 0)
        ImageDraw.Draw(shadow).ellipse([x - r, y - r + s // 60, x + r, y + r + s // 60], fill=70)
        img.paste((150, 155, 170), (0, 0), shadow.filter(ImageFilter.GaussianBlur(s // 80)))
        d = ImageDraw.Draw(img)
        d.ellipse([x - r, y - r, x + r, y + r], fill=color)
        hl = Image.new("L", (s, s), 0)
        ImageDraw.Draw(hl).ellipse([x - int(r * 0.62), y - int(r * 0.7), x - int(r * 0.05), y - int(r * 0.2)], fill=120)
        img.paste((255, 255, 255), (0, 0), hl.filter(ImageFilter.GaussianBlur(s // 90)))
    return img.resize((size, size), Image.LANCZOS)


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    icon(192).save(os.path.join(out, "icon-192.png"))
    icon(512).save(os.path.join(out, "icon-512.png"))
    icon(180).save(os.path.join(out, "apple-touch-icon.png"))
    print("icons ok")


if __name__ == "__main__":
    main()
