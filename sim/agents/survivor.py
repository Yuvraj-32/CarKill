"""
survivor.py  –  Personality: The Survivor

Never goes toward the opponent. It keeps its nose (and so its vision cone)
on the opponent at all times and stays away:
  • no threat                 → hold position, just watching
  • threat                    → back away IN REVERSE, still facing the opponent
    where "threat" = the opponent is closer than X, OR is charging in fast enough
    to reach it within SURVIVOR_REACT_TTC seconds at their current closing speed
    (so it starts backing off early enough to build up speed, instead of only
    reacting once the opponent is already on top of it)
  • wall / box right behind   → can't reverse any further, so turn and run
                                for open ground (found by scanning a ring of
                                rays, biased away from the opponent), then go
                                back to watching once there's room again

Uses the vision / hit-impact / memory pipeline from base_agent: the target it
watches is the opponent's live position, the spot it was hit from, or the
remembered (projected) position.
"""

import math
import pygame
from agents.base_agent import BaseAgent
from utils import (steer_toward, ray_clearance, PHYSICS_FPS,
                   SURVIVOR_SAFE_DIST, SURVIVOR_REACT_TTC, SURVIVOR_MIN_CLOSING,
                   SURVIVOR_REAR_CLEAR,
                   SURVIVOR_SCAN_INTERVAL, SURVIVOR_SCAN_RAYS,
                   SURVIVOR_SCAN_RAY_LENGTH)


class Survivor(BaseAgent):
    NAME = 'Survivor'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.scan_timer = 0.0
        self.escape_dir = pygame.math.Vector2(1, 0)
        self._obstacles: list = []

    # Cache obstacles so compute() (which the base pipeline doesn't pass
    # them into) can look behind / around the vehicle.
    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        self._obstacles = obstacles
        super().get_steer_throttle(opponent, obstacles, dt)

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v    = self.vehicle
        dist = (target_pos - v.pos).length()

        # Always keep the eye on the opponent: nose toward the target.
        watch_steer = steer_toward(v, target_pos)

        # Time-to-contact from the opponent's closing speed (only if we can see them).
        ttc = float('inf')
        if is_visible and opponent is not None and dist > 1e-6:
            closing = opponent.vel.dot((v.pos - opponent.pos) / dist)   # px/frame toward us
            if closing > SURVIVOR_MIN_CLOSING:
                ttc = dist / (closing * PHYSICS_FPS)

        if dist >= SURVIVOR_SAFE_DIST and ttc >= SURVIVOR_REACT_TTC:
            # No threat — stay put and watch. Never close the gap.
            self.scan_timer = 0.0
            return watch_steer, 0.0

        # Threat → get away. Prefer reversing so we keep facing them.
        room_behind = ray_clearance(v.pos, -v.forward,
                                    SURVIVOR_REAR_CLEAR, self._obstacles)
        if room_behind >= SURVIVOR_REAR_CLEAR:
            return watch_steer, -1.0

        # Something solid behind us — reversing would just jam. Turn and run
        # for open ground instead (re-scan periodically so a dead end doesn't
        # trap us against a straight line).
        self.scan_timer -= dt
        if self.scan_timer <= 0:
            self.escape_dir = self._scan_open_direction(v.pos - target_pos)
            self.scan_timer = SURVIVOR_SCAN_INTERVAL
        return steer_toward(v, v.pos + self.escape_dir * 250), 1.0

    # ── "Check around" scan ────────────────────────────────────────────────────

    def _scan_open_direction(self, away_vec: pygame.math.Vector2) -> pygame.math.Vector2:
        """
        Casts SURVIVOR_SCAN_RAYS rays in a full circle around the vehicle and
        returns the direction that's both open (far from boxes AND arena walls)
        and reasonably aligned with getting away from the opponent — so it
        won't pick an open direction that runs straight back into the threat.
        """
        v = self.vehicle
        if away_vec.length_squared() > 0.01:
            away_vec = away_vec.normalize()
        else:
            away_vec = pygame.math.Vector2(v.forward)

        best_dir   = away_vec
        best_score = -1e9

        for i in range(SURVIVOR_SCAN_RAYS):
            rad = math.radians(360.0 * i / SURVIVOR_SCAN_RAYS)
            ray_dir = pygame.math.Vector2(math.cos(rad), math.sin(rad))

            clearance = ray_clearance(v.pos, ray_dir,
                                      SURVIVOR_SCAN_RAY_LENGTH, self._obstacles)

            score = clearance + ray_dir.dot(away_vec) * 80.0
            if score > best_score:
                best_score = score
                best_dir   = ray_dir

        return best_dir
