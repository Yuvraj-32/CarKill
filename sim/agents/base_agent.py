"""
base_agent.py  –  Abstract base for all AI personalities.

Subclasses override `compute()` to return (steer, throttle).
The `get_steer_throttle()` method handles the common state-flow:
  1. Update vision / memory
  2. If blind → wander  |  else → call compute()
  3. Add obstacle avoidance on top
  4. Write steer + throttle to vehicle
"""

from __future__ import annotations
from utils import clamp, AVOIDANCE_WEIGHT


class BaseAgent:
    NAME = 'Base'

    def __init__(self, vehicle):
        self.vehicle = vehicle
        self.stuck_timer   = 0.0
        self.reverse_timer = 0.0

    # ── Override in subclass ───────────────────────────────────────────────────

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        """
        Returns (steer, throttle) in [-1, 1] based on personality logic.
        Called when the opponent is visible or in the 3-second memory window.
        """
        return 0.0, 0.0

    def on_search_mode(self, dt: float) -> tuple[float, float]:
        """
        Called when the agent is blind (no memory left).
        Default: organic squiggly wander at 65% throttle.
        """
        return self.vehicle.get_wander_steer(dt), 0.65

    # ── Main update (called every physics step) ────────────────────────────────

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        """
        Determines and writes steer + throttle to the vehicle for this step.
        """
        v = self.vehicle

        # 1. Update vision / memory state
        is_visible, target_pos = v.update_memory(opponent, obstacles, dt)

        # 2. Personality steering
        if v.in_search_mode:
            steer, throttle = self.on_search_mode(dt)
        else:
            steer, throttle = self.compute(target_pos, opponent, dt, is_visible)

        # 3. Obstacle avoidance (blended on top)
        avoid = v.get_avoidance_steer(obstacles)
        if abs(avoid) > 0.12:
            steer = clamp(steer + avoid * AVOIDANCE_WEIGHT, -1.0, 1.0)

        # 4. Stuck / Reverse Logic (back out if trapped)
        if throttle > 0.1 and v.speed < 1.0:
            self.stuck_timer += dt
        else:
            self.stuck_timer = max(0.0, self.stuck_timer - dt * 2)

        if self.stuck_timer > 1.2:
            self.reverse_timer = 1.0
            self.stuck_timer = 0.0

        if self.reverse_timer > 0:
            self.reverse_timer -= dt
            throttle = -1.0
            steer = -steer

        # 5. Write to vehicle
        v.steer    = clamp(steer,    -1.0, 1.0)
        v.throttle = clamp(throttle, -1.0, 1.0)
