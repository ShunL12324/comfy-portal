#!/usr/bin/env python3
"""prepare.py <folder with the originals> <folder with the clips>: makes content/ for the demo server.

The originals stay outside the repository. What this writes is committed, so nobody has to run it to build the server.
Needs Pillow and ffmpeg.
"""
import json
import os
import subprocess
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "content")

# name: (original, size or None for its own shape, set, words that ask for it)
PICTURES = {
    "portrait-1": ("hero", (896, 1152), "portrait", "portrait woman profile face studio graphite closed eyes hair person"),
    "portrait-2": ("hero2", (896, 1152), "portrait", "portrait woman profile face studio graphite hair person"),
    "portrait-3": ("hero3", (896, 1152), "portrait", "portrait woman profile face studio graphite hair person"),
    "portrait-warm": ("portrait", (896, 1152), "portrait-warm", "portrait woman profile face warm amber orange rust backdrop sweater person"),
    "street-1": ("alley", (832, 1248), "street", "street alley lantern rain night umbrella wet reflection city japan"),
    "street-2": ("alley2", (832, 1248), "street", "street alley lantern rain night bicycle wet reflection city japan"),
    "cabin-aurora": ("aurora", (896, 1152), "cabin", "cabin hut house red mountain snow winter aurora northern lights night"),
    "cabin-gold": ("gold", (896, 1152), "cabin", "cabin hut house red mountain snow winter golden sunset"),
    "cabin-spring": ("spring", (896, 1152), "cabin", "cabin hut house red mountain spring summer meadow grass"),
    "cat": ("cat", None, "cat", "cat kitten animal pet window whiskers"),
    "horse": ("horse", None, "horse", "horse beach animal running sunset gallop"),
    "koi": ("koi", None, "koi", "koi fish carp pond animal"),
    "jellyfish": ("jelly", None, "jellyfish", "jellyfish sea ocean underwater deep animal"),
    "dunes": ("dunes", (1280, 720), "dunes", "dune desert sand planet mars moon"),
    "kingfisher": ("kingfisher", None, "kingfisher", "kingfisher bird splash wings feather animal"),
    "forest": ("forest", None, "forest", "forest wood tree moss stream river nature jungle"),
    "library": ("library", None, "library", "library book shelf reading"),
    "ramen": ("ramen", None, "ramen", "ramen food restaurant shop noodle miniature kitchen"),
    "car": ("rally", None, "car", "car rally drive road vehicle racing"),
    "astronaut": ("poppies", None, "astronaut", "astronaut space poppy field"),
    "statue": ("kintsugi", None, "statue", "statue bust marble sculpture greek"),
    "tulip": ("tulip", None, "tulip", "tulip flower petal rose bloom"),
    "vase": ("vase", None, "vase", "vase clay ceramic still life product"),
    "lighthouse": ("beam", None, "lighthouse", "lighthouse beam island coast"),
    "ridges": ("ridges", None, "ridges", "ridge hill mist fog mountain landscape valley"),
    "bubbles": ("glass", None, "bubbles", "bubble glass soap sphere abstract"),
    "pool": ("pool", None, "pool", "pool architecture cactus villa pink modern"),
    "dancer": ("cloth", None, "dancer", "dancer dance silk ballet jump dress"),
    "stairs": ("stair", None, "stairs", "stair spiral concrete building stairwell"),
}
CLIPS = {"dunes": "dunes", "koi": "koi", "jellyfish": "jelly"}


def cover(im, size):
    w, h = size
    k = max(w / im.width, h / im.height)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    x, y = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((x, y, x + w, y + h))


def fit(im, longest):
    k = min(1, longest / max(im.size))
    # Sizes of latents: a multiple of 8.
    return cover(im, tuple(max(8, round(v * k / 8) * 8) for v in im.size))


def save(im, path, quality):
    im.save(path, "JPEG", quality=quality, optimize=True, progressive=True)


def main(art, clips):
    library = []
    for name, (source, size, group, words) in PICTURES.items():
        im = Image.open(os.path.join(art, source + ".jpg")).convert("RGB")
        im = cover(im, size) if size else fit(im, 1152)
        save(im, os.path.join(OUT, "full", name + ".jpg"), 80)
        save(fit(im, 448), os.path.join(OUT, "small", name + ".jpg"), 78)
        library.append({"name": name, "set": group, "width": im.width, "height": im.height, "words": words.split()})
    # A small file for the upscale workflow: its result is four times as large.
    stairs = Image.open(os.path.join(OUT, "full", "stairs.jpg"))
    save(stairs.resize((256, 256), Image.LANCZOS), os.path.join(OUT, "small", "stairs-256.jpg"), 85)
    # The app's own templates open a file of this name, as every ComfyUI has it.
    ridges = Image.open(os.path.join(art, "ridges.jpg")).convert("RGB")
    cover(ridges, (384, 384)).quantize(192, dither=Image.FLOYDSTEINBERG).save(os.path.join(OUT, "full", "example.png"), optimize=True)
    for name, source in CLIPS.items():
        target = os.path.join(OUT, "video", name + ".mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", os.path.join(clips, source + ".mp4"), "-an", "-c:v", "libx264",
                        "-preset", "veryslow", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", target], check=True)
    with open(os.path.join(OUT, "library.json"), "w") as f:
        f.write("[\n" + ",\n".join("  " + json.dumps(p) for p in library) + "\n]\n")


main(*sys.argv[1:3])
