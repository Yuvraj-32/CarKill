"""
base_agent.py  –  Abstract base for all AI personalities.

Subclasses override `compute()` to return (steer, throttle).
The `get_steer_throttle()` method handles the common state-flow:
  1. Update vision / hit-impact sense / memory
  2. If blind → wander  |  else → call compute()
  3. `apply_controls()`: wall-escape override + obstacle avoidance, then write
     steer + throttle to the vehicle

Agents that don't use the vision pipeline (Random) call `apply_controls()`
directly so they still get the same avoidance and wall-escape behaviour.
"""

from __future__ import annotations
from utils import (clamp, steer_toward, ray_clearance, ARENA_CENTER,
                   AVOIDANCE_WEIGHT, AVOIDANCE_DEADZONE,
                   STUCK_MIN_THROTTLE, STUCK_SPEED, STUCK_TIME, RECOVER_TIME,
                   SEARCH_WALL_LOOKAHEAD)


class BaseAgent:
    NAME = 'Base'

    def __init__(self, vehicle):
        self.vehicle = vehicle

    # ── Override in subclass ───────────────────────────────────────────────────

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        """
        Returns (steer, throttle) in [-1, 1] based on personality logic.
        Called when the opponent is visible, was just felt hitting us, or is
        in the 3-second memory window. *target_pos* is the live / hit-location /
        projected position accordingly.
        """
        return 0.0, 0.0

    def on_search_mode(self, dt: float) -> tuple[float, float]:
        """
        Called when the agent is blind (no sight, no hit sense, no memory left).
        Default: organic squiggly wander at 65% throttle.
        """
        return self.vehicle.get_wander_steer(dt), 0.65

    # ── Main update (called every physics step) ────────────────────────────────

    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        """
        Determines and writes steer + throttle to the vehicle for this step.
        """
        v = self.vehicle

        # 1. Update vision / hit-sense / memory state
        is_visible, target_pos = v.update_memory(opponent, obstacles, dt)

        # 2. Personality steering
        if v.in_search_mode:
            steer, throttle = self.on_search_mode(dt)
        else:
            steer, throttle = self.compute(target_pos, opponent, dt, is_visible)

        # 3. Shared tail
        self.apply_controls(steer, throttle, obstacles, dt)

    # ── Shared tail: wall escape + obstacle avoidance ──────────────────────────

    def apply_controls(self, steer: float, throttle: float,
                       obstacles: list, dt: float) -> None:
        v = self.vehicle
        backing_out = False

        # ── Wall / box escape ────────────────────────────────────────────────
        # "Jammed" = pushing hard (|throttle| high) but barely moving.
        # Once jammed for STUCK_TIME: back up while turning toward the arena
        # centre, then drive out toward open ground. Tracking is cleared so
        # the agent has to search for the opponent again afterwards instead
        # of resuming whatever drove it into the wall.
        if v.recover_timer > 0:
            v.recover_timer -= dt
            backing_out = v.recover_timer > RECOVER_TIME * 0.5
            steer    = steer_toward(v, ARENA_CENTER)
            throttle = -1.0 if backing_out else 1.0
        else:
            if abs(throttle) > STUCK_MIN_THROTTLE and v.speed < STUCK_SPEED:
                v.stuck_timer += dt
            else:
                v.stuck_timer = max(0.0, v.stuck_timer - dt * 2)

            if v.stuck_timer > STUCK_TIME:
                v.stuck_timer   = 0.0
                v.recover_timer = RECOVER_TIME
                v.clear_tracking()

        # ── Searching: don't drive blindly into an arena wall ────────────────
        # With no target to chase, a wall dead ahead is just a waste — turn
        # for open ground (the arena centre) and keep looking from there.
        if (v.in_search_mode and v.recover_timer <= 0 and throttle > 0
                and ray_clearance(v.pos, v.forward, SEARCH_WALL_LOOKAHEAD, [])
                    < SEARCH_WALL_LOOKAHEAD):
            steer = steer_toward(v, ARENA_CENTER)

        # ── Obstacle avoidance (forward rays, so skip while backing out) ─────
        if not backing_out:
            avoid = v.get_avoidance_steer(obstacles)
            if abs(avoid) > AVOIDANCE_DEADZONE:
                steer = clamp(steer + avoid * AVOIDANCE_WEIGHT, -1.0, 1.0)

        # ── Write to vehicle ─────────────────────────────────────────────────
        v.steer    = clamp(steer,    -1.0, 1.0)
        v.throttle = clamp(throttle, -1.0, 1.0)
