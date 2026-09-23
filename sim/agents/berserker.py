"""
berserker.py  –  Personality: The Berserker

Charges at full throttle using an aim-lock built on the vehicle's 3-second
memory: it updates continuously while the opponent is in sight, and only
starts counting down once that sight line is broken. While any memory is
left (live or projected) it keeps charging the aim; once memory runs out
entirely it wanders like any other blind agent — it has no special wall
awareness, which is what makes it easy to bait into walls.

Aim-lock itself is a genuine intercept solve, not a one-shot guess:
  - Solve the quadratic "where do our paths cross" equation for the time t
    at which a shot fired now at MAX_SPEED reaches the opponent's straight-
    line projected position — the same math a turret leading algorithm
    uses — instead of the old `pos + vel * (dist / MAX_SPEED)` approximation,
    which effectively assumed the *entire* remaining closing distance would
    be covered before the opponent moved at all and overshot badly against
    anything that jinks or reverses (Survivor, Matador, Vulture all do now).
  - Cap the lookahead at BERSERKER_MAX_LEAD_TIME: a maneuvering opponent's
    real path diverges from a straight-line projection well before that,
    so extrapolating further just aims at empty space.
  - Taper the lead back to zero inside BERSERKER_TERMINAL_RANGE (pure
    pursuit — aim at their actual position). Lead is only useful to close
    the gap; right at contact range a lead offset is exactly what turns a
    hit into a clean miss, since the collision radius is tiny (36px).

None of that is actually the main problem, though. Every vehicle shares the
same TURN_RATE, but Survivor always re-faces Berserker while backing away
and Matador/Vulture actively dodge — meaning the opponent can re-aim itself
away just as fast as Berserker can correct onto it, so even a mathematically
perfect aim point rarely translates into a landed hit; distance measurements
showed it repeatedly closing to point-blank range and then swinging back out
without ever getting the ~1 frame of alignment a collision needs. A car built
to do nothing but ram needs to out-turn everything else on the field. So
Berserker gets its own, faster turn_rate (BERSERKER_TURN_MULTIPLIER x the
shared TURN_RATE) — this is what actually converts "aimed at" into "hit".
"""

import math
from agents.base_agent import BaseAgent
from utils import (steer_toward, clamp, MAX_SPEED, DT, TURN_RATE,
                   BERSERKER_MAX_LEAD_TIME, BERSERKER_TERMINAL_RANGE,
                   BERSERKER_TURN_MULTIPLIER)


class Berserker(BaseAgent):
    NAME = 'Berserker'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        vehicle.turn_rate = TURN_RATE * BERSERKER_TURN_MULTIPLIER

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v    = self.vehicle
        dist = (target_pos - v.pos).length()

        if dist > 0.01 and opponent is not None and is_visible:
            aim_pos = self._aim_point(v, target_pos, opponent.vel, dist)
        else:
            aim_pos = target_pos   # memory-mode: use projected position as-is

        return steer_toward(v, aim_pos), 1.0

    # ── Intercept solve ────────────────────────────────────────────────────────

    def _aim_point(self, v, target_pos, opp_vel, dist):
        lead_pos = self._intercept_point(v.pos, target_pos, opp_vel)

        # Taper the lead to zero as we close in, so terminal accuracy wins
        # out over a (by-then-unreliable) long-range prediction.
        lead_weight = clamp(dist / BERSERKER_TERMINAL_RANGE, 0.0, 1.0)
        return target_pos + (lead_pos - target_pos) * lead_weight

    def _intercept_point(self, my_pos, target_pos, target_vel):
        """
        Solves for the point along the opponent's projected straight-line
        path that we can reach in the same time they do, assuming we close
        at MAX_SPEED and they hold their current velocity. Standard
        quadratic firing-solution: |rel_pos + rel_vel*t| = MAX_SPEED*t.
        Falls back to aiming at their current position if there's no valid
        forward-time solution (e.g. they're moving away faster than we can
        close), and always caps how far ahead it extrapolates.
        """
        rel_pos = target_pos - my_pos
        rel_vel = target_vel

        a = rel_vel.dot(rel_vel) - MAX_SPEED * MAX_SPEED
        b = 2.0 * rel_pos.dot(rel_vel)
        c = rel_pos.dot(rel_pos)

        t = None
        if abs(a) < 1e-6:
            if abs(b) > 1e-6:
                t_lin = -c / b
                if t_lin > 0:
                    t = t_lin
        else:
            disc = b * b - 4.0 * a * c
            if disc >= 0:
                sqrt_disc  = math.sqrt(disc)
                candidates = [(-b + sqrt_disc) / (2.0 * a),
                             (-b - sqrt_disc) / (2.0 * a)]
                positive   = [x for x in candidates if x > 0]
                if positive:
                    t = min(positive)

        max_frames = BERSERKER_MAX_LEAD_TIME / DT  # frames, matches px/frame velocity units
        if t is None or t > max_frames:
            t = max_frames

        return target_pos + rel_vel * t
