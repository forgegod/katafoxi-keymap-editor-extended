"""Rebuild print assets with fonttools from DejaVu Sans 2.37, in this directory."""
import base64
import io
import json
import sys
from fontTools import subset
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

font = TTFont(sys.argv[1], recalcTimestamp=False)
# Add the missing black hourglass (U+29D7), with the same baseline as other symbols.
pen = TTGlyphPen(None)
pen.moveTo((110, 1450))
for point in [(1470, 1450), (850, 710), (1470, -30), (110, -30), (730, 710)]:
    pen.lineTo(point)
pen.closePath()
font.setGlyphOrder(font.getGlyphOrder() + ["uni29D7"])
font["glyf"]["uni29D7"] = pen.glyph()
font["hmtx"]["uni29D7"] = (1580, 110)
for table in font["cmap"].tables:
    if table.isUnicode() and table.format in (4, 12):
        table.cmap[0x29D7] = "uni29D7"

options = subset.Options()
options.hinting = False
options.layout_features = []
options.name_IDs += [13, 14]
subsetter = subset.Subsetter(options)
ranges = [(32, 0x52F), (0x1E00, 0x1FFF), (0x2000, 0x27FF), (0x2900, 0x2BFF)]
subsetter.populate(unicodes=[c for lo, hi in ranges for c in range(lo, hi + 1)])
subsetter.subset(font)
buffer = io.BytesIO()
font.save(buffer)
with open("PrintSans.base64", "wb") as out:
    out.write(base64.b64encode(buffer.getvalue()) + b"\n")
# The glyph order and advances are part of this exact binary.
metrics = {chr(c): [font.getGlyphID(name), round(font["hmtx"][name][0] * 1000 / font["head"].unitsPerEm)]
           for c, name in font.getBestCmap().items()}
with open("metrics.json", "w") as out:
    json.dump(metrics, out, separators=(",", ":"))
    out.write("\n")
