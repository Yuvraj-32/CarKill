"""
berserker.py  –  Personality: The Berserker

Charges at full throttle using predictive aim-lock.
Uses vision/memory from base_agent pipeline.
"""

from agents.base_agent import BaseAgent
from utils import steer_toward, MAX_SPEED


class Berserker(BaseAgent):
    NAME = 'Berserker'

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v    = self.vehicle
        dist = (target_pos - v.pos).length()

        # Predictive aim-lock: steer toward where opponent WILL be
        if dist > 0.01 and opponent is not None and is_visible:
            frames_to_reach = dist / max(MAX_SPEED, 0.1)
            aim_pos = target_pos + opponent.vel * frames_to_reach
        else:
            aim_pos = target_pos   # memory-mode: use projected position as-is

        return steer_toward(v, aim_pos), 1.0
