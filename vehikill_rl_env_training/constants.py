"""
constants.py — Physics and gameplay constants for the Gymnasium training
environment.

Deliberately NOT imported from sim/utils.py — this training environment is a
from-scratch, standalone reimplementation per project decision. Values below
are kept numerically identical to sim/ so the trained policy reflects the
same physics the actual game runs on.
"""

# ── Arena ──────────────────────────────────────────────────────────────────
ARENA_WIDTH  = 900
ARENA_HEIGHT = 600

# ── Physics (fixed 60 Hz timestep; all velocities in px / frame) ───────────
PHYSICS_FPS  = 60
DT           = 1.0 / PHYSICS_FPS

VEHICLE_RADIUS = 18
MAX_SPEED      = 4.0
ACCELERATION   = 0.15
DRAG           = 0.965
TURN_RATE      = 3.5

# ── Vision ───────────────────────────────────────────────────────────────────
VISION_HALF_ANGLE = 22.5   # degrees (half of the 45 degree cone)

# ── Memory / hit-impact sense ────────────────────────────────────────────────
MEMORY_DURATION     = 3.0   # seconds of projected tracking after losing sight
HIT_MEMORY_DURATION = 2.5   # seconds an agent remembers where a hit came from

# ── Combat damage ─────────────────────────────────────────────────────────────
DAMAGE_FTF          = 15    # Front-to-Front  - dealt to each vehicle
DAMAGE_FTR          = 25    # Front-to-Rear   - dealt to the rear (victim)
DAMAGE_TBONE        = 35    # T-Bone          - dealt to the side (victim)
POINTS_DAMAGE       = 5     # points awarded per damage event
COLLISION_COOLDOWN  = 0.6   # seconds before the same pair can damage each other again

# ── Match ──────────────────────────────────────────────────────────────────────
MATCH_DURATION = 120.0      # seconds
WIN_BONUS      = 10

# ── Obstacle generation ────────────────────────────────────────────────────────
OBSTACLE_COUNT = 10
OBSTACLE_EDGE_MARGIN = 55   # px kept clear around the arena border

# sim/main.py generates its obstacle layout once with this exact seed and
# reuses it for every match in a session (never regenerates per-match).
# Kept identical here so the training environment uses the same fixed
# layout the real game does.
FIXED_OBSTACLE_SEED = 42
