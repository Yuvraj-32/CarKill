"""
vulture.py  –  Personality: The Vulture

Orbits opponent while healthy/fast. Attacks when opponent is weak or slow.
Uses vision/memory from base_agent pipeline.
"""

from agents.base_agent import BaseAgent
from utils import (steer_toward,
                   VULTURE_ORBIT_DIST, VULTURE_HP_THRESHOLD,
                   VULTURE_SPEED_THRESHOLD)


class Vulture(BaseAgent):
    NAME = 'Vulture'

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v = self.vehicle

        # Decide attack vs orbit using live opponent data (only when visible)
        if opponent is not None and is_visible:
            attack_mode = (opponent.health < VULTURE_HP_THRESHOLD or
                           opponent.vel.length() < VULTURE_SPEED_THRESHOLD)
        elif opponent is not None and not is_visible:
            # In memory mode — can't reliably read HP/speed, default to orbit
            attack_mode = False
        else:
            attack_mode = True

        if attack_mode:
            # Berserker mode — full charge
            return steer_toward(v, target_pos), 1.0
        else:
            # Orbit at safe distance Z
            dist = (target_pos - v.pos).length()
            if dist < VULTURE_ORBIT_DIST:
                away_vec = v.pos - target_pos
                if away_vec.length_squared() > 0.01:
                    flee_pt = v.pos + away_vec.normalize() * 200
                else:
                    flee_pt = v.pos + v.forward * 200
                return steer_toward(v, flee_pt), 1.0
            else:
                return steer_toward(v, target_pos), 0.28
