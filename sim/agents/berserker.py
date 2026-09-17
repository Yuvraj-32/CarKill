"""
berserker.py  –  Personality: The Berserker

Charges at full throttle using predictive aim-lock. Brute force, never
evades. Doesn't care whether the opponent is alive or dead — it always
just chases the opponent object's current/projected position.

When memory finally runs out (opponent lost for MEMORY_DURATION seconds),
it doesn't immediately fall back to the shared wander like every other
agent: for BERSERKER_BLIND_CHARGE_TIME seconds it keeps ramming full-throttle
straight in the last direction it was chasing — a Berserker doesn't slow
down to look around. That's also what makes it easy to bait into walls: it
has no wall awareness, so a blind charge can drive it straight into a
corner. After that window it does fall back to wandering, so a corner
doesn't trap it forever — it just costs it several seconds of being stuck.
"""

from agents.base_agent import BaseAgent
from utils import steer_toward, MAX_SPEED, BERSERKER_BLIND_CHARGE_TIME


class Berserker(BaseAgent):
    NAME = 'Berserker'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self._was_searching     = False
        self.blind_charge_timer = 0.0

    def on_search_mode(self, dt: float) -> tuple[float, float]:
        if not self._was_searching:
            self.blind_charge_timer = BERSERKER_BLIND_CHARGE_TIME
        self._was_searching = True

        self.blind_charge_timer -= dt
        if self.blind_charge_timer > 0:
            # Keep charging dead ahead in the last direction we were
            # already steering toward, instead of wandering right away.
            return 0.0, 1.0

        # Blind charge exhausted — fall back to the shared wander so a
        # corner or dead end doesn't trap it for the rest of the match.
        return self.vehicle.get_wander_steer(dt), 0.65

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        self._was_searching = False

        v    = self.vehicle
        dist = (target_pos - v.pos).length()

        # Predictive aim-lock: steer toward where opponent WILL be
        if dist > 0.01 and opponent is not None and is_visible:
            frames_to_reach = dist / max(MAX_SPEED, 0.1)
            aim_pos = target_pos + opponent.vel * frames_to_reach
        else:
            aim_pos = target_pos   # memory-mode: use projected position as-is

        return steer_toward(v, aim_pos), 1.0
