#!/usr/bin/env python3
"""Makes web/vendor/fonts/*.woff2 again from the publishers' releases. Development only: needs fontTools 4.69.1 and brotli 1.2.1.
Usage: make.py <Inter-4.1.zip> <adwaita-fonts-51.0.tar.xz> <out folder>. The addresses: web/vendor/fonts/SOURCE.md"""
import hashlib, io, os, sys, tarfile, zipfile
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

PINNED = ["9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e", "fa104ae2c1b96580d322f563ffe8b2dfca5296b0eca4971efd2d8011405123d2"]


def spans(*parts):
    return [c for p in parts for c in (range(p[0], p[1] + 1) if isinstance(p, tuple) else [p])]


# Latin and Latin extended, accents, punctuation, currency, and the few signs a sentence of the portal holds (arrows, a tick)
LATIN = spans((0x20, 0x7E), (0xA0, 0x24F), 0x259, (0x2B0, 0x2FF), (0x300, 0x30C), (0x323, 0x331), (0x1E00, 0x1EFF), (0x2000, 0x209F), (0x20A0, 0x20BF),
              0x2113, 0x2116, 0x2122, 0x2126, (0x2190, 0x2199), 0x2212, 0x2215, 0x2219, 0x221E, 0x2248, (0x2260, 0x2265), 0x25CF, 0x2713, 0x2717, 0xFEFF, 0xFFFD)
SIGN = spans(0x20, (0x30, 0x39), (0x41, 0x5A), (0x61, 0x7A))  # the word APAD beside its block, and the letters of a project's tile


def write(font, letters, features, out):
    o = subset.Options()
    o.flavor, o.layout_features, o.hinting, o.name_IDs = "woff2", features, False, [0, 1, 2, 3, 4, 5, 6, 13, 14]
    s = subset.Subsetter(o)
    s.populate(unicodes=letters)
    s.subset(font)
    subset.save_font(font, out, o)
    print(hashlib.sha256(open(out, "rb").read()).hexdigest(), os.path.getsize(out), os.path.basename(out))


def main(inter_zip, adwaita_tar, out):
    for file, want in zip((inter_zip, adwaita_tar), PINNED):
        if hashlib.sha256(open(file, "rb").read()).hexdigest() != want:
            sys.exit(f"{file} is not the pinned release")
    inter = TTFont(io.BytesIO(zipfile.ZipFile(inter_zip).read("web/InterVariable.woff2")), recalcTimestamp=False)
    # the l with a tail (Inter's own variant cv05) is the standard letter, as in Adwaita Sans, the face the design was drawn in
    gsub, tail = inter["GSUB"].table, {}
    for r in gsub.FeatureList.FeatureRecord:
        if r.FeatureTag == "cv05":
            for i in r.Feature.LookupListIndex:
                for st in gsub.LookupList.Lookup[i].SubTable:
                    tail.update(getattr(getattr(st, "ExtSubTable", st), "mapping", {}))
    for t in inter["cmap"].tables:
        for c, g in list(t.cmap.items()):
            t.cmap[c] = tail.get(g, g)
    inter = instancer.instantiateVariableFont(inter, {"wght": (400, 700)})
    whole = io.BytesIO()  # once written and read, so that the subsetter finds every glyph's variations
    inter.flavor = None
    inter.save(whole)
    whole.seek(0)
    write(TTFont(whole, recalcTimestamp=False), LATIN, ["kern", "mark", "mkmk", "ccmp", "locl", "calt", "case", "tnum"], os.path.join(out, "inter-4.1.woff2"))
    mono = tarfile.open(adwaita_tar).extractfile("adwaita-fonts-51.0/mono/AdwaitaMono-Bold.ttf").read()
    write(TTFont(io.BytesIO(mono), recalcTimestamp=False), SIGN, [], os.path.join(out, "adwaita-mono-bold-51.woff2"))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
