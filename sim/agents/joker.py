"""
joker.py  –  Personality: The Joker

Behaviour:
  Every 3–8 seconds, randomly picks one of the 4 real personalities
  (Berserker, Survivor, Matador, Vulture) and plays it until the next switch.
  Completely unpredictable — opponents can't build a strategy against it
  because it keeps changing what it does.

It delegates to a fresh instance of the real agent class each time, so it
always behaves exactly like the personality it's currently mimicking
(including vision, hit-impact sense, and wall-escape) with no copied logic
to fall out of date. All delegates share the Joker's vehicle, so its
memory/tracking carries over across a switch.
"""

from __future__ import annotations
import random
from agents.base_agent import BaseAgent
from agents.berserker import Berserker
from agents.survivor import Survivor
from agents.matador import Matador
from agents.vulture import Vulture
from utils import TURN_RATE

# Minimum and maximum seconds before switching personality
SWITCH_MIN = 3.0
SWITCH_MAX = 8.0

PERSONALITIES = {
    'Berserker': Berserker,
    'Survivor':  Survivor,
    'Matador':   Matador,
    'Vulture':   Vulture,
}


class Joker(BaseAgent):
    NAME = 'Joker'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.current_personality = random.choice(list(PERSONALITIES))
        self.switch_timer = random.uniform(SWITCH_MIN, SWITCH_MAX)
        vehicle.turn_rate = TURN_RATE      # a Berserker delegate re-applies its own boost
        self.delegate = PERSONALITIES[self.current_personality](vehicle)

    def _switch_personality(self) -> None:
        """Pick a new random personality (can repeat) with fresh internal state."""
        self.current_personality = random.choice(list(PERSONALITIES))
        self.switch_timer = random.uniform(SWITCH_MIN, SWITCH_MAX)
        self.vehicle.turn_rate = TURN_RATE  # drop any previous persona's handling boost
        self.delegate = PERSONALITIES[self.current_personality](self.vehicle)

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        v = self.vehicle

        self.switch_timer -= dt
        if self.switch_timer <= 0:
            self._switch_personality()

        self.delegate.get_steer_throttle(opponent, obstacles, dt)

        # Badge for the renderer (Vulture also reports which mode it's in)
        if self.current_personality == 'Vulture':
            v.badge_text = f'Vulture ({v.badge_text})'
        else:
            v.badge_text = self.current_personality
