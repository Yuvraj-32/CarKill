"""Draws the app icon from the supercar picture into every size Android wants.  python icon.py"""
import os
from PIL import Image, ImageDraw, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__)); RES = os.path.join(HERE, 'android/app/src/main/res')
car = Image.open(os.path.join(HERE, '../client/assets/thumbs/super.webp')).convert('RGBA'); car = car.crop(car.getbbox())

def background(n):
    im = Image.new('RGB', (n, n)); px = im.load()
    for y in range(n):
        t = y / n
        for x in range(n): px[x, y] = tuple(int(a + (b - a) * t) for a, b in zip((18, 10, 44), (226, 84, 26)))
    glow = Image.new('L', (n, n), 0); ImageDraw.Draw(glow).ellipse((n * .28, n * .30, n * .72, n * .74), fill=230)
    im.paste((255, 196, 92), (0, 0), glow.filter(ImageFilter.GaussianBlur(n * .035)))
    ImageDraw.Draw(im).rectangle((0, n * .62, n, n), fill=(24, 14, 26)); return im

def foreground(n, width):
    w = int(n * width); c = car.resize((w, int(car.height * w / car.width)), Image.LANCZOS)
    im = Image.new('RGBA', (n, n)); im.alpha_composite(c, ((n - w) // 2, int(n * .665) - c.height)); return im

for name, k in dict(mdpi=1, hdpi=1.5, xhdpi=2, xxhdpi=3, xxxhdpi=4).items():
    d = os.path.join(RES, 'mipmap-' + name); big = int(108 * k); small = int(48 * k)
    foreground(big, .60).save(os.path.join(d, 'ic_launcher_foreground.png')); background(big).save(os.path.join(d, 'ic_launcher_background.png'))
    full = background(big).convert('RGBA'); full.alpha_composite(foreground(big, .60)); e = int(big / 6); full = full.crop((e, e, big - e, big - e)).resize((small * 4, small * 4), Image.LANCZOS)
    for file, r in (('ic_launcher', .22), ('ic_launcher_round', .5)):
        m = Image.new('L', full.size, 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, full.width - 1, full.height - 1), int(full.width * r), fill=255)
        o = full.copy(); o.putalpha(m); o.resize((small, small), Image.LANCZOS).save(os.path.join(d, file + '.png'))
        if name == 'xxxhdpi' and r == .22: o.save(os.path.join(os.environ.get('TEMP', '.'), 'icon_preview.png'))
