"""crown.py — the crown that floats over the MOST WANTED player's car. Metres, centre at 0, standing on y = 0."""
import math
from kit import *
import kit

kit.MATS.update({'Gold': ((.95, .52, .06), 1.0, .24, None), 'Ruby': ((.70, .01, .03), 0.0, .12, None), 'Sapphire': ((.02, .10, .75), 0.0, .12, None)})
POINTS, STEPS = 7, 10          # points, and columns of the band per point

def at(turn, r, y): return (r * math.cos(TAU * turn), y, r * math.sin(TAU * turn))
def ball(turn, r, y, size, m):
    x, _, z = at(turn, r, 0)
    return revolve('ball', [(-size * math.cos(math.pi * i / 8), size * math.sin(math.pi * i / 8)) for i in range(9)], (x, y, z), 'y', m, n=14)

def crown():
    n = POINTS * STEPS; o = []
    top = lambda i: .34 + .38 * abs(1 - 2 * ((i % STEPS) / STEPS)) ** 1.35        # high at each point, low between two
    rows = [[at(i / n, .52 + .13 * (k * (top(i) - .06) + .06) ** 1.5, .06 + k * (top(i) - .06)) for i in range(n)] for k in (0, .33, .66, 1)]
    o.append(loft('band', rows, 'Gold', cap=False, solidify=.045))
    for y, r in ((.05, .055), (.25, .03)):                                          # two round rims
        big = .53 + .13 * y ** 1.5
        o.append(tube('rim', [at(i / 48, big, y) for i in range(49)], r, 'Gold', n=8, cap=False))
    for i in range(POINTS):
        o.append(ball(i / POINTS, .52 + .13 * .72 ** 1.5, .77, .075, 'Gold'))
        o.append(ball((i + .5) / POINTS, .555, .15, .062, 'Ruby' if i % 2 else 'Sapphire'))
    return finish('crown', o, dirt=False, ao_distance=.3)

GROUPS = {'crown': lambda: [crown()]}
