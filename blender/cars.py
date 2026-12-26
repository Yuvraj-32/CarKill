"""cars.py — the drivable vehicles. Sizes follow shared/vehicles.mjs."""
import math
from kit import *

SPECS = {'car': dict(W=1.8, L=4.0, R=0.52, w=0.30), 'pickup': dict(W=2.0, L=4.5, R=0.52, w=0.30),
         'van': dict(W=2.3, L=5.0, R=0.52, w=0.30), 'tank': dict(W=2.8, L=5.5, R=0.55, w=0.42)}

def wheel(name, R, w, whitewall=True, heavy=False):
    """One wheel centred on the origin, axle along x, outer face at +x."""
    h = w / 2; n = 40; o = []
    prof = [(-h * .55, R * .60), (-h * .95, R * .70), (-h, R * .84), (-h * .86, R * .955), (-h * .62, R * .985), (0, R * .985), (h * .62, R * .985), (h * .86, R * .955), (h, R * .84), (h * .95, R * .70), (h * .55, R * .60)]
    o.append(revolve('tyre', prof, (0, 0, 0), 'x', 'Rubber', n=n, cap=False))
    lugs = 18 if heavy else 26                                    # tread blocks, staggered left/right
    for k in range(lugs):
        for side in (-1, 1):
            a = TAU * (k + (0.5 if side > 0 else 0)) / lugs; da = TAU / lugs * 0.30; v = []
            for r in (R * .97, R * 1.0):
                for x0, sh in ((side * h * .06, 0), (side * h * .92, .5)):
                    for s in (-1, 1):
                        t = a + s * da + sh * da * side; v.append((x0, r * math.sin(t), r * math.cos(t)))
            o.append(make('lug', v, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], 'Rubber', smooth=False))
    if whitewall: o.append(revolve('ww', [(h * 1.0, R * .66), (h * 1.03, R * .70), (h * 1.035, R * .78), (h * 1.01, R * .815)], (0, 0, 0), 'x', 'Whitewall', n=n, cap=False))
    rim = 'Steel' if heavy else 'Chrome'
    o.append(revolve('rim', [(h * .60, R * .615), (h * .98, R * .655), (h * 1.0, R * .63), (h * .72, R * .585), (h * .45, R * .52), (h * .40, R * .36), (h * .62, R * .30), (h * .66, R * .02)], (0, 0, 0), 'x', rim, n=n, cap=False))
    o.append(revolve('hub', [(h * .6, R * .27), (h * .95, R * .25), (h * 1.12, R * .16), (h * 1.17, R * .01)], (0, 0, 0), 'x', 'Steel' if heavy else 'Chrome', n=20, cap=False))
    o.append(revolve('back', [(-h * .5, R * .6), (-h * .2, R * .3), (-h * .3, R * .02)], (0, 0, 0), 'x', 'DarkMetal', n=n, cap=False))
    for k in range(6):
        a = TAU * k / 6; o.append(revolve('nut', [(h * .45, .024), (h * .70, .022), (h * .72, .001)], (0, R * .40 * math.sin(a), R * .40 * math.cos(a)), 'x', 'Steel', n=6, cap=False))
    f = finish(name, o, dirt=False, ao_distance=0.12); return f

def fender(zc, R, xin, xout, a0, a1, tail=None, h=.12, side=1, lift=.10, e=.8):
    """Pressed-steel fender from xin (at the body) to xout: a closed shell arching over the
    wheel that can flow on into a tail (z, y)."""
    path = []; rr = R + lift; n = 24
    for i in range(n):
        a = math.radians(a0 + (a1 - a0) * i / (n - 1)); path.append((zc + rr * math.cos(a), R + rr * math.sin(a), math.cos(a), math.sin(a)))
    if tail:
        z0, y0, nz, ny = path[-1]
        for i in range(1, 9):
            t = i / 8; path.append((z0 + (tail[0] - z0) * t, y0 + (tail[1] - y0) * (1 - (1 - t) ** 2), nz * (1 - t), ny * (1 - t) + t))
    xc, hw, rings = (xin + xout) / 2, (xout - xin) / 2, []
    for i, (z, y, nz, ny) in enumerate(path):
        l = math.hypot(nz, ny) or 1; nz /= l; ny /= l
        k = min(1, .35 + i / 5 * .65, .35 + (len(path) - 1 - i) / 5 * .65); ring = []
        for t, order in ((0, range(13)), (.022, range(12, -1, -1))):
            for j in order:
                p = math.pi * j / 12; up = max(0, h * k * spow(math.sin(p), e) - t); ring.append((side * (xc + (hw - t) * spow(math.cos(p), e)), y + ny * up, z + nz * up))
        rings.append(ring)
    return loft('fender', rings, 'Paint')

def body_loft(keys, e=.60, n=40, count=44):
    """Hull lofted along z from (z, half width, bottom, top) keys. Returns the object and
    surf(z, angle in degrees, offset) giving points on its skin."""
    st = smooth_keys(keys, count); o = loft('body', [ring_xy(z, w, a, b, e, n) for z, w, a, b in st], 'Paint')
    def surf(z, ang, off=.004):
        q = st[-1]
        for a, b in zip(st, st[1:]):
            if b[0] <= z <= a[0]: t = (a[0] - z) / (a[0] - b[0]); q = [u + (v - u) * t for u, v in zip(a, b)]; break
        _, w, y0, y1 = q; a = math.radians(ang); return ((w + off) * spow(math.cos(a), e), (y0 + y1) / 2 + ((y1 - y0) / 2 + off) * spow(math.sin(a), e), z)
    return o, surf

def cabin(keys, e, test, n=72, count=26, ref_y=1.2, bevel=0):
    rings = [ring_xz(y, hw, hl, cz, e, n) for y, hw, hl, cz in smooth_keys(keys, count)]; o = loft('cabin', rings, 'Paint', cap=False)
    windows(o, rings, min(range(count), key=lambda i: abs(rings[i][0][1] - ref_y)), test); return o

def tail_lamp(x, y, z):
    return [revolve('tail', [(.0, .062), (-.05, .058), (-.075, .035), (-.08, .001)], (x, y, z), 'z', 'Taillight', n=14, cap=False), revolve('tailrim', [(.06, .05), (.0, .074), (-.02, .066)], (x, y, z), 'z', 'Chrome', n=14, cap=False)]

def exhaust(pts, r=.042):
    e = pts[-1]; return [tube('exhaust', pts, r, 'Chrome', n=12), revolve('exhole', [(0, r * .85), (.06, r * .7)], (e[0], e[1], e[2] - .004), 'z', 'DarkMetal', n=12)]

def laid_wheel(R, w, pos, tilt):
    """A spare wheel strapped down; tilt = degrees leaned back from lying flat."""
    from mathutils import Matrix
    o = wheel('spare', R, w, whitewall=False); o.matrix_world = Matrix.Translation(B(pos)) @ Matrix.Rotation(math.radians(-tilt), 4, 'X') @ Matrix.Rotation(math.radians(-90), 4, 'Y'); return o

def jerrycan(x, y, z, rot=0):
    o = [box('can', (x, y, z), (.17, .44, .33), 'Canvas', .03)]
    for s in (-1, 1): o.append(tube('x', [(x + .089, y - .14, z - .1 * s), (x + .089, y + .12, z + .1 * s)], .011, 'Canvas', n=5))
    o += [tube('canhandle', [(x, y + .22, z - .09), (x, y + .275, z - .06), (x, y + .275, z + .06), (x, y + .22, z + .09)], .013, 'DarkMetal', n=6), revolve('cap', [(0, .03), (.05, .03), (.055, .002)], (x, y + .21, z + .12), 'y', 'Steel', n=10)]
    return o

def rivets(points, r=.014, axis='x'):
    return [revolve('rivet', [(-.004, r), (.006, r * .8), (.010, r * .1)] if p[0 if axis == 'x' else 2 if axis == 'z' else 1] >= 0 else [(.004, r), (-.006, r * .8), (-.010, r * .1)], p, axis, 'Steel', n=6, cap=False) for p in points]

def seam(points, w=.011):
    """Thin dark panel gap following 3D points."""
    return tube('seam', points, w / 2, 'DarkMetal', n=4)

def headlight(x, y, z, r=.15):
    o = [revolve('bowl', [(-r * 1.5, r * .12), (-r * 1.2, r * .5), (-r * .6, r * .9), (0, r * 1.05), (r * .12, r * 1.08), (r * .16, r * .98), (r * .06, r * .93)], (x, y, z), 'z', 'Chrome', n=24, cap=False),
         revolve('lens', [(r * .05, r * .94), (r * .22, r * .72), (r * .32, r * .4), (r * .36, r * .01)], (x, y, z), 'z', 'Headlight', n=20, cap=False)]
    return o

def ram(L, W, y=.62, spikes=5, heavy=False):
    """Welded steel ram bar with spikes: the business end."""
    z = L / 2 + .42; o = []
    for yy, rr in ((y - .17, .058), (y + .17, .058)):
        pts = [(-W / 2 - .06 + (W + .12) * i / 14, yy, z - .16 * (2 * i / 14 - 1) ** 4) for i in range(15)]
        o.append(tube('bar', pts, rr, 'Steel', n=12))
    for i in range(7 if heavy else 5):
        x = -W * .42 + W * .84 * i / (6 if heavy else 4); o.append(tube('post', [(x, y - .24, z), (x, y + .24, z)], .034, 'Steel', n=8))
    for s in (-1, 1): o.append(box('mount', (s * W * .24, y - .12, z - .28), (.075, .11, .55), 'DarkMetal'))
    for i in range(spikes):
        x = -W * .42 + W * .84 * i / (spikes - 1); yy = y + (.17 if i % 2 else -.17)
        o.append(tube('spike', [(x, yy, z), (x, yy, z + .10), (x, yy, z + .42)], [.052, .046, .003], 'Chrome' if not heavy else 'Steel', n=10))
        o.append(revolve('weld', [(0, .075), (.05, .07), (.065, .05)], (x, yy, z + .03), 'z', 'DarkMetal', n=10, cap=False))
    return o

def underbody(s, y=.36):
    W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = []
    for x in (-.38, .38): o.append(box('rail', (x, y, 0), (.10, .10, L * .92), 'DarkMetal'))
    for z in (zw, -zw):
        o.append(tube('axle', [(-W / 2 - .08, R, z), (W / 2 + .08, R, z)], .05, 'DarkMetal'))
        for x in (-W * .33, W * .33): o.append(tube('spring', [(x, R + .02 + .07 * (1 - (2 * i / 8 - 1) ** 2) * -1 + .07, z - .42 + .84 * i / 8) for i in range(9)], .026, 'Steel', n=6))
    o.append(revolve('diff', [(-.17, .05), (-.1, .14), (0, .165), (.1, .14), (.17, .05)], (0, R, -zw), 'x', 'DarkMetal', n=14))
    o.append(tube('shaft', [(0, R - .02, zw), (0, R - .02, -zw)], .035, 'Steel', n=8))
    return o

def grille(z, y0, y1, hw, bars=11):
    o = []; cy, hh = (y0 + y1) / 2, (y1 - y0) / 2; ring = []
    for i in range(33):
        a = TAU * i / 32; ring.append((hw * spow(math.cos(a), .7), cy + hh * spow(math.sin(a), .7), z + .02))
    o.append(tube('surround', ring, .024, 'Chrome', n=8, cap=False))
    o.append(loft('grillbed', [[(x * .97, cy + (y - cy) * .97, z - .035) for x, y, _ in ring[:-1]], [(x * .02, cy + (y - cy) * .02, z - .03) for x, y, _ in ring[:-1]]], 'DarkMetal', cap=False))
    for i in range(bars):
        x = -hw * .84 + hw * 1.68 * i / (bars - 1); t = max(0, 1 - abs(x / hw) ** 2.86) ** .35 * hh * .95
        o.append(tube('gbar', [(x, cy - t, z), (x, cy, z + .03), (x, cy + t, z)], .0105, 'Chrome', n=6))
    return o

def build_car():
    """Teardrop coupe, late 1930s, with a ram welded on."""
    s = SPECS['car']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s)
    b, hull = body_loft([(1.98, .30, .50, .90), (1.80, .37, .46, .97), (1.35, .47, .44, 1.03), (.85, .58, .42, 1.065), (.45, .70, .41, 1.075), (0, .80, .40, 1.06), (-.6, .83, .40, 1.05), (-1.1, .78, .41, 1.02), (-1.55, .65, .44, .93), (-1.9, .46, .50, .78), (-2.02, .30, .54, .69)]); o.append(b)
    def pane(x, z, y):
        if not 1.11 < y < 1.345: return None
        if z > .15 and abs(x) < .60: return 'screenL' if x < 0 else 'screenR'
        if z < -1.05 and abs(x) < .42: return 'rear'
        if abs(x) > .6 and -.34 < z < .13: return 'door%d' % (x > 0)
        if abs(x) > .6 and -.86 < z < -.42: return 'quarter%d' % (x > 0)
    o.append(cabin([(1.00, .755, 1.03, -.40), (1.09, .735, .985, -.41), (1.20, .695, .90, -.43), (1.30, .645, .80, -.455), (1.375, .575, .68, -.48), (1.425, .475, .54, -.50), (1.45, .33, .37, -.51), (1.462, .15, .17, -.515), (1.465, .02, .02, -.515)], .52, pane))
    for side in (-1, 1):
        m = lambda p: (side * p[0], p[1], p[2])
        o += [fender(zw, R, .42, 1.30, -14, 156, (zw - 1.05, .46), side=side, h=.13), fender(-zw, R, .60, 1.30, 14, 184, side=side, h=.13)]
        o.append(box('board', (side * .97, .425, -.02), (.40, .045, 1.55), 'DarkMetal', .015)); o.append(box('boardtrim', (side * 1.175, .43, -.02), (.018, .055, 1.55), 'Chrome', .005))
        for k in range(6): o.append(box('rib', (side * (.84 + k * .055), .452, -.02), (.016, .012, 1.45), 'Rubber', .003))
        o += headlight(side * .60, .98, 2.12, .15)
        o.append(tube('lampstalk', [(side * .28, .84, 1.82), (side * .58, .95, 1.98)], .03, 'Chrome', n=8))
        for k in range(9): z = 1.42 - k * .075; o.append(tube('louvre', [m(hull(z, a, .006)) for a in (20, 28, 36, 44)], .013, 'DarkMetal', n=6))
        for z in (.33, -.62): o.append(seam([m(hull(z, a)) for a in range(-50, 62, 7)]))
        o.append(tube('belt', [m(hull(1.75 - i * .19, 33, .008)) for i in range(19)], .011, 'Chrome', n=6))
        hx = m(hull(-.50, 24, .02)); o.append(tube('handle', [hx, (hx[0] + side * .02, hx[1], hx[2] + .06), (hx[0], hx[1], hx[2] + .13)], .013, 'Chrome', n=6))
        o += tail_lamp(side * .95, .72, -2.08) + exhaust([(side * .42, .40, -.9), (side * .48, .37, -1.6), (side * .50, .37, -2.26)])
        o.append(tube('mirrorarm', [m(hull(.30, 48)), (side * .86, 1.14, .36)], .010, 'Chrome', n=6)); o.append(revolve('mirror', [(-.02, .02), (-.01, .06), (.012, .062), (.014, .01)], (side * .87, 1.17, .36), 'z', 'Chrome', n=16))
        o.append(tube('stay', [(side * .5, .76, 2.40), (side * .42, .78, 1.9)], .026, 'Steel', n=8))
        o += rivets([m(hull(z, a, .002)) for z in (.42, -.70) for a in (-30, -10, 10)], .012)
    o.append(tube('spine', [hull(1.97 - i * .1, 90, .006) for i in range(15)], .016, 'Chrome', n=6)); o.append(tube('mascot', [(0, .99, 1.86), (0, 1.055, 1.80), (0, 1.075, 1.66)], [.03, .024, .004], 'Chrome', n=8))
    o += grille(2.02, .50, .90, .27)
    o.append(tube('bumperR', [(-.98 + 1.96 * i / 16, .50, -2.26 + .20 * (2 * i / 16 - 1) ** 4) for i in range(17)], .052, 'Chrome', n=10))
    for x in (-.30, .30): o.append(box('brk', (x, .47, -2.10), (.06, .07, .34), 'DarkMetal'))
    o.append(laid_wheel(.40, .18, (0, .90, -1.82), 24))
    for x in (-.12, .12): o.append(tube('strap', [(x, .82, -2.24), (x, .97, -2.10), (x, 1.11, -1.72), (x, .99, -1.42)], .014, 'Leather', n=6))
    o += ram(L, W, .60); return finish('car_body', o)

def build_pickup():
    """1940s half-ton with stake-side bed, roll bar and lamp bar."""
    s = SPECS['pickup']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s, .40)
    b, hull = body_loft([(2.22, .36, .52, 1.06), (2.05, .43, .50, 1.13), (1.6, .52, .48, 1.18), (1.1, .64, .46, 1.21), (.72, .82, .45, 1.22), (.3, .90, .45, 1.21), (-.2, .90, .45, 1.20), (-.52, .88, .46, 1.18)], .55); o.append(b)
    def pane(x, z, y):
        if not 1.25 < y < 1.58: return None
        if z > .5 and abs(x) < .72: return 'screenL' if x < 0 else 'screenR'
        if z < -.3 and abs(x) < .55: return 'rear'
        if abs(x) > .7 and -.18 < z < .50: return 'door%d' % (x > 0)
    o.append(cabin([(1.14, .87, .66, .14), (1.24, .85, .64, .13), (1.40, .82, .60, .11), (1.56, .79, .56, .09), (1.66, .74, .51, .07), (1.72, .62, .42, .06), (1.745, .40, .27, .05), (1.75, .02, .02, .05)], .36, pane, ref_y=1.4))
    zb0, zb1 = -.62, -2.22; mid = (zb0 + zb1) / 2; ln = zb0 - zb1                        # bed
    o.append(box('bedfloor', (0, .80, mid), (1.66, .06, ln), 'DarkMetal'))
    for k in range(9): o.append(box('plank', (-.74 + k * .185, .84, mid), (.172, .03, ln - .06), 'Wood', .005))
    for side in (-1, 1):
        m = lambda p: (side * p[0], p[1], p[2])
        o.append(box('bedside', (side * .84, 1.02, mid), (.05, .42, ln), 'Paint', .012)); o.append(tube('bedrail', [(side * .845, 1.24, zb0), (side * .845, 1.24, zb1)], .035, 'Paint', n=10))
        for k in range(4): z = zb0 - .12 - k * (ln - .24) / 3; o.append(box('stake', (side * .845, 1.32, z), (.06, .42, .07), 'Wood', .008)); o.append(box('pocket', (side * .872, 1.06, z), (.02, .30, .10), 'Steel', .006))
        for y in (1.36, 1.48): o.append(box('slat', (side * .815, y, mid), (.025, .085, ln - .02), 'Wood', .006))
        o += [fender(zw, R, .46, 1.40, -14, 150, (zw - 1.12, .46), side=side, h=.14), fender(-zw, R, .80, 1.40, 8, 176, side=side, h=.14)]
        o.append(box('board', (side * 1.04, .42, .1), (.42, .05, 1.35), 'DarkMetal', .012))
        for k in range(6): o.append(box('rib', (side * (.90 + k * .055), .450, .1), (.016, .012, 1.25), 'Rubber', .003))
        o += headlight(side * .68, 1.06, 2.36, .16); o.append(tube('lampstalk', [(side * .34, .95, 2.05), (side * .66, 1.03, 2.20)], .035, 'Steel', n=8))
        for k in range(7): z = 1.72 - k * .10; o.append(tube('louvre', [m(hull(z, a, .006)) for a in (14, 22, 30, 38)], .017, 'DarkMetal', n=6))
        for z in (.58, -.22): o.append(seam([m(hull(z, a)) for a in range(-55, 62, 6)]))
        hx = m(hull(-.12, 24, .022)); o.append(tube('handle', [hx, (hx[0], hx[1], hx[2] + .14)], .015, 'Chrome', n=6))
        o.append(tube('mirrorarm', [m(hull(.55, 46)), (side * 1.02, 1.36, .62)], .012, 'Steel', n=6)); o.append(box('mirror', (side * 1.05, 1.42, .62), (.14, .20, .03), 'DarkMetal', .01))
        o += tail_lamp(side * .90, .98, -2.26) + exhaust([(side * .70, .5, .3), (side * .93, .62, -.40), (side * .93, 1.1, -.56), (side * .93, 1.86, -.58), (side * .93, 1.95, -.66)], .05)
        o.append(tube('rollbar', [(side * .72, .84, -.76), (side * .70, 1.72, -.76), (side * .60, 1.86, -.76), (0, 1.88, -.76)], .038, 'Steel', n=10)); o.append(tube('rollstay', [(side * .70, 1.74, -.76), (side * .74, .88, -1.55)], .030, 'Steel', n=8))
        for x in (.18, .50): o += headlight(side * x, 1.99, -.70, .085)
        o.append(tube('stay', [(side * .55, .80, 2.62), (side * .46, .90, 2.1)], .03, 'Steel', n=8))
        o += rivets([(side * .866, y, zb0 - .05 - i * .15) for i in range(11) for y in (.86, 1.18)], .011)
    o.append(box('tailgate', (0, 1.02, zb1), (1.66, .42, .05), 'Paint', .012)); o.append(box('tgpress', (0, 1.02, zb1 - .028), (1.2, .22, .02), 'Paint', .01)); o.append(box('headboard', (0, 1.05, zb0), (1.66, .48, .04), 'Paint', .01))
    o.append(tube('spine', [hull(2.2 - i * .1, 90, .006) for i in range(15)], .018, 'Chrome', n=6)); o += grille(2.265, .54, 1.05, .33, 9)
    o.append(box('bumperR', (0, .56, -2.36), (1.9, .16, .07), 'Steel', .02))
    o.append(laid_wheel(.50, .28, (.10, 1.02, -1.62), 0)); o += jerrycan(-.62, 1.08, -1.0) + jerrycan(-.42, 1.08, -1.0); o.append(box('crate', (.45, 1.04, -.95), (.50, .36, .32), 'Wood', .012))
    o += ram(L, W, .66); return finish('pickup_body', o)

def build_van():
    """Riveted armoured delivery van with a loaded roof rack."""
    s = SPECS['van']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s, .42)
    b, hull = body_loft([(2.46, .46, .56, 1.08), (2.30, .56, .52, 1.20), (1.9, .74, .48, 1.27), (1.5, .94, .47, 1.31), (1.2, 1.06, .46, 1.32), (.4, 1.08, .46, 1.32), (-1.2, 1.08, .46, 1.32), (-2.2, 1.07, .48, 1.32), (-2.44, 1.04, .52, 1.30)], .42); o.append(b)
    def pane(x, z, y):
        if not 1.42 < y < 1.80: return None
        if z > 1.0 and abs(x) < .86: return 'screenL' if x < 0 else 'screenR'
        if abs(x) > .9 and .34 < z < .98: return 'door%d' % (x > 0)
        if z < -2.1 and .12 < abs(x) < .70 and y > 1.5: return 'rear%d' % (x > 0)
    o.append(cabin([(1.24, 1.05, 1.88, -.55), (1.40, 1.04, 1.86, -.56), (1.60, 1.02, 1.80, -.59), (1.82, .99, 1.73, -.63), (1.98, .95, 1.67, -.66), (2.07, .86, 1.58, -.68), (2.105, .66, 1.35, -.69), (2.115, .30, .8, -.69), (2.12, .02, .1, -.69)], .24, pane, n=96, ref_y=1.6))
    for side in (-1, 1):
        m = lambda p: (side * p[0], p[1], p[2])
        o += [fender(zw, R, .62, 1.56, -12, 148, (zw - 1.18, .48), side=side, h=.14), fender(-zw, R, .98, 1.56, 10, 178, side=side, h=.14)]
        o.append(box('board', (side * 1.22, .44, -.02), (.40, .05, 1.75), 'DarkMetal', .012))
        o += headlight(side * .82, 1.10, 2.56, .165); o.append(tube('lampstalk', [(side * .46, 1.0, 2.28), (side * .80, 1.07, 2.40)], .035, 'Steel', n=8))
        for z in (1.08, .22): o.append(seam([m(hull(z, a)) for a in range(-60, 62, 6)])); 
        for z, y0, y1 in ((-.35, .74, 1.24), (-1.30, .86, 1.24)):                              # bolted armour plates
            o.append(box('plate', (side * 1.095, (y0 + y1) / 2, z), (.035, y1 - y0, .86), 'Steel', .01)); o += rivets([(side * 1.114, y, z + dz) for y in (y0 + .05, y1 - .05) for dz in (-.37, -.18, 0, .18, .37)], .018)
        o.append(box('uplate', (side * 1.03, 1.62, -.95), (.03, .46, 1.7), 'Steel', .01)); o += rivets([(side * 1.048, y, -.95 + dz) for y in (1.44, 1.80) for dz in (-.78, -.52, -.26, 0, .26, .52, .78)], .018)
        for z in (-.95 - .4, -.95 + .4): o.append(box('slit', (side * 1.05, 1.66, z), (.02, .07, .36), 'DarkMetal', .005))
        for k in range(4): y = 1.47 + k * .095; o.append(tube('winbar', [(side * (1.055 - k * .014), y, .32), (side * (1.055 - k * .014), y, 1.0)], .013, 'Steel', n=6))
        hx = m(hull(.34, 24, .022)); o.append(tube('handle', [hx, (hx[0], hx[1], hx[2] + .15)], .016, 'Chrome', n=6))
        o.append(tube('mirrorarm', [(side * .98, 1.42, 1.1), (side * 1.2, 1.55, 1.2)], .013, 'Steel', n=6)); o.append(box('mirror', (side * 1.23, 1.6, 1.2), (.15, .24, .03), 'DarkMetal', .01))
        o += tail_lamp(side * .92, .98, -2.49) + exhaust([(side * .6, .42, -1.4), (side * .66, .38, -2.0), (side * .68, .38, -2.66)], .052)
        o.append(tube('rackside', [(side * .80, 2.24, .75), (side * .80, 2.24, -2.1)], .024, 'Steel', n=8))
        for k in range(5): z = .7 - k * .68; o.append(tube('rackleg', [(side * .80, 2.05, z), (side * .80, 2.24, z)], .02, 'Steel', n=6))
        o.append(tube('stay', [(side * .62, .84, 2.88), (side * .55, .92, 2.36)], .03, 'Steel', n=8))
    for k in range(8): z = .74 - k * .405; o.append(tube('rackbar', [(-.80, 2.17, z), (.80, 2.17, z)], .018, 'Steel', n=6))
    for x in (-.32, 0, .32): o.append(tube('screenbar', [(x, 1.40, 1.335), (x, 1.80, 1.13)], .016, 'Steel', n=6))
    for y, z in ((1.50, 1.30), (1.68, 1.20)): o.append(tube('screenrow', [(-.80, y, z - .07), (-.4, y, z), (.4, y, z), (.80, y, z - .07)], .014, 'Steel', n=6))
    o.append(laid_wheel(.50, .28, (.18, 2.33, -1.35), 0)); o += jerrycan(-.60, 2.42, -.1) + jerrycan(-.40, 2.42, -.1); o.append(box('crate', (.30, 2.36, .20), (.62, .34, .5), 'Wood', .014))
    o.append(tube('bedroll', [(-.68, 2.31, -1.8), (.66, 2.31, -1.8)], .12, 'Canvas', n=14)); o.append(box('tarp', (-.45, 2.30, -1.05), (.5, .24, .75), 'Canvas', .06))
    o.append(seam([(0, y, -2.445 + max(0, y - 1.3) * .14) for y in (.6, .9, 1.2, 1.3)])); o += grille(2.505, .58, 1.06, .42, 13)
    for y in (.80, 1.12): o.append(tube('hinge', [(-.9, y, -2.46), (-.62, y, -2.47)], .022, 'Steel', n=6)); o.append(tube('hinge', [(.62, y, -2.47), (.9, y, -2.46)], .022, 'Steel', n=6))
    o.append(box('bumperR', (0, .56, -2.60), (2.1, .18, .08), 'Steel', .02)); o += ram(L, W, .70, 6); return finish('van_body', o)

def plate_hull(name, sections, material, bevel=.018):
    """Angular welded hull: sections are (z, [(half width, y) from bottom to top])."""
    rings = [[(x, y, z) for x, y in p] + [(-x, y, z) for x, y in reversed(p)] for z, p in sections]
    return loft(name, rings, material, smooth=False, bevel=bevel)

def build_tank():
    """Four-wheeled armoured car with a real turret: welded plate, rivets and stowage."""
    s = SPECS['tank']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s, .46)
    o.append(plate_hull('hull', [(2.72, [(.95, .62), (1.05, .78), (.92, .98)]), (2.10, [(1.12, .46), (1.30, .82), (1.02, 1.20)]), (1.25, [(1.15, .42), (1.36, .84), (1.10, 1.38)]), (-1.7, [(1.15, .42), (1.36, .84), (1.10, 1.38)]), (-2.45, [(1.10, .50), (1.30, .84), (1.02, 1.26)]), (-2.72, [(.98, .62), (1.12, .84), (.92, 1.10)])], 'Paint'))
    o.append(plate_hull('casemate', [(1.12, [(.86, 1.34), (.74, 1.42)]), (.66, [(.94, 1.34), (.74, 1.66)]), (-1.0, [(.94, 1.34), (.74, 1.66)]), (-1.4, [(.86, 1.34), (.70, 1.42)])], 'Paint'))
    ty, tz = 1.66, -.20                                                                       # turret
    o.append(revolve('race', [(0, .74), (.05, .74), (.05, .66)], (0, ty - .01, tz), 'y', 'DarkMetal', n=32, cap=False))
    oct_ = lambda y, r, f: [(r * f * math.sin(TAU * (k + .5) / 8), y, tz + r * math.cos(TAU * (k + .5) / 8) * 1.12) for k in range(8)]
    o.append(loft('turret', [oct_(ty + .04, .76, 1), oct_(ty + .26, .72, 1), oct_(ty + .40, .54, 1)], 'Paint', smooth=False, bevel=.016))
    o.append(revolve('hatch', [(0, .24), (.05, .24), (.07, .20), (.075, .01)], (-.18, ty + .40, tz - .12), 'y', 'Steel', n=20, cap=False)); o.append(tube('hatchgrip', [(-.27, ty + .47, tz - .12), (-.24, ty + .52, tz - .12), (-.12, ty + .52, tz - .12), (-.09, ty + .47, tz - .12)], .012, 'DarkMetal', n=6))
    o.append(box('mantlet', (0, ty + .20, tz + .84), (.44, .30, .16), 'Steel', .04))
    o.append(tube('barrel', [(0, ty + .20, tz + .8), (0, ty + .20, tz + 1.25), (0, ty + .20, tz + 1.26), (0, ty + .20, tz + 2.30)], [.105, .10, .072, .062], 'Steel', n=18)); o.append(revolve('muzzle', [(-.02, .062), (0, .10), (.09, .105), (.10, .075), (.13, .075), (.14, .105), (.23, .10), (.24, .05), (.14, .045)], (0, ty + .20, tz + 2.28), 'z', 'DarkMetal', n=18, cap=False))
    o.append(tube('mg', [(.30, ty + .22, tz + .66), (.30, ty + .22, tz + 1.12)], .026, 'DarkMetal', n=8)); o += headlight(-.44, ty + .50, tz + .34, .11)
    o.append(box('bustle', (0, ty + .17, tz - .98), (.80, .24, .32), 'Canvas', .05)); o.append(tube('antenna', [(.42, ty + .36, tz - .35), (.44, ty + 1.0, tz - .40), (.50, ty + 1.55, tz - .52)], [.012, .008, .003], 'DarkMetal', n=5))
    for x in (-.40, .40):                                                                     # driver visors
        o.append(box('visor', (x, 1.50, .94), (.50, .16, .06), 'Steel', .015, rx=math.radians(-55))); o.append(box('visorslit', (x, 1.525, .965), (.36, .028, .03), 'Glass', .004, rx=math.radians(-55)))
    for side in (-1, 1):
        o += [fender(z, R, 1.12, 1.94, a, b, side=side, h=.07, lift=.14, e=.45) for z, a, b in ((zw, -2, 172), (-zw, 8, 182))]
        o.append(box('sponson', (side * 1.52, .74, 0), (.46, .36, 1.75), 'Paint', .025)); o.append(box('skirt', (side * 1.775, .72, 0), (.035, .42, 1.8), 'Steel', .01)); o += rivets([(side * 1.794, y, -.8 + i * .2) for i in range(9) for y in (.56, .88)], .02)
        o.append(box('toolbox', (side * 1.52, 1.0, -.45), (.38, .18, .66), 'DarkMetal', .02)); o += jerrycan(side * 1.55, 1.14, .30) + jerrycan(side * 1.36, 1.14, .30)
        o.append(tube('shovel', [(side * 1.16, 1.24, -1.2), (side * 1.16, 1.24, .2)], .020, 'Wood', n=6))
        o += headlight(side * 1.02, 1.17, 2.24, .13); o.append(tube('guard', [(side * .86, 1.05, 2.36), (side * .86, 1.36, 2.36), (side * 1.18, 1.36, 2.36), (side * 1.18, 1.05, 2.36)], .015, 'Steel', n=6))
        o += tail_lamp(side * .98, .98, -2.72); o += exhaust([(side * .98, 1.34, -1.2), (side * .98, 1.44, -1.5), (side * .98, 1.42, -2.5), (side * .98, 1.42, -2.66)], .07)
        for k in range(8): o.append(tube('shield', [(side * .98, 1.42 + .085 * math.sin(a), -1.62 - k * .10 + .085 * 0) if False else (side * .98 + .085 * math.cos(a), 1.43 + .085 * math.sin(a), -1.62 - k * .10) for a in (TAU * q / 12 for q in range(13))], .010, 'DarkMetal', n=4, cap=False))
        o += rivets([(side * (1.355 - .26 * (y - .84) / .54 + .004), y, z) for z in [1.1 - i * .31 for i in range(10)] for y in (.92, 1.30)], .02)
        o.append(tube('tow', [(side * .5, .70, 2.70), (side * .5, .62, 2.86), (side * .5, .76, 2.86), (side * .5, .80, 2.70)], .028, 'Steel', n=8))
    for k in range(7): o.append(box('engvent', (0, 1.395, -1.55 - k * .09), (1.1, .03, .05), 'DarkMetal', .006, rx=math.radians(25)))
    o += rivets([(x, .80, -2.735) for x in (-.8, -.4, 0, .4, .8)], .02, 'z'); o.append(laid_wheel(.44, .24, (0, .98, -2.90), 82))
    o += ram(L, W * .92, .78, 7, heavy=True); return finish('tank_body', o, angle=22)

BUILD = {'car': build_car, 'pickup': build_pickup, 'van': build_van, 'tank': build_tank}
def build_wheel(t):
    s = SPECS[t]; return wheel(t + '_wheel', s['R'], s['w'], whitewall=t in ('car',), heavy=t == 'tank')
