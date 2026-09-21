"""
survivor.py  –  Personality: The Survivor

Pure evasion. Whenever it can see the opponent (live or from memory) it
always retreats and never closes distance on its own — there's no "charge
in when far away" mode any more.

The retreat itself keeps facing the opponent while driving in reverse,
rather than turning its back and running forward. That means a hit lands
Front-to-Front (symmetric damage) instead of Front-to-Rear (worse for the
one being chased), and it never loses sight of the threat.

That only works while the straight-line path directly away from the
opponent is actually clear. If it isn't (a wall or obstacle right behind
it), that's exactly the corner/dead-end trap this personality is weak to —
so as a fallback it "checks around" every SURVIVOR_SCAN_INTERVAL seconds,
scanning a ring of rays for the most open direction, and drives forward
toward that instead (briefly giving up facing the opponent to actually
escape).
"""

import math
import pygame
from agents.base_agent import BaseAgent
from utils import (steer_toward, ray_vs_rect,
                   ARENA_WIDTH, ARENA_HEIGHT,
                   SURVIVOR_SCAN_INTERVAL,
                   SURVIVOR_SCAN_RAYS, SURVIVOR_SCAN_RAY_LENGTH)


class Survivor(BaseAgent):
    NAME = 'Survivor'

    def __init__(self, vehicle):
        super().__init__(vehicle)
        self.scan_timer = 0.0
        self.escape_dir = pygame.math.Vector2(1, 0)
        self._obstacles: list = []

    # Cache obstacles so compute() (which the base pipeline doesn't pass
    # them into) can check reverse-path clearance and scan around.
    def get_steer_throttle(self, opponent, obstacles: list, dt: float) -> None:
        self._obstacles = obstacles
        super().get_steer_throttle(opponent, obstacles, dt)

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v = self.vehicle

        away_vec = v.pos - target_pos
        if away_vec.length_squared() > 0.01:
            away_vec = away_vec.normalize()
        else:
            away_vec = pygame.math.Vector2(v.forward)

        if self._path_clear(away_vec):
            # Normal case — face the threat, back straight away from it.
            return steer_toward(v, target_pos), -1.0

        # Fallback — directly behind is blocked (wall/obstacle). Check
        # around and drive forward toward the most open direction instead.
        self.scan_timer -= dt
        if self.scan_timer <= 0:
            self.escape_dir = self._scan_open_direction(away_vec)
            self.scan_timer = SURVIVOR_SCAN_INTERVAL

        flee_point = v.pos + self.escape_dir * 250
        return steer_toward(v, flee_point), 1.0

    # ── Reverse-path clearance check ───────────────────────────────────────────

    def _path_clear(self, direction: pygame.math.Vector2) -> bool:
        """True if driving *direction* for SURVIVOR_SCAN_RAY_LENGTH px stays
        inside the arena and doesn't run into an obstacle."""
        v   = self.vehicle
        end = v.pos + direction * SURVIVOR_SCAN_RAY_LENGTH

        if not (v.radius <= end.x <= ARENA_WIDTH  - v.radius and
                v.radius <= end.y <= ARENA_HEIGHT - v.radius):
            return False

        for obs in self._obstacles:
            hit, _ = ray_vs_rect(v.pos, direction, SURVIVOR_SCAN_RAY_LENGTH, obs.rect)
            if hit:
                return False
        return True

    # ── "Check around" scan ────────────────────────────────────────────────────

    def _scan_open_direction(self, away_vec: pygame.math.Vector2) -> pygame.math.Vector2:
        """
        Casts SURVIVOR_SCAN_RAYS rays in a full circle around the vehicle and
        returns the direction that's both open (far from obstacles/walls) and
        reasonably aligned with fleeing away from the opponent.
        """
        v = self.vehicle

        best_dir   = away_vec
        best_score = -1e9

        for i in range(SURVIVOR_SCAN_RAYS):
            rad = math.radians(360.0 * i / SURVIVOR_SCAN_RAYS)
            ray_dir = pygame.math.Vector2(math.cos(rad), math.sin(rad))

            clearance = SURVIVOR_SCAN_RAY_LENGTH
            end = v.pos + ray_dir * SURVIVOR_SCAN_RAY_LENGTH
            if not (v.radius <= end.x <= ARENA_WIDTH  - v.radius and
                    v.radius <= end.y <= ARENA_HEIGHT - v.radius):
                clearance *= 0.3   # heavily penalize directions that run off the map

            for obs in self._obstacles:
                hit, d = ray_vs_rect(v.pos, ray_dir, SURVIVOR_SCAN_RAY_LENGTH, obs.rect)
                if hit and d < clearance:
                    clearance = d

            score = clearance + ray_dir.dot(away_vec) * 80.0
            if score > best_score:
                best_score = score
                best_dir   = ray_dir

        return best_dir
