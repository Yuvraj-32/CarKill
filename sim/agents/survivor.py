"""
survivor.py  –  Personality: The Survivor

Approaches opponent at full throttle. Flees at full throttle when too close.
Uses vision/memory from base_agent pipeline.

While fleeing, a naive "run straight away from the threat" steer is what
gets it trapped in corners and dead ends. To counter that, every
SURVIVOR_SCAN_INTERVAL seconds it "checks around" — casts a ring of rays
outward and re-picks a flee direction that's actually open, biased toward
(but not locked to) directly away from the opponent.
"""

import math
import pygame
from agents.base_agent import BaseAgent
from utils import (steer_toward, ray_vs_rect,
                   SURVIVOR_SAFE_DIST, SURVIVOR_SCAN_INTERVAL,
                   SURVIVOR_SCAN_RAYS, SURVIVOR_SCAN_RAY_LENGTH)


class Survivor(BaseAgent):
    NAME = 'Survivor'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.scan_timer = 0.0
        self.escape_dir = pygame.math.Vector2(1, 0)
        self._obstacles: list = []

    # Cache obstacles so compute() (which the base pipeline doesn't pass
    # them into) can scan around the vehicle.
    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        self._obstacles = obstacles
        super().get_steer_throttle(opponent, obstacles, dt)

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v    = self.vehicle
        dist = (target_pos - v.pos).length()

        if dist < SURVIVOR_SAFE_DIST:
            # DANGER ZONE — flee, but re-check the surroundings periodically
            # so a corner/dead-end doesn't trap us against a straight line.
            self.scan_timer -= dt
            if self.scan_timer <= 0:
                away_vec = v.pos - target_pos
                self.escape_dir = self._scan_open_direction(away_vec)
                self.scan_timer = SURVIVOR_SCAN_INTERVAL

            flee_point = v.pos + self.escape_dir * 250
            return steer_toward(v, flee_point), 1.0
        else:
            # SAFE DISTANCE — charge in at full throttle
            return steer_toward(v, target_pos), 1.0

    # ── "Check around" scan ────────────────────────────────────────────────────

    def _scan_open_direction(self, away_vec: pygame.math.Vector2) -> pygame.math.Vector2:
        """
        Casts SURVIVOR_SCAN_RAYS rays in a full circle around the vehicle and
        returns the direction that's both open (far from obstacles) and
        reasonably aligned with fleeing away from the opponent — so it won't
        pick an open direction that runs straight back into the threat.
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

            clearance = SURVIVOR_SCAN_RAY_LENGTH
            for obs in self._obstacles:
                hit, d = ray_vs_rect(v.pos, ray_dir, SURVIVOR_SCAN_RAY_LENGTH, obs.rect)
                if hit and d < clearance:
                    clearance = d

            score = clearance + ray_dir.dot(away_vec) * 80.0
            if score > best_score:
                best_score = score
                best_dir   = ray_dir

        return best_dir
