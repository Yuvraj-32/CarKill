"""
matador.py  –  Personality: The Matador

Roams (shared squiggly wander) until it sees the opponent. On sighting it
BRAKES to a stop, turns to face them, and holds still, ready to dodge.

State machine:
  WAITING  →  braked to a stop, facing the opponent, watching for a charge
  EVADING  →  hard-steer 90° with full throttle for EVASION_TIME seconds
  RAMMING  →  flank the opponent's rear and charge at full throttle

Transitions:
  WAITING  → EVADING  when opponent is closing fast within MATADOR_CHARGE_DIST
  EVADING  → RAMMING  when evasion timer expires
  RAMMING  → WAITING  after a timeout (prevents infinite stuck-in-RAMMING)
  any      → WAITING  + roaming when the opponent is lost (search mode)

Hit-impact sense: if the opponent hits it from outside its cone, the target it
faces is the spot the hit came from, so it turns to look and is ready again.

RAMMING doesn't aim at a fixed point directly behind the opponent — a
predictable straight-line approach is exactly what a slow/refusing-to-charge
opponent can bait and out-turn. Instead the ram target is offset around the
opponent by an angle that scales with the opponent's own speed (faster
opponent → wider flanking swing before cutting in behind them), on the same
side it already dodged toward.
"""

from __future__ import annotations
import math
import pygame
from agents.base_agent import BaseAgent
from utils import (steer_toward, clamp,
                   MATADOR_CHARGE_DIST, MATADOR_CHARGE_SPEED,
                   MATADOR_EVASION_TIME, MATADOR_MAX_FLANK_ANGLE,
                   MATADOR_BRAKE_SPEED,
                   VEHICLE_RADIUS, MAX_SPEED)


class Matador(BaseAgent):
    NAME = 'Matador'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.state         = 'WAITING'
        self.evasion_timer = 0.0
        self.evasion_dir   = 1
        self.ram_timer     = 0.0       # safety timeout for RAMMING state

    # ── Search-mode override: roam until the opponent is spotted ──────────────

    def on_search_mode(self, dt: float) -> tuple[float, float]:
        self.state = 'WAITING'
        return self.vehicle.get_wander_steer(dt), 0.65

    # ── Braking ───────────────────────────────────────────────────────────────

    def _brake_throttle(self) -> float:
        """Throttle that brings the vehicle to a stop (works forwards or backwards)."""
        v     = self.vehicle
        along = v.vel.dot(v.forward)          # signed speed along the nose
        if along >  MATADOR_BRAKE_SPEED:
            return -1.0
        if along < -MATADOR_BRAKE_SPEED:
            return  1.0
        return 0.0

    # ── Core personality logic ────────────────────────────────────────────────

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v = self.vehicle

        # ── WAITING ───────────────────────────────────────────────────────────
        if self.state == 'WAITING':
            dist = (target_pos - v.pos).length()

            if dist < MATADOR_CHARGE_DIST and opponent is not None and is_visible:
                to_me = v.pos - opponent.pos
                to_me_len = to_me.length()
                charge_speed = 0.0
                if to_me_len > 0:
                    charge_speed = opponent.vel.dot(to_me / to_me_len)

                if charge_speed > MATADOR_CHARGE_SPEED:
                    opp_vel_len = opponent.vel.length()
                    opp_dir = (opponent.vel / opp_vel_len
                               if opp_vel_len > 0.01 else opponent.forward)
                    cross = opp_dir.x * to_me.y - opp_dir.y * to_me.x
                    self.evasion_dir   =  1 if cross >= 0 else -1
                    self.evasion_timer = MATADOR_EVASION_TIME
                    self.state         = 'EVADING'

            # Brake to a stop and keep facing the target, ready to dodge.
            return steer_toward(v, target_pos), self._brake_throttle()

        # ── EVADING ───────────────────────────────────────────────────────────
        elif self.state == 'EVADING':
            self.evasion_timer -= dt
            if self.evasion_timer <= 0:
                self.state     = 'RAMMING'
                self.ram_timer = 3.0    # max 3 seconds in RAMMING before reset
            return float(self.evasion_dir), 1.0

        # ── RAMMING ───────────────────────────────────────────────────────────
        elif self.state == 'RAMMING':
            self.ram_timer -= dt

            # Safety timeout — go back to WAITING if we can't reach the rear
            if self.ram_timer <= 0:
                self.state = 'WAITING'
                return 0.0, self._brake_throttle()

            if opponent is not None:
                rear_pos = self._flank_rear_pos(opponent)
            else:
                rear_pos = target_pos

            if (rear_pos - v.pos).length() < 45:
                self.state = 'WAITING'

            return steer_toward(v, rear_pos), 1.0

        return 0.0, 0.0

    # ── Speed-scaled flanking ram point ───────────────────────────────────────

    def _flank_rear_pos(self, opponent):
        """
        Rear-approach point, swung to one side by an angle proportional to
        the opponent's current speed (0° = straight behind at standstill,
        up to MATADOR_MAX_FLANK_ANGLE at the opponent's top speed). Uses the
        same side (self.evasion_dir) already picked during the dodge.
        """
        opp_speed    = opponent.vel.length()
        speed_ratio  = clamp(opp_speed / MAX_SPEED, 0.0, 1.0)
        flank_angle  = speed_ratio * MATADOR_MAX_FLANK_ANGLE * self.evasion_dir

        behind_angle = math.degrees(math.atan2(-opponent.forward.y, -opponent.forward.x))
        rad          = math.radians(behind_angle + flank_angle)
        offset_dir   = pygame.math.Vector2(math.cos(rad), math.sin(rad))

        return opponent.pos + offset_dir * (opponent.radius + VEHICLE_RADIUS + 8)
