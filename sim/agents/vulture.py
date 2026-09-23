"""
vulture.py  –  Personality: The Vulture

Opportunistic: it picks its behaviour from the health of the two vehicles.
  • opponent has LESS health than the Vulture → it scavenges: acts as a Berserker
  • opponent has equal or MORE health          → it stays safe: acts as a Survivor

Both delegates share this Vulture's vehicle (and so its vision / hit-impact /
memory state and wall-escape state), so switching between them mid-match is
seamless.
"""

from agents.base_agent import BaseAgent
from agents.berserker import Berserker
from agents.survivor import Survivor


class Vulture(BaseAgent):
    NAME = 'Vulture'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.berserker = Berserker(vehicle)
        self.survivor  = Survivor(vehicle)

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        v = self.vehicle
        if opponent is not None and opponent.health < v.health:
            v.badge_text = 'Berserker'
            self.berserker.get_steer_throttle(opponent, obstacles, dt)
        else:
            v.badge_text = 'Survivor'
            self.survivor.get_steer_throttle(opponent, obstacles, dt)
