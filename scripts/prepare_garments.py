#!/usr/bin/env python3
"""Prepares the storefront garment photos from free Pexels photos.
Downloads are not done here: put the source photos in a folder and pass it as the first argument.
Each output is cropped to one front-facing garment, with no people, and fitted on a 900x1100 light grey canvas.
"""
import sys
from pathlib import Path

from PIL import Image, ImageOps

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "garment-sources")
OUT = Path(__file__).resolve().parent.parent / "public" / "garments"
CANVAS = (900, 1100)
BG = (244, 245, 247)

# product id: (source photo id, crop box as fractions left, top, right, bottom)
ITEMS = {
    "harbour-trench-coat": ("5424917", (0.0, 0.05, 1.0, 0.80)),
    "merino-crewneck": ("12944791", (0.04, 0.0, 0.98, 0.925)),
    "white-t-shirt": ("18257675", (0.15, 0.08, 0.92, 0.88)),
    "sage-hoodie": ("9594679", (0.47, 0.27, 0.86, 1.0)),
    "navy-check-shirt": ("28297697", (0.24, 0.16, 0.76, 0.88)),
    "rose-t-shirt": ("9558761", (0.08, 0.06, 1.0, 0.86)),
}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for pid, (sid, box) in ITEMS.items():
        im = ImageOps.exif_transpose(Image.open(SRC / f"{sid}.jpg")).convert("RGB")
        w, h = im.size
        im = im.crop((int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h)))
        im.thumbnail((CANVAS[0] - 60, CANVAS[1] - 60), Image.LANCZOS)
        canvas = Image.new("RGB", CANVAS, BG)
        canvas.paste(im, ((CANVAS[0] - im.width) // 2, (CANVAS[1] - im.height) // 2))
        canvas.save(OUT / f"{pid}.jpg", quality=88)
        print(pid, sid, im.size)


if __name__ == "__main__":
    main()
