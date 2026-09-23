"""
utils.py  –  Constants, colours, and shared math helpers for the Vehicle Combat sim.
"""

import math
import pygame
import numpy as np

class KalmanTracker:
    def __init__(self, dt: float):
        self.dt = dt
        self.x = np.zeros((4, 1), dtype=np.float32)
        
        self.F = np.array([
            [1, 0, dt, 0],
            [0, 1, 0, dt],
            [0, 0, 1, 0],
            [0, 0, 0, 1]
        ], dtype=np.float32)
        
        self.H = np.array([
            [1, 0, 0, 0],
            [0, 1, 0, 0]
        ], dtype=np.float32)
        
        self.P = np.eye(4, dtype=np.float32) * 1000.0
        
        # Process noise covariance
        q = 50.0
        self.Q = np.array([
            [(dt**4)/4, 0, (dt**3)/2, 0],
            [0, (dt**4)/4, 0, (dt**3)/2],
            [(dt**3)/2, 0, dt**2, 0],
            [0, (dt**3)/2, 0, dt**2]
        ], dtype=np.float32) * q
        
        # Measurement noise covariance
        self.R = np.eye(2, dtype=np.float32) * 5.0

    def init(self, pos_x: float, pos_y: float, vel_x: float, vel_y: float):
        self.x = np.array([[pos_x], [pos_y], [vel_x], [vel_y]], dtype=np.float32)
        self.P = np.eye(4, dtype=np.float32) * 10.0

    def predict(self) -> tuple[float, float]:
        self.x = np.dot(self.F, self.x)
        self.P = np.dot(np.dot(self.F, self.P), self.F.T) + self.Q
        return float(self.x[0,0]), float(self.x[1,0])

    def update(self, pos_x: float, pos_y: float) -> tuple[float, float]:
        Z = np.array([[pos_x], [pos_y]], dtype=np.float32)
        y = Z - np.dot(self.H, self.x)
        S = np.dot(self.H, np.dot(self.P, self.H.T)) + self.R
        K = np.dot(np.dot(self.P, self.H.T), np.linalg.inv(S))
        self.x = self.x + np.dot(K, y)
        self.P = self.P - np.dot(K, np.dot(self.H, self.P))
        return float(self.x[0,0]), float(self.x[1,0])

# ── Arena ──────────────────────────────────────────────────────────────────────
ARENA_WIDTH  = 900
ARENA_HEIGHT = 600
HUD_HEIGHT   = 70
WIN_WIDTH    = ARENA_WIDTH
WIN_HEIGHT   = ARENA_HEIGHT + HUD_HEIGHT   # 670
ARENA_CENTER = pygame.math.Vector2(ARENA_WIDTH / 2, ARENA_HEIGHT / 2)

# ── Physics  (fixed 60 Hz timestep; all velocities in px / frame) ─────────────
PHYSICS_FPS  = 60
DT           = 1.0 / PHYSICS_FPS          # seconds per physics step

VEHICLE_RADIUS = 18          # px – collision / render radius
MAX_SPEED      = 4.0         # px / frame
ACCELERATION   = 0.15        # px / frame²
DRAG           = 0.965       # speed multiplier applied every frame
TURN_RATE      = 3.5         # degrees / frame when steer = ±1

# ── Vision ─────────────────────────────────────────────────────────────────────
VISION_HALF_ANGLE  = 22.5    # degrees  (half of the 45° cone)
VISION_CONE_LENGTH = 220     # px – visual rendering length only

# ── Memory ─────────────────────────────────────────────────────────────────────
MEMORY_DURATION = 3.0        # seconds of memory after leaving vision cone

# ── Hit-impact sense ───────────────────────────────────────────────────────────
HIT_MEMORY_DURATION = 2.5    # seconds an agent remembers where an opponent hit it from

# ── Obstacle avoidance raycasts ────────────────────────────────────────────────
AVOIDANCE_RAY_LENGTH = 90    # px
AVOIDANCE_RAY_ANGLE  = 15    # degrees left / right of forward
AVOIDANCE_WEIGHT     = 0.85  # blend weight of avoidance on top of personality steer
AVOIDANCE_DEADZONE   = 0.12  # avoidance below this is ignored (avoids steering jitter)

# ── Stuck recovery (jammed against a wall / box) ───────────────────────────────
STUCK_MIN_THROTTLE = 0.5    # |throttle| must exceed this for "not moving" to count as jammed
STUCK_SPEED        = 1.0    # px/frame – slower than this while pushing = jammed
STUCK_TIME         = 0.6    # seconds jammed before the escape manoeuvre starts
RECOVER_TIME       = 1.6    # seconds of escape: first half backs up, second half drives out
SEARCH_WALL_LOOKAHEAD = 90  # px – while searching, a wall this close dead ahead → steer for open ground

# ── Combat damage ──────────────────────────────────────────────────────────────
DAMAGE_FTF         = 15      # Front-to-Front  – dealt to each vehicle
DAMAGE_FTR         = 25      # Front-to-Rear   – dealt to the rear (victim)
DAMAGE_TBONE       = 35      # T-Bone          – dealt to the side (victim)
POINTS_DAMAGE      = 5       # points awarded per damage event
COLLISION_COOLDOWN = 0.6     # seconds before the same pair can damage each other again

# ── Match ──────────────────────────────────────────────────────────────────────
MATCH_DURATION = 120.0       # seconds
WIN_BONUS      = 10          # bonus points for the winner

# ── Obstacle generation ────────────────────────────────────────────────────────
OBSTACLE_COUNT = 10

# ── Personality tuning ─────────────────────────────────────────────────────────
BERSERKER_MAX_LEAD_TIME      = 1.0   # seconds – cap on how far ahead the intercept solve extrapolates
BERSERKER_TERMINAL_RANGE     = 80    # px – lead tapers to 0 (pure pursuit) inside this range, for reliable contact
BERSERKER_TURN_MULTIPLIER    = 1.8   # its own turn_rate = TURN_RATE * this – sharper handling than any other
                                      # vehicle, since ramming is its only purpose and everyone else out-turns
                                      # the shared TURN_RATE trying to stay away from it
SURVIVOR_SAFE_DIST           = 260   # X  – Survivor backs away (in reverse) when the opponent is closer
SURVIVOR_REACT_TTC           = 2.5   # s  – ...or when the opponent would reach it this soon at their current closing speed
SURVIVOR_MIN_CLOSING         = 0.3   # px/frame – closing slower than this doesn't count as a charge
SURVIVOR_REAR_CLEAR          = 130   # px of free space needed behind it to keep reversing (room to turn later)
SURVIVOR_SCAN_INTERVAL       = 1.5   # seconds between "check around" open-direction scans (fallback only)
SURVIVOR_SCAN_RAYS           = 8     # rays cast in a full circle during a scan
SURVIVOR_SCAN_RAY_LENGTH     = 220   # px – scan ray length
MATADOR_CHARGE_SPEED         = 1.0   # px/frame  (≈ 60 px/s) – minimum closing speed to count as "charging"
MATADOR_REACTION_TIME        = 0.8   # seconds of time-to-impact that triggers the dodge (not a fixed distance)
MATADOR_EVASION_TIME         = 0.55  # seconds of hard-steer evasion
MATADOR_MAX_FLANK_ANGLE      = 50    # degrees – max ram-approach offset at opponent's top speed and long range
MATADOR_FLANK_REFERENCE_DIST = 200   # px – distance at/beyond which the flank angle is fully wide, tapering to 0 as it closes in
MATADOR_BRAKE_SPEED          = 0.5   # px/frame – Matador brakes on sighting until slower than this
RANDOM_SWITCH_INTERVAL       = 1.5   # W seconds between Random re-rolls

# ── Colours ────────────────────────────────────────────────────────────────────
C_BG            = (18,  20,  26)
C_ARENA         = (32,  34,  44)
C_GRID          = (44,  46,  58)
C_OBSTACLE      = (150, 90,  40)
C_OBSTACLE_EDGE = (100, 62,  28)
C_WHITE         = (238, 238, 245)
C_GREY          = (120, 122, 135)
C_DARK_GREY     = (50,  52,  62)
C_RED           = (220, 55,  55)
C_GREEN         = (65,  210, 85)
C_YELLOW        = (240, 200, 45)
C_CYAN          = (55,  200, 220)
C_HUD_BG        = (14,  16,  22)
C_HUD_LINE      = (50,  52,  70)

AGENT_COLOURS = {
    'Berserker': (230, 55,  50),
    'Survivor':  (50,  175, 235),
    'Matador':   (195, 70,  210),
    'Vulture':   (185, 185, 45),
    'Random':    (80,  205, 100),
    'Joker':     (255, 140, 30),
}

# ── Math helpers ───────────────────────────────────────────────────────────────

def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def steer_toward(vehicle, target_pos) -> float:
    """
    Returns a steer value in [-1, 1] that turns *vehicle* toward *target_pos*.
    Positive  = turn clockwise (right in screen coords).
    Negative  = turn counter-clockwise (left).
    Uses atan2 for full-circle robustness.
    """
    to_t = target_pos - vehicle.pos
    if to_t.length_squared() < 0.01:
        return 0.0
    target_angle = math.degrees(math.atan2(to_t.y, to_t.x))
    diff = (target_angle - vehicle.heading + 180.0) % 360.0 - 180.0
    return clamp(diff / 90.0, -1.0, 1.0)


def ray_vs_rect(origin: pygame.math.Vector2,
                direction: pygame.math.Vector2,
                max_dist: float,
                rect: pygame.Rect):
    """
    Slab-based ray–AABB intersection.
    *direction* must be unit length.
    Returns (hit: bool, distance: float).
    """
    inv_x = (1.0 / direction.x) if direction.x != 0 else float('inf')
    inv_y = (1.0 / direction.y) if direction.y != 0 else float('inf')

    t_x0 = (rect.left   - origin.x) * inv_x
    t_x1 = (rect.right  - origin.x) * inv_x
    t_y0 = (rect.top    - origin.y) * inv_y
    t_y1 = (rect.bottom - origin.y) * inv_y

    if inv_x < 0: t_x0, t_x1 = t_x1, t_x0
    if inv_y < 0: t_y0, t_y1 = t_y1, t_y0

    t_enter = max(t_x0, t_y0)
    t_exit  = min(t_x1, t_y1)

    if t_exit < 0 or t_enter > t_exit or t_enter > max_dist:
        return False, max_dist
    return True, max(0.0, t_enter)


def ray_clearance(origin: pygame.math.Vector2,
                  direction: pygame.math.Vector2,
                  max_dist: float,
                  obstacles: list,
                  margin: float = VEHICLE_RADIUS) -> float:
    """
    Free distance along a unit-length *direction* from *origin*, capped at
    *max_dist* and limited by BOTH the obstacle boxes and the arena walls
    (a vehicle centre can't get closer than *margin* to a wall).
    """
    dist = max_dist

    # Arena walls
    for d, o, hi in ((direction.x, origin.x, ARENA_WIDTH),
                     (direction.y, origin.y, ARENA_HEIGHT)):
        if d > 1e-9:
            dist = min(dist, (hi - margin - o) / d)
        elif d < -1e-9:
            dist = min(dist, (margin - o) / d)

    # Obstacle boxes
    for obs in obstacles:
        hit, d = ray_vs_rect(origin, direction, dist, obs.rect)
        if hit and d < dist:
            dist = d
    return max(0.0, dist)


def segment_hits_rect(a: pygame.math.Vector2,
                      b: pygame.math.Vector2,
                      rect: pygame.Rect) -> bool:
    """True if segment AB intersects *rect* (used for line-of-sight blocking)."""
    seg  = b - a
    dist = seg.length()
    if dist < 1e-6:
        return rect.collidepoint(a.x, a.y)
    hit, _ = ray_vs_rect(a, seg / dist, dist, rect)
    return hit


def resolve_circle_rect(pos: pygame.math.Vector2,
                        radius: float,
                        rect: pygame.Rect) -> pygame.math.Vector2:
    """
    If a circle (pos, radius) overlaps *rect*, push pos out along the
    axis of minimum penetration.  Returns the (possibly unchanged) position.
    """
    exp = pygame.Rect(rect.left   - radius,
                      rect.top    - radius,
                      rect.width  + 2 * radius,
                      rect.height + 2 * radius)

    if not exp.collidepoint(pos.x, pos.y):
        return pygame.math.Vector2(pos)

    pen_l = pos.x - exp.left
    pen_r = exp.right  - pos.x
    pen_t = pos.y - exp.top
    pen_b = exp.bottom - pos.y

    result = pygame.math.Vector2(pos)
    m = min(pen_l, pen_r, pen_t, pen_b)
    if   m == pen_l: result.x = exp.left
    elif m == pen_r: result.x = exp.right
    elif m == pen_t: result.y = exp.top
    else:            result.y = exp.bottom
    return result
