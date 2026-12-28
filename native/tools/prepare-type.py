"""Optional reproduction of the Linux text faces. No network or runtime dependencies.

Use Python with fonttools==4.60.2. Supply a checkout of google/fonts at
d50d12f162efc7bde4ce60f64b03949c56c9f317 as the only argument. Normal
builds load the already prepared assets. Never writes into the input tree.
"""
from hashlib import sha256
from pathlib import Path
import sys
import tempfile

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.ttLib.scaleUpem import scale_upem
from fontTools.varLib.instancer import instantiateVariableFont

sources = {
    "NotoEmoji[wght]": "de6c18832938afc99caf132b39d6a30a19bac7f2e812e28db2535b4608d27551",
    "NotoSans[wdth,wght]": "bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d",
    "NotoSansMono[wdth,wght]": "2cb2adb378a8f574213e23df697050b83c54c27df465a2015552740b2769a081",
    "NotoSansDevanagari[wdth,wght]": "14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e",
}
assets = Path(__file__).resolve().parent.parent / "assets"


def prepare(google_fonts, work):
    holders = []
    for name, digest in sources.items():
        key = name.split("[", 1)[0].lower()
        root = google_fonts / "ofl" / key
        path = root / (name + ".ttf")
        if sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Unexpected source {path}")
        license_text = (root / "OFL.txt").read_text()
        if license_text.splitlines()[0] not in holders:
            holders.append(license_text.splitlines()[0])
        font = TTFont(path, recalcTimestamp=False)
        axes = {a.axisTag: a.defaultValue for a in font["fvar"].axes}
        instantiateVariableFont(font, axes, inplace=True, optimize=False)
        if font["head"].unitsPerEm != 1000:
            scale_upem(font, 1000)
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

    # All source faces are distributed under OFL 1.1.
    credits = "\n".join(holders)
    terms = "\n".join(line.rstrip() for line in license_text.splitlines()[1:])
    (assets / "Point-Fonts-LICENSE").write_text(credits + "\n" + terms + "\n")
    for variant, paths in [
        ("Text", ("notosans", "notoemoji")),
        ("Mono", ("notosansmono", "notosansdevanagari", "notoemoji")),
    ]:
        merged = Merger().merge([str(work / f"{p}.ttf") for p in paths])
        merged.recalcTimestamp = False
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
        assert all(ord(c) in cmap for c in "ABCéλह🚦💻")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        prepare(Path(sys.argv[1]), Path(tmp))
