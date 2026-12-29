"""Optional reproduction of the Linux text faces. No network or runtime dependencies.

Use Python with fonttools==4.60.2. Supply a checkout of google/fonts at
d50d12f162efc7bde4ce60f64b03949c56c9f317 as the only argument. Normal
builds load the already prepared assets. Never writes into the input tree.
"""
from hashlib import sha256
from pathlib import Path
import sys
import tempfile

from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.ttLib.scaleUpem import scale_upem
from fontTools.varLib.instancer import instantiateVariableFont

sources = {
    "NotoEmoji[wght]": "de6c18832938afc99caf132b39d6a30a19bac7f2e812e28db2535b4608d27551",
    "NotoSans[wdth,wght]": "bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d",
    "NotoSansMono[wdth,wght]": "2cb2adb378a8f574213e23df697050b83c54c27df465a2015552740b2769a081",
    "NotoSansDevanagari[wdth,wght]": "14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e",
    "NotoSansHebrew[wdth,wght]": "7ef36a2c3593758cdb622e1bdef4f84523e92fbc3ccc667438dd80ff54c2de88",
    "NotoSansArabic[wdth,wght]": "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e",
}
assets = Path(__file__).resolve().parent.parent / "assets"


def prepare(google_fonts, work):
    holders = []
    terms = None
    for name, digest in sources.items():
        key = name.split("[", 1)[0].lower()
        root = google_fonts / "ofl" / key
        path = root / (name + ".ttf")
        if sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Unexpected source {path}")
        license_text = (root / "OFL.txt").read_text()
        common = "\n".join(line.rstrip() for line in license_text.splitlines()[1:])
        if terms is None:
            terms = common
        elif terms != common:
            raise ValueError(f"Different font license terms in {root}")
        if license_text.splitlines()[0] not in holders:
            holders.append(license_text.splitlines()[0])
        font = TTFont(path, recalcTimestamp=False)
        axes = {a.axisTag: a.defaultValue for a in font["fvar"].axes}
        # The Hebrew source defaults to Thin. Match the surrounding text.
        axes["wght"] = 400.0
        instantiateVariableFont(font, axes, inplace=True, optimize=False)
        if font["head"].unitsPerEm != 1000:
            scale_upem(font, 1000)
        if key in ("notosanshebrew", "notosansarabic"):
            # Keep Latin, punctuation and existing shared characters from
            # the base face. Retain shaped forms in GSUB and GPOS tables.
            spans = ([(0x0590, 0x05FF), (0xFB1D, 0xFB4F)]
                     if key == "notosanshebrew" else
                     [(0x0600, 0x06FF), (0x0750, 0x077F), (0x0870, 0x08FF),
                      (0xFB50, 0xFDFF), (0xFE70, 0xFEFF)])
            chosen = [cp for cp in font.getBestCmap()
                      if any(lo <= cp <= hi for lo, hi in spans)]
            options = subset.Options(glyph_names=True, layout_features=["*"])
            options.recalc_timestamp = False
            keep = subset.Subsetter(options=options)
            keep.populate(unicodes=chosen)
            keep.subset(font)
        if key == "notosansdevanagari":
            # Keep the Latin glyphs of the primary mono face. A duplicate
            # mapping would enable a proportional substitution during shaping.
            primary = TTFont(work / "notosansmono.ttf").getBestCmap()
            for table in font["cmap"].tables:
                for cp in primary:
                    table.cmap.pop(cp, None)
        for table in ("vhea", "vmtx", "STAT", "gasp", "prep", "fpgm", "cvt "):
            if table in font:
                del font[table]
        font.save(work / f"{key}.ttf")

    # Keep common programming arrows, math operators and box drawing
    # characters on the same text face as emoji and Latin prose.
    symbols = TTFont(work / "notosansmono.ttf", recalcTimestamp=False)
    existing = set(TTFont(work / "notosans.ttf").getBestCmap())
    existing.update(TTFont(work / "notoemoji.ttf").getBestCmap())
    wanted = [cp for cp in symbols.getBestCmap()
              if 0x2190 <= cp <= 0x25ff and cp not in existing]
    keep = subset.Subsetter(options=subset.Options(glyph_names=True))
    keep.populate(unicodes=wanted)
    keep.subset(symbols)
    symbols.save(work / "symbols.ttf")
    # All source faces are distributed under OFL 1.1.
    credits = "\n".join(holders)
    (assets / "Point-Fonts-LICENSE").write_text(credits + "\n" + terms + "\n")
    for variant, paths in [
        ("Text", ("notosans", "notoemoji", "symbols")),
        ("Mono", ("notosansmono", "notosansdevanagari", "notoemoji")),
    ]:
        paths += ("notosanshebrew", "notosansarabic")
        merged = Merger().merge([str(work / f"{p}.ttf") for p in paths])
        merged.recalcTimestamp = False
        stamp = max(TTFont(work / f"{p}.ttf")["head"].modified for p in paths)
        merged["head"].created = stamp
        merged["head"].modified = stamp
        # Emoji sequences share ZWJ with the text face. Connect the merged
        # ligatures to that glyph and shape them in mixed-script lines too.
        gsub = merged["GSUB"].table
        joiner = merged.getBestCmap()[0x200D]
        emoji = []
        for index, lookup in enumerate(gsub.LookupList.Lookup):
            for subtable in lookup.SubTable:
                sub = getattr(subtable, "ExtSubTable", subtable)
                for ligs in getattr(sub, "ligatures", {}).values():
                    for lig in ligs:
                        if any(g.startswith("uni200D.") for g in lig.Component):
                            lig.Component = [joiner if g.startswith("uni200D.") else g for g in lig.Component]
                            if index not in emoji:
                                emoji.append(index)
        assert emoji
        for record in gsub.FeatureList.FeatureRecord:
            if record.FeatureTag == "ccmp":
                indices = record.Feature.LookupListIndex
                indices.extend(i for i in emoji if i not in indices)
        family = f"Point {variant}"
        names = merged["name"]
        for index, value in {
            0: credits, 1: family, 2: "Regular", 3: f"BP1;{family};Regular",
            4: f"{family} Regular", 6: f"Point{variant}-Regular", 16: family, 17: "Regular",
            13: "Licensed under the SIL Open Font License 1.1. See Point-Fonts-LICENSE.",
        }.items():
            names.removeNames(nameID=index)
            names.setName(value, index, 3, 1, 0x409)
        # Align the emoji column widths to two 600-unit code cells.
        if variant == "Mono":
            for name, (advance, bearing) in merged["hmtx"].metrics.items():
                if advance == 1270:
                    merged["hmtx"].metrics[name] = (1200, bearing - 35)
        out = assets / f"point-{variant.lower()}.ttf"
        merged.save(out)
        cmap = TTFont(out).getBestCmap()
        assert all(ord(c) in cmap for c in "ABCéλह🚦💻→←🚢אורשָׁלוֹםالعربيةمَرْحَبًا")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        prepare(Path(sys.argv[1]), Path(tmp))
