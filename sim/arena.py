"""
arena.py  –  Static obstacle (box) definitions and procedural generation.
"""

import pygame
import random
from utils import (ARENA_WIDTH, ARENA_HEIGHT, VEHICLE_RADIUS,
                   C_OBSTACLE, C_OBSTACLE_EDGE)


class Obstacle:
    """An immovable axis-aligned box in the arena."""

    def __init__(self, x: int, y: int, w: int, h: int):
        self.rect = pygame.Rect(x, y, w, h)

    def draw(self, surface: pygame.Surface) -> None:
        pygame.draw.rect(surface, C_OBSTACLE,      self.rect)
        pygame.draw.rect(surface, C_OBSTACLE_EDGE, self.rect, 2)

        # Subtle top highlight for a faint 3D look
        highlight = pygame.Rect(self.rect.left, self.rect.top,
                                self.rect.width, 4)
        pygame.draw.rect(surface,
                         tuple(min(255, c + 40) for c in C_OBSTACLE),
                         highlight)


# ── Safe zones (guaranteed clear for vehicle spawns) ───────────────────────────
_SAFE_ZONES = [
    # Left spawn corridor  (12% width × ±100px from center)
    pygame.Rect(0, ARENA_HEIGHT // 2 - 80, int(ARENA_WIDTH * 0.18), 160),
    # Right spawn corridor (88% width → end)
    pygame.Rect(int(ARENA_WIDTH * 0.82), ARENA_HEIGHT // 2 - 80,
                int(ARENA_WIDTH * 0.18), 160),
]


def generate_obstacles(count: int = 10, edge_margin: int = 55) -> list:
    """
    Randomly place *count* boxes inside the arena, avoiding safe spawn zones
    and each other.  Sizes scaled for the current arena dimensions.
    """
    obstacles: list[Obstacle] = []
    attempts = 0

    # Scale obstacle sizes relative to arena (smaller arena → smaller boxes)
    max_w = max(30, min(80, ARENA_WIDTH  // 14))
    max_h = max(25, min(65, ARENA_HEIGHT // 12))

    while len(obstacles) < count and attempts < 2000:
        attempts += 1
        w = random.randint(max_w // 2, max_w)
        h = random.randint(max_h // 2, max_h)
        x = random.randint(edge_margin, ARENA_WIDTH  - w - edge_margin)
        y = random.randint(edge_margin, ARENA_HEIGHT - h - edge_margin)
        rect = pygame.Rect(x, y, w, h)

        # Reject if overlapping an existing obstacle (with padding)
        if any(rect.inflate(25, 25).colliderect(o.rect) for o in obstacles):
            continue
        # Reject if overlapping a spawn safe zone
        if any(rect.inflate(30, 30).colliderect(sz) for sz in _SAFE_ZONES):
            continue

        obstacles.append(Obstacle(x, y, w, h))

    return obstacles
