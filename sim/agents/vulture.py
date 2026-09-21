"""
vulture.py  –  Personality: The Vulture

Opportunistic, health-driven switch: whenever its own health is lower than
the opponent's, it behaves exactly like Survivor (evade, keeping itself
safe); whenever its health is higher, it behaves exactly like Berserker
(full aggression). The comparison runs every tick, so if the fight turns
against it mid-engagement it immediately drops out into evasion instead of
riding a losing clash to the end.

Reuses the Survivor and Berserker personalities internally rather than
duplicating their logic, so tuning either of those automatically carries
over to Vulture's two modes.
"""

from agents.base_agent import BaseAgent
from agents.survivor import Survivor
from agents.berserker import Berserker


class Vulture(BaseAgent):
    NAME = 'Vulture'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self._survivor = Survivor(vehicle)
        self._attacker = Berserker(vehicle)

    # Keep the internal Survivor's obstacle cache (used for its reverse-path
    # clearance check and open-direction scan) fresh every tick. Vulture is a
    # BaseAgent itself, so the stuck/reverse-out-of-a-corner logic in
    # BaseAgent.get_steer_throttle already applies uniformly on top of
    # whichever mode's compute() ran this tick — no need to ping-pong
    # stuck_timer/reverse_timer between separate sub-agent instances.
    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        self._survivor._obstacles = obstacles
        super().get_steer_throttle(opponent, obstacles, dt)

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v = self.vehicle

        if opponent is not None and v.health < opponent.health:
            v.badge_text = 'Survivor'
            return self._survivor.compute(target_pos, opponent, dt, is_visible)
        else:
            v.badge_text = 'Berserker'
            return self._attacker.compute(target_pos, opponent, dt, is_visible)
