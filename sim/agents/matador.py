"""
matador.py  –  Personality: The Matador

State machine:
  WAITING  →  sits still, watching for a charge
  EVADING  →  hard-steer 90° with full throttle for EVASION_TIME seconds
  RAMMING  →  target opponent's rear and charge at full throttle

Transitions:
  WAITING  → EVADING  when opponent is closing fast within MATADOR_CHARGE_DIST
  EVADING  → RAMMING  when evasion timer expires
  RAMMING  → WAITING  after a timeout (prevents infinite stuck-in-RAMMING)
"""

from __future__ import annotations
from agents.base_agent import BaseAgent
from utils import (steer_toward, clamp,
                   MATADOR_CHARGE_DIST, MATADOR_CHARGE_SPEED,
                   MATADOR_EVASION_TIME, VEHICLE_RADIUS,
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
                rear_pos = (opponent.pos
                            - opponent.forward * (opponent.radius + VEHICLE_RADIUS + 8))
            else:
                rear_pos = target_pos

            if (rear_pos - v.pos).length() < 45:
                self.state = 'WAITING'

            return steer_toward(v, rear_pos), 1.0

        return 0.0, 0.0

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

        v.steer    = clamp(steer,    -1.0, 1.0)
        v.throttle = clamp(throttle, -1.0, 1.0)
