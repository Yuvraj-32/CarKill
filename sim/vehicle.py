"""
vehicle.py  –  Vehicle class: physics, vision cone, 3-second memory, hit-impact
               sense, wander, obstacle avoidance.
"""

from __future__ import annotations
import math
import random
import pygame
from utils import (
    ARENA_WIDTH, ARENA_HEIGHT, DT,
    VEHICLE_RADIUS, MAX_SPEED, ACCELERATION, DRAG, TURN_RATE,
    VISION_HALF_ANGLE, MEMORY_DURATION, HIT_MEMORY_DURATION,
    AVOIDANCE_RAY_LENGTH, AVOIDANCE_RAY_ANGLE,
    clamp, ray_vs_rect, segment_hits_rect, resolve_circle_rect,
)


class Vehicle:
    """
    A single combat vehicle.
    x right, y down, angles in degrees (0°=right, 90°=down, clockwise).
    """

    def __init__(self, name: str, color: tuple, pos: tuple):
        self.name    = name
        self.color   = color
        self.pos     = pygame.math.Vector2(pos)
        self.vel     = pygame.math.Vector2(0, 0)
        self.heading = float(random.uniform(0, 360))

        self.health    = 100.0
        self.radius    = VEHICLE_RADIUS
        self.points    = 0
        self.deaths    = 0
        self.turn_rate = TURN_RATE   # degrees/frame at steer = ±1; a personality
                                      # can override this per-vehicle after construction

        # Control inputs (set by agents each frame)
        self.throttle = 0.0   # −1 … +1
        self.steer    = 0.0   # −1 … +1

        # ── Vision / Memory ────────────────────────────────────────────────────
        self.kalman_tracker = None
        self.memory_timer   = 0.0    # seconds remaining in memory window
        self.memory_elapsed = 0.0    # seconds since opponent left vision
        self.in_memory_mode = False
        self.in_search_mode = True   # start searching until first sight
        self.target_pos: pygame.math.Vector2 | None = None
        self.badge_text: str | None = None

        # ── Squiggly wander (stacked sines) ───────────────────────────────────
        self.wander_phase_a = random.uniform(0, 2 * math.pi)
        self.wander_phase_b = random.uniform(0, 2 * math.pi)
        self.wander_phase_c = random.uniform(0, 2 * math.pi)
        self.wander_time    = 0.0

        # ── Collision cooldown ────────────────────────────────────────────────
        self.collision_cooldown = 0.0    # vehicle-vs-vehicle damage

        # ── Hit-impact sense: where did the opponent hit me from? ─────────────
        self.in_hit_mode  = False
        self.last_hit_pos: pygame.math.Vector2 | None = None
        self.last_hit_timer = 0.0        # seconds of "I was just hit" left
        self.last_hit_side: str | None = None   # FRONT / REAR / LEFT / RIGHT

        # ── Stuck recovery (state lives here so agents that delegate to each
        #    other, e.g. Vulture/Joker, share one escape state) ────────────────
        self.stuck_timer   = 0.0
        self.recover_timer = 0.0

    # ── Computed properties ────────────────────────────────────────────────────

    @property
    def forward(self) -> pygame.math.Vector2:
        rad = math.radians(self.heading)
        return pygame.math.Vector2(math.cos(rad), math.sin(rad))

    @property
    def speed(self) -> float:
        return self.vel.length()

    # ── Vision cone ────────────────────────────────────────────────────────────

    def can_see(self, target_pos: pygame.math.Vector2,
                obstacles: list) -> bool:
        """
        Returns True if *target_pos* is inside the 45° forward vision cone
        AND there is a clear line-of-sight (no obstacle blocking).
        """
        to_t = target_pos - self.pos
        dist = to_t.length()
        if dist < 1e-3:
            return True

        # Angle check
        to_t_n = to_t / dist
        dot    = clamp(self.forward.dot(to_t_n), -1.0, 1.0)
        angle  = math.degrees(math.acos(dot))
        if angle > VISION_HALF_ANGLE:
            return False

        # Line-of-sight raycast vs every obstacle
        for obs in obstacles:
            if segment_hits_rect(self.pos, target_pos, obs.rect):
                return False
        return True

    # ── Hit-impact sense ───────────────────────────────────────────────────────

    def register_hit(self, from_pos: pygame.math.Vector2) -> None:
        """
        Called by the GameManager when an opponent damages this vehicle.
        Remembers WHERE the hit came from (and which side of the vehicle took
        it) so the agent can turn to face that spot and fight back or defend.
        """
        self.last_hit_pos   = pygame.math.Vector2(from_pos)
        self.last_hit_timer = HIT_MEMORY_DURATION

        rel = from_pos - self.pos
        if rel.length_squared() < 1e-6:
            self.last_hit_side = 'FRONT'
            return
        ang = (math.degrees(math.atan2(rel.y, rel.x)) - self.heading + 180.0) % 360.0 - 180.0
        if   abs(ang) <= 45:  self.last_hit_side = 'FRONT'
        elif abs(ang) >= 135: self.last_hit_side = 'REAR'
        elif ang > 0:         self.last_hit_side = 'RIGHT'   # clockwise = right in screen coords
        else:                 self.last_hit_side = 'LEFT'

    def clear_tracking(self) -> None:
        """Forget the opponent entirely (used after a wall escape → re-search)."""
        self.kalman_tracker = None
        self.memory_timer   = 0.0
        self.memory_elapsed = 0.0
        self.in_memory_mode = False
        self.in_hit_mode    = False
        self.last_hit_timer = 0.0
        self.target_pos     = None

    # ── 3-second memory (Kalman Filter) ────────────────────────────────────────

    def update_memory(self, opponent: 'Vehicle',
                      obstacles: list, dt: float):
        """
        Updates vision state. Priority: live sight > "just got hit" > memory > search.
        When visible, the Kalman filter is updated with live coordinates.
        If not visible but the opponent hit us from outside our cone within the
        last HIT_MEMORY_DURATION seconds, the target is the hit location.
        Otherwise the filter predicts the opponent's movement for up to
        MEMORY_DURATION seconds before falling back to search mode.
        """
        from utils import KalmanTracker
        visible = self.can_see(opponent.pos, obstacles)

        if visible:
            if self.kalman_tracker is None:
                self.kalman_tracker = KalmanTracker(dt)
                self.kalman_tracker.init(opponent.pos.x, opponent.pos.y, opponent.vel.x, opponent.vel.y)
            else:
                self.kalman_tracker.predict()
                self.kalman_tracker.update(opponent.pos.x, opponent.pos.y)

            self.in_memory_mode  = False
            self.in_hit_mode     = False
            self.in_search_mode  = False
            self.memory_timer    = MEMORY_DURATION
            self.memory_elapsed  = 0.0
            self.last_hit_timer  = 0.0    # opponent sighted again → hit sense consumed
            self.target_pos      = pygame.math.Vector2(self.kalman_tracker.x[0,0], self.kalman_tracker.x[1,0])
            return True, self.target_pos

        # Not visible, but hit recently from outside the cone → look where it came from.
        # This is fresher than any memory track, so it replaces it.
        if self.last_hit_timer > 0 and self.last_hit_pos is not None:
            self.in_hit_mode     = True
            self.in_memory_mode  = False
            self.in_search_mode  = False
            self.kalman_tracker  = None
            self.memory_timer    = 0.0
            self.memory_elapsed  = 0.0
            self.target_pos      = pygame.math.Vector2(self.last_hit_pos)
            return False, self.target_pos
        self.in_hit_mode = False

        # Not visible → fall back to memory, if any is left
        if self.kalman_tracker is not None and self.memory_timer > 0:
            self.in_memory_mode  = True
            self.in_search_mode  = False
            self.memory_elapsed += dt
            self.memory_timer    = max(0.0, self.memory_timer - dt)

            est_x, est_y = self.kalman_tracker.predict()
            projected = pygame.math.Vector2(est_x, est_y)
            projected.x = clamp(projected.x, self.radius, ARENA_WIDTH  - self.radius)
            projected.y = clamp(projected.y, self.radius, ARENA_HEIGHT - self.radius)
            self.target_pos = projected
            return False, self.target_pos

        # Memory exhausted (or opponent never seen) → search mode
        self.in_memory_mode = False
        self.in_search_mode = True
        self.kalman_tracker = None
        self.target_pos     = None
        return False, None

    # ── Squiggly wander ────────────────────────────────────────────────────────

    def get_wander_steer(self, dt: float) -> float:
        """
        Returns an organic wander steer in [−1, 1] from three stacked sines
        with random per-vehicle phase offsets.
        """
        self.wander_time += dt
        t = self.wander_time
        s = (0.50 * math.sin(t * 0.7 + self.wander_phase_a) +
             0.30 * math.sin(t * 1.3 + self.wander_phase_b) +
             0.20 * math.sin(t * 2.1 + self.wander_phase_c))
        return clamp(s, -1.0, 1.0)

    # ── Obstacle avoidance (3 raycasts) ───────────────────────────────────────

    def get_avoidance_steer(self, obstacles: list) -> float:
        """
        Casts three short rays (forward, ±15°).
        Returns avoidance steer delta in [−1, 1].
        """
        ray_offsets = [0, -AVOIDANCE_RAY_ANGLE, AVOIDANCE_RAY_ANGLE]
        avoidance   = 0.0

        for i, offset in enumerate(ray_offsets):
            rad     = math.radians(self.heading + offset)
            ray_dir = pygame.math.Vector2(math.cos(rad), math.sin(rad))

            min_dist = AVOIDANCE_RAY_LENGTH
            for obs in obstacles:
                hit, d = ray_vs_rect(self.pos, ray_dir,
                                     AVOIDANCE_RAY_LENGTH, obs.rect)
                if hit and d < min_dist:
                    min_dist = d

            if min_dist < AVOIDANCE_RAY_LENGTH:
                strength = 1.0 - (min_dist / AVOIDANCE_RAY_LENGTH)
                if   i == 0:   avoidance += strength * 0.55
                elif i == 1:   avoidance += strength
                else:          avoidance -= strength

        return clamp(avoidance, -1.0, 1.0)

    # ── Physics step ──────────────────────────────────────────────────────────

    def physics_step(self, obstacles: list, dt: float) -> None:
        # 1. Rotation
        self.heading = (self.heading + self.steer * self.turn_rate) % 360.0

        # 2. Thrust
        fwd       = self.forward
        self.vel += fwd * self.throttle * ACCELERATION

        # 3. Drag
        self.vel *= DRAG

        # 4. Speed clamp
        spd = self.vel.length()
        if spd > MAX_SPEED:
            self.vel.scale_to_length(MAX_SPEED)

        # 5. Proposed new position
        new_pos = pygame.math.Vector2(self.pos + self.vel)

        # 6. Arena boundary
        new_pos.x = clamp(new_pos.x, self.radius, ARENA_WIDTH  - self.radius)
        new_pos.y = clamp(new_pos.y, self.radius, ARENA_HEIGHT - self.radius)

        # 7. Obstacle push-out (boxes are solid but cost no health)
        for obs in obstacles:
            new_pos = resolve_circle_rect(new_pos, self.radius, obs.rect)

        # 8. Damp velocity component if wall / obstacle blocked movement
        delta = new_pos - (self.pos + self.vel)
        if abs(delta.x) > 0.5: self.vel.x *= -0.25
        if abs(delta.y) > 0.5: self.vel.y *= -0.25

        self.pos = new_pos

        # 9. Tick timers
        if self.collision_cooldown > 0:
            self.collision_cooldown -= dt
        if self.last_hit_timer > 0:
            self.last_hit_timer -= dt

    # ── Respawn ───────────────────────────────────────────────────────────────

    def respawn(self) -> None:
        """Reset to full health at a random map edge."""
        m    = self.radius + 35
        edge = random.randint(0, 3)
        if   edge == 0:
            self.pos = pygame.math.Vector2(
                random.randint(m, ARENA_WIDTH - m), m)
        elif edge == 1:
            self.pos = pygame.math.Vector2(
                random.randint(m, ARENA_WIDTH - m), ARENA_HEIGHT - m)
        elif edge == 2:
            self.pos = pygame.math.Vector2(
                m, random.randint(m, ARENA_HEIGHT - m))
        else:
            self.pos = pygame.math.Vector2(
                ARENA_WIDTH - m, random.randint(m, ARENA_HEIGHT - m))

        self.vel                = pygame.math.Vector2(0, 0)
        self.heading            = float(random.uniform(0, 360))
        self.health             = 100.0
        self.collision_cooldown = 1.2
        self.stuck_timer       = 0.0
        self.recover_timer      = 0.0
        self.last_hit_pos       = None
        self.last_hit_side      = None

        # Clear memory — agent re-acquires opponent naturally
        self.clear_tracking()
        self.in_search_mode  = True
