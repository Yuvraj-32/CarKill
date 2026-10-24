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

# ── Reward structure (from Vehikill_Reward_Structure_V2.docx, as confirmed) ────
#
# A personality's own reward row is ADDED to the matching global row, not an
# override of it — e.g. Berserker's death reward is REWARD_DEATH_GLOBAL +
# BERSERKER_DEATH_BONUS = -100 + -50 = -150. The constants below are kept
# UN-summed on purpose (matching the doc's own layout) so that arithmetic
# stays visible in the code that combines them (see VehikillEnv._compute_reward)
# rather than being baked into a single opaque number here.
#
# Multiplier-style rows (Berserker's "damage taken counts only x0.25") are a
# genuinely different mechanism from the additive rows above — they scale the
# global per-HP value rather than adding a second flat one — and are kept as
# separate *_MULTIPLIER constants for that reason.

# --- Global baseline (Table 0) ---
# NOTE: the doc's hit-type multiplier on damage dealt (side x2 / rear x1.5 /
# head-on x1) is deliberately dropped per project decision — damage dealt is
# flat, no multiplier, regardless of hit type.
REWARD_DAMAGE_DEALT_PER_HP = 1.0
REWARD_DAMAGE_TAKEN_PER_HP = -1.0
REWARD_BOX_HIT              = 0.0     # no reward, no penalty
REWARD_KILL_GLOBAL          = 100.0
REWARD_DEATH_GLOBAL         = -100.0

# Wall-hit penalty: OPEN ITEM in the doc (sim doesn't emit a wall-hit event
# yet; this environment detects it itself — see VehikillEnv._step_physics).
# Range given in the doc, not a single exact value or exact cooldown length,
# so both are a reasonable placeholder pending confirmation:
REWARD_WALL_HIT_MIN      = -5.0
REWARD_WALL_HIT_MAX      = -10.0
REWARD_WALL_HIT_COOLDOWN = 0.6   # seconds; re-uses COLLISION_COOLDOWN's value as a placeholder

# --- Berserker (Table 1): own reward row, added to the global baseline ---
BERSERKER_KILL_BONUS              = 50.0    # total kill  = 100 + 50  = +150
BERSERKER_DEATH_BONUS             = -50.0   # total death = -100 - 50 = -150
BERSERKER_DAMAGE_DEALT_BONUS_PER_HP = 1.0   # total damage dealt = 1 + 1 = +2 / HP
BERSERKER_DAMAGE_TAKEN_MULTIPLIER = 0.25    # MULTIPLIER, not additive: -1 * 0.25 = -0.25 / HP
BERSERKER_OUT_OF_SIGHT_PER_TICK   = -0.005  # opponent out of sight; may be removed after tuning

# --- Survivor (Table 2): own reward row, added to the global baseline ---
SURVIVOR_KILL_BONUS                 = -50.0   # total kill  = 100 - 50  = +50
SURVIVOR_DEATH_BONUS                = -150.0  # total death = -100 - 150 = -250
SURVIVOR_DAMAGE_DEALT_BONUS_PER_HP  = -0.5    # total damage dealt = 1 - 0.5 = +0.5 / HP
SURVIVOR_DAMAGE_TAKEN_BONUS_PER_HP  = -1.0    # total damage taken = -1 - 1 = -2 / HP

# Survivor-only continuous (per-tick / per-event) rewards — these have no
# global counterpart, so they just stand alone (nothing to add them to).
SURVIVOR_BLIND_SIDE_PER_TICK     = 0.005   # scaled 0..1 by how directly behind the opponent
SURVIVOR_BLIND_SIDE_MIN_DIST     = 100.0   # px — blind-side bonus only applies beyond this range
# NOTE: "Hiding behind a box" row intentionally dropped per project decision.
SURVIVOR_MOVE_BEHIND_PER_5PX     = 0.01    # reward per 5px gained of "behind-ness" while still tracking
SURVIVOR_ALIVE_UNDAMAGED_PER_TICK = 0.01   # while alive and never yet damaged this episode

# OPEN ITEM (per the doc): "opponent is hunting me" is not formally defined —
# gates the Survivor blind-side bonus. Placeholder definition used here:
# opponent's velocity has a meaningful closing-speed component toward the
# agent. Flagged for confirmation, not a final answer.
SURVIVOR_HUNTING_MIN_CLOSING_SPEED = 0.3   # px/frame

# --- Matador (Table 3): dodge-then-counter, confirmed ---
# Unlike Berserker/Survivor, Matador does NOT apply a blanket per-HP bonus
# or multiplier to damage dealt/taken — its reward is event- and
# timing-conditional instead (see VehikillEnv._update_matador_dodge /
# step()). Kill/death use the global values with no Matador-specific
# addition at all (the doc says "(global value)" explicitly for both).
MATADOR_DODGE_TRIGGER_RADIUS = 200.0   # px — opponent must be this close to arm a dodge
MATADOR_DODGE_MIN_MISS_DIST  = 36.0    # px — matches radii_sum; below this it's a hit, not a dodge

# OPEN ITEM the doc never defines: the exact timing_score / angle_score
# formulas, only that they multiply into "+20 x timing_score x angle_score".
# Confirmed defaults (per project decision):
#   timing_score: 1.0 for any dodge-start time within the doc's own 0.6-0.8s
#   window, tapering linearly to 0 over MATADOR_DODGE_TIME_TAPER seconds
#   outside that window on either side. "Dodge-start time" is approximated
#   as the time-to-impact AT THE MOMENT the dodge is armed (see
#   VehikillEnv._update_matador_dodge), since detecting a separate "started
#   moving" instant from raw trajectory data isn't specified either.
MATADOR_DODGE_WINDOW_MIN  = 0.6   # seconds before impact
MATADOR_DODGE_WINDOW_MAX  = 0.8   # seconds before impact
MATADOR_DODGE_TIME_TAPER  = 0.2   # seconds of taper margin outside the window before score hits 0
#   angle_score: how close the agent's actual escape movement (displacement
#   from the moment the dodge armed to the moment it resolves) was to
#   perpendicular against the opponent's charge direction at arm-time — a
#   true sidestep scores ~1.0, moving the same direction as the charge
#   (not really dodging) scores ~0. Needs a minimum real displacement to
#   even compute a direction; near-zero movement scores 0 (no dodge attempted).
MATADOR_DODGE_MIN_DISPLACEMENT = 5.0   # px

MATADOR_DODGE_BASE_REWARD        = 20.0
MATADOR_PERFECT_DODGE_TIMING_MIN = 0.9
MATADOR_PERFECT_DODGE_ANGLE_MIN  = 0.9
MATADOR_PERFECT_DODGE_BONUS      = 10.0

# "Hit during the pass": -1/HP ON TOP OF the global -1/HP (so -2/HP total)
# — applies only to damage taken while a dodge is actively armed, not to
# damage taken in general (Matador has no blanket damage-taken modifier).
MATADOR_HIT_DURING_PASS_BONUS_PER_HP = -1.0

# Counter-hit: a side/rear (not head-on) hit landed within this many
# seconds of a clean (successful) dodge gets a flat combo bonus on top of
# the global damage-dealt reward — no Matador-specific per-HP bonus otherwise.
MATADOR_COUNTER_HIT_WINDOW = 3.0    # seconds
MATADOR_COUNTER_HIT_BONUS  = 10.0

# --- Vulture (Table 4): patient and efficient, confirmed ---
VULTURE_DEATH_BONUS = -150.0   # additive: total death = -100 - 150 = -250

# Damage taken is a MULTIPLIER (like Berserker's), not additive: -1 * 1.5 = -1.5 / HP.
VULTURE_DAMAGE_TAKEN_MULTIPLIER = 1.5

# "Hitting Opponent | reward = my current HP - opponent's current HP":
# applied once per landed hit (any amount of damage dealt, including the
# killing blow), ON TOP OF the plain global damage-dealt reward — no
# Vulture-specific per-HP bonus beyond this. Uses health values as they
# stand immediately AFTER this tick's combat resolution has already
# applied the hit (not a separately specified pre/post choice in the doc —
# this is the natural value already available at reward-computation time).
# Rewards hitting while ahead on health, penalizes hitting while behind —
# a continuous version of the old (now-removed) "no efficiency credit if
# opponent is healthier" gate.
VULTURE_HIT_HEALTH_DIFF_ENABLED = True   # documents that this is intentional, not a stray no-op flag

# Efficiency bonus for destroying the opponent within N hits, ADDED on top
# of the global +100 kill reward (e.g. a 1-hit kill = 100 + 100 = +200
# total). "Hits" = number of separate times Vulture landed damage on the
# opponent THIS episode (tracked by VehikillEnv.vulture_hit_count,
# incremented on every agent_dealt_hp > 0). OPEN GAP the doc doesn't cover:
# it only defines tiers up to 5 hits, but a kill can take more (worst case
# ~7 hits of pure head-on damage) — anything beyond 5 hits gets 0 extra
# (just the global kill reward), a conservative default since no further
# tier is specified, not an attempt to extrapolate the pattern.
VULTURE_KILL_EFFICIENCY_BONUS = {
    1: 100.0,
    2: 85.0,
    3: 70.0,
    4: 65.0,
    5: 50.0,
}
