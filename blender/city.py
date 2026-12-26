"""city.py — models for the NEON RAIN map: towers, street furniture, elevated road, airship.
Buildings are in metres with their front towards +z. Lit windows, neon colours and moving
screens are drawn by the game (client/src/City.js) on the Facade, Neon and Screen materials."""
import bpy, math
from kit import *
import kit

kit.MATS.update({
    'Facade':   ((0.030, 0.034, 0.050), 0.3, 0.35, None),
    'Concrete': ((0.20, 0.20, 0.215), 0.0, 0.85, None),
    'Neon':     ((1.0, 1.0, 1.0), 0.0, 0.3, (1.0, 0.25, 0.65, 4.0)),
    'Screen':   ((0.1, 0.5, 0.6), 0.0, 0.3, (0.1, 0.8, 1.0, 2.0)),
    'Beacon':   ((1.0, 0.05, 0.03), 0.0, 0.3, (1.0, 0.03, 0.02, 5.0)),
})
R = lambda x, y, z, w, h, d, m, **kw: box('b', (x, y + h / 2, z), (w, h, d), m, bevel=0, **kw)      # box standing on y

def wall_uv(o):
    """UVs in metres that run along each wall (also on slanted and round fronts), v = height."""
    me = o.data; uv = me.uv_layers.get('UVMap') or me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        n = p.normal; h = math.hypot(n.x, n.y); t = (-n.y / h, n.x / h) if h > .3 else (1, 0)
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co; uv.data[li].uv = (c.x * t[0] + c.y * t[1], c.z if h > .3 else c.y)

def ring_uv(o, name, around, y0, y1):
    """For Screen faces: u = turns around the middle × `around`, v = 0…1 between two heights."""
    me = o.data; uv = me.uv_layers['UVMap']; idx = [i for i, m in enumerate(me.materials) if m.name.startswith(name)]
    for p in me.polygons:
        if p.material_index not in idx: continue
        a0 = math.atan2(p.center.y, p.center.x)
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co; a = math.atan2(c.y, c.x); a += TAU * round((a0 - a) / TAU)
            uv.data[li].uv = (a / TAU * around, (c.z - y0) / (y1 - y0))

def prism(n, r, y0, y1, m, r2=None, turn=0.5, sq=1.0):
    pts = lambda q: [(q * math.cos(TAU * (i + turn) / n), q * sq * math.sin(TAU * (i + turn) / n)) for i in range(n)]
    return loft('p', [[(x, y0, z) for x, z in pts(r)], [(x, y1, z) for x, z in pts(r2 or r)]], m, smooth=False)

def chamfer(w, d, c, y0, y1, m, top=None):
    s = lambda k: [(w/2-c, d/2), (w/2, d/2-c), (w/2, -d/2+c), (w/2-c, -d/2), (-w/2+c, -d/2), (-w/2, -d/2+c), (-w/2, d/2-c), (-w/2+c, d/2)]
    return loft('c', [[(x, y0, z) for x, z in s(0)], [(x * (top or 1), y1, z * (top or 1)) for x, z in s(0)]], m, smooth=False)

def roof(o, x0, z0, w, d, y, n=4, seed=1):
    """Plant on a roof: air conditioners, ducts, a stair hut."""
    import random; r = random.Random(seed)
    for i in range(n):
        a, b, c = r.uniform(1.6, 3.4), r.uniform(1.1, 2.2), r.uniform(1.6, 3)
        o.append(R(x0 + r.uniform(-.36, .36) * w, y, z0 + r.uniform(-.34, .34) * d, a, b, c, r.choice(['DarkMetal', 'Concrete', 'Steel'])))

def parapet(o, w, d, y, h=.9, t=.35, m='Concrete'):
    for s in (-1, 1): o.append(R(0, y, s * (d / 2 - t / 2), w, h, t, m)); o.append(R(s * (w / 2 - t / 2), y, 0, t, h, d - 2 * t, m))

def mast(o, x, y, z, h, r=.16):
    o.append(tube('mast', [(x, y, z), (x, y + h, z)], [r, r * .4], 'Steel', n=5)); o.append(prism_at(x, y + h, z, .34, .6, 'Beacon'))
def prism_at(x, y, z, r, h, m, n=6):
    return loft('pa', [[(x + r * math.cos(TAU * i / n), y + k * h, z + r * math.sin(TAU * i / n)) for i in range(n)] for k in (0, 1)], m, smooth=False)

def done(name, o, ao=3.0):
    o = finish(name, o, dirt=False, ao_distance=ao, angle=25); wall_uv(o); return o

# ---- Buildings -------------------------------------------------------------------------------
def shops():                    # low corner block with a lit arcade, sits right behind the barrier
    W, D, H = 26, 14, 15; o = [R(0, 4.6, 0, W, H - 4.6, D, 'Facade'), R(0, 0, -1.2, W - .6, 4.6, D - 2.6, 'Screen')]
    for k in range(7): o.append(R(-W / 2 + .5 + k * (W - 1) / 6, 0, D / 2 - .5, .8, 4.6, .8, 'Concrete'))
    o += [R(0, 4.4, .4, W + .8, .7, D + 1.6, 'Concrete'), R(0, 5.1, D / 2 + 1.02, W, .22, .16, 'Neon'), R(0, H, 0, W + .5, .6, D + .5, 'Concrete')]
    for k in range(3): o.append(R(-8.5 + k * 8.5, 9.4, D / 2 + .25, 5.2, .18, 1.1, 'DarkMetal')); o.append(R(-8.5 + k * 8.5, 9.58, D / 2 + .75, 5.2, .9, .08, 'Steel'))
    o.append(revolve('tank', [(0, 1.9), (3.2, 1.9), (3.9, 1.0), (4.1, .1)], (7.5, H + 2.2, -2), 'y', 'Steel', n=12))
    for a in (-1, 1):
        for b in (-1, 1): o.append(R(7.5 + a * 1.2, H + .4, -2 + b * 1.2, .22, 2.0, .22, 'DarkMetal'))
    roof(o, -4, 0, 14, 9, H + .5, 4, 3); return done('shops', o)

def flats():                    # residential block with balconies
    W, D, H = 20, 15, 38; o = [R(0, 0, 0, W, H, D, 'Facade'), R(0, 0, .3, W + .6, 3.6, D + .8, 'Concrete')]
    for f in range(1, 10):
        for x in (-6.4, 0, 6.4): o.append(R(x, f * 3.5 + .3, D / 2 + .6, 3.6, .2, 1.3, 'Concrete')); o.append(R(x, f * 3.5 + .5, D / 2 + 1.2, 3.6, .85, .07, 'DarkMetal'))
    for x in (-3.2, 3.2): o.append(R(x, 3.6, D / 2 + .15, .5, H - 3.2, .3, 'Concrete'))
    o.append(R(W / 2 + .1, 4, D / 2 - 1, .16, H - 5, .16, 'Neon')); parapet(o, W + .4, D + .4, H); roof(o, 0, 0, W, D, H, 5, 8); mast(o, -6, H, -3, 7); return done('flats', o)

def office():                   # slab with vertical fins and a glowing crown
    W, D, H = 24, 16, 56; o = [R(0, 0, 0, W, H, D, 'Facade'), R(0, 0, 0, W + 3, 5, D + 3, 'Concrete'), R(0, 5, 0, W + 3.2, .3, D + 3.2, 'Neon')]
    for k in range(11):
        x = -W / 2 + W * k / 10
        for s in (-1, 1): o.append(R(x, 5, s * (D / 2 + .3), .35, H - 3, .6, 'DarkMetal'))
    for y in (20, 38): o.append(R(0, y, 0, W + .8, 1.2, D + .8, 'DarkMetal'))
    o += [R(0, H, 0, W - 4, 3, D - 4, 'DarkMetal'), R(0, H + 2.6, 0, W - 3.6, .35, D - 3.6, 'Neon')]; mast(o, 5, H + 3, 0, 12); roof(o, -4, 0, 9, 8, H + 3, 3, 5); return done('office', o)

def deco():                     # stepped tower with a spire
    o = []; y = 0
    for w, h in ((25, 26), (19, 24), (14, 18), (9, 10)):
        o.append(R(0, y, 0, w, h, w * .86, 'Facade'))
        for s in (-1, 1): o.append(R(s * w * .28, y, 0, w * .09, h + 1.4, w * .86 + .7, 'Concrete')); o.append(R(0, y, s * w * .24, w + .7, h + 1.4, w * .08, 'Concrete'))
        y += h; o.append(R(0, y - .2, 0, w + .7, .7, w * .86 + .7, 'Concrete'))
    o += [R(0, 0, 0, 27, 4.4, 23.6, 'Concrete'), R(0, 50.6, 0, 15.2, .3, 13.4, 'Neon'), R(0, 78.6, 0, 9.9, .35, 8.6, 'Neon'), prism(4, 5, 78, 87, 'DarkMetal', r2=1.1)]; mast(o, 0, 87, 0, 17, .3); return done('deco', o)

def drum():                     # round tower with ring ledges
    H = 66; o = [prism(18, 11, 0, H, 'Facade'), prism(18, 13, 0, 4.5, 'Concrete')]
    for k in range(1, 6): o.append(prism(18, 11.6, k * 11.5, k * 11.5 + .7, 'DarkMetal'))
    o += [prism(18, 11.75, 34.5 + .7, 34.5 + 1.0, 'Neon'), prism(18, 12.4, H, H + 1.4, 'DarkMetal'), prism(18, 12.5, H + 1.4, H + 1.8, 'Neon'), prism(18, 8, H + 1.8, H + 6, 'Facade'), prism(18, 8.6, H + 6, H + 6.6, 'DarkMetal')]
    mast(o, 0, H + 6.6, 0, 9, .22); return done('drum', o)

def glass():                    # tall glass tower, corners cut, slanted top
    W, H = 21, 92; o = [chamfer(W, W, 4, 0, H, 'Facade', top=.86), chamfer(W + 4, W + 4, 4.6, 0, 5.5, 'Concrete'), chamfer(W * .87, W * .87, 3.5, H, H + 1, 'DarkMetal')]
    top = W * .86 / 2 - .4; o.append(make('wedge', [(-top, H + 1, -top), (top, H + 1, -top), (-top, H + 1, top), (top, H + 1, top), (-top, H + 13, -top), (top, H + 13, -top)], [(0, 1, 5, 4), (4, 5, 3, 2), (0, 4, 2), (1, 3, 5), (0, 2, 3, 1)], 'Facade', smooth=False))
    for s in (-1, 1): o.append(tube('edge', [(s * (top + .1), H + 13.1, -top), (s * (top + .1), H + 1.2, top + .1)], .18, 'Neon', n=4)); o.append(R(s * (W / 2 - 3.9), 5.5, W / 2 - .1, .2, 40, .3, 'Neon'))
    mast(o, 0, H + 13, -top + .6, 10, .24); return done('glass', o)

# ---- Street furniture (collision shapes come from shared/layout.mjs) --------------------------
def lamp():                     # 6.5 m pole on the kerb, arm over the road (+z)
    o = [revolve('base', [(0, .34), (.12, .34), (.2, .22), (.9, .17), (1.0, .12)], (0, 0, 0), 'y', 'DarkMetal', n=10), tube('pole', [(0, .9, 0), (0, 5.6, 0), (0, 6.25, .25), (0, 6.5, .8), (0, 6.56, 2.5)], [.1, .085, .075, .07, .06], 'DarkMetal', n=8)]
    o += [box('head', (0, 6.55, 3.0), (.42, .13, 1.3), 'DarkMetal', .03), box('led', (0, 6.475, 3.05), (.32, .04, 1.05), 'Lamp', 0), box('band', (0, 2.6, 0), (.3, .55, .3), 'DarkMetal', .03)]
    o = finish('lamp', o, dirt=False, ao_distance=.6, angle=35); box_uv(o); return o

# The next three have radius 1 and height 1.4; the game scales them to each obstacle.
def kiosk():                    # round advertising column with a screen running around it
    o = [revolve('foot', [(0, .97), (.10, .97), (.14, .9)], (0, 0, 0), 'y', 'Concrete', n=24), revolve('scr', [(.14, .88), (.76, .88)], (0, 0, 0), 'y', 'Screen', n=24, cap=False),
         revolve('cap', [(.74, .96), (.80, .97), (.84, .95), (1.02, .84), (1.2, .62), (1.28, .4), (1.3, .02)], (0, 0, 0), 'y', 'DarkMetal', n=24), revolve('glow', [(.80, .975), (.83, .975)], (0, 0, 0), 'y', 'Neon', n=24, cap=False), revolve('tip', [(1.28, .09), (1.4, .05), (1.42, .01)], (0, 0, 0), 'y', 'Beacon', n=8)]
    for k in range(6): a = TAU * k / 6; o.append(tube('rib', [(.915 * math.cos(a), .1, .915 * math.sin(a)), (.915 * math.cos(a), .78, .915 * math.sin(a))], .03, 'DarkMetal', n=6))
    o = finish('kiosk', o, dirt=False, ao_distance=.4, angle=35); wall_uv(o); ring_uv(o, 'Screen', 1, .14, .76); return o

def sculpture():                # concrete basin with floating neon hoops
    o = [revolve('basin', [(0, .97), (.30, .97), (.36, .94), (.36, .80), (.26, .78), (.24, .02)], (0, 0, 0), 'y', 'Concrete', n=24), revolve('core', [(.2, .16), (.9, .07), (1.36, .03)], (0, 0, 0), 'y', 'DarkMetal', n=10)]
    for y, r, t in ((.40, .86, .022), (.62, .74, .026), (.84, .64, .024), (1.06, .5, .022), (1.26, .32, .02)):
        o.append(tube('hoop', [(r * math.cos(TAU * i / 28), y, r * math.sin(TAU * i / 28)) for i in range(29)], t, 'Neon', n=6, cap=False))
        for k in range(3): a = TAU * k / 3 + y * 3; o.append(tube('spoke', [(.08 * math.cos(a), y - .03, .08 * math.sin(a)), (r * math.cos(a), y, r * math.sin(a))], .012, 'Steel', n=4))
    o = finish('sculpture', o, dirt=False, ao_distance=.4, angle=35); box_uv(o); return o

def gastank():                  # domed tank with hazard band and beacon
    o = [revolve('skirt', [(0, .97), (.12, .97), (.12, .9)], (0, 0, 0), 'y', 'Concrete', n=24), revolve('tank', [(.12, .92), (.44, .92)], (0, 0, 0), 'y', 'Steel', n=24, cap=False), revolve('haz', [(.44, .925), (.56, .925)], (0, 0, 0), 'y', 'Hazard', n=24, cap=False),
         revolve('top', [(.56, .92), (.82, .92), (.98, .84), (1.16, .62), (1.26, .34), (1.29, .02)], (0, 0, 0), 'y', 'Steel', n=24, cap=False), revolve('ring', [(.80, .95), (.84, .95)], (0, 0, 0), 'y', 'DarkMetal', n=24), revolve('tip', [(1.27, .10), (1.36, .08), (1.4, .02)], (0, 0, 0), 'y', 'Beacon', n=8)]
    for s in (-1, 1): o.append(tube('rail', [(s * .1, .1, .95), (s * .1, .86, .95), (s * .1, 1.12, .74)], .018, 'DarkMetal', n=5))
    for k in range(7): o.append(box('rung', (0, .18 + k * .1, .95), (.2, .016, .02), 'DarkMetal', 0))
    o = finish('gastank', o, dirt=True, ao_distance=.4, angle=35); box_uv(o, .5); return o

def barrier():                  # 6 m of concrete edge barrier along x, light strip towards +z
    prof = [(-.32, 0), (.32, 0), (.32, .12), (.17, .42), (.13, 1.05), (-.13, 1.05), (-.17, .42), (-.32, .12)]
    o = [loft('jersey', [[(x, y, z) for z, y in prof] for x in (-2.97, 2.97)], 'Concrete', smooth=False, bevel=.02), box('strip', (0, .86, .152), (5.7, .09, .03), 'Neon', 0)]
    for k in range(3): o.append(box('post', (-2 + k * 2, 1.55, 0), (.07, 1.05, .07), 'DarkMetal', 0))
    for y in (1.45, 2.02): o.append(box('bar', (0, y, 0), (5.94, .05, .05), 'DarkMetal', 0))
    o = finish('barrier', o, dirt=True, ao_distance=.7, angle=30); box_uv(o, 1.6); return o

def viaduct():                  # 24 m of elevated road along x
    o = [R(0, 10.6, 0, 24, .9, 10, 'Concrete'), R(0, 9.4, 0, 3.2, 1.2, 8.4, 'Concrete'), loft('pier', [[(x * k, y, z * k) for x, z in ((1.5, 1.5), (-1.5, 1.5), (-1.5, -1.5), (1.5, -1.5))] for y, k in ((0, 1.1), (1, .8), (9.5, 1.0))], 'Concrete', smooth=False)]
    for s in (-1, 1): o.append(R(0, 11.5, s * 4.85, 24, .8, .3, 'Concrete')); o.append(R(0, 10.75, s * 5.04, 24, .16, .08, 'Neon'))
    return done('viaduct', o, 2.0)

def airship():                  # 30 m long, nose +z, screens on both flanks
    prof = [(-15, .05), (-14.4, .9), (-12, 2.3), (-8, 3.7), (-3, 4.5), (3, 4.6), (8, 4.0), (12, 2.7), (14.3, 1.1), (15, .05)]
    o = [revolve('hull', smooth_keys(prof, 22), (0, 0, 0), 'z', 'Steel', n=20, cap=False), box('gondola', (0, -5.1, 1.5), (1.9, 1.5, 6), 'DarkMetal', .25), box('cabin', (0, -5.0, 1.5), (2.0, .5, 5), 'Lamp', 0)]
    for k in range(4): a = TAU * (k + .5) / 4; c, s = math.cos(a), math.sin(a); o.append(make('fin', [(c * 1.6, s * 1.6, -13.6), (c * 5, s * 5, -14.6), (c * 5, s * 5, -11.6), (c * 2.6, s * 2.6, -8)], [(0, 1, 2, 3)], 'DarkMetal', smooth=False, solidify=.2))
    for s in (-1, 1):
        o.append(make('scr', [(s * 4.72, -1.7, -7), (s * 4.72, -1.7, 7), (s * 4.72, 1.7, 7), (s * 4.72, 1.7, -7)], [(0, 1, 2, 3)], 'Screen', smooth=False)); o.append(revolve('eng', [(-1, .5), (.8, .6), (1, .3)], (s * 2.3, -4.6, -2.5), 'z', 'DarkMetal', n=10)); o.append(box('nav', (s * 4.9, -1.95, 0), (.12, .14, 14), 'Neon', 0))
    o.append(prism_at(0, -6.1, 1.5, .25, .3, 'Beacon')); o = finish('airship', o, dirt=False, ao_distance=2, angle=40); wall_uv(o); me = o.data; uv = me.uv_layers['UVMap']
    si = [i for i, m in enumerate(me.materials) if m.name.startswith('Screen')][0]
    for p in me.polygons:
        if p.material_index == si:
            for li in p.loop_indices: c = me.vertices[me.loops[li].vertex_index].co; uv.data[li].uv = ((1 if p.normal.x > 0 else -1) * c.y / 14 * .55 + .5, (c.z + 1.7) / 3.4)
    return o

GROUPS = {'city': lambda: [f() for f in (shops, flats, office, deco, drum, glass, lamp, kiosk, sculpture, gastank, barrier, viaduct, airship)]}
