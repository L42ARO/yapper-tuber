# Builds media/banner.png from media/rig-greenscreen.png, a green-screen
# screenshot of the rig.
# Usage: python media/make-banner.py media/rig-greenscreen.png media/banner.png
import sys
from PIL import Image, ImageDraw, ImageFont

src, out = sys.argv[1], sys.argv[2]
GREEN = (0, 255, 51)
INK = (22, 22, 22)
PAPER = (255, 253, 248)
SHADOW = (0, 120, 24)
W, H = 1280, 300

banner = Image.new("RGB", (W, H), GREEN)

# Our guy: crop the screenshot around the bubble and body, scale to the
# banner height, and pin him to the right edge. Same green, so no seam.
shot = Image.open(src).convert("RGB")
crop = shot.crop((280, 60, 1007, 800))
scale = H / crop.height
guy = crop.resize((round(crop.width * scale), H), Image.LANCZOS)
banner.paste(guy, (840, 0))

d = ImageDraw.Draw(banner)
F = "C:/Windows/Fonts/"
title_font = ImageFont.truetype(F + "ariblk.ttf", 122)
line_font = ImageFont.truetype(F + "comicbd.ttf", 29)

# Title: white letters, thick black outline, hard offset shadow (bubble style).
x0, y0 = 150, 28
title = "YAPPER"
for dx, dy, fill, stroke in [(7, 8, SHADOW, SHADOW), (0, 0, PAPER, INK)]:
    d.text((x0 + dx, y0 + dy), title, font=title_font, fill=fill, stroke_width=8, stroke_fill=stroke)

# Acronym, two lines, initials picked out like the title.
lines = [["Your ", "Artificial ", "Persona"], ["with ", "Pose ", "Estimation and ", "Rambling"]]
caps = {(0, 0), (0, 1), (0, 2), (1, 1), (1, 2), (1, 3)}
y = 190
for li, words in enumerate(lines):
    x = x0 + 6
    for wi, word in enumerate(words):
        if (li, wi) in caps:
            first, rest = word[0], word[1:]
            d.text((x, y), first, font=line_font, fill=PAPER, stroke_width=3, stroke_fill=INK)
            x += d.textlength(first, font=line_font) + 2
            d.text((x, y), rest, font=line_font, fill=INK)
            x += d.textlength(rest, font=line_font)
        else:
            d.text((x, y), word, font=line_font, fill=INK)
            x += d.textlength(word, font=line_font)
    y += 40

banner.save(out, optimize=True)
print(banner.size, "guy width", guy.width)
