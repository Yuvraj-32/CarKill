"""cars2.py — second set of drivable vehicles, made with the same kit as cars.py."""
import math
from kit import *
from cars import *
from mathutils import Matrix

SPECS.update({'buggy': dict(W=1.5, L=3.5, R=0.50, w=0.36), 'hotrod': dict(W=1.7, L=4.4, R=0.54, w=0.34),
              'monster': dict(W=1.9, L=4.4, R=0.84, w=0.58), 'bus': dict(W=2.4, L=7.0, R=0.56, w=0.34),
              'plough': dict(W=2.4, L=5.4, R=0.62, w=0.42), 'fire': dict(W=2.2, L=6.0, R=0.56, w=0.32),
              'super': dict(W=1.5, L=4.6, R=0.44, w=0.38)})

def coil(x, y0, y1, z, r=.075, wire=.016, turns=7, material='Hazard', lean=(0, 0)):
    n = turns * 10; p = [(x + lean[0] * i / n + r * math.cos(TAU * i / 10), y0 + (y1 - y0) * i / n, z + lean[1] * i / n + r * math.sin(TAU * i / 10)) for i in range(n + 1)]
    return [tube('coil', p, wire, material, n=6), tube('damper', [(x, y0 - .04, z), (x + lean[0], y1 + .04, z + lean[1])], r * .5, 'Chrome', n=10)]

def beacon(x, y, z, r=.10, material='Hazard'):
    return [revolve('bbase', [(0, r * 1.15), (.035, r * 1.15), (.04, r)], (x, y, z), 'y', 'DarkMetal', n=16), revolve('beacon', [(.03, r * .92), (.12, r * .9), (.17, r * .7), (.19, .002)], (x, y, z), 'y', material, n=16, cap=False)]

def seat(x, y, z, w=.40):
    return [box('squab', (x, y + .07, z + .12), (w, .14, .44), 'Leather', .05), box('back', (x, y + .36, z - .13), (w, .56, .13), 'Leather', .05, rx=math.radians(-12)), box('rest', (x, y + .70, z - .22), (w * .6, .16, .10), 'Leather', .04)]

def steering(x, y, z, r=.16):
    ring = [(x + r * math.cos(TAU * i / 20), y + r * math.sin(TAU * i / 20) * .85, z - r * math.sin(TAU * i / 20) * .5) for i in range(21)]
    return [tube('swheel', ring, .016, 'DarkMetal', n=8, cap=False), tube('column', [(x, y, z), (x, y - .16, z + .34)], .018, 'Steel', n=6), tube('spoke', [ring[0], ring[10]], .012, 'Chrome', n=6)]

def ladder(p0, p1, width, rungs, r=.028, material='Wood'):
    """Along z/y from p0 to p1 (y, z), centred on x = 0 … moved by the caller."""
    o = []
    for s in (-1, 1): o.append(tube('stile', [(s * width / 2, *p0), (s * width / 2, *p1)], r, material, n=8))
    for i in range(rungs):
        t = (i + .5) / rungs; y, z = (a + (b - a) * t for a, b in zip(p0, p1)); o.append(tube('rung', [(-width / 2, y, z), (width / 2, y, z)], r * .62, 'Steel', n=6))
    return o

def build_buggy():
    """Beach buggy: tub, roll cage, bare engine hanging out of the back."""
    s = SPECS['buggy']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = []
    for x in (-.30, .30): o.append(tube('rail', [(x, .38, 1.5), (x, .33, .8), (x, .33, -.9), (x, .46, -1.6)], .045, 'DarkMetal'))
    b, hull = body_loft([(1.66, .13, .56, .70), (1.45, .26, .48, .80), (1.05, .40, .40, .92), (.62, .52, .35, .985), (.25, .60, .33, .93), (-.2, .64, .32, .88), (-.6, .63, .33, .88), (-.92, .56, .37, .90), (-1.02, .50, .40, .87)], .62); o.append(b)
    rim = [(.50 * spow(math.cos(TAU * i / 40), .5), .905 + .03 * math.sin(TAU * i / 40), -.24 + .50 * spow(math.sin(TAU * i / 40), .5)) for i in range(41)]
    o.append(loft('pitfloor', [[(x, .895, z) for x, _, z in rim[:-1]], [(x * .02, .90, -.24) for x, _, z in rim[:-1]]], 'DarkMetal', cap=False)); o.append(tube('coaming', rim, .034, 'Leather', n=8, cap=False))
    for x in (-.24, .24): o += seat(x, .86, -.38, .38)
    o += steering(-.24, 1.10, .10)
    o.append(box('screen', (0, 1.13, .44), (1.02, .30, .018), 'Glass', .006, rx=math.radians(-32))); o.append(tube('screenframe', [(-.53, .96, .54), (-.53, 1.28, .35), (.53, 1.28, .35), (.53, .96, .54)], .018, 'Chrome', n=8))
    cage = dict(material='Steel', n=10); r = .036
    for q in (-1, 1):
        o.append(tube('a', [(q * .60, .84, .58), (q * .57, 1.32, .30), (q * .54, 1.60, .04), (q * .54, 1.66, -.50), (q * .50, 1.46, -.86), (q * .38, .84, -1.52)], r, **cage)); o.append(tube('b', [(q * .64, .74, -.56), (q * .54, 1.66, -.50)], r, **cage)); o.append(tube('side', [(q * .60, .98, .48), (q * .66, 1.02, -.05), (q * .62, 1.05, -.54)], r * .85, **cage)); o.append(tube('x', [(q * .62, .88, -.55), (-q * .54, 1.62, -.52)], r * .7, **cage))
        # front arms, coils and wheel housings
        for y, dz in ((.44, .16), (.44, -.16), (.60, .02)): o.append(tube('arm', [(q * .24, y, zw + dz), (q * (W / 2 + .04), R - .04 + (y - .5) * .7, zw)], .024, 'Steel', n=8))
        o += coil(q * .60, .54, .98, zw - .02, .062, .014, 7, 'Hazard', (-q * .24, -.05)); o.append(tube('swing', [(q * .26, .42, -.70), (q * (W / 2 + .03), R, -zw)], .046, 'DarkMetal')); o.append(tube('half', [(q * .10, .50, -1.30), (q * (W / 2 + .06), R, -zw)], .034, 'Steel')); o += coil(q * .62, .56, 1.04, -zw - .02, .07, .015, 7, 'Hazard', (-q * .20, .08))
        o += [fender(zw, R, .78, 1.17, 28, 146, side=q, h=.06, lift=.09), fender(-zw, R, .78, 1.17, 34, 158, side=q, h=.06, lift=.09)]
        for z in (zw, -zw): o.append(tube('fstay', [(q * .72, R + .02, z), (q * .80, R + .36, z - .18)], .016, 'Steel', n=6)); o.append(tube('fstay', [(q * .72, R + .02, z), (q * .80, R + .36, z + .18)], .016, 'Steel', n=6))
        o += headlight(q * .34, .98, 1.32, .13); o.append(tube('lampstalk', [(q * .28, .80, 1.18), (q * .34, .92, 1.24)], .024, 'Chrome', n=8)); o += tail_lamp(q * .44, .86, -1.58)
        for x in (.14, .40): o += headlight(q * x, 1.76, .02, .085)
        o.append(tube('sidebar', [(q * .56, .46, .85), (q * .90, .42, .60), (q * .92, .42, -.58), (q * .50, .46, -.85)], .038, 'Steel', n=10))
        for z in (.35, 0, -.35): o.append(tube('sidestay', [(q * .56, .42, z), (q * .91, .42, z)], .024, 'Steel', n=8))
        for k in range(2):                                                        # flat engine, two finned pots a side
            z = -1.24 - k * .26
            for f in range(5): o.append(revolve('fin', [(0, .105), (.014, .105)], (q * (.19 + f * .036), .62, z), 'x', 'Steel', n=14))
            o.append(box('rocker', (q * .39, .62, z), (.05, .15, .20), 'Chrome', .02)); o.append(tube('header', [(q * .30, .54, z), (q * .34, .38, z - .08), (q * .20, .34, -1.72), (q * .15, .46, -1.86)], .028, 'Chrome', n=8))
        o.append(tube('stinger', [(q * .15, .46, -1.86), (q * .15, .74, -1.96), (q * .16, 1.02, -2.12)], [.036, .055, .068], 'Chrome', n=12)); o.append(revolve('exhole', [(0, .058), (.02, .05)], (q * .16, 1.02, -2.13), 'z', 'DarkMetal', n=12))
        o.append(tube('stay', [(q * .30, .58, 2.12), (q * .28, .52, 1.4)], .026, 'Steel', n=8)); o.append(tube('stripe', [(q * .055, hull(1.55 - i * .1, 90)[1] + .003, 1.55 - i * .1) for i in range(11)], .020, 'Whitewall', n=6))
    o.append(box('case', (0, .60, -1.34), (.34, .34, .60), 'DarkMetal', .04)); o.append(revolve('fanhouse', [(-.10, .16), (-.09, .235), (.07, .235), (.08, .20), (.06, .05)], (0, .92, -1.36), 'z', 'Paint', n=28)); o.append(revolve('pulley', [(-.17, .10), (-.12, .11), (-.10, .06)], (0, .92, -1.36), 'z', 'Chrome', n=20))
    for x in (-.17, .17): o.append(revolve('carb', [(0, .05), (.10, .05), (.11, .085), (.20, .085), (.21, .03)], (x, .80, -1.10), 'y', 'Chrome', n=16))
    o.append(box('roof', (0, 1.675, -.24), (1.02, .025, .62), 'Canvas', .01)); o.append(tube('lampbar', [(-.54, 1.66, .0), (.54, 1.66, .0)], .03, 'Steel', n=8)); o.append(tube('hoop', [(-.54, 1.66, -.50), (.54, 1.66, -.50)], r, **cage))
    o.append(tube('whip', [(.46, 1.5, -.84), (.50, 2.2, -.98), (.56, 2.75, -1.22)], [.012, .009, .004], 'DarkMetal', n=5)); o.append(loft('flag', [[(.555 + .012 * math.sin(k * 1.4) + dx, y, -1.20 - k * .075) for dx, y in ((-.004, 2.44), (.004, 2.44), (.004, 2.72 - k * .02), (-.004, 2.72 - k * .02))] for k in range(6)], 'Taillight', smooth=False))
    o += ram(L, W * .86, .56, 5); return finish('buggy_body', o)

def build_hotrod():
    """Chopped 1932 coupe, no bonnet, blown V8 and lakes pipes."""
    s = SPECS['hotrod']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s, .42)
    b, hull = body_loft([(.52, .50, .44, 1.00), (.40, .56, .42, 1.04), (0, .68, .40, 1.07), (-.45, .74, .39, 1.09), (-1.0, .74, .39, 1.08), (-1.5, .68, .42, 1.02), (-1.95, .54, .48, .90), (-2.12, .40, .54, .80)], .50); o.append(b)
    def pane(x, z, y):
        if not 1.17 < y < 1.36: return None
        if z > -.22 and abs(x) < .54: return 'screenL' if x < 0 else 'screenR'
        if z < -1.2 and abs(x) < .34: return 'rear'
        if abs(x) > .54 and -.90 < z < -.24: return 'door%d' % (x > 0)
    o.append(cabin([(1.03, .70, .74, -.66), (1.12, .685, .72, -.67), (1.24, .655, .67, -.69), (1.36, .61, .60, -.72), (1.42, .54, .51, -.73), (1.46, .40, .36, -.74), (1.475, .18, .16, -.74), (1.478, .02, .02, -.74)], .42, pane))
    nose, shell = body_loft([(1.80, .27, .50, 1.03), (1.77, .30, .47, 1.07), (1.70, .315, .46, 1.085), (1.62, .31, .46, 1.08), (1.58, .28, .49, 1.05)], .62, count=12); o.append(nose); o += grille(1.815, .53, 1.01, .23, 11)
    o.append(revolve('radcap', [(0, .03), (.04, .035), (.05, .015), (.10, .02), (.115, .002)], (0, 1.08, 1.69), 'y', 'Chrome', n=14))
    # engine
    o.append(box('block', (0, .72, 1.05), (.36, .42, .84), 'DarkMetal', .03)); o.append(box('valley', (0, .94, 1.05), (.30, .10, .74), 'Steel', .02))
    for q in (-1, 1):
        m = lambda p: (q * p[0], p[1], p[2])
        o.append(box('head', (q * .25, .90, 1.05), (.20, .15, .80), 'Steel', .02)); o.append(tube('valvecover', [(q * .27, 1.0, .68), (q * .27, 1.0, 1.42)], .075, 'Chrome', n=14))
        for k in range(4):                                                        # zoomie headers sweep out and back
            z = 1.35 - k * .20; o.append(tube('pipe', [(q * .33, .84, z), (q * .44, .82, z - .02), (q * .54, .72, z - .08), (q * .58, .56, z - .22), (q * .62, .50, z - .40)], .034, 'Chrome', n=10))
        o.append(tube('lake', [(q * .62, .50, 1.05), (q * .70, .47, .60), (q * .86, .42, .1), (q * .88, .41, -.75)], [.05, .062, .066, .066], 'Chrome', n=14)); o.append(revolve('exhole', [(0, .056), (.02, .05)], (q * .88, .41, -.77), 'z', 'DarkMetal', n=12))
        o.append(tube('frame', [(q * .30, .52, 2.02), (q * .34, .50, 1.4), (q * .44, .46, .5)], .05, 'Paint', n=10)); o.append(tube('hairpin', [(q * .82, R, zw), (q * .60, .50, .55)], .02, 'Chrome', n=8)); o.append(tube('hairpin', [(q * .82, R + .11, zw), (q * .60, .50, .55)], .02, 'Chrome', n=8))
        o += headlight(q * .56, .98, 1.66, .15); o.append(tube('lampbar', [(q * .28, .72, 1.70), (q * .50, .76, 1.66), (q * .56, .86, 1.60)], .024, 'Chrome', n=8))
        o += [fender(-zw, R, .62, 1.30, 6, 188, (-zw - .60, .40), side=q, h=.14)]
        for z in (-.10, -.98): o.append(seam([m(hull(z, a)) for a in range(-52, 62, 7)]))
        hx = m(hull(-.88, 22, .022)); o.append(tube('handle', [hx, (hx[0], hx[1], hx[2] + .12)], .013, 'Chrome', n=6)); o.append(tube('belt', [m(hull(.42 - i * .15, 40, .008)) for i in range(17)], .013, 'Chrome', n=6))
        o += tail_lamp(q * .50, .74, -2.22); o.append(tube('mirrorarm', [m(hull(.18, 52)), (q * .84, 1.16, .20)], .010, 'Chrome', n=6)); o.append(revolve('mirror', [(-.02, .02), (-.01, .055), (.012, .057), (.014, .01)], (q * .85, 1.18, .20), 'z', 'Chrome', n=16))
        # flame licks along the doors
        for y0, ln, lift in ((.62, 1.05, .10), (.74, 1.45, .06), (.86, 1.15, .10)):
            pts = [m(hull(.40 - ln * t, math.degrees(math.asin(max(-.95, min(.95, spow(((y0 + lift * math.sin(t * 5)) - .74) / .36, 2))))), .006)) for t in (i / 14 for i in range(15))]; o.append(tube('flame', pts, [max(.004, .050 * (1 - t) ** .8) for t in (i / 14 for i in range(15))], 'Hazard', n=8))
        o.append(tube('stay', [(q * .42, .60, 2.56), (q * .30, .54, 1.98)], .028, 'Steel', n=8))
    o.append(box('manifold', (0, 1.03, 1.04), (.24, .09, .60), 'Steel', .02)); o.append(tube('blower', [(0, 1.17, .78), (0, 1.17, 1.30)], .125, 'Chrome', n=18))
    for k in range(7): o.append(tube('blowrib', [(.127 * math.cos(a), 1.17 + .127 * math.sin(a), .82 + k * .073) for a in (math.pi * i / 10 for i in range(11))], .009, 'Steel', n=5))
    o.append(loft('scoop', [[(x * w, y0 + (y1 - y0) * v, z) for x, v in ((-1, 0), (1, 0), (1, .8), (.8, 1), (-.8, 1), (-1, .8))] for z, w, y0, y1 in ((.78, .13, 1.29, 1.38), (.90, .15, 1.29, 1.48), (1.12, .165, 1.29, 1.53), (1.26, .17, 1.30, 1.53))], 'Paint', smooth=False, bevel=.012)); o.append(box('scoopmouth', (0, 1.415, 1.262), (.28, .17, .012), 'DarkMetal', .01))
    for x in (-.09, 0, .09): o.append(revolve('butterfly', [(0, .038), (.012, .038)], (x, 1.415, 1.266), 'z', 'Chrome', n=14))
    for y, r in ((1.17, .10), (.62, .12)): o.append(revolve('pulley', [(0, r), (.07, r), (.08, r * .5)], (0, y, 1.38), 'z', 'Steel', n=20))
    for x, (r0, r1) in ((-1, (.12, .10)), (1, (.12, .10))): o.append(box('belt2', (x * .108, .895, 1.415), (.012, .56, .055), 'Rubber', .003))
    o.append(tube('spreader', [(-.62, .58, 2.0), (0, .55, 2.05), (.62, .58, 2.0)], .024, 'Chrome', n=8)); o.append(tube('bumperR', [(-.74 + 1.48 * i / 12, .52, -2.36 + .10 * (2 * i / 12 - 1) ** 4) for i in range(13)], .035, 'Chrome', n=10))
    o += ram(L, W * .82, .56, 5); return finish('hotrod_body', o)

def build_monster():
    """Lifted pickup on tractor tyres with long-travel coils and chrome stacks."""
    s = SPECS['monster']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; u = .62; o = []
    lift = lambda keys: [(z, w, a + u, b + u) for z, w, a, b in keys]
    b, hull = body_loft(lift([(2.10, .56, .60, 1.02), (1.98, .70, .54, 1.10), (1.5, .80, .52, 1.15), (.9, .86, .50, 1.18), (.4, .90, .50, 1.19), (-.2, .90, .50, 1.19), (-.55, .88, .50, 1.18)]), .40); o.append(b)
    def pane(x, z, y):
        if not 1.25 + u < y < 1.56 + u: return None
        if z > .45 and abs(x) < .70: return 'screenL' if x < 0 else 'screenR'
        if z < -.3 and abs(x) < .55: return 'rear'
        if abs(x) > .7 and -.22 < z < .44: return 'door%d' % (x > 0)
    o.append(cabin([(y + u, *q) for y, *q in ((1.12, .87, .72, .10), (1.24, .85, .68, .08), (1.40, .82, .61, .05), (1.55, .78, .54, .02), (1.64, .72, .48, 0), (1.70, .58, .38, 0), (1.725, .36, .24, 0), (1.73, .02, .02, 0))], .32, pane, ref_y=1.4 + u))
    o.append(box('belly', (0, 1.04, -.1), (.80, .26, 3.5), 'DarkMetal', .04))
    for x in (-.46, .46): o.append(box('rail', (x, 1.02, -.05), (.12, .16, 4.2), 'Steel', .02)); o.append(tube('truss', [(x, .98, 1.5), (x, .74, .5), (x, .74, -.5), (x, .98, -1.5)], .04, 'Steel'))
    zb0, zb1 = -.64, -2.15; mid = (zb0 + zb1) / 2; ln = zb0 - zb1
    o.append(box('bedfloor', (0, 1.36, mid), (1.66, .06, ln), 'DarkMetal')); o.append(box('tailgate', (0, 1.58, zb1), (1.72, .44, .06), 'Paint', .015)); o.append(box('headboard', (0, 1.60, zb0), (1.70, .46, .05), 'Paint', .012))
    for z in (zw, -zw):
        o.append(tube('axle', [(-W / 2 - .06, R, z), (W / 2 + .06, R, z)], .085, 'Steel')); o.append(revolve('diff', [(-.24, .08), (-.14, .20), (0, .235), (.14, .20), (.24, .08)], (0, R, z), 'x', 'Chrome', n=18)); o.append(tube('shaft', [(0, R + .02, z * .85), (0, .98, z * .1)], .04, 'Chrome', n=10))
    for q in (-1, 1):
        m = lambda p: (q * p[0], p[1], p[2])
        o.append(box('bedside', (q * .86, 1.58, mid), (.06, .46, ln), 'Paint', .015)); o.append(tube('bedrail', [(q * .865, 1.82, zb0), (q * .865, 1.82, zb1)], .035, 'Chrome', n=10))
        for z in (zw, -zw):
            for d in (-.17, .17): o += coil(q * .76, R + .05, 1.56, z + d, .080, .018, 8, 'Hazard', (-q * .16, -d * .3))
            o.append(tube('link', [(q * .70, R - .05, z), (q * .40, .92, z * .25)], .036, 'Chrome', n=8))
            o.append(fender(z, R * .96, .74, 1.30, 38, 142, side=q, h=.08, lift=.34, e=.5))
        for k in range(2): o.append(tube('stack', [(q * (.60 + k * .15), 1.40, -.80), (q * (.60 + k * .15), 2.45, -.80), (q * (.60 + k * .15), 2.62, -.90)], .055, 'Chrome', n=14)); o.append(revolve('exhole', [(0, .046), (.015, .04)], (q * (.60 + k * .15), 2.625, -.915), 'z', 'DarkMetal', n=12))
        o += headlight(q * .56, 1.48, 2.12, .13); o += tail_lamp(q * .74, 1.60, -2.20); o.append(tube('step', [(q * .86, 1.12, .55), (q * 1.04, .98, .5), (q * 1.04, .98, -.3), (q * .86, 1.12, -.35)], .032, 'Chrome', n=10))
        for z in (.52, -.24): o.append(seam([m(hull(z, a)) for a in range(-60, 62, 6)]))
        hx = m(hull(-.14, 24, .022)); o.append(tube('handle', [hx, (hx[0], hx[1], hx[2] + .14)], .015, 'Chrome', n=6)); o.append(tube('mirrorarm', [(q * .86, 1.86, .52), (q * 1.04, 1.98, .60)], .012, 'Steel', n=6)); o.append(box('mirror', (q * 1.07, 2.04, .60), (.15, .20, .03), 'DarkMetal', .01))
        for k in range(3): o.append(tube('bolt', [m(hull(1.75 - i * .13, 14 + k * 12 + 5 * ((i + k) % 2), .006)) for i in range(16 - 3 * k)], [max(.005, .030 * (1 - i / (16 - 3 * k))) for i in range(16 - 3 * k)], 'Whitewall', n=6))
        o.append(tube('roll', [(q * .70, 1.40, -.98), (q * .68, 2.36, -.98), (q * .56, 2.48, -.98), (0, 2.50, -.98)], .042, 'Steel')); o.append(tube('rollstay', [(q * .68, 2.36, -.98), (q * .74, 1.44, -1.95)], .034, 'Steel'))
        o.append(tube('stay', [(q * .42, 1.12, 2.62), (q * .46, 1.04, 2.0)], .036, 'Steel', n=8))
        for x in (.13, .38, .63): o += headlight(q * x, 2.44, .42, .088)
    o.append(tube('lampbar', [(-.74, 2.34, .38), (.74, 2.34, .38)], .028, 'Steel', n=8)); o += grille(2.165, 1.24, 1.60, .36, 11)
    o.append(box('bonnetscoop', (0, 1.83, 1.25), (.40, .11, .55), 'Paint', .035)); o.append(box('scoopmouth', (0, 1.835, 1.53), (.32, .07, .012), 'DarkMetal', .008)); o.append(laid_wheel(.50, .28, (0, 1.56, -1.55), 0)); o.append(box('bumperR', (0, 1.16, -2.30), (1.7, .16, .08), 'Steel', .02))
    o += ram(L, W * .95, 1.12, 5, heavy=True); return finish('monster_body', o)

def build_bus():
    """Armoured school bus with a gun-deck roof, barred windows and a stop sign."""
    s = SPECS['bus']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s, .44)
    b, hull = body_loft([(3.42, .50, .60, 1.12), (3.28, .62, .55, 1.24), (2.9, .76, .50, 1.31), (2.5, .92, .49, 1.35), (2.2, 1.08, .48, 1.38), (1.4, 1.15, .48, 1.38), (-1.0, 1.15, .48, 1.38), (-3.1, 1.15, .50, 1.38), (-3.40, 1.11, .54, 1.36)], .36); o.append(b)
    def pane(x, z, y):
        if not 1.52 < y < 1.98: return None
        if z > 2.0 and abs(x) < .92: return 'screenL' if x < 0 else 'screenR'
        if abs(x) > 1.0 and -3.05 < z < 1.95: k = (1.95 - z) / .715; return None if (k % 1) < .13 else 'w%d%d' % (int(k), x > 0)
        if z < -3.1 and .10 < abs(x) < .78: return 'rear%d' % (x > 0)
    o.append(cabin([(1.32, 1.13, 2.79, -.62), (1.50, 1.12, 2.76, -.63), (1.75, 1.10, 2.71, -.66), (2.00, 1.07, 2.66, -.68), (2.14, 1.02, 2.60, -.70), (2.24, .92, 2.50, -.71), (2.30, .72, 2.30, -.72), (2.325, .36, 1.6, -.72), (2.33, .02, .1, -.72)], .16, pane, n=168, ref_y=1.75))
    for q in (-1, 1):
        m = lambda p: (q * p[0], p[1], p[2])
        o += [fender(zw, R, .72, 1.60, -10, 150, (zw - 1.15, .47), side=q, h=.14), box('board', (q * 1.36, .45, -.45), (.44, .05, 3.6), 'DarkMetal', .012), box('boardtrim', (q * 1.585, .455, -.45), (.02, .06, 3.6), 'Steel', .005), fender(-zw, R, 1.06, 1.60, 10, 174, side=q, h=.12)]
        for y in (1.44, 1.22, .78): o.append(box('stripe', (q * 1.155, y, -.75), (.02, .055, 4.6), 'DarkMetal', .006))
        for z0 in (1.0, -.35, ): o.append(box('plate', (q * 1.17, 1.0, z0 - .35), (.035, .34, 1.15), 'Steel', .01)); o += rivets([(q * 1.19, y, z0 - .35 + d) for y in (.87, 1.13) for d in (-.5, -.25, 0, .25, .5)], .018)
        for y in (1.62, 1.76, 1.90): o.append(tube('winbar', [(q * (1.150 - (y - 1.5) * .10), y, 1.92), (q * (1.150 - (y - 1.5) * .10), y, -3.0)], .014, 'Steel', n=6))
        o.append(tube('deckrail', [(q * .92, 2.62, 1.6), (q * .92, 2.62, -3.0)], .026, 'Steel', n=8)); o.append(tube('deckrail2', [(q * .92, 2.46, 1.6), (q * .92, 2.46, -3.0)], .018, 'Steel', n=6))
        for k in range(7): z = 1.6 - k * .766; o.append(tube('deckleg', [(q * .92, 2.20, z), (q * .92, 2.62, z)], .024, 'Steel', n=6))
        for k in range(3): z = .9 - k * 1.45; o.append(box('shieldp', (q * .945, 2.47, z), (.03, .34, .62), 'Paint' if k % 2 else 'Steel', .01))
        o += headlight(q * .84, 1.12, 3.40, .165); o.append(tube('lampstalk', [(q * .52, 1.02, 3.16), (q * .82, 1.08, 3.26)], .035, 'Steel', n=8)); o += tail_lamp(q * .96, 1.02, -3.45) + tail_lamp(q * .96, 1.22, -3.45); o += exhaust([(q * .70, .42, -2.0), (q * .74, .38, -2.9), (q * .76, .38, -3.62)], .055)
        for x in (.72, .92): o += beacon(q * x, 2.20, 1.62, .075, 'Taillight' if x > .8 else 'Hazard')
        o.append(tube('mirrorarm', [(q * 1.06, 1.40, 2.2), (q * 1.34, 1.72, 2.45), (q * 1.34, 1.95, 2.42)], .016, 'Steel', n=6)); o.append(box('mirror', (q * 1.36, 1.80, 2.43), (.18, .30, .03), 'DarkMetal', .012)); o.append(tube('stay', [(q * .66, .86, 3.88), (q * .60, .92, 3.3)], .034, 'Steel', n=8))
        for k in range(6): z = 3.05 - k * .10; o.append(tube('louvre', [m(hull(z, a, .006)) for a in (12, 20, 28, 36)], .017, 'DarkMetal', n=6))
    o.append(box('deck', (0, 2.345, -.70), (1.80, .03, 4.7), 'DarkMetal', .008))
    for k in range(12): o.append(box('plank', (0, 2.37, 1.45 - k * .39), (1.74, .03, .34), 'Wood', .006))
    for x in (-.35, 0, .35): o.append(tube('screenbar', [(x, 1.50, 2.20), (x, 1.98, 2.02)], .018, 'Steel', n=6))
    o.append(revolve('stop', [(-.012, .24), (.012, .24)], (-1.55, 1.32, 1.05), 'z', 'Taillight', n=8)); o.append(revolve('stoprim', [(-.008, .262), (.008, .262)], (-1.55, 1.32, 1.05), 'z', 'Whitewall', n=8)); o.append(box('stopbar', (-1.55, 1.32, 1.066), (.34, .075, .008), 'Whitewall', .002)); o.append(tube('stoparm', [(-1.15, 1.32, 1.03), (-1.50, 1.32, 1.03)], .022, 'Steel', n=8))
    o += grille(3.47, .62, 1.10, .44, 13); o.append(laid_wheel(.52, .30, (.30, 2.54, -2.3), 0)); o.append(box('crate', (-.38, 2.58, -1.0), (.70, .40, .6), 'Wood', .015)); o.append(box('tarp', (.30, 2.52, -.4), (.8, .28, .8), 'Canvas', .07)); o += jerrycan(-.60, 2.62, .15) + jerrycan(-.38, 2.62, .15)
    o.append(seam([(0, y, -3.41) for y in (.6, .9, 1.3)] + [(0, 2.05, -3.33)])); o.append(box('bumperR', (0, .58, -3.56), (2.2, .20, .09), 'Steel', .02)); o += ram(L, W, .72, 7, heavy=True); return finish('bus_body', o)

def build_plough():
    """Municipal gritter turned battering ram: snow blade, hazard stripes, hopper full of rock."""
    s = SPECS['plough']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s, .50)
    # flat-nosed cab
    o.append(plate_hull('cab', [(2.46, [(1.02, .72), (1.08, .90), (1.08, 1.40)]), (2.40, [(1.08, .64), (1.14, .90), (1.12, 1.46)]), (.92, [(1.10, .60), (1.16, .90), (1.12, 1.48)])], 'Paint', .03))
    def pane(x, z, y):
        if not 1.58 < y < 2.08: return None
        if z > 2.0 and abs(x) < .94: return 'screenL' if x < 0 else 'screenR'
        if abs(x) > .9 and 1.15 < z < 2.10: return 'door%d' % (x > 0)
        if z < 1.1 and abs(x) < .7: return 'rear'
    o.append(cabin([(1.44, 1.11, .77, 1.68), (1.56, 1.10, .755, 1.67), (1.80, 1.07, .72, 1.64), (2.10, 1.02, .66, 1.60), (2.22, .95, .60, 1.58), (2.28, .78, .48, 1.57), (2.30, .40, .25, 1.57), (2.305, .02, .02, 1.57)], .20, pane, n=96, ref_y=1.8))
    # hopper
    o.append(plate_hull('hopper', [(.78, [(.72, .92), (1.16, 1.36), (1.20, 1.98)]), (-2.35, [(.72, .92), (1.16, 1.36), (1.20, 1.98)]), (-2.62, [(.70, 1.10), (1.12, 1.50), (1.16, 1.98)])], 'Hazard', .02)); o.append(box('load', (0, 1.94, -.90), (2.16, .14, 3.1), 'Rock', .05))
    rnd = 7
    for k in range(34):
        rnd = (rnd * 16807) % 2147483647; a = rnd / 2147483647; rnd = (rnd * 16807) % 2147483647; c = rnd / 2147483647; r = .14 + .17 * ((k * 7) % 10) / 10; x, z = -.82 + 1.64 * a, .45 - 2.75 * c; y = 2.0 + .22 * (1 - (x / .95) ** 2)
        o.append(revolve('rock', [(-r * .8, r * .35), (-r * .3, r * .95), (r * .25, r * .85), (r * .7, r * .3)], (x, y, z), 'xyz'[k % 3], 'Rock', n=6, smooth=False))
    for q in (-1, 1):
        o.append(tube('hoprail', [(q * 1.20, 2.0, .80), (q * 1.20, 2.0, -2.62)], .045, 'Steel'))
        for k in range(6): z = .60 - k * .60; o.append(box('hoprib', (q * 1.195, 1.67, z), (.05, .62, .09), 'DarkMetal', .012))
        o += [fender(zw, R, .98, 1.66, 4, 176, side=q, h=.07, lift=.13, e=.45), fender(-zw, R, 1.0, 1.66, 6, 174, side=q, h=.07, lift=.13, e=.45)]
        o.append(box('tankbox', (q * 1.30, .74, 0), (.50, .46, 1.35), 'Steel', .05)); o.append(box('stepA', (q * 1.32, .46, .85), (.42, .05, .36), 'DarkMetal', .01)); o += rivets([(q * 1.555, y, d) for y in (.60, .88) for d in (-.5, -.25, 0, .25, .5)], .02)
        o.append(tube('stack', [(q * 1.02, .8, .84), (q * 1.02, 2.40, .84), (q * 1.02, 2.62, .74)], .07, 'Chrome', n=14)); o.append(revolve('exhole', [(0, .06), (.015, .05)], (q * 1.02, 2.625, .722), 'z', 'DarkMetal', n=12))
        for k in range(8): o.append(tube('shield', [(q * 1.02 + .088 * math.cos(a), 1.5 + k * .09, .84 + .088 * math.sin(a)) for a in (TAU * i / 12 for i in range(13))], .010, 'DarkMetal', n=4, cap=False))
        o += headlight(q * .80, 1.24, 2.48, .14); o += headlight(q * .62, 1.70, 2.62, .12); o.append(tube('lamppost', [(q * .62, 1.30, 2.46), (q * .62, 1.60, 2.55)], .026, 'Steel', n=8)); o += tail_lamp(q * .98, 1.14, -2.66); o += beacon(q * .72, 2.24, 1.60, .10)
        o.append(seam([(q * 1.155, y, 1.12) for y in (.70, .90)] + [(q * 1.13, 1.42, 1.12)])); o.append(tube('grab', [(q * 1.17, 1.05, 1.06), (q * 1.20, 1.05, 1.04), (q * 1.16, 1.40, 1.04)], .016, 'Chrome', n=6)); o.append(tube('mirrorarm', [(q * 1.10, 1.60, 2.25), (q * 1.36, 1.72, 2.36), (q * 1.36, 2.0, 2.34)], .016, 'Steel', n=6)); o.append(box('mirror', (q * 1.38, 1.86, 2.35), (.19, .34, .03), 'DarkMetal', .012))
        o += [tube('push', [(q * .52, .58, 2.0), (q * .55, .55, 2.92)], .065, 'Steel'), tube('ram', [(q * .30, 1.05, 2.44), (q * .36, .98, 2.68)], .055, 'DarkMetal'), tube('ramrod', [(q * .36, .98, 2.68), (q * .42, .86, 3.02)], .032, 'Chrome')]
    for k in range(5): o.append(box('gslat', (0, .86 + k * .085, 2.475), (1.0, .035, .03), 'DarkMetal', .008))
    # the blade: curved plate, shallow V, hazard stripes along the edge
    prof = [(.10, .16), (.20, .03), (.40, -.06), (.66, -.09), (.92, -.04), (1.12, .10), (1.22, .24)]; hw = 1.72; col = lambda x: 3.32 - .34 * abs(x) / hw; xs = [-hw + 2 * hw * i / 24 for i in range(25)]
    o.append(loft('blade', [[(x, y + (.10 * abs(x) / hw) * (y > 1), col(x) + z) for y, z in prof] + [(x, y + (.10 * abs(x) / hw) * (y > 1), col(x) + z - .055) for y, z in reversed(prof)] for x in xs], 'Paint', bevel=0))
    o.append(loft('edge', [[(x, .07, col(x) + .20), (x, .24, col(x) + .035), (x, .24, col(x) - .02), (x, .07, col(x) + .14)] for x in xs], 'Steel', smooth=False))
    for i in range(12):
        x = -hw + .08 + (2 * hw - .16) * i / 11; o.append(tube('chev', [(x - .055, 1.00, col(x - .055) + .018), (x, 1.09, col(x) + .085), (x + .055, 1.17 + .05 * abs(x) / hw, col(x + .055) + .155)], .042, 'Hazard' if i % 2 else 'DarkMetal', n=6))
    for i in range(7): x = -1.5 + 3.0 * i / 6; o.append(tube('tooth', [(x, .16, col(x) + .10), (x, .18, col(x) + .28), (x, .20, col(x) + .52)], [.075, .06, .004], 'Steel', n=8))
    for x in (-1.3, -.65, 0, .65, 1.3): o.append(box('bladerib', (x, .64, col(x) - .17), (.05, .80, .12), 'DarkMetal', .012))
    o.append(tube('bladebar', [(-1.3, .55, col(1.3) - .24), (0, .55, col(0) - .24), (1.3, .55, col(1.3) - .24)], .055, 'Steel')); o.append(revolve('spinner', [(0, .34), (.05, .34), (.06, .10), (.14, .08)], (0, .52, -2.86), 'y', 'Steel', n=20)); o.append(box('bumperR', (0, .66, -2.70), (2.2, .18, .08), 'Steel', .02)); o.append(tube('chute', [(0, 1.05, -2.6), (0, .62, -2.84)], .13, 'DarkMetal', n=12))
    return finish('plough_body', o, angle=26)

def build_fire():
    """1930s fire engine: long bonnet, lockers, hose reel, ladder, brass bell and water cannon."""
    s = SPECS['fire']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = underbody(s, .44)
    b, hull = body_loft([(2.92, .36, .56, 1.12), (2.76, .44, .53, 1.20), (2.3, .54, .50, 1.25), (1.7, .66, .48, 1.28), (1.25, .86, .47, 1.30), (.9, .96, .47, 1.30), (.3, .98, .47, 1.28), (.05, .97, .48, 1.27)], .52); o.append(b)
    def pane(x, z, y):
        if not 1.40 < y < 1.80: return None
        if z > 1.0 and abs(x) < .76: return 'screenL' if x < 0 else 'screenR'
        if abs(x) > .78 and .28 < z < .98: return 'door%d' % (x > 0)
    o.append(cabin([(1.24, .96, .70, .66), (1.38, .945, .68, .65), (1.60, .915, .64, .63), (1.82, .88, .59, .61), (1.92, .82, .54, .60), (1.98, .66, .43, .59), (2.0, .36, .24, .59), (2.005, .02, .02, .59)], .30, pane, ref_y=1.6))
    z0, z1 = -.10, -2.90; mid = (z0 + z1) / 2; ln = z0 - z1
    o.append(box('tank', (0, .98, mid), (1.96, .86, ln), 'Paint', .05)); o.append(box('deck', (0, 1.425, mid), (1.90, .03, ln - .06), 'Steel', .008)); o.append(box('tailstep', (0, .52, -3.05), (2.0, .06, .42), 'Steel', .012))
    for q in (-1, 1):
        m = lambda p: (q * p[0], p[1], p[2])
        o += [fender(zw, R, .46, 1.46, -12, 152, (zw - 1.18, .48), side=q, h=.14), fender(-zw, R, .96, 1.46, 12, 170, side=q, h=.10)]
        o.append(box('board', (q * 1.18, .45, -.10), (.46, .05, 1.95), 'DarkMetal', .012)); o.append(box('boardtrim', (q * 1.415, .455, -.10), (.02, .06, 1.95), 'Chrome', .005))
        for k in range(3):                                                        # lockers with chrome frames
            z = -.50 - k * .52; hh = .44 if k < 2 else .30; yy = .92 if k < 2 else 1.10; o.append(box('locker', (q * .99, yy, z), (.03, hh, .46), 'Chrome', .01)); o.append(box('lockerd', (q * 1.0, yy, z), (.03, hh - .06, .40), 'Paint', .01)); o.append(tube('lockh', [(q * 1.02, yy, z - .05), (q * 1.035, yy, z), (q * 1.02, yy, z + .05)], .012, 'Chrome', n=6))
        o.append(tube('rail', [(q * .92, 1.44, z0 - .05), (q * .92, 1.70, z0 - .05), (q * .92, 1.70, z1 + .05), (q * .92, 1.44, z1 + .05)], .026, 'Chrome', n=10))
        for k in range(3): z = -.75 - k * .70; o.append(tube('raill', [(q * .92, 1.44, z), (q * .92, 1.70, z)], .018, 'Chrome', n=8))
        o.append(tube('gold', [m(hull(2.7 - i * .15, 30, .008)) for i in range(18)], .012, 'Hazard', n=6)); o.append(box('goldside', (q * .985, 1.34, mid), (.012, .03, ln - .1), 'Hazard', .003))
        o += headlight(q * .66, 1.08, 2.86, .17); o.append(tube('lampstalk', [(q * .34, .98, 2.60), (q * .64, 1.04, 2.70)], .032, 'Chrome', n=8)); o += tail_lamp(q * .84, 1.16, -2.96); o += exhaust([(q * .66, .42, -1.6), (q * .72, .38, -2.4), (q * .74, .38, -3.18)], .05)
        for k in range(8): z = 2.30 - k * .10; o.append(tube('louvre', [m(hull(z, a, .006)) for a in (10, 18, 26, 34)], .015, 'DarkMetal', n=6))
        for z in (1.04, .22): o.append(seam([m(hull(z, a)) for a in range(-55, 62, 6)]))
        o += beacon(q * .52, 1.96, .62, .095, 'Taillight'); o.append(tube('mirrorarm', [(q * .92, 1.44, 1.02), (q * 1.12, 1.58, 1.12)], .012, 'Chrome', n=6)); o.append(revolve('mirror', [(-.02, .02), (-.01, .085), (.012, .087), (.014, .01)], (q * 1.13, 1.62, 1.12), 'z', 'Chrome', n=16)); o.append(tube('stay', [(q * .55, .80, 3.38), (q * .44, .86, 2.8)], .03, 'Steel', n=8))
    # hose reel across the deck
    for x in (-.46, .46): o.append(revolve('reelend', [(-.015, .33), (.015, .33)], (x, 1.80, -.52), 'x', 'Hazard', n=28))
    for k in range(13): o.append(revolve('hose', [(-.034, .235), (-.02, .262), (.02, .262), (.034, .235)], (-.408 + k * .068, 1.80, -.52), 'x', 'Canvas', n=24, cap=False))
    o.append(tube('reelaxle', [(-.56, 1.80, -.52), (.56, 1.80, -.52)], .03, 'Steel')); 
    for x in (-.54, .54): o.append(tube('reelleg', [(x, 1.44, -.36), (x, 1.80, -.52), (x, 1.44, -.68)], .024, 'Steel', n=8))
    o += ladder((1.92, -.95), (2.10, -3.25), .46, 11, .034)
    for z, y in ((-1.10, 1.92), (-2.70, 2.05)): o.append(tube('gantry', [(-.40, 1.44, z), (-.40, y - .04, z), (.40, y - .04, z), (.40, 1.44, z)], .026, 'Steel', n=8))
    # water cannon
    cx, cz = 0, -2.02; o.append(revolve('turn', [(0, .17), (.08, .17), (.10, .09), (.30, .08)], (cx + .62, 1.44, cz), 'y', 'Steel', n=20)); o.append(tube('cannon', [(.62, 1.80, cz - .25), (.62, 1.84, cz), (.62, 2.02, cz + .60), (.62, 2.08, cz + .80)], [.075, .08, .05, .058], 'Hazard', n=16)); o.append(tube('cgrip', [(.50, 1.86, cz - .28), (.74, 1.86, cz - .28)], .016, 'DarkMetal', n=6)); o.append(revolve('exhole', [(0, .046), (.01, .04)], (.62, 2.083, cz + .81), 'z', 'DarkMetal', n=12))
    # bell on the bonnet
    o.append(tube('bellpost', [(.40, 1.20, 1.55), (.40, 1.56, 1.55), (.40, 1.62, 1.60), (.40, 1.60, 1.68)], .016, 'Chrome', n=8)); o.append(revolve('bell', [(0, .012), (-.02, .05), (-.08, .068), (-.13, .085), (-.16, .115), (-.165, .10)], (.40, 1.60, 1.70), 'y', 'Hazard', n=22, cap=False))
    o.append(tube('spine', [hull(2.9 - i * .12, 90, .006) for i in range(15)], .018, 'Chrome', n=6)); o += grille(2.965, .60, 1.10, .33, 11); o.append(revolve('radcap', [(0, .035), (.05, .04), (.06, .015), (.11, .02), (.12, .002)], (0, 1.19, 2.78), 'y', 'Chrome', n=14))
    o.append(box('bumperR', (0, .52, -3.30), (2.0, .14, .07), 'Chrome', .02)); o += ram(L, W * .92, .68, 6); return finish('fire_body', o)

def sport_wheel(name, R, w):
    """Low-profile tyre, ten thin spokes, brake disc with a bright caliper."""
    h = w / 2; o = [revolve('tyre', [(-h * .7, R * .76), (-h * .98, R * .80), (-h, R * .90), (-h * .88, R * .975), (-h * .5, R), (h * .5, R), (h * .88, R * .975), (h, R * .90), (h * .98, R * .80), (h * .7, R * .76)], (0, 0, 0), 'x', 'Rubber', n=48, cap=False)]
    for x in (-.28, 0, .28): o.append(revolve('groove', [(x * w - .012, R * 1.001), (x * w + .012, R * 1.001)], (0, 0, 0), 'x', 'DarkMetal', n=48, cap=False))
    o.append(revolve('rim', [(h * .70, R * .77), (h * 1.0, R * .795), (h * 1.02, R * .76), (h * .7, R * .72), (-h * .7, R * .72)], (0, 0, 0), 'x', 'Chrome', n=48, cap=False))
    o.append(revolve('disc', [(h * .05, R * .60), (h * .15, R * .60), (h * .16, R * .30)], (0, 0, 0), 'x', 'Steel', n=36)); o.append(revolve('hub', [(h * .1, R * .16), (h * .78, R * .15), (h * .84, R * .09), (h * .85, .002)], (0, 0, 0), 'x', 'DarkMetal', n=20, cap=False))
    for k in range(5):
        for d in (-.13, .13):
            a = TAU * k / 5; c, q = math.cos(a + d * .35), math.sin(a + d * .35); c1, q1 = math.cos(a + d * 1.7), math.sin(a + d * 1.7); o.append(tube('spoke', [(h * .74, R * .12 * c, R * .12 * q), (h * .80, R * .45 * math.cos(a + d), R * .45 * math.sin(a + d)), (h * .90, R * .76 * c1, R * .76 * q1)], [.026, .021, .019], 'DarkMetal', n=6))
    o.append(loft('caliper', [[(h * .02, r * math.cos(t), r * math.sin(t)) for r in (R * .42, R * .66)] + [(h * .34, r * math.cos(t), r * math.sin(t)) for r in (R * .66, R * .42)] for t in (.5 + .12 * i for i in range(7))], 'Hazard', smooth=False)); return finish(name, o, dirt=False, ao_distance=.12)

def build_super():
    """Mid-engine hypercar: wedge nose, glass canopy, open rear deck, big wing, spiked splitter."""
    s = SPECS['super']; W, L, R = s['W'], s['L'], s['R']; zw = L * .35; o = []; E = .46
    b, hull = body_loft([(2.38, .60, .22, .40), (2.1, .72, .18, .50), (1.6, .78, .17, .61), (1.0, .82, .16, .72), (.4, .84, .16, .80), (-.4, .86, .16, .87), (-1.2, .86, .17, .90), (-1.9, .84, .22, .88), (-2.28, .78, .32, .82)], E); o.append(b)
    n1, nose = body_loft([(2.56, .70, .22, .32), (2.50, .96, .18, .38), (2.34, 1.12, .16, .45), (2.12, 1.17, .16, .50)], .40, count=14); o.append(n1)
    n2, pod = body_loft([(1.10, 1.12, .16, .60), (.7, 1.06, .15, .63), (.1, 1.05, .15, .68), (-.5, 1.12, .15, .77), (-1.10, 1.18, .16, .84)], .40, count=22); o.append(n2)
    n3, rear = body_loft([(-2.10, 1.18, .26, .80), (-2.26, 1.16, .30, .82), (-2.40, 1.06, .36, .78)], .40, count=10); o.append(n3)
    def pane(x, z, y):
        if not .84 < y < 1.115: return None
        if z > .22 and abs(x) < .60: return 'screen'
        if abs(x) > .30 and -.62 < z < .20: return 'side%d' % (x > 0)
        if abs(x) > .28 and -1.05 < z < -.68: return 'quarter%d' % (x > 0)
    o.append(cabin([(.76, .73, 1.36, -.12), (.86, .69, 1.20, -.17), (.96, .63, 1.02, -.24), (1.06, .54, .80, -.31), (1.13, .43, .58, -.36), (1.17, .28, .36, -.39), (1.185, .12, .16, -.40), (1.187, .02, .02, -.40)], .66, pane, n=96, ref_y=.95))
    for q in (-1, 1):
        m = lambda p: (q * p[0], p[1], p[2])
        o += [fender(zw, R, .50, 1.23, -8, 188, side=q, h=.07, lift=.055, e=.45), fender(-zw, R, .50, 1.25, -8, 188, side=q, h=.09, lift=.055, e=.45)]
        # side intakes, sills, blades
        o.append(loft('intake', [[m((x, y, z)) for y, z in ((.30, z0 + .10), (.66, z0 - .06), (.66, z0 - .30), (.30, z0 - .16))] for x, z0 in ((.98, -.42), (1.16, -.46))], 'DarkMetal', smooth=False, bevel=.01)); o.append(tube('blade', [m((1.09, .26, -.18)), m((1.15, .48, -.40)), m((1.13, .72, -.66))], [.012, .032, .014], 'Chrome', n=8))
        o.append(box('sill', (q * 1.10, .16, 0), (.20, .05, 2.0), 'DarkMetal', .012)); o.append(tube('crease', [m(pod(1.0 - i * .1, 20, .004)) for i in range(20)], .010, 'DarkMetal', n=5))
        o.append(seam([m(pod(.62, a)) for a in range(-40, 72, 8)])); o.append(seam([m(pod(-.36, a)) for a in range(20, 72, 8)]))
        # lights: two slim strips each side, one bar across the tail
        o.append(loft('ledhouse', [[m(p) for p in ((x, y, z), (x, y + .085, z - .13), (x, y + .075, z - .14), (x, y - .01, z - .01))] for x, y, z in ((.52, .405, 2.500), (.80, .420, 2.440), (1.06, .445, 2.330))], 'DarkMetal', smooth=False))
        o.append(tube('led', [m((.54, .425, 2.485)), m((.80, .440, 2.428)), m((1.05, .468, 2.315))], .020, 'Headlight', n=8)); o.append(tube('led2', [m((1.05, .468, 2.315)), m((1.10, .56, 2.20))], [.020, .008], 'Headlight', n=8)); o += headlight(q * .86, .33, 2.47, .055)
        o.append(box('noseintake', (q * .66, .275, 2.545), (.46, .10, .06), 'DarkMetal', .015)); o.append(tube('canard', [m((1.10, .30, 2.44)), m((1.25, .34, 2.30)), m((1.27, .38, 2.14))], [.010, .022, .010], 'DarkMetal', n=6))
        o.append(tube('mirrorarm', [m((.68, .88, .52)), m((.92, .96, .50))], .014, 'DarkMetal', n=6)); o.append(revolve('mirror', [(-.10, .02), (-.06, .05), (.03, .056), (.04, .03)], (q * .97, .97, .50), 'z', 'Paint', n=14))
        # vents in the bonnet and twin stripes
        o.append(box('hoodvent', (q * .34, .655, 1.52), (.30, .035, .34), 'DarkMetal', .012, rx=math.radians(-10.5)))
        o.append(tube('stripe', [(q * .09, hull(2.3 - i * .1, 90, .001)[1], 2.3 - i * .1) for i in range(14)], .016, 'Whitewall', n=6))
        # wing on swan necks
        o.append(tube('neck', [(q * .46, .84, -1.72), (q * .46, 1.12, -1.92), (q * .46, 1.33, -2.12), (q * .46, 1.31, -2.24)], [.034, .028, .024, .02], 'DarkMetal', n=8)); o.append(box('endplate', (q * 1.13, 1.24, -2.28), (.024, .28, .48), 'Paint', .01))
        o.append(tube('pipe', [(q * .13, .60, -2.1), (q * .13, .62, -2.46)], .068, 'Chrome', n=18)); o.append(revolve('exhole', [(0, .056), (.02, .05)], (q * .13, .62, -2.475), 'z', 'DarkMetal', n=14))
        for k in range(3): o.append(box('diffuser', (q * (.22 + k * .28), .24, -2.36), (.022, .20, .44), 'DarkMetal', .006, rx=math.radians(-14)))
        o.append(box('gridl', (q * .66, .62, -2.405), (.62, .13, .03), 'DarkMetal', .01)); o.append(tube('stay', [(q * .50, .24, 2.72), (q * .50, .26, 2.40)], .024, 'Steel', n=8))
    o.append(tube('tailbar', [(-1.10 + 2.2 * i / 16, .735, -2.42 + .07 * abs(2 * i / 16 - 1) ** 4) for i in range(17)], .024, 'Taillight', n=8))
    foil = [(-.24, 0), (-.20, .035), (-.05, .045), (.12, .025), (.24, -.005), (.10, -.012), (-.10, -.012)]
    o.append(loft('wing', [[(x, 1.335 + y * 1.1 + .02 * (1 - (x / 1.12) ** 2), -2.26 - z) for z, y in foil] for x in (-1.12 + 2.24 * i / 14 for i in range(15))], 'DarkMetal')); o.append(box('gurney', (0, 1.352, -2.49), (2.2, .035, .012), 'Hazard', .003))
    # open engine deck: V8 heads under slats
    o.append(box('bay', (0, .875, -1.60), (.84, .05, .80), 'DarkMetal', .02))
    for x in (-.17, .17): o.append(tube('valvecover', [(x, .915, -1.28), (x, .915, -1.90)], .062, 'Hazard', n=12))
    for k in range(6): o.append(tube('runner', [(-.17, .94, -1.32 - k * .11), (0, 1.0, -1.32 - k * .11), (.17, .94, -1.32 - k * .11)], .022, 'Chrome', n=8))
    o.append(loft('scoop', [[(x * w_, y0 + (y1 - y0) * v, z) for x, v in ((-1, 0), (1, 0), (.75, 1), (-.75, 1))] for z, w_, y0, y1 in ((.02, .14, 1.15, 1.27), (-.35, .15, 1.17, 1.31), (-.9, .10, 1.06, 1.24), (-1.35, .03, .92, 1.06))], 'Paint', bevel=.012, smooth=False)); o.append(box('scoopmouth', (0, 1.212, .026), (.20, .085, .012), 'DarkMetal', .008))
    o.append(loft('fin', [[(-.012, y0, z), (.012, y0, z), (.008, y1, z), (-.008, y1, z)] for z, y0, y1 in ((-.95, 1.08, 1.20), (-1.6, .90, 1.24), (-2.05, .86, 1.26))], 'Paint', smooth=False))
    # splitter with the spikes the arena demands
    o.append(loft('splitter', [[(x, .125, z0), (x, .155, z0), (x, .155, 1.9), (x, .125, 1.9)] for x, z0 in ((-1.24, 2.34), (-.95, 2.60), (-.4, 2.74), (.4, 2.74), (.95, 2.60), (1.24, 2.34))], 'DarkMetal', smooth=False)); o.append(tube('bar', [(-1.05, .26, 2.56), (-.55, .26, 2.70), (0, .26, 2.74), (.55, .26, 2.70), (1.05, .26, 2.56)], .036, 'Steel', n=10))
    for x, z in ((-.96, 2.58), (-.48, 2.70), (0, 2.74), (.48, 2.70), (.96, 2.58)): o.append(tube('spike', [(x, .26, z), (x, .26, z + .08), (x * 1.02, .25, z + .40)], [.044, .038, .003], 'Chrome', n=10)); o.append(revolve('weld', [(0, .06), (.04, .056), (.05, .042)], (x, .26, z + .02), 'z', 'DarkMetal', n=10, cap=False))
    o.append(box('floor', (0, .15, -.2), (1.5, .05, 4.1), 'DarkMetal', .01))
    for z in (zw, -zw): o.append(tube('axle', [(-W / 2 - .1, R, z), (W / 2 + .1, R, z)], .04, 'DarkMetal'))
    return finish('super_body', o, angle=32)

BUILD2 = {'super': build_super, 'buggy': build_buggy, 'hotrod': build_hotrod, 'monster': build_monster, 'bus': build_bus, 'plough': build_plough, 'fire': build_fire}
def build_wheel2(t):
    s = SPECS[t]
    if t == 'super': return sport_wheel(t + '_wheel', s['R'], s['w'])
    return wheel(t + '_wheel', s['R'], s['w'], whitewall=t in ('hotrod', 'fire'), heavy=t in ('buggy', 'monster', 'plough', 'bus'))
