#!/usr/bin/env python3
"""Photo quality check. Reads an image path and prints JSON metrics. Never touches the network."""
import json
import sys

import numpy as np
from PIL import Image, ImageOps

MIN_SHORT_SIDE = 480
MIN_BRIGHTNESS = 45.0
MAX_BRIGHTNESS = 225.0
MIN_SHARPNESS = 40.0


def measure(path):
    with Image.open(path) as im:
        fmt = (im.format or "").upper()
        im = ImageOps.exif_transpose(im).convert("RGB")
        width, height = im.size
        grey = im.convert("L")
        if max(grey.size) > 1200:
            scale = 1200 / max(grey.size)
            grey = grey.resize((max(1, int(grey.width * scale)), max(1, int(grey.height * scale))))
        arr = np.asarray(grey, dtype=np.float32)
    brightness = float(arr.mean())
    contrast = float(arr.std())
    lap = (
        -4 * arr[1:-1, 1:-1]
        + arr[:-2, 1:-1]
        + arr[2:, 1:-1]
        + arr[1:-1, :-2]
        + arr[1:-1, 2:]
    )
    sharpness = float(lap.var())
    return {
        "format": fmt,
        "width": width,
        "height": height,
        "brightness": round(brightness, 1),
        "contrast": round(contrast, 1),
        "sharpness": round(sharpness, 1),
    }


def judge(m):
    problems = []
    if m["format"] not in ("JPEG", "PNG"):
        problems.append("Use a JPEG or PNG photo.")
    if min(m["width"], m["height"]) < MIN_SHORT_SIDE:
        problems.append("The photo is too small. Use one at least 480 pixels on the short side.")
    if m["height"] < m["width"]:
        problems.append("Use a portrait photo that shows you from head to at least the knees.")
    if m["brightness"] < MIN_BRIGHTNESS:
        problems.append("The photo is too dark. Stand somewhere brighter.")
    if m["brightness"] > MAX_BRIGHTNESS:
        problems.append("The photo is washed out. Avoid strong backlight.")
    if m["sharpness"] < MIN_SHARPNESS:
        problems.append("The photo looks blurry. Hold the camera steady and try again.")
    return problems


def main():
    try:
        m = measure(sys.argv[1])
    except Exception:
        print(json.dumps({"ok": False, "problems": ["That file could not be read as an image."]}))
        return
    problems = judge(m)
    m["ok"] = not problems
    m["problems"] = problems
    print(json.dumps(m))


if __name__ == "__main__":
    main()
