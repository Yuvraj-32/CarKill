"""
game_manager.py  –  Match orchestration: timer, vehicle-vehicle combat,
                     respawn handling, and final score bonus.
"""

from __future__ import annotations
import pygame
from utils import (
    MATCH_DURATION, WIN_BONUS,
    DAMAGE_FTF, DAMAGE_FTR, DAMAGE_TBONE,
    POINTS_DAMAGE, COLLISION_COOLDOWN,
)


class GameManager:
    """
    Owns the 2-minute match clock and resolves vehicle–vehicle combat.

    Call `step(dt)` once per physics tick.
    """

    def __init__(self, vehicle_a, vehicle_b, obstacles: list):
        self.va        = vehicle_a
        self.vb        = vehicle_b
        self.obstacles = obstacles
        self.elapsed   = 0.0        # simulation seconds elapsed
        self.finished  = False

    # ── Main tick ─────────────────────────────────────────────────────────────

    def step(self, dt: float) -> None:
        if self.finished:
            return

        # Advance simulation clock
        self.elapsed += dt

        # Physics
        self.va.physics_step(self.obstacles, dt)
        self.vb.physics_step(self.obstacles, dt)

        # Vehicle–vehicle combat resolution
        self._check_combat()

        # Death / respawn (health ≤ 0)
        if self.va.health <= 0:
            self.va.deaths += 1
            self.va.respawn()

        if self.vb.health <= 0:
            self.vb.deaths += 1
            self.vb.respawn()

        # Match end check
        if self.elapsed >= MATCH_DURATION:
            self._finalize()

    # ── Combat resolution ─────────────────────────────────────────────────────

    def _check_combat(self) -> None:
        """Detect overlap between vehicle circles and apply damage."""
        va, vb = self.va, self.vb
        diff   = vb.pos - va.pos
        dist   = diff.length()

        if dist >= va.radius + vb.radius:
            return   # no overlap

        # Physical separation always happens
        self._separate(va, vb, diff, dist)

        # Damage only when both vehicles are off cooldown
        if va.collision_cooldown > 0 or vb.collision_cooldown > 0:
            return

        # ── Determine collision type via heading dot product ───────────────────
        #   dot ≈ −1 → facing each other (Front-to-Front)
        #   dot ≈ +1 → same direction    (Front-to-Rear)
        #   dot ≈  0 → perpendicular     (T-Bone)
        heading_dot = va.forward.dot(vb.forward)

        # Impact normal: direction from va toward vb
        if dist > 0.01:
            impact_n = diff / dist
        else:
            impact_n = pygame.math.Vector2(1, 0)

        # Alignment: which vehicle is more aligned with the impact direction?
        va_align = va.forward.dot(impact_n)    # + → va moving toward vb
        vb_align = vb.forward.dot(-impact_n)   # + → vb moving toward va

        if heading_dot <= -0.7:
            # ── Front-to-Front ─────────────────────────────────────────────────
            va.health -= DAMAGE_FTF
            vb.health -= DAMAGE_FTF
            # Both deal damage → both earn points (if still alive)
            if va.health > 0:
                va.points += POINTS_DAMAGE
            if vb.health > 0:
                vb.points += POINTS_DAMAGE
            # Both were hit → both remember where from
            va.register_hit(vb.pos)
            vb.register_hit(va.pos)

        elif heading_dot >= 0.7:
            # ── Front-to-Rear ──────────────────────────────────────────────────
            if va_align >= vb_align:
                attacker, victim = va, vb
            else:
                attacker, victim = vb, va
            victim.health    -= DAMAGE_FTR
            attacker.points  += POINTS_DAMAGE
            victim.register_hit(attacker.pos)

        else:
            # ── T-Bone (perpendicular) ─────────────────────────────────────────
            if va_align >= vb_align:
                attacker, victim = va, vb
            else:
                attacker, victim = vb, va
            victim.health    -= DAMAGE_TBONE
            attacker.points  += POINTS_DAMAGE
            victim.register_hit(attacker.pos)

        # Clamp health (never go below 0 before respawn check in step())
        va.health = max(0.0, va.health)
        vb.health = max(0.0, vb.health)

        # Set per-vehicle cooldowns
        va.collision_cooldown = COLLISION_COOLDOWN
        vb.collision_cooldown = COLLISION_COOLDOWN

    def _separate(self, va, vb, diff: pygame.math.Vector2,
                  dist: float) -> None:
        """Push overlapping vehicles apart and bounce velocity along collision normal."""
        overlap = va.radius + vb.radius - dist
        if dist < 0.01:
            n = pygame.math.Vector2(1, 0)
        else:
            n = diff / dist

        # Positional separation
        va.pos -= n * overlap * 0.55
        vb.pos += n * overlap * 0.55

        # Bounce only the velocity component along the collision normal
        # (preserves tangential / sideways motion)
        va_n = va.vel.dot(n)
        vb_n = vb.vel.dot(n)
        if va_n > 0:   # va moving toward vb
            va.vel -= n * va_n * 1.2
        if vb_n < 0:   # vb moving toward va
            vb.vel -= n * vb_n * 1.2

    # ── Match end ─────────────────────────────────────────────────────────────

    def _finalize(self) -> None:
        self.finished = True
        va, vb = self.va, self.vb
        if va.points > vb.points:
            va.points += WIN_BONUS
        elif vb.points > va.points:
            vb.points += WIN_BONUS
        # Tie: no bonus given

    # ── Queries ───────────────────────────────────────────────────────────────

    def is_over(self) -> bool:
        return self.finished

    def time_remaining(self) -> float:
        return max(0.0, MATCH_DURATION - self.elapsed)

    def get_results(self) -> dict:
        va, vb = self.va, self.vb
        if   va.points > vb.points:
            winner = va.name
        elif vb.points > va.points:
            winner = vb.name
        else:
            winner = 'Draw'
        return {
            'points_a': va.points,
            'points_b': vb.points,
            'deaths_a': va.deaths,
            'deaths_b': vb.deaths,
            'winner':   winner,
        }
