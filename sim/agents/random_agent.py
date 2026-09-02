"""
random_agent.py  –  Personality: The Random

Every W seconds: random steer and throttle. Ignores everything.
Still applies obstacle avoidance. Calls update_memory for renderer debug info.
"""

import random
from agents.base_agent import BaseAgent
from utils import clamp, RANDOM_SWITCH_INTERVAL, AVOIDANCE_WEIGHT


class RandomAgent(BaseAgent):
    NAME = 'Random'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.rand_steer    = random.uniform(-1.0, 1.0)
        self.rand_throttle = random.uniform( 0.3, 1.0)
        self.switch_timer  = RANDOM_SWITCH_INTERVAL

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        v = self.vehicle

        # Re-roll every W seconds
        self.switch_timer -= dt
        if self.switch_timer <= 0:
            self.rand_steer    = random.uniform(-1.0, 1.0)
            self.rand_throttle = random.uniform( 0.3, 1.0)
            self.switch_timer  = RANDOM_SWITCH_INTERVAL

        # Call update_memory so the renderer can show cone/debug info
        v.update_memory(opponent, obstacles, dt)

        steer    = self.rand_steer
        throttle = self.rand_throttle

        # Obstacle avoidance still applies
        avoid = v.get_avoidance_steer(obstacles)
        if abs(avoid) > 0.12:
            steer = clamp(steer + avoid * AVOIDANCE_WEIGHT, -1.0, 1.0)

        v.steer    = clamp(steer,    -1.0, 1.0)
        v.throttle = clamp(throttle, -1.0, 1.0)
