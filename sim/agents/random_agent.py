"""
random_agent.py  –  Personality: The Random

Every W seconds: random steer in [-1, 1] and random throttle in [-1, 1]
(reverse included). Ignores the opponent entirely — including the hit-impact
sense — but still gets the shared obstacle avoidance and wall-escape so it
doesn't sit jammed in a corner. Calls update_memory only so the renderer can
show cone/debug info.
"""

import random
from agents.base_agent import BaseAgent
from utils import RANDOM_SWITCH_INTERVAL


class RandomAgent(BaseAgent):
    NAME = 'Random'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.rand_steer    = random.uniform(-1.0, 1.0)
        self.rand_throttle = random.uniform(-1.0, 1.0)
        self.switch_timer  = RANDOM_SWITCH_INTERVAL

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        v = self.vehicle

        # Re-roll every W seconds
        self.switch_timer -= dt
        if self.switch_timer <= 0:
            self.rand_steer    = random.uniform(-1.0, 1.0)
            self.rand_throttle = random.uniform(-1.0, 1.0)
            self.switch_timer  = RANDOM_SWITCH_INTERVAL

        # Call update_memory so the renderer can show cone/debug info
        v.update_memory(opponent, obstacles, dt)

        self.apply_controls(self.rand_steer, self.rand_throttle, obstacles, dt)
