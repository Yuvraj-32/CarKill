"""
vulture.py  –  Personality: The Vulture

Orbits opponent while healthy/fast. Attacks when the opponent is weak,
immobilized, or fleeing. Uses vision/memory from base_agent pipeline.

Two opportunistic reads on the opponent's own velocity, relative to us:
  - Opponent moving AWAY (running) → it's not a threat right now and it's
    an easy chase-down, so attack.
  - Opponent moving IN FAST (charging) → it *is* a threat. Whether we hold
    and clash or bail out now depends on our own health, not theirs — a
    healthy Vulture can afford the trade, a wounded one can't.
"""

from agents.base_agent import BaseAgent
from agents.berserker import Berserker
from agents.survivor import Survivor

class Vulture(BaseAgent):
    NAME = 'Vulture'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.berserker = Berserker(vehicle)
        self.survivor = Survivor(vehicle)

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        v = self.vehicle
        if opponent is not None:
            if opponent.health < v.health:
                # Inherits Berserker personality
                v.badge_text = 'Berserker'
                self.berserker.stuck_timer = self.stuck_timer
                self.berserker.reverse_timer = self.reverse_timer
                self.berserker.get_steer_throttle(opponent, obstacles, dt)
                self.stuck_timer = self.berserker.stuck_timer
                self.reverse_timer = self.berserker.reverse_timer
            else:
                # Behaves as Survivor
                v.badge_text = 'Survivor'
                self.survivor.stuck_timer = self.stuck_timer
                self.survivor.reverse_timer = self.reverse_timer
                self.survivor.get_steer_throttle(opponent, obstacles, dt)
                self.stuck_timer = self.survivor.stuck_timer
                self.reverse_timer = self.survivor.reverse_timer
        else:
            v.badge_text = None
            super().get_steer_throttle(opponent, obstacles, dt)
