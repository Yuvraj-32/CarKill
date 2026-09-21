"""
matador.py  –  Personality: The Matador

State machine:
  WAITING  →  sits still, watching for a charge
  EVADING  →  hard-steer 90° with full throttle for EVASION_TIME seconds
  RAMMING  →  flank the opponent's rear and charge at full throttle

Transitions:
  WAITING  → EVADING  when the opponent is closing in fast enough that it
             will reach Matador within MATADOR_REACTION_TIME seconds — a
             time-to-impact trigger, not a fixed distance, so a fast charger
             is dodged from farther out and a slow one is dodged late.
  EVADING  → RAMMING  when evasion timer expires
  RAMMING  → WAITING  after a timeout (prevents infinite stuck-in-RAMMING)

RAMMING doesn't aim at a fixed point directly behind the opponent — a
predictable straight-line approach is exactly what a slow/refusing-to-charge
opponent can bait and out-turn. Instead the ram target is offset around the
opponent by an angle that scales with BOTH the opponent's current speed and
the remaining distance: wide at long range (room to swing wide before they
close in), tapering to a straight rear approach as it converges, on the
same side it already dodged toward.
"""

from __future__ import annotations
import math
import pygame
from agents.base_agent import BaseAgent
from utils import (steer_toward, clamp,
                   MATADOR_CHARGE_SPEED, MATADOR_REACTION_TIME,
                   MATADOR_EVASION_TIME, MATADOR_MAX_FLANK_ANGLE,
                   MATADOR_FLANK_REFERENCE_DIST,
                   VEHICLE_RADIUS, MAX_SPEED,
                   AVOIDANCE_WEIGHT)


class Matador(BaseAgent):
    NAME = 'Matador'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.state         = 'WAITING'
        self.evasion_timer = 0.0
        self.evasion_dir   = 1
        self.ram_timer     = 0.0       # safety timeout for RAMMING state

    # ── Search-mode override ──────────────────────────────────────────────────

    def on_search_mode(self, dt: float) -> tuple[float, float]:
        self.state = 'WAITING'
        return self.vehicle.get_wander_steer(dt), 0.65

    # ── Core personality logic ────────────────────────────────────────────────

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v = self.vehicle

        # ── WAITING ───────────────────────────────────────────────────────────
        if self.state == 'WAITING':
            if opponent is not None and is_visible:
                to_me     = v.pos - opponent.pos
                to_me_len = to_me.length()
                charge_speed = 0.0
                if to_me_len > 0:
                    charge_speed = opponent.vel.dot(to_me / to_me_len)

                if charge_speed > MATADOR_CHARGE_SPEED:
                    # charge_speed is px/frame, not px/second — convert the
                    # frame-count-to-impact into seconds via dt before
                    # comparing against MATADOR_REACTION_TIME (seconds).
                    time_to_impact = (to_me_len / charge_speed) * dt
                    if time_to_impact < MATADOR_REACTION_TIME:
                        opp_vel_len = opponent.vel.length()
                        opp_dir = (opponent.vel / opp_vel_len
                                   if opp_vel_len > 0.01 else opponent.forward)
                        cross = opp_dir.x * to_me.y - opp_dir.y * to_me.x
                        self.evasion_dir   =  1 if cross >= 0 else -1
                        self.evasion_timer = MATADOR_EVASION_TIME
                        self.state         = 'EVADING'

            return 0.0, 0.0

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
                return 0.0, 0.0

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
        BOTH the opponent's current speed and the remaining distance to
        them: 0° (straight behind) at standstill or once it has closed to
        point-blank range, widening up to MATADOR_MAX_FLANK_ANGLE at the
        opponent's top speed and at/beyond MATADOR_FLANK_REFERENCE_DIST
        away. Uses the same side (self.evasion_dir) already picked during
        the dodge.
        """
        v = self.vehicle

        opp_speed     = opponent.vel.length()
        speed_ratio   = clamp(opp_speed / MAX_SPEED, 0.0, 1.0)

        dist          = (opponent.pos - v.pos).length()
        distance_ratio = clamp(dist / MATADOR_FLANK_REFERENCE_DIST, 0.0, 1.0)

        flank_angle  = speed_ratio * distance_ratio * MATADOR_MAX_FLANK_ANGLE * self.evasion_dir

        behind_angle = math.degrees(math.atan2(-opponent.forward.y, -opponent.forward.x))
        rad          = math.radians(behind_angle + flank_angle)
        offset_dir   = pygame.math.Vector2(math.cos(rad), math.sin(rad))

        return opponent.pos + offset_dir * (opponent.radius + VEHICLE_RADIUS + 8)

    # ── Override to keep state machine in sync ────────────────────────────────

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        v = self.vehicle
        is_visible, target_pos = v.update_memory(opponent, obstacles, dt)

        if v.in_search_mode:
            steer, throttle = self.on_search_mode(dt)
        else:
            steer, throttle = self.compute(target_pos, opponent, dt, is_visible)

        avoid = v.get_avoidance_steer(obstacles)
        if abs(avoid) > 0.12:
            steer = clamp(steer + avoid * AVOIDANCE_WEIGHT, -1.0, 1.0)

        # Stuck / Reverse Logic (back out if trapped) — same as BaseAgent's,
        # duplicated here since Matador fully overrides get_steer_throttle
        # to keep its state machine in sync.
        if throttle > 0.1 and v.speed < 1.0:
            self.stuck_timer += dt
        else:
            self.stuck_timer = max(0.0, self.stuck_timer - dt * 2)

        if self.stuck_timer > 1.2:
            self.reverse_timer = 1.0
            self.stuck_timer = 0.0

        if self.reverse_timer > 0:
            self.reverse_timer -= dt
            throttle = -1.0
            steer = -steer

        v.steer    = clamp(steer,    -1.0, 1.0)
        v.throttle = clamp(throttle, -1.0, 1.0)
