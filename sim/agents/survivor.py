"""
survivor.py  –  Personality: The Survivor

Approaches opponent at full throttle. Flees at full throttle when too close.
Uses vision/memory from base_agent pipeline.
"""

from agents.base_agent import BaseAgent
from utils import steer_toward, SURVIVOR_SAFE_DIST


class Survivor(BaseAgent):
    NAME = 'Survivor'

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v    = self.vehicle
        dist = (target_pos - v.pos).length()

        if dist < SURVIVOR_SAFE_DIST:
            # DANGER ZONE — flee directly away at full throttle
            away_vec = v.pos - target_pos
            if away_vec.length_squared() > 0.01:
                flee_point = v.pos + away_vec.normalize() * 250
            else:
                flee_point = v.pos + v.forward * 250
            return steer_toward(v, flee_point), 1.0
        else:
            # SAFE DISTANCE — charge in at full throttle
            return steer_toward(v, target_pos), 1.0
