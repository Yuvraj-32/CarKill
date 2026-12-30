"""toy.py — models for the TOY LAND map: everything is built from studded plastic bricks.
Metres, front towards +z. The game merges each model into one mesh (Models.vehicleGeometry), so a
material here is only a colour; 'Paint' is white and takes the colour of each copy."""
import math
from kit import *
import kit

plastic = lambda *c: (c, 0.0, 0.3, None)
kit.MATS.update({'Red': plastic(.62, .02, .02), 'Blue': plastic(.01, .11, .55), 'Yellow': plastic(.90, .52, .01), 'Green': plastic(.02, .30, .05), 'Lime': plastic(.32, .58, .03),
                 'White': plastic(.80, .80, .78), 'Grey': plastic(.36, .38, .40), 'DarkGrey': plastic(.11, .12, .14), 'Black': plastic(.02, .02, .025), 'Brown': plastic(.20, .075, .02),
                 'Orange': plastic(.85, .20, .01), 'Pink': plastic(.80, .18, .38), 'Purple': plastic(.22, .05, .42), 'Sky': plastic(.10, .42, .78)})

def block(x, y, z, w, h, d, m, bevel=.03): return box('b', (x, y + h / 2, z), (w, h, d), m, bevel=bevel)          # standing on y
def disc(x, y, z, r, h, m, n=20, bevel=.03): return loft('d', [[(x + k * math.cos(TAU * i / n), v, z + k * math.sin(TAU * i / n)) for i in range(n)] for k, v in ((r, y), (r, y + h - bevel), (r - bevel, y + h))], m)
def stud(x, y, z, m, r=.3, h=.2, n=8): return disc(x, y, z, r, h, m, n=n, bevel=h * .25)
def studs(o, x, y, z, w, d, m, **kw):      # one stud per metre on a w × d brick
    for i in range(int(w)):
        for j in range(int(d)): o.append(stud(x - w / 2 + .5 + i, y, z - d / 2 + .5 + j, m, **kw))
def brick(o, x, y, z, w, h, d, m): o.append(block(x, y, z, w, h, d, m)); studs(o, x, y + h, z, w, d, m)
def around(n, r, turn=0): return [(r * math.cos(TAU * (i + turn) / n), r * math.sin(TAU * (i + turn) / n)) for i in range(n)]
def done(name, o, ao=.8):
    for p in o:
        for m in p.modifiers:
            if m.type == 'BEVEL': m.segments = 1            # small on screen: one edge is enough
    return finish(name, o, dirt=False, ao_distance=ao, angle=32)

# ---- In the way (radius 1, like the round body the physics uses) ------------------------------
def tower0():                   # stacked round bricks
    o = [disc(0, y, 0, r, .2, m, n=24, bevel=.012) for y, r, m in ((0, .97, 'Red'), (.2, .95, 'Yellow'), (.4, .97, 'Red'), (.6, .95, 'Yellow'), (.8, .72, 'Blue'), (1.0, .70, 'White'), (1.2, .45, 'Red'))]
    for n, r, y, m in ((14, .84, .8, 'Yellow'), (9, .58, 1.2, 'White')): o += [stud(x, y, z, m, r=.085, h=.05) for x, z in around(n, r)]
    o += [stud(x, 1.4, z, 'Red', r=.085, h=.05) for x, z in around(5, .26)] + [stud(0, 1.4, 0, 'Yellow', r=.12, h=.16)]
    return done('tower0', o, .3)
def tower1():                   # a round fort: rings of single bricks, every row half a brick further
    o = [disc(0, 0, 0, .72, .98, 'DarkGrey', n=16)]
    for row in range(5):
        for k in range(9):
            a = TAU * (k + row * .5) / 9; c, s = math.cos(a), math.sin(a); m = ('Blue', 'White')[(k + row) % 2 if row % 2 else k % 3 == 0]
            p = lambda u, v, y: (c * v - s * u, y, s * v + c * u); y0, y1 = row * .19, row * .19 + .182
            if row == 4 and k % 2: continue
            o.append(loft('w', [[p(-.31, .70, y), p(.31, .70, y), p(.30, .93, y), p(-.30, .93, y)] for y in (y0, y1)], m, smooth=False, bevel=.012))
            if row >= 3:
                for u in (-.15, .15): q = p(u, .82, y1); o.append(stud(*q, m, r=.07, h=.045))
    o += [tube('pole', [(0, .9, 0), (0, 1.75, 0)], .025, 'White', n=6), make('flag', [(0, 1.72, 0), (0, 1.42, 0), (.46, 1.57, 0)], [(0, 1, 2)], 'Red', smooth=False, solidify=.03)]
    o += [stud(x, .98, z, 'DarkGrey', r=.07, h=.045) for x, z in around(7, .5)]
    return done('tower1', o, .3)
def tower2():                   # a big brick duck on a round plate
    o = [disc(0, 0, 0, .97, .14, 'Sky', n=24, bevel=.012)] + [stud(x, .14, z, 'Sky', r=.07, h=.045) for x, z in around(16, .86)]
    for x, y, z, w, h, d, m in ((0, .14, -.04, .92, .2, 1.24, 'Yellow'), (0, .34, -.06, 1.04, .22, 1.34, 'Yellow'), (0, .56, -.18, .88, .18, 1.02, 'Yellow'), (0, .74, -.56, .5, .13, .3, 'Yellow'), (0, .74, .24, .56, .22, .56, 'Yellow'), (0, .96, .24, .6, .26, .6, 'Yellow'), (0, 1.22, .24, .44, .1, .44, 'Yellow'), (0, .98, .62, .36, .1, .24, 'Orange')):
        o.append(block(x, y, z, w, h, d, m, bevel=.014))
    for s in (-1, 1): o += [block(s * .5, .5, -.2, .1, .2, .62, 'Orange', .012), disc(s * .16, 1.06, .53, .001, .001, 'Black', n=4, bevel=0), box('eye', (s * .19, 1.12, .545), (.1, .1, .03), 'Black', .008)]
    o += [stud(x, y, z, 'Yellow', r=.07, h=.045) for x, y, z in [(a, 1.32, .24 + b) for a in (-.11, .11) for b in (-.11, .11)] + [(a, .74, -.18 + b) for a in (-.3, -.1, .1, .3) for b in (-.1,)] + [(a, .87, -.56) for a in (-.12, .12)]]
    return done('tower2', o, .3)

# ---- Trees, 4.5 m ------------------------------------------------------------------------------
def trunk(o, top):
    for i in range(int(top / .5)): o.append(disc(0, i * .5, 0, .4, .48, 'Brown', n=12))
def toytree0():                 # fir: round plates, smaller and smaller
    o = []; trunk(o, 1.5)
    for y, r in ((1.35, 1.7), (1.95, 1.35), (2.55, 1.02), (3.15, .7), (3.75, .4)):
        o.append(disc(0, y, 0, r, .42, 'Paint', n=14)); o.append(disc(0, y + .42, 0, r * .62, .18, 'Paint', n=10, bevel=0))
        n = max(4, round(r * 5)); o += [stud(x, y + .42, z, 'Paint', r=.13, h=.1, n=6) for x, z in around(n, r - .2)]
    o.append(stud(0, 4.35, 0, 'Yellow', r=.2, h=.26)); return done('toytree0', o)
def toytree1():                 # leafy: a ball of bricks with apples
    o = []; trunk(o, 2)
    for x, y, z, w, h, d in ((0, 1.7, 0, 2, .6, 2), (0, 2.3, 0, 3, .6, 3), (0, 2.9, 0, 3, .6, 3), (0, 3.5, 0, 2, .6, 2)): o.append(block(x, y, z, w, h, d, 'Paint'))
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            if abs(a) == 1 or abs(b) == 1: o.append(stud(a, 3.5, b, 'Paint', r=.27, h=.18))
    studs(o, 0, 4.1, 0, 2, 2, 'Paint', r=.27, h=.18)
    for x, y, z in ((1.55, 2.6, .5), (-1.55, 3.1, -.4), (.4, 3.2, 1.55), (-.7, 2.55, 1.55), (.6, 2.6, -1.55), (-.3, 3.15, -1.55)): o.append(box('apple', (x, y, z), (.3, .3, .3), 'Red', .06))
    return done('toytree1', o)

# ---- Small things ------------------------------------------------------------------------------
def loose(): o = [block(0, 0, 0, 2, 1.1, 1, 'Paint', .05)]; studs(o, 0, 1.1, 0, 2, 1, 'Paint'); return done('loose', o)
def flower():
    o = [tube('stem', [(0, 0, 0), (0, .55, 0)], .045, 'Green', n=5), stud(0, .55, 0, 'Yellow', r=.12, h=.14, n=6), block(.16, .12, 0, .3, .05, .14, 'Lime', 0)]
    return done('flower', o + [stud(x, .52, z, 'Paint', r=.13, h=.09, n=6) for x, z in around(5, .2)])

# ---- Ramp (10 × 12 × 4 m, up towards +z) and bridge (10 × 30 m, deck at ground level) ----------
def toyramp():
    W, D, H = 5, 6, 4; up = lambda z: (z + D) / (2 * D) * H
    wedge = lambda x0, x1, m, lift=0: loft('w', [[(x, 0, -D), (x, up(-D) + lift, -D), (x, H + lift, D), (x, 0, D)] for x in (x0, x1)], m, smooth=False)
    o = [wedge(-W, W, 'Red')]
    slab = lambda x0, x1, z0, z1, m, e=.02: make('s', [(x0, up(z0) + e, z0), (x1, up(z0) + e, z0), (x1, up(z1) + e, z1), (x0, up(z1) + e, z1)], [(0, 1, 2, 3)], m, smooth=False)
    for s in (-1, 1): o.append(slab(s * 4.1 if s < 0 else 4.1 - 0, s * 5 if s < 0 else 5, -D, D, 'White')) if s > 0 else o.append(slab(-5, -4.1, -D, D, 'White'))
    for z in (-3.6, -.6, 2.4):  # chevrons
        for s in (-1, 1): o.append(make('v', [(0, up(z + 1.6) + .03, z + 1.6), (0, up(z + .6) + .03, z + .6), (s * 2.8, up(z - .8) + .03, z - .8), (s * 2.8, up(z + .2) + .03, z + .2)], [(0, 1, 2, 3)], 'Yellow', smooth=False))
    for k in range(4):          # courses of the bricks it stands on, seen from the sides and the back
        for s in (-1, 1): z0 = -D + 2 * D * (k + .96) / 4; o.append(block(s * (W + .03), k, (z0 + D) / 2, .1, .9, D - z0, ('Blue', 'Yellow')[k % 2], .02))
        o.append(block(0, k, D + .03, 9.8, .9, .1, ('Blue', 'Yellow')[k % 2], .02))
    return done('toyramp', o, 1)
def toybridge():
    o = [block(0, -.5, 0, 10, .5, 24, 'Grey', .02)] + [block(x, 0, 0, .3, .016, 2, 'White', 0) for x in (0,)]
    o += [block(0, 0, z, .3, .016, 2.2, 'White', 0) for z in (-8, -4, 4, 8)]
    for s in (-1, 1):
        for i in range(15): o.append(block(s * 4.8, 0, -14 + i * 2, .4, .62, 1.96, ('Red', 'White')[i % 2])); o += [stud(s * 4.8, .62, -14.5 + i * 2 + k, ('Red', 'White')[i % 2], r=.15, h=.13) for k in (0, 1)]
        for z in (-14.6, 14.6): o += [block(s * 4.8, .62, z, .5, 1.5, .7, 'Yellow'), stud(s * 4.8, 2.12, z, 'Blue', r=.24, h=.3)]
        arch = [(-12, -3)] + [(12 * math.cos(math.pi * (1 - i / 14)), -2.9 + 2.2 * math.sin(math.pi * i / 14)) for i in range(15)] + [(12, -3), (12, -.5), (-12, -.5)]
        o.append(loft('arch', [[(s * x, y, z) for z, y in arch] for x in (4.7, 5)], 'Red', smooth=False))
    return done('toybridge', o, 1.2)

# ---- Around the arena --------------------------------------------------------------------------
def castle():                   # 12 m of wall along x
    o = []
    for k in range(5):
        n = 6; off = (k % 2) * 1
        for i in range(n + (k % 2)):
            x0 = max(-6, -6 + i * 2 - off); x1 = min(6, -4 + i * 2 - off); o.append(block((x0 + x1) / 2, k * 1.2, 0, x1 - x0 - .03, 1.17, 2, ('Grey', 'White')[(i * 7 + k * 3) % 5 == 0]))
    o += [block(0, 6, .15, 12, .5, 2.5, 'Red')]
    for i in range(4): x = -4.5 + i * 3; o.append(block(x, 6.5, .9, 1.7, 1.3, .9, 'Grey')); o += [stud(x + a, 7.8, .9, 'Grey') for a in (-.42, .42)]; o.append(stud(x + 1.5, 6.5, .9, 'Red'))
    for x in (-3, 3): o.append(block(x, 2.6, 1, .5, 1.7, .08, 'Black', 0))
    return done('castle', o, 1.5)
def turret():                   # corner and gate tower, 15 m
    o = [disc(0, k * 1.5, 0, 3.4 - (k % 2) * .08, 1.47, ('Grey', 'White')[k == 3], n=16) for k in range(6)] + [disc(0, 9, 0, 4, .7, 'Red', n=16)]
    for x, z in around(8, 3.5): o.append(block(x, 9.7, z, 1.1, 1.1, 1.1, 'Grey')); o.append(stud(x, 10.8, z, 'Grey'))
    o += [disc(0, 9.7, 0, 2.6, 1.8, 'White', n=14), revolve('roof', [(11.5, 3.1), (12.1, 2.9), (15.6, .15)], (0, 0, 0), 'y', 'Blue', n=14), tube('pole', [(0, 15.4, 0), (0, 18.4, 0)], .1, 'White', n=6), make('flag', [(0, 18.3, 0), (0, 16.7, 0), (2.5, 17.5, 0)], [(0, 1, 2)], 'Yellow', smooth=False, solidify=.12)]
    for a in (0, 1, 2, 3): c, s = math.cos(TAU * a / 4), math.sin(TAU * a / 4); o.append(box('win', (3.38 * s, 6, 3.38 * c), (.9 if not a % 2 else .2, 1.9, .2 if not a % 2 else .9), 'Black', 0))
    return done('turret', o, 1.5)
def hill(name, square, turn):   # radius 1, height 1: terraces with studs
    o = []; n = 4 if square else 12
    for i, r in enumerate((1.0, .82, .64, .45, .26)):
        k = r * (1.18 if square else 1); a = turn * i; ring = [(k * math.cos(TAU * (j + .5) / n + a), k * math.sin(TAU * (j + .5) / n + a)) for j in range(n)]
        o.append(loft('t', [[(x, y, z) for x, z in ring] for y in (i * .2, i * .2 + .2)], 'Paint', smooth=False))
        o += [stud(x, i * .2 + .2, z, 'Paint', r=.045, h=.03, n=6) for x, z in around(max(3, round(r * 11)), r * (.80 if square else .9), .5)]
    return done(name, o, .25)
def cloud(): return done('cloud', [block(x, y, z, w, h, d, 'White', .25) for x, y, z, w, h, d in ((0, 0, 0, 14, 2, 7), (-1, 2, 0, 9, 2, 5), (4.5, 1.6, .5, 4, 1.6, 4), (-1.5, 4, 0, 4, 1.4, 3), (-7, .3, .5, 3, 1.5, 4))] + [stud(x, y, z, 'White', r=.55, h=.4) for x, y, z in ((-4, 4 , 1.4), (2, 4, 1.4), (2, 4, -1.4), (-2.4, 5.4, 0), (-.6, 5.4, 0), (4, 3.2, .5), (5.6, 3.2, .5), (-6.2, 2, 2), (6, 2, -2.2))], 3)
def rainbow():                  # 100 m wide, stands across the river outside
    o = []
    for i, m in enumerate(('Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple')):
        r0, r1, N = 50 - i * 3.2, 50 - i * 3.2 - 3.1, 22
        for k in range(N):      # single bricks, tiny gaps between them
            a, b = math.pi * k / N + .004, math.pi * (k + 1) / N - .004
            o.append(loft('r', [[(r * math.cos(t), r * math.sin(t), z) for r, t in ((r0, a), (r0, b), (r1, b), (r1, a))] for z in (-2.5, 2.5)], m, smooth=False))
    return done('rainbow', o, 2)

# ---- Power-up crates: a 1.8 m brick with its sign on all four sides ---------------------------
SIGNS = {
    'nitro':  [[(-.5, -.45), (0, .02), (.5, -.45), (.5, -.12), (0, .36), (-.5, -.12)], [(-.5, -.02), (0, .45), (.5, -.02), (.5, .28), (0, .74), (-.5, .28)]],
    'repair': [[(-.18, -.55), (.18, -.55), (.18, -.18), (.55, -.18), (.55, .18), (.18, .18), (.18, .55), (-.18, .55), (-.18, .18), (-.55, .18), (-.55, -.18), (-.18, -.18)]],
    'shield': [[(0, -.62), (.32, -.36), (.48, -.02), (.48, .42), (.2, .46), (0, .58), (-.2, .46), (-.48, .42), (-.48, -.02), (-.32, -.36)]],
    'shock':  [[(r * math.cos(TAU * i / 16), r * math.sin(TAU * i / 16)) for i, r in enumerate([.62, .3] * 8)]],
}
def crate(power):
    o = [block(0, 0, 0, 1.8, 1.7, 1.8, 'Paint', .07)] + [stud(a, 1.7, b, 'Paint', r=.3, h=.2, n=10) for a in (-.45, .45) for b in (-.45, .45)]
    for side in range(4):
        c, s = math.cos(TAU * side / 4), math.sin(TAU * side / 4); at = lambda u, v, w: (c * u + s * w, v + .85 - (.14 if power == 'nitro' else 0), -s * u + c * w)
        o.append(loft('panel', [[(c * u + s * w, v + .85, -s * u + c * w) for u, v in ((-.72, -.68), (.72, -.68), (.72, .68), (-.72, .68))] for w in (.89, .93)], 'White', smooth=False))
        for pts in SIGNS[power]: o.append(loft('sign', [[at(u * .92, v * .92, w) for u, v in pts] for w in (.92, .985)], 'Paint', smooth=False))
    return done('crate_' + power, o, .3)

GROUPS = {'toy': lambda: [f() for f in (tower0, tower1, tower2, toytree0, toytree1, loose, flower, toyramp, toybridge, castle, turret, lambda: hill('brickhill0', True, .0), lambda: hill('brickhill1', False, .13), cloud, rainbow)] + [crate(p) for p in SIGNS]}
