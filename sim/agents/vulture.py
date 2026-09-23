"""
vulture.py  –  Personality: The Vulture

Opportunistic, health-driven switch, evaluated every tick:
  • opponent's health >= the Vulture's  → it plays it safe: behaves exactly like Survivor
    (evade, keeping itself alive — so at EQUAL health it does not start a fight)
  • opponent's health <  the Vulture's  → it scavenges: behaves exactly like Berserker
    (full aggression against a weaker target)

Because the comparison runs every tick, if a fight turns against it mid-engagement
it immediately drops out into evasion instead of riding a losing clash to the end.

Reuses the Survivor and Berserker personalities internally rather than duplicating
their logic, so tuning either of those automatically carries over to Vulture's two
modes. It is a BaseAgent itself, so the shared vision / hit-impact / memory pipeline
and the wall-escape logic apply uniformly on top of whichever mode's compute() ran.
"""

from agents.base_agent import BaseAgent
from agents.survivor import Survivor
from agents.berserker import Berserker
from utils import TURN_RATE, BERSERKER_TURN_MULTIPLIER


class Vulture(BaseAgent):
    NAME = 'Vulture'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self._survivor = Survivor(vehicle)
        self._attacker = Berserker(vehicle)

    # Keep the internal Survivor's obstacle cache (used for its reverse-path
    # clearance check and open-direction scan) fresh every tick.
    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        self._survivor._obstacles = obstacles
        super().get_steer_throttle(opponent, obstacles, dt)

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v = self.vehicle

        if opponent is not None and opponent.health >= v.health:
            v.badge_text = 'Survivor'
            v.turn_rate  = TURN_RATE          # normal handling while playing it safe
            return self._survivor.compute(target_pos, opponent, dt, is_visible)
        else:
            v.badge_text = 'Berserker'
            v.turn_rate  = TURN_RATE * BERSERKER_TURN_MULTIPLIER   # Berserker's sharper handling
            return self._attacker.compute(target_pos, opponent, dt, is_visible)
