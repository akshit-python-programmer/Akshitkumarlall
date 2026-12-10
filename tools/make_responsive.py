#!/usr/bin/env python3
"""Make right-sized copies of images that the homepage shows far smaller than their source.

usage:  python3 -I tools/make_responsive.py <repo root>
Needs Pillow only. Safe to re-run: it overwrites only the files listed below.
"""
import os, sys
from PIL import Image, ImageOps

REPO = sys.argv[1] if len(sys.argv) > 1 else '.'
A = lambda *p: os.path.join(REPO, 'assets', *p)

def fit(src, dst, width, q=78, square=False):
    im = ImageOps.exif_transpose(Image.open(src))
    im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P') else 'RGB')
    if square:                                   # centre crop to 1:1 first
        s = min(im.size); x, y = (im.width - s) // 2, (im.height - s) // 2
        im = im.crop((x, y, x + s, y + s))
    if im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im.save(dst, 'WEBP', quality=q, method=6)
    print(f'{os.path.relpath(dst, REPO)}  {im.width}x{im.height}  {os.path.getsize(dst) // 1024}K')

fit(A('Vinhack_winner.webp'), A('x', 'vinhack-800.webp'), 800)                      # awards lead photo
fit(A('Vinhack_winner.webp'), A('x', 'vinhack-thumb.webp'), 176, square=True)       # 88px toast thumbnail @2x
fit(A('my projects', 'furti.webp'), A('x', 'furti-900.webp'), 900)                  # project card
fit(A('my projects', 'jeehorizon.webp'), A('x', 'jeehorizon-900.webp'), 900)        # project card
fit(A('me op.jpeg'), A('x', 'contact-avatar.webp'), 160)                           # 72px contact avatar @2x
