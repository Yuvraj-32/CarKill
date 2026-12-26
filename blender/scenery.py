"""scenery.py — rocks, trees, mountains, ramp and bridge. Sizes follow shared/layout.mjs
and the collision shapes in shared/physics.mjs."""
import math, random
from mathutils import Vector, noise
from kit import *

def sphere(sub):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1); bm.verts.ensure_lookup_table()
    v = [Vector(x.co) for x in bm.verts]; f = [[x.index for x in p.verts] for p in bm.faces]; bm.free(); return v, f

def decimate(o, ratio):
    m = o.modifiers.new('d', 'DECIMATE'); m.ratio = ratio; return o

def rock(i, ratio=.36, name=None):
    """Boulder of radius 1 resting half-buried: centre 0.5 up, like its collision ball."""
    rnd = random.Random(40 + i); v, f = sphere(5); cuts = []
    for _ in range(16):                                        # broken-off facets
        d = Vector((rnd.gauss(0, 1), rnd.gauss(0, .8), rnd.gauss(0, 1))).normalized(); cuts.append((d, rnd.uniform(.80, .96)))
    off = Vector((i * 9.1, 3.3, i * 4.7)); out = []
    for p in v:
        q = p * 1.10
        for d, k in cuts:
            t = q.dot(d)
            if t > k: q = q - d * (t - k) * .92
        q *= 1 + .10 * noise.fractal(p * 1.6 + off, .9, 2.1, 3) + .035 * noise.fractal(p * 6 + off, .8, 2.2, 3)
        strata = noise.noise(Vector((off.x, q.y * 7 + q.x * .8, off.z))) * .025; q += Vector((p.x, 0, p.z)) * strata
        out.append((q.x, q.y + .5, q.z))
    o = make('rock', out, f, 'Rock'); decimate(o, ratio); o = finish(name or 'rock%d' % i, [o], dirt=False, ao_distance=.9, angle=30); box_uv(o, .9); return o

def branch(objs, tips, p, d, r, length, depth, rnd, mat_='Bark'):
    pts, rad, n = [tuple(p)], [r], 5 if depth else 9
    for k in range(1, n + 1):
        t = k / n; w = .16 if depth else .10
        d = (d + Vector((rnd.gauss(0, w), rnd.gauss(.03 if depth else .0, w * .6), rnd.gauss(0, w)))).normalized(); p = p + d * (length / n)
        pts.append(tuple(p)); rad.append(max(.006, r * (1 - t * (.62 if depth == 0 else .85))))
        if depth < 3 and (t > .38 if depth == 0 else t > .3) and rnd.random() < (.95 if depth == 0 else .62):
            a = rnd.uniform(0, TAU); s = Vector((math.cos(a), rnd.uniform(.15, .7), math.sin(a))); nd = (d * .45 + s).normalized()
            branch(objs, tips, Vector(p), nd, rad[-1] * rnd.uniform(.5, .72), length * rnd.uniform(.34, .52), depth + 1, rnd)
    tips.append((Vector(pts[-1]), depth)); objs.append(tube('b', pts, rad, mat_, n=(9, 6, 4, 3)[depth]))

def tree(i, leaves=False):
    """4.5 m tall, trunk radius 0.33 at the foot."""
    rnd = random.Random((70 if leaves else 20) + i); o, tips = [], []
    branch(o, tips, Vector((0, -.1, 0)), Vector((rnd.uniform(-.08, .08), 1, rnd.uniform(-.08, .08))), .26, 4.3, 0, rnd)
    for k in range(6):                                         # root flare
        a = TAU * k / 6 + rnd.uniform(-.3, .3); c, s_ = math.cos(a), math.sin(a); o.append(tube('root', [(c * .10, .42, s_ * .10), (c * .24, .14, s_ * .24), (c * .52, -.03, s_ * .52)], [.12, .10, .03], 'Bark', n=6))
    if leaves:
        spots = [p for p, dep in tips if p.y > 1.7]; rnd.shuffle(spots)
        for p in spots[:20]:
            v, f = sphere(4); r = rnd.uniform(.40, .74); of = Vector((rnd.random() * 50,) * 3)
            pts = [p + Vector((q.x, q.y * .72, q.z)) * r * (1 + .30 * noise.fractal(q * 2.2 + of, .7, 2.2, 2) + .16 * abs(noise.noise(q * 6.5 + of))) for q in v]
            o.append(decimate(make('leaf', [tuple(q) for q in pts], f, 'Leaf'), .10))
    o = finish(('pine' if leaves else 'tree') + str(i), o, dirt=False, ao_distance=.7, angle=180); box_uv(o, .7); return o

def mountain(i):
    """Unit peak: radius 1, height 1, foot at y = 0. Instanced around the arena."""
    of = Vector((i * 13.7, 5.1, i * 7.9)); rings, seg = 16, 44; v, f = [(0, .77, 0)], []
    for a in range(1, rings + 1):
        for b in range(seg):
            r = a / rings; t = TAU * b / seg; x, z = r * math.cos(t), r * math.sin(t); q = Vector((x * 2.1, 0, z * 2.1)) + of
            ridge = 1 - abs(noise.noise(q * 1.3)) * 2; ridge = ridge * ridge; fine = noise.fractal(q * 3.2, .8, 2.1, 4)
            r = min(r, 1); h = max(0, (1 - math.sqrt(r * r + .012)) / .8905) ** 1.12 * (.74 + .30 * ridge * min(1, r * 3)) + .09 * fine * min(1, r * 4) * (1 - r) ** .4
            h += .012 * math.sin(h * 70 + fine * 3) * (1 - r)             # rock layers
            w = 1 + .16 * noise.noise(Vector((math.cos(t) * 1.7, i * 3.1, math.sin(t) * 1.7))); v.append((x * w, max(-.02, h) if a < rings else -.05, z * w))
    for b in range(seg):
        f.append((0, 1 + (b + 1) % seg, 1 + b))
        for a in range(rings - 1): p, q = 1 + a * seg, 1 + (a + 1) * seg; f.append((p + b, p + (b + 1) % seg, q + (b + 1) % seg, q + b))
    o = make('m', v, f, 'Rock'); decimate(o, .42); o = finish('mountain%d' % i, [o], dirt=False, ao_distance=.35, angle=24); box_uv(o, .11); return o

def ramp():
    """10 x 12 x 4 m wedge: timber deck on a steel frame, clad sides, hazard-striped lip."""
    W, D, H = 10, 12, 4; o = []; an = math.atan2(H, D); ln = math.hypot(D, H); rnd = random.Random(3)
    at = lambda t, off=0: (H * t - off * math.cos(an), -D / 2 + D * t + off * math.sin(an))      # y, z on the slope
    n = 38
    for k in range(n):
        y, z = at((k + .5) / n, .06); j = rnd.uniform(-.05, .05); o.append(box('plank', (j, y, z), (W - .12, .11, ln / n - .025), 'Wood', .012, rx=-an))
    for x in (-3.4, 0, 3.4):                                                             # steel tread strips
        y, z = at(.5, .003); o.append(box('tread', (x, y, z), (.36, .015, ln - .1), 'Steel', .004, rx=-an))
    for s in (-1, 1):
        y, z = at(.5, .10); o.append(box('stringer', (s * (W / 2 - .06), y, z), (.14, .26, ln), 'Steel', .02, rx=-an))
        for k in range(1, 7):                                                            # posts, boards and braces
            zp = -D / 2 + D * k / 6 - (.12 if k == 6 else 0); hp = H * k / 6 - .2; o.append(box('post', (s * (W / 2 - .10), hp / 2, zp), (.24, max(.1, hp), .24), 'Wood', .02))
            if k > 1: o.append(tube('brace', [(s * (W / 2 + .03), .12, zp - D / 6 + .1), (s * (W / 2 + .03), hp - .25, zp - .1)], .045, 'Steel', n=6))
        for r in range(9):
            y = .20 + r * .41; z0 = -D / 2 + D * min(1, (y + .42) / H); 
            if z0 < D / 2 - .4: o.append(box('clad', (s * (W / 2 - .20), y, (z0 + D / 2) / 2), (.07, .37, D / 2 - z0), 'Wood', .01))
    for r in range(9): o.append(box('back', (0, .22 + r * .41, D / 2 - .16), (W - .3, .37, .08), 'Wood', .012))
    for x in (-4.6, -2.3, 0, 2.3, 4.6): o.append(box('bpost', (x, H / 2 - .1, D / 2 - .06), (.22, H - .2, .12), 'Steel', .015))
    o.append(box('lip', (0, H - .17, D / 2 + .0), (W, .34, .10), 'DarkMetal', .012))
    for k in range(12): x = -4.6 + k * .835; o.append(make('stripe', [(x, H - .32, D / 2 + .056), (x + .40, H - .32, D / 2 + .056), (x + .62, H - .02, D / 2 + .056), (x + .22, H - .02, D / 2 + .056)], [(0, 1, 2, 3)], 'Hazard', smooth=False))
    y, z = at(.972, .002)
    for k in range(12): o.append(box('topstripe', (-4.6 + k * .835, y, z), (.42, .02, .5), 'Hazard', .003, rx=-an))
    for s in (-1, 1): o += rivets_([(s * (W / 2 + .012), *at(k / 12, .10)) for k in range(1, 12)], .035); o.append(laid_tyre((s * 5.35, .26, 4.6), 0)); o.append(laid_tyre((s * 5.42, .74, 4.7), 0))
    o = finish('ramp', o, dirt=True, ao_distance=1.2, angle=35); box_uv(o, 1.2); return o

def rivets_(pts, r): return [revolve('rv', [(0, r), (.02, r * .8), (.03, r * .1)] if p[0] > 0 else [(0, r), (-.02, r * .8), (-.03, r * .1)], p, 'x', 'Steel', n=6, cap=False) for p in pts]
def laid_tyre(c, _): return revolve('tyre', [(-.13, .32), (-.22, .38), (-.24, .5), (-.14, .56), (.14, .56), (.24, .5), (.22, .38), (.13, .32), (-.13, .32)], c, 'y', 'Rubber', n=22, cap=False)

def bridge():
    """10 m wide, 30 m long, deck level with the ground, rails where the physics has them."""
    W, L = 10, 30; o = []; rnd = random.Random(8); n = 46
    for k in range(n): o.append(box('plank', (rnd.uniform(-.06, .06), -.07 + rnd.uniform(-.012, 0), -L / 2 + L * (k + .5) / n), (W - .9, .14, L / n - .035), 'Wood', .014))
    for x in (-2.3, 2.3): o.append(box('run', (x, .004, 0), (1.3, .016, L - .3), 'Steel', .004))
    for x in (-4.1, -1.4, 1.4, 4.1): o.append(box('girder', (x, -.36, 0), (.26, .44, L - .2), 'Steel', .02))
    for z in (-12, -8, -4, 0, 4, 8, 12): o.append(box('cross', (0, -.62, z), (W - .6, .18, .24), 'Steel', .015))
    for z in (-8, 0, 8):
        for s in (-1, 1): o.append(revolve('pier', [(-3.3, .62), (-2.6, .56), (-.8, .46), (-.68, .56), (-.6, .56)], (s * 3.7, 0, z), 'y', 'Rock', n=16))
        o.append(tube('tie', [(-3.7, -1.1, z), (3.7, -2.2, z)], .06, 'Steel', n=6)); o.append(tube('tie', [(3.7, -1.1, z), (-3.7, -2.2, z)], .06, 'Steel', n=6))
    for s in (-1, 1):
        x = s * (W / 2 - .2)
        for y, r in ((.22, .055), (.62, .055), (1.08, .085)): o.append(tube('rail', [(x, y, -L / 2), (x, y, L / 2)], r, 'Steel', n=8))
        for k in range(11):
            z = -L / 2 + L * k / 10; o.append(box('post', (x, .42, z), (.17, 1.36, .17), 'Steel', .015)); o.append(box('foot', (x, .03, z), (.34, .06, .34), 'DarkMetal', .01))
            if k < 10: o.append(tube('dia', [(x, .06, z + .1), (x, 1.02, z + 2.9)], .032, 'Steel', n=5)); o.append(tube('dia', [(x, 1.02, z + .1), (x, .06, z + 2.9)], .032, 'Steel', n=5))
        for e in (-1, 1):
            z = e * L / 2; o.append(tube('lamppost', [(x, 1.0, z), (x, 2.75, z), (x, 2.98, z), (x - s * .18, 3.12, z), (x - s * .48, 3.10, z)], .05, 'DarkMetal', n=8))
            c = (x - s * .52, 2.86, z); o.append(revolve('bulb', [(-.13, .02), (-.10, .09), (0, .12), (.09, .10), (.12, .04)], c, 'y', 'Lamp', n=12)); o.append(revolve('shade', [(.02, .24), (.10, .20), (.20, .06), (.26, .03)], c, 'y', 'DarkMetal', n=14, cap=False))
            for k in range(5): o.append(box('haz', (x, .16 + k * .2, z + e * .09), (.175, .10, .012), 'Hazard', .002))
    o = finish('bridge', o, dirt=True, ao_distance=1.0, angle=35); box_uv(o, 1.2); return o

GROUPS = {'rocks': lambda: [rock(i) for i in range(3)] + [rock(5, .014, 'pebble')], 'mountains': lambda: [mountain(i) for i in range(4)], 'trees': lambda: [tree(i) for i in range(3)],
          'pines': lambda: [tree(i, True) for i in range(2)], 'ramp': lambda: [ramp()], 'bridge': lambda: [bridge()]}
