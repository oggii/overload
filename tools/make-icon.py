"""Draws the Overload app icon (rune ring on indigo) as a 1024 px PNG. usage: python tools/make-icon.py <out.png>
Then: npx tauri icon <out.png>"""
import sys
from PIL import Image, ImageDraw

S = 4096  # supersample, then downscale for clean edges
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
INK = (22, 24, 48, 255)
RUNE = (116, 196, 255, 255)
ARCANE = (168, 120, 240, 255)

d.rounded_rectangle([S * 0.04, S * 0.04, S * 0.96, S * 0.96], radius=S * 0.2, fill=INK)
c = S / 2
def ring(r, w, col):
    d.ellipse([c - r, c - r, c + r, c + r], outline=col, width=int(w))
ring(S * 0.36, S * 0.035, RUNE)
ring(S * 0.285, S * 0.012, ARCANE)
# the rune ᚱ (Raido), drawn as strokes: stem, bowl, leg
w = int(S * 0.055)
x0, top, bot = c - S * 0.085, c - S * 0.19, c + S * 0.19
mid = c - S * 0.005
x1 = c + S * 0.1
d.line([(x0, top), (x0, bot)], fill=RUNE, width=w)
d.line([(x0, top), (x1, (top + mid) / 2)], fill=RUNE, width=w)
d.line([(x1, (top + mid) / 2), (x0, mid)], fill=RUNE, width=w)
d.line([(x0, mid), (x1, bot)], fill=RUNE, width=w)
for (x, y) in [(x0, top), (x0, bot), (x1, (top + mid) / 2), (x0, mid), (x1, bot)]:
    d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=RUNE)

img.resize((1024, 1024), Image.LANCZOS).save(sys.argv[1])
print('wrote', sys.argv[1])
