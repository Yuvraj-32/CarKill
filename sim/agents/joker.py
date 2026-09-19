"""
joker.py  –  Personality: The Joker

Behaviour:
  Every 3–8 seconds, randomly picks one of the 4 real personalities
  (Berserker, Survivor, Matador, Vulture) and mimics its logic until the
  next switch. Completely unpredictable — opponents can't build a strategy
  against it because it keeps changing what it does.
"""

from __future__ import annotations
import random
from agents.base_agent import BaseAgent
from utils import (steer_toward, clamp, MAX_SPEED,
                   SURVIVOR_SAFE_DIST,
                   MATADOR_CHARGE_DIST, MATADOR_CHARGE_SPEED,
                   MATADOR_EVASION_TIME, VEHICLE_RADIUS,
                   VULTURE_ORBIT_DIST, VULTURE_HP_THRESHOLD,
                   VULTURE_SPEED_THRESHOLD,
                   AVOIDANCE_WEIGHT)

# Minimum and maximum seconds before switching personality
SWITCH_MIN = 3.0
SWITCH_MAX = 8.0

PERSONALITIES = ['Berserker', 'Survivor', 'Matador', 'Vulture']


class Joker(BaseAgent):
    NAME = 'Joker'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.current_personality = random.choice(PERSONALITIES)
        self.switch_timer = random.uniform(SWITCH_MIN, SWITCH_MAX)

        # Matador sub-state (needed when personality is Matador)
        self.mat_state       = 'WAITING'
        self.mat_evasion_timer = 0.0
        self.mat_evasion_dir   = 1
        self.mat_ram_timer     = 0.0

    def _switch_personality(self) -> None:
        """Pick a new random personality (can repeat)."""
        self.current_personality = random.choice(PERSONALITIES)
        self.switch_timer = random.uniform(SWITCH_MIN, SWITCH_MAX)
        # Reset Matador sub-state on switch
        self.mat_state         = 'WAITING'
        self.mat_evasion_timer = 0.0
        self.mat_ram_timer     = 0.0

    # ── Search-mode override ──────────────────────────────────────────────────

    def on_search_mode(self, dt: float) -> tuple[float, float]:
        # Tick switch timer even while searching
        self.switch_timer -= dt
        if self.switch_timer <= 0:
            self._switch_personality()
        return self.vehicle.get_wander_steer(dt), 0.65

    # ── Core logic: delegates to the currently active personality ──────────────

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        # Tick the personality switch timer
        self.switch_timer -= dt
        if self.switch_timer <= 0:
            self._switch_personality()

        p = self.current_personality

        if p == 'Berserker':
            return self._berserker(target_pos, opponent, is_visible)
        elif p == 'Survivor':
            return self._survivor(target_pos)
        elif p == 'Matador':
            return self._matador(target_pos, opponent, dt, is_visible)
        elif p == 'Vulture':
            return self._vulture(target_pos, opponent, is_visible)

        return 0.0, 0.0

    # ── Personality implementations (inlined to avoid circular imports) ────────

    def _berserker(self, target_pos, opponent, is_visible) -> tuple[float, float]:
        v    = self.vehicle
        dist = (target_pos - v.pos).length()
        if dist > 0.01 and opponent is not None and is_visible:
            frames = dist / max(MAX_SPEED, 0.1)
            aim = target_pos + opponent.vel * frames
        else:
            aim = target_pos
        return steer_toward(v, aim), 1.0

    def _survivor(self, target_pos) -> tuple[float, float]:
        v    = self.vehicle
        dist = (target_pos - v.pos).length()
        if dist < SURVIVOR_SAFE_DIST:
            away = v.pos - target_pos
            if away.length_squared() > 0.01:
                flee = v.pos + away.normalize() * 250
            else:
                flee = v.pos + v.forward * 250
            return steer_toward(v, flee), 1.0
        else:
            return steer_toward(v, target_pos), 1.0

    def _matador(self, target_pos, opponent, dt, is_visible) -> tuple[float, float]:
        v = self.vehicle

        if self.mat_state == 'WAITING':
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
                    self.mat_evasion_dir   =  1 if cross >= 0 else -1
                    self.mat_evasion_timer = MATADOR_EVASION_TIME
                    self.mat_state         = 'EVADING'
            return 0.0, 0.0

        elif self.mat_state == 'EVADING':
            self.mat_evasion_timer -= dt
            if self.mat_evasion_timer <= 0:
                self.mat_state     = 'RAMMING'
                self.mat_ram_timer = 3.0
            return float(self.mat_evasion_dir), 1.0

        elif self.mat_state == 'RAMMING':
            self.mat_ram_timer -= dt
            if self.mat_ram_timer <= 0:
                self.mat_state = 'WAITING'
                return 0.0, 0.0
            if opponent is not None:
                rear = (opponent.pos
                        - opponent.forward * (opponent.radius + VEHICLE_RADIUS + 8))
            else:
                rear = target_pos
            if (rear - v.pos).length() < 45:
                self.mat_state = 'WAITING'
            return steer_toward(v, rear), 1.0

        return 0.0, 0.0

    def _vulture(self, target_pos, opponent, is_visible) -> tuple[float, float]:
        v = self.vehicle
        if opponent is not None and is_visible:
            attack = (opponent.health < VULTURE_HP_THRESHOLD or
                      opponent.vel.length() < VULTURE_SPEED_THRESHOLD)
        elif opponent is not None:
            attack = False
        else:
            attack = True

        if attack:
            return steer_toward(v, target_pos), 1.0
        else:
            dist = (target_pos - v.pos).length()
            if dist < VULTURE_ORBIT_DIST:
                away = v.pos - target_pos
                if away.length_squared() > 0.01:
                    flee = v.pos + away.normalize() * 200
                else:
                    flee = v.pos + v.forward * 200
                return steer_toward(v, flee), 1.0
            else:
                return steer_toward(v, target_pos), 0.28

    # ── Override get_steer_throttle for Matador state sync ────────────────────

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        v = self.vehicle
        v.badge_text = self.current_personality
        is_visible, target_pos = v.update_memory(opponent, obstacles, dt)

        if v.in_search_mode:
            steer, throttle = self.on_search_mode(dt)
        else:
            steer, throttle = self.compute(target_pos, opponent, dt, is_visible)

        avoid = v.get_avoidance_steer(obstacles)
        if abs(avoid) > 0.12:
            steer = clamp(steer + avoid * AVOIDANCE_WEIGHT, -1.0, 1.0)

        # Stuck / Reverse Logic (back out if trapped)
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
