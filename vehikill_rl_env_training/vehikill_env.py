"""
vehikill_env.py — Gymnasium environment for training a single combat agent
against an opponent, 1v1, in the Vehikill arena.

STATUS: constructor, reset(), and step() are implemented. render() is not.
  - step() implements the reward structure confirmed from
    Vehikill_Reward_Structure_V2.docx for all four defined personalities:
    'berserker', 'survivor', 'matador', 'vulture'. Several OPEN ITEMs from
    that doc (the wall-hit event/penalty, the definition of "opponent is
    hunting me" for Survivor's blind-side bonus, Matador's
    timing_score/angle_score formulas, and Vulture's kill-efficiency bonus
    for kills taking more than 5 hits) don't exist in the sim/doc yet
    either, so this file implements its own reasonable placeholder for
    each — every one is called out explicitly in a comment/docstring at
    its definition in constants.py and here, not silently assumed.
  - render() is intentionally NOT implemented yet — comes after step().
  - No RL algorithm is assumed anywhere in this file (no PPO-specific
    shapes/behaviour) — algorithm choice is still open.

This is a standalone reimplementation: it does not import anything from
sim/ (no Vehicle, GameManager, arena, or utils functions are reused). Only
the numeric physics/gameplay constants are kept identical (see constants.py)
so training reflects the same game the real sim runs.

Internal vectors (positions, velocities) are plain NumPy arrays rather than
pygame types, since this environment has no rendering/pygame dependency.

A note on assert vs. raise in this file: `assert` is used for internal
invariants — conditions that should be impossible if the code above them is
correct, so hitting one means a bug in this file, not bad caller input.
`raise` is used for user-facing API misuse (e.g. an unsupported constructor
argument), since asserts can be stripped out entirely when Python is run
with `-O`, which would silently skip that kind of check.
"""

from __future__ import annotations
import math
import numpy as np
import gymnasium as gym
from gymnasium import spaces

from constants import (
    ARENA_WIDTH, ARENA_HEIGHT, PHYSICS_FPS, DT,
    VEHICLE_RADIUS, MAX_SPEED, ACCELERATION, DRAG, TURN_RATE,
    VISION_HALF_ANGLE, MEMORY_DURATION, HIT_MEMORY_DURATION,
    DAMAGE_FTF, DAMAGE_FTR, DAMAGE_TBONE, POINTS_DAMAGE, COLLISION_COOLDOWN,
    MATCH_DURATION, WIN_BONUS, OBSTACLE_COUNT, OBSTACLE_EDGE_MARGIN,
    FIXED_OBSTACLE_SEED,
    REWARD_DAMAGE_DEALT_PER_HP, REWARD_DAMAGE_TAKEN_PER_HP, REWARD_BOX_HIT,
    REWARD_KILL_GLOBAL, REWARD_DEATH_GLOBAL,
    REWARD_WALL_HIT_MIN, REWARD_WALL_HIT_MAX, REWARD_WALL_HIT_COOLDOWN,
    BERSERKER_KILL_BONUS, BERSERKER_DEATH_BONUS,
    BERSERKER_DAMAGE_DEALT_BONUS_PER_HP, BERSERKER_DAMAGE_TAKEN_MULTIPLIER,
    BERSERKER_OUT_OF_SIGHT_PER_TICK,
    SURVIVOR_KILL_BONUS, SURVIVOR_DEATH_BONUS,
    SURVIVOR_DAMAGE_DEALT_BONUS_PER_HP, SURVIVOR_DAMAGE_TAKEN_BONUS_PER_HP,
    SURVIVOR_BLIND_SIDE_PER_TICK, SURVIVOR_BLIND_SIDE_MIN_DIST,
    SURVIVOR_MOVE_BEHIND_PER_5PX, SURVIVOR_ALIVE_UNDAMAGED_PER_TICK,
    SURVIVOR_HUNTING_MIN_CLOSING_SPEED,
    MATADOR_DODGE_TRIGGER_RADIUS, MATADOR_DODGE_MIN_MISS_DIST,
    MATADOR_DODGE_WINDOW_MIN, MATADOR_DODGE_WINDOW_MAX, MATADOR_DODGE_TIME_TAPER,
    MATADOR_DODGE_MIN_DISPLACEMENT, MATADOR_DODGE_BASE_REWARD,
    MATADOR_PERFECT_DODGE_TIMING_MIN, MATADOR_PERFECT_DODGE_ANGLE_MIN,
    MATADOR_PERFECT_DODGE_BONUS, MATADOR_HIT_DURING_PASS_BONUS_PER_HP,
    MATADOR_COUNTER_HIT_WINDOW, MATADOR_COUNTER_HIT_BONUS,
    VULTURE_DEATH_BONUS, VULTURE_DAMAGE_TAKEN_MULTIPLIER,
    VULTURE_KILL_EFFICIENCY_BONUS,
)

_REWARD_PROFILES = ('berserker', 'survivor', 'matador', 'vulture')

# ── Observation layout (documented here, built by _build_observation) ──────
# Every field is normalized into roughly [-1, 1] (a few are [0, 1], which
# still fits inside the env's [-1, 1] observation_space bounds). Order
# matters: _build_observation must fill the vector in exactly this order,
# and the running index assertion there will fail loudly if it drifts.
#
#   self:        pos_x, pos_y, heading_sin, heading_cos, speed, health   ( 6)
#   opponent:    dist, bearing_sin, bearing_cos, closing_speed,
#                opp_heading_sin, opp_heading_cos, opp_health            ( 7)
#   vis state:   one-hot [VISIBLE, MEMORY, HIT, SEARCH]                  ( 4)
#   state timer: time remaining in whichever of the above is active      ( 1)
#   obstacles:   ring of raycast clearances around the agent             ( 8)
#   match time:  time remaining in the episode                          ( 1)
#   hit memory:  one-hot [NONE, FRONT, REAR, LEFT, RIGHT]                ( 5)
#   hit timer:   time since last hit (0 if none)                        ( 1)
N_OBSTACLE_RAYS = 8
OBS_SIZE = 6 + 7 + 4 + 1 + N_OBSTACLE_RAYS + 1 + 5 + 1   # = 33

_VIS_STATES  = ('VISIBLE', 'MEMORY', 'HIT', 'SEARCH')
_HIT_SIDES   = (None, 'FRONT', 'REAR', 'LEFT', 'RIGHT')


def _rects_overlap(a: tuple, b: tuple, pad: float = 0.0) -> bool:
    """
    Axis-aligned bounding-box overlap test.

    Args:
        a, b: rectangles as (x, y, w, h) — top-left corner plus size.
        pad:  extra margin added around `a` before testing, so callers can
              require rectangles to be some distance apart rather than just
              not touching.

    Returns:
        True if the (padded) rectangles intersect.
    """
    assert len(a) == 4 and len(b) == 4, "rects must be (x, y, w, h) tuples"
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return not (ax + aw + pad <= bx or bx + bw + pad <= ax or
               ay + ah + pad <= by or by + bh + pad <= ay)


class VehikillEnv(gym.Env):
    """
    Single-opponent 1v1 combat environment for the Vehikill arena.

    One episode = one duel between the "agent" vehicle (controlled by
    whatever policy calls step(), once step() exists) and an "opponent"
    vehicle. Both vehicles share the same arena, obstacle layout, and
    physics constants as the real game (see constants.py).

    Parameters
    ----------
    reward_profile : str
        Which personality's reward shaping step() applies — one of
        'berserker', 'survivor', 'matador', or 'vulture' (see constants.py).
        Required, no default: silently training against the wrong
        personality's reward function would be a much worse bug
        than a slightly less convenient constructor.
    obstacle_count : int
        Number of obstacle boxes generated each episode. Must be >= 0.
    opponent_controller : callable | None
        Optional callable(env) -> (steer, throttle), called once per step()
        to drive the opposing vehicle — `env` is this VehikillEnv instance
        itself (not a built observation), so an external controller can
        read whatever raw state it needs (env.agent_pos, env.opp_pos, etc.)
        directly. If None, the opponent simply doesn't move (steer=0,
        throttle=0). This environment deliberately does NOT import sim/'s
        hand-coded personalities (project decision: no reuse of existing
        code), so real opponent behaviour must be supplied externally
        through this callable rather than being hardcoded in this file.
    render_mode : str | None
        Accepted for Gymnasium API compatibility. render() isn't
        implemented yet, so only None is currently a valid value.
    """

    metadata = {"render_modes": []}   # no render modes until render() exists

    def __init__(self,
                reward_profile: str,
                obstacle_count: int = OBSTACLE_COUNT,
                opponent_controller=None,
                render_mode: str | None = None):
        super().__init__()

        if render_mode is not None:
            # User-facing misuse, not an internal invariant -> raise, not assert.
            raise NotImplementedError(
                "render() is not implemented yet — pass render_mode=None for now."
            )
        if reward_profile not in _REWARD_PROFILES:
            raise ValueError(
                f"reward_profile must be one of {_REWARD_PROFILES} — got "
                f"{reward_profile!r}. Matador/Vulture reward shaping isn't "
                f"defined yet."
            )
        assert obstacle_count >= 0, "obstacle_count cannot be negative"
        assert opponent_controller is None or callable(opponent_controller), \
            "opponent_controller must be a callable or None"

        self.reward_profile = reward_profile
        self.obstacle_count = obstacle_count
        self.opponent_controller = opponent_controller
        self.render_mode = render_mode

        # ── Action space: (steer, throttle), both in [-1, 1] ────────────────
        # Matches exactly what the real game's vehicle control expects, so a
        # trained policy's raw output needs no rescaling to drive a vehicle.
        self.action_space = spaces.Box(
            low=-1.0, high=1.0, shape=(2,), dtype=np.float32
        )

        # ── Observation space ────────────────────────────────────────────────
        # Every field _build_observation produces is normalized to within
        # [-1, 1] (see the layout comment above), so one wide Box covers them
        # all rather than needing a per-field Dict space.
        self.observation_space = spaces.Box(
            low=-1.0, high=1.0, shape=(OBS_SIZE,), dtype=np.float32
        )
        assert self.observation_space.shape == (OBS_SIZE,)

        # ── Fixed obstacle layout ────────────────────────────────────────────
        # Generated ONCE here, with a fixed seed, and reused by every
        # episode's reset() — never regenerated per-episode. This matches
        # sim/main.py, which does the same (one layout per session, reused
        # across every match) rather than randomizing per match.
        obstacle_rng = np.random.default_rng(FIXED_OBSTACLE_SEED)
        self.obstacles: list[tuple] = self._generate_obstacles(obstacle_rng)
        assert len(self.obstacles) > 0 or self.obstacle_count == 0, \
            "obstacle generation produced nothing despite a nonzero obstacle_count"

        # ── Episode state (all populated by reset(); declared here with
        #    placeholder values purely so attributes exist before the first
        #    reset(), as Gymnasium convention expects) ─────────────────────────
        self.agent_pos = None
        self.agent_vel = None
        self.agent_heading = 0.0
        self.agent_health = 100.0

        self.opp_pos = None
        self.opp_vel = None
        self.opp_heading = 0.0
        self.opp_health = 100.0

        self.elapsed_time = 0.0

        # Vision / memory / hit-sense bookkeeping for the agent's read on
        # the opponent (mirrors the concepts in sim/vehicle.py — vision
        # cone, Kalman-style memory, hit-impact sense — but written fresh
        # here rather than imported).
        self.vis_state = 'SEARCH'     # one of _VIS_STATES
        self.memory_timer = 0.0
        self.last_known_opp_pos = None
        self.last_known_opp_vel = None
        self.last_hit_pos = None       # np.ndarray or None
        self.last_hit_side = None     # one of _HIT_SIDES
        self.last_hit_timer = 0.0

        # ── step()-only bookkeeping (unused by reset() beyond zeroing them) ──
        # Collision cooldowns: mirrors sim/'s rule that damage only applies
        # once BOTH vehicles are off cooldown, so one sustained overlap
        # doesn't deal damage every single tick.
        self.agent_collision_cooldown = 0.0
        self.opp_collision_cooldown   = 0.0
        # Wall-hit cooldown: same idea, for the wall penalty (an open item —
        # sim doesn't have a wall-hit event yet; see constants.py).
        self.agent_wall_cooldown = 0.0
        # Survivor-only: tracks whether the agent has ever taken damage this
        # episode (its "alive and undamaged" bonus stops forever once it has),
        # and last tick's "how far behind the opponent" distance, needed to
        # reward *increasing* that distance rather than just its current value.
        self.agent_ever_damaged = False
        self.prev_behind_dist = 0.0

        # Matador-only: dodge state machine (see _update_matador_dodge).
        # matador_armed = a collision-course threat is currently being
        # evaluated for a dodge; the rest only matter while armed, except
        # clean_dodge_timer, which outlives the dodge itself (counter-hit window).
        self.matador_armed              = False
        self.matador_arm_time_to_impact = 0.0    # seconds, fixed at the moment of arming
        self.matador_arm_agent_pos      = None   # agent position snapshot at arm-time
        self.matador_arm_opp_vel        = None   # opponent velocity snapshot at arm-time ("charge direction")
        self.matador_elapsed_since_arm  = 0.0
        self.matador_min_dist_since_arm = 0.0
        self.matador_hit_during_pass    = False
        self.matador_clean_dodge_timer  = 0.0    # seconds left in the counter-hit window

        # Vulture-only: number of separate times the agent has landed damage
        # on the opponent so far THIS episode — looked up in
        # VULTURE_KILL_EFFICIENCY_BONUS when the opponent dies, to reward a
        # fast (few-hit) kill more than a long grind. No respawns happen
        # within an episode (see the env's termination design), so "this
        # episode" and "since the opponent's current life" are the same thing.
        self.vulture_hit_count = 0

    # ── Obstacle generation (fresh implementation) ──────────────────────────

    def _generate_obstacles(self, rng: np.random.Generator) -> list[tuple]:
        """
        Randomly places `self.obstacle_count` boxes inside the arena.

        Obstacles avoid the two spawn corridors (left/right edges, where
        the agent/opponent appear) and avoid overlapping each other, using
        rejection sampling with a capped number of attempts — if the arena
        is too crowded to fit every requested obstacle, this returns fewer
        rather than looping forever.

        Args:
            rng: the random generator to draw placements from. Deliberately
                passed in rather than using `self.np_random`: this is called
                exactly once, from __init__, to build ONE fixed layout that
                every episode reuses (matching sim/main.py, which generates
                its obstacle layout once with a hardcoded seed and reuses it
                for every match rather than regenerating per-match).
                `self.np_random` only exists after Gymnasium's `reset()` has
                run, so it isn't available yet at __init__ time anyway.

        Returns:
            A list of (x, y, w, h) tuples, one per placed obstacle.
        """
        max_w = max(30, min(80, ARENA_WIDTH // 14))
        max_h = max(25, min(65, ARENA_HEIGHT // 12))

        # Left and right corridors where vehicles spawn — kept clear so an
        # episode never starts with a vehicle wedged against a box.
        safe_zones = [
            (0, ARENA_HEIGHT / 2 - 80, ARENA_WIDTH * 0.18, 160),
            (ARENA_WIDTH * 0.82, ARENA_HEIGHT / 2 - 80, ARENA_WIDTH * 0.18, 160),
        ]

        obstacles: list[tuple] = []
        attempts = 0
        while len(obstacles) < self.obstacle_count and attempts < 2000:
            attempts += 1
            w = rng.integers(max_w // 2, max_w + 1)
            h = rng.integers(max_h // 2, max_h + 1)
            x = rng.integers(OBSTACLE_EDGE_MARGIN,
                             ARENA_WIDTH - w - OBSTACLE_EDGE_MARGIN)
            y = rng.integers(OBSTACLE_EDGE_MARGIN,
                             ARENA_HEIGHT - h - OBSTACLE_EDGE_MARGIN)
            rect = (float(x), float(y), float(w), float(h))

            if any(_rects_overlap(rect, o, pad=25) for o in obstacles):
                continue   # too close to an existing obstacle, try again
            if any(_rects_overlap(rect, sz, pad=30) for sz in safe_zones):
                continue   # would block a spawn corridor, try again
            obstacles.append(rect)

        # Sanity check: everything we actually placed must be fully inside
        # the arena bounds (rejection sampling above should guarantee this;
        # this assert exists to catch a logic error if that ever drifts).
        for (x, y, w, h) in obstacles:
            assert 0 <= x and x + w <= ARENA_WIDTH, "obstacle escaped arena width"
            assert 0 <= y and y + h <= ARENA_HEIGHT, "obstacle escaped arena height"

        return obstacles

    # ── Line-of-sight helpers (fresh implementation) ────────────────────────

    def _ray_vs_rect(self, origin: np.ndarray, direction: np.ndarray,
                     max_dist: float, rect: tuple) -> tuple[bool, float]:
        """
        Slab-method ray/axis-aligned-box intersection test.

        Args:
            origin:    ray start point, shape (2,).
            direction: ray direction, shape (2,), MUST be unit length.
            max_dist:  furthest distance along the ray that counts as a hit.
            rect:      (x, y, w, h) box to test against.

        Returns:
            (hit, distance) — distance is `max_dist` (unchanged) when there
            is no hit, so callers can use it directly as "clearance" either way.
        """
        assert math.isclose(float(np.linalg.norm(direction)), 1.0, abs_tol=1e-4), \
            "direction must be unit length"

        rx, ry, rw, rh = rect
        inv_x = 1.0 / direction[0] if direction[0] != 0 else math.inf
        inv_y = 1.0 / direction[1] if direction[1] != 0 else math.inf

        t_x0 = (rx - origin[0]) * inv_x
        t_x1 = (rx + rw - origin[0]) * inv_x
        t_y0 = (ry - origin[1]) * inv_y
        t_y1 = (ry + rh - origin[1]) * inv_y

        # inv_x/inv_y can be negative (ray pointing in -x/-y), which flips
        # which slab boundary is the "entry" vs. "exit" side.
        if inv_x < 0: t_x0, t_x1 = t_x1, t_x0
        if inv_y < 0: t_y0, t_y1 = t_y1, t_y0

        t_enter = max(t_x0, t_y0)
        t_exit  = min(t_x1, t_y1)

        if t_exit < 0 or t_enter > t_exit or t_enter > max_dist:
            return False, max_dist
        return True, max(0.0, t_enter)

    def _ray_clearance(self, origin: np.ndarray, direction: np.ndarray,
                       max_dist: float) -> float:
        """
        Free distance along `direction` from `origin`, capped at `max_dist`
        and limited by BOTH the obstacle boxes and the arena walls (a
        vehicle centre can't get closer than VEHICLE_RADIUS to a wall).

        Used to build the ring of obstacle-clearance readings in the
        observation vector, so the agent has obstacle awareness without
        needing hand-coded avoidance logic layered on top of its actions.
        """
        dist = max_dist
        # Arena walls: find where the ray would cross each boundary.
        for d, o, hi in ((direction[0], origin[0], ARENA_WIDTH),
                        (direction[1], origin[1], ARENA_HEIGHT)):
            if d > 1e-9:
                dist = min(dist, (hi - VEHICLE_RADIUS - o) / d)
            elif d < -1e-9:
                dist = min(dist, (VEHICLE_RADIUS - o) / d)
        # Obstacle boxes.
        for obs in self.obstacles:
            hit, d = self._ray_vs_rect(origin, direction, dist, obs)
            if hit and d < dist:
                dist = d

        clearance = max(0.0, dist)
        assert clearance <= max_dist + 1e-6, "clearance cannot exceed the search radius"
        return clearance

    def _segment_hits_rect(self, a: np.ndarray, b: np.ndarray, rect: tuple) -> bool:
        """True if the line segment from `a` to `b` intersects `rect` — used
        for line-of-sight blocking (can an obstacle see-through be ruled out?)."""
        seg = b - a
        dist = float(np.linalg.norm(seg))
        if dist < 1e-6:
            # Degenerate segment (a == b): just test point containment.
            rx, ry, rw, rh = rect
            return rx <= a[0] <= rx + rw and ry <= a[1] <= ry + rh
        hit, _ = self._ray_vs_rect(a, seg / dist, dist, rect)
        return hit

    def _can_see(self, from_pos: np.ndarray, from_heading_deg: float,
                target_pos: np.ndarray) -> bool:
        """
        Vision check: True if `target_pos` is within the 45-degree forward
        cone (VISION_HALF_ANGLE either side of `from_heading_deg`) AND no
        obstacle blocks the straight line to it.
        """
        to_t = target_pos - from_pos
        dist = float(np.linalg.norm(to_t))
        if dist < 1e-3:
            return True   # effectively the same point — nothing to block

        to_t_n = to_t / dist
        fwd = np.array([math.cos(math.radians(from_heading_deg)),
                        math.sin(math.radians(from_heading_deg))], dtype=np.float32)
        dot = float(np.clip(np.dot(fwd, to_t_n), -1.0, 1.0))
        angle = math.degrees(math.acos(dot))
        if angle > VISION_HALF_ANGLE:
            return False

        for obs in self.obstacles:
            if self._segment_hits_rect(from_pos, target_pos, obs):
                return False
        return True

    # ── Observation construction ─────────────────────────────────────────────

    def _build_observation(self) -> np.ndarray:
        """
        Packs the current episode state into the fixed-size, normalized
        observation vector described by the layout comment at the top of
        this file. Field order here must match that comment exactly.
        """
        obs = np.zeros(OBS_SIZE, dtype=np.float32)
        i = 0

        # --- self: position (normalized to [-1, 1]), heading (sin/cos so
        #     0deg and 360deg aren't numerically far apart), speed, health ---
        obs[i] = self.agent_pos[0] / ARENA_WIDTH * 2 - 1;  i += 1
        obs[i] = self.agent_pos[1] / ARENA_HEIGHT * 2 - 1; i += 1
        h_rad = math.radians(self.agent_heading)
        obs[i] = math.sin(h_rad); i += 1
        obs[i] = math.cos(h_rad); i += 1
        obs[i] = float(np.linalg.norm(self.agent_vel)) / MAX_SPEED; i += 1
        obs[i] = self.agent_health / 100.0; i += 1

        # --- opponent, expressed RELATIVE to the agent (absolute position
        #     on a symmetric arena isn't meaningful to combat decisions) ---
        to_opp = self.opp_pos - self.agent_pos
        dist = float(np.linalg.norm(to_opp))
        max_dist = math.hypot(ARENA_WIDTH, ARENA_HEIGHT)   # arena diagonal
        obs[i] = min(dist / max_dist, 1.0); i += 1

        # Bearing relative to the agent's own heading (not world frame), so
        # "opponent is dead ahead" always reads the same regardless of which
        # way the agent itself is currently facing.
        bearing = math.atan2(to_opp[1], to_opp[0]) - h_rad
        obs[i] = math.sin(bearing); i += 1
        obs[i] = math.cos(bearing); i += 1

        # Closing speed: positive = opponent currently moving toward the
        # agent. Same quantity the hand-coded sim/ personalities compute by
        # hand (e.g. Survivor/Matador's threat checks).
        if dist > 1e-6:
            closing = float(np.dot(self.opp_vel, -to_opp / dist))
        else:
            closing = 0.0
        obs[i] = np.clip(closing / MAX_SPEED, -1.0, 1.0); i += 1

        opp_h_rad = math.radians(self.opp_heading)
        obs[i] = math.sin(opp_h_rad); i += 1
        obs[i] = math.cos(opp_h_rad); i += 1
        obs[i] = self.opp_health / 100.0; i += 1

        # --- visibility state one-hot ---
        for state in _VIS_STATES:
            obs[i] = 1.0 if self.vis_state == state else 0.0
            i += 1

        # --- state timer (normalized against the longest relevant duration) ---
        obs[i] = np.clip(self.memory_timer / MEMORY_DURATION, 0.0, 1.0); i += 1

        # --- obstacle ring: evenly spaced rays around the agent, each
        #     reporting normalized free distance before hitting a wall/box ---
        for k in range(N_OBSTACLE_RAYS):
            ang = 2 * math.pi * k / N_OBSTACLE_RAYS
            direction = np.array([math.cos(ang), math.sin(ang)], dtype=np.float32)
            clearance = self._ray_clearance(self.agent_pos, direction,
                                            max(ARENA_WIDTH, ARENA_HEIGHT))
            obs[i] = clearance / max(ARENA_WIDTH, ARENA_HEIGHT); i += 1

        # --- match time remaining ---
        obs[i] = np.clip(
            (MATCH_DURATION - self.elapsed_time) / MATCH_DURATION, 0.0, 1.0
        ); i += 1

        # --- hit memory one-hot (None = "never been hit / hit forgotten") ---
        for side in _HIT_SIDES:
            obs[i] = 1.0 if self.last_hit_side == side else 0.0
            i += 1

        # --- hit timer ---
        obs[i] = np.clip(self.last_hit_timer / HIT_MEMORY_DURATION, 0.0, 1.0); i += 1

        # This is the one check that matters most here: if any block above
        # is added/removed without updating OBS_SIZE and the layout comment,
        # this fires immediately instead of silently misaligning fields.
        assert i == OBS_SIZE, f"observation layout mismatch: wrote {i}, expected {OBS_SIZE}"
        assert obs.shape == self.observation_space.shape
        return obs

    # ── Vision / memory / hit-sense tracking (fresh implementation) ─────────

    def _update_tracking(self, dt: float) -> None:
        """
        Updates self.vis_state / memory_timer / last_known_opp_* /
        last_hit_timer for one tick, in priority order: live sight > recent
        hit > memory projection > search. Mirrors sim/vehicle.py's
        update_memory() + the hit-timer decay in its physics_step(), written
        fresh here. Shared by reset() (dt=0.0, establishes the first-frame
        state) and step() (dt=DT) so the two can never drift apart.
        """
        # Hit-timer decays unconditionally every tick, same as sim's
        # physics_step (separate from the vis_state branch below).
        if self.last_hit_timer > 0:
            self.last_hit_timer = max(0.0, self.last_hit_timer - dt)

        visible = self._can_see(self.agent_pos, self.agent_heading, self.opp_pos)

        if visible:
            self.vis_state = 'VISIBLE'
            self.memory_timer = MEMORY_DURATION
            self.last_known_opp_pos = self.opp_pos.copy()
            self.last_known_opp_vel = self.opp_vel.copy()
            self.last_hit_timer = 0.0   # sighted again -> hit sense consumed
            return

        if self.last_hit_timer > 0 and self.last_hit_side is not None:
            self.vis_state = 'HIT'
            return

        if self.last_known_opp_pos is not None and self.memory_timer > 0:
            self.vis_state = 'MEMORY'
            self.memory_timer = max(0.0, self.memory_timer - dt)
            return

        # Memory exhausted (or opponent never seen) -> search mode.
        self.vis_state = 'SEARCH'
        self.memory_timer = 0.0
        self.last_known_opp_pos = None
        self.last_known_opp_vel = None

    def _register_hit(self, from_pos: np.ndarray) -> None:
        """
        Called when the agent takes damage: remembers WHERE the hit came
        from and which side of the vehicle took it (FRONT/REAR/LEFT/RIGHT),
        mirroring sim/vehicle.py's register_hit().
        """
        self.last_hit_pos = np.array(from_pos, dtype=np.float32)
        self.last_hit_timer = HIT_MEMORY_DURATION

        rel = self.last_hit_pos - self.agent_pos
        if float(np.linalg.norm(rel)) < 1e-6:
            self.last_hit_side = 'FRONT'
            return
        ang = math.degrees(math.atan2(rel[1], rel[0])) - self.agent_heading
        ang = (ang + 180.0) % 360.0 - 180.0
        if abs(ang) <= 45:
            self.last_hit_side = 'FRONT'
        elif abs(ang) >= 135:
            self.last_hit_side = 'REAR'
        elif ang > 0:
            self.last_hit_side = 'RIGHT'   # clockwise = right in screen coords
        else:
            self.last_hit_side = 'LEFT'

    # ── Physics (fresh implementation) ──────────────────────────────────────

    def _resolve_circle_rect(self, pos: np.ndarray, radius: float,
                             rect: tuple) -> np.ndarray:
        """
        If a circle (pos, radius) overlaps `rect`, pushes pos out along the
        axis of minimum penetration. Returns pos unchanged (a copy) if there
        is no overlap.
        """
        rx, ry, rw, rh = rect
        exp_l, exp_t = rx - radius, ry - radius
        exp_r, exp_b = rx + rw + radius, ry + rh + radius

        if not (exp_l <= pos[0] <= exp_r and exp_t <= pos[1] <= exp_b):
            return pos.copy()

        pen_l = pos[0] - exp_l
        pen_r = exp_r - pos[0]
        pen_t = pos[1] - exp_t
        pen_b = exp_b - pos[1]

        result = pos.copy()
        m = min(pen_l, pen_r, pen_t, pen_b)
        if   m == pen_l: result[0] = exp_l
        elif m == pen_r: result[0] = exp_r
        elif m == pen_t: result[1] = exp_t
        else:             result[1] = exp_b
        return result

    def _step_vehicle_physics(self, pos: np.ndarray, vel: np.ndarray,
                              heading: float, steer: float, throttle: float):
        """
        Advances one vehicle by one physics tick (rotation, thrust, drag,
        speed clamp, arena/obstacle collision). Fresh reimplementation of
        sim/vehicle.py's physics_step(), operating on plain NumPy arrays.

        Returns:
            (new_pos, new_vel, new_heading, hit_wall, hit_box, wall_impact_speed)
            wall_impact_speed is how much of the proposed movement the wall
            clamp alone cancelled (box pushes are reported separately via
            hit_box, not included in this magnitude) — used to scale the
            wall-hit reward penalty by how hard the impact was.
        """
        assert -1.0 <= steer <= 1.0 and -1.0 <= throttle <= 1.0, \
            "steer/throttle must already be clipped to [-1, 1] before this call"

        heading = (heading + steer * TURN_RATE) % 360.0
        rad = math.radians(heading)
        fwd = np.array([math.cos(rad), math.sin(rad)], dtype=np.float32)

        vel = vel + fwd * throttle * ACCELERATION
        vel = vel * DRAG
        speed = float(np.linalg.norm(vel))
        if speed > MAX_SPEED:
            vel = vel / speed * MAX_SPEED

        proposed = pos + vel
        clamped = np.array([
            np.clip(proposed[0], VEHICLE_RADIUS, ARENA_WIDTH  - VEHICLE_RADIUS),
            np.clip(proposed[1], VEHICLE_RADIUS, ARENA_HEIGHT - VEHICLE_RADIUS),
        ], dtype=np.float32)
        delta_wall = clamped - proposed
        hit_wall = bool(np.linalg.norm(delta_wall) > 1e-6)

        pushed = clamped
        hit_box = False
        for obs in self.obstacles:
            new_pushed = self._resolve_circle_rect(pushed, VEHICLE_RADIUS, obs)
            if not np.allclose(new_pushed, pushed, atol=1e-6):
                hit_box = True
            pushed = new_pushed

        # Velocity damping if wall/obstacle blocked movement (combined delta,
        # matching sim's single combined check against the pre-clamp proposal).
        delta_total = pushed - proposed
        if abs(delta_total[0]) > 0.5: vel[0] *= -0.25
        if abs(delta_total[1]) > 0.5: vel[1] *= -0.25

        wall_impact_speed = float(np.linalg.norm(delta_wall))
        assert wall_impact_speed >= 0.0
        return pushed, vel, heading, hit_wall, hit_box, wall_impact_speed

    # ── Combat (fresh implementation, mirrors sim/game_manager.py) ─────────

    def _resolve_combat(self) -> dict:
        """
        Detects overlap between the two vehicle circles and applies damage,
        using the same Front-to-Front / Front-to-Rear / T-Bone rules as
        sim/game_manager.py's _check_combat(). Always separates/bounces
        overlapping vehicles; only applies damage once both collision
        cooldowns have expired.

        Returns a dict: {agent_dealt_hp, agent_took_hp, collision_type,
        hit_from_pos}. hit_from_pos is the opponent's position at the
        moment of impact, set only when the agent took damage (feeds
        _register_hit); collision_type is 'FTF' / 'FTR' / 'TBONE' / None.
        """
        result = {'agent_dealt_hp': 0.0, 'agent_took_hp': 0.0,
                  'collision_type': None, 'hit_from_pos': None}

        diff = self.opp_pos - self.agent_pos
        dist = float(np.linalg.norm(diff))
        radii_sum = 2 * VEHICLE_RADIUS
        if dist >= radii_sum:
            return result   # no overlap

        # Physical separation always happens on overlap, regardless of cooldown.
        n = diff / dist if dist > 0.01 else np.array([1.0, 0.0], dtype=np.float32)
        overlap = radii_sum - dist
        self.agent_pos = self.agent_pos - n * overlap * 0.55
        self.opp_pos   = self.opp_pos   + n * overlap * 0.55

        agent_n = float(np.dot(self.agent_vel, n))
        opp_n   = float(np.dot(self.opp_vel, n))
        if agent_n > 0:
            self.agent_vel = self.agent_vel - n * agent_n * 1.2
        if opp_n < 0:
            self.opp_vel = self.opp_vel - n * opp_n * 1.2

        if self.agent_collision_cooldown > 0 or self.opp_collision_cooldown > 0:
            return result   # separated, but too soon to damage again

        agent_fwd = np.array([math.cos(math.radians(self.agent_heading)),
                              math.sin(math.radians(self.agent_heading))], dtype=np.float32)
        opp_fwd   = np.array([math.cos(math.radians(self.opp_heading)),
                              math.sin(math.radians(self.opp_heading))], dtype=np.float32)
        heading_dot = float(np.dot(agent_fwd, opp_fwd))

        impact_n = diff / dist if dist > 0.01 else np.array([1.0, 0.0], dtype=np.float32)
        agent_align = float(np.dot(agent_fwd, impact_n))     # + = agent moving toward opponent
        opp_align   = float(np.dot(opp_fwd, -impact_n))      # + = opponent moving toward agent

        if heading_dot <= -0.7:
            # Front-to-Front: both vehicles take damage.
            self.agent_health -= DAMAGE_FTF
            self.opp_health   -= DAMAGE_FTF
            result['agent_dealt_hp'] = DAMAGE_FTF
            result['agent_took_hp']  = DAMAGE_FTF
            result['collision_type'] = 'FTF'
            result['hit_from_pos']   = self.opp_pos.copy()
        else:
            collision_type = 'FTR' if heading_dot >= 0.7 else 'TBONE'
            damage = DAMAGE_FTR if collision_type == 'FTR' else DAMAGE_TBONE
            result['collision_type'] = collision_type
            if agent_align >= opp_align:
                # Agent is the attacker; opponent is the victim.
                self.opp_health -= damage
                result['agent_dealt_hp'] = damage
            else:
                # Opponent is the attacker; agent is the victim.
                self.agent_health -= damage
                result['agent_took_hp'] = damage
                result['hit_from_pos'] = self.opp_pos.copy()

        self.agent_health = float(np.clip(self.agent_health, 0.0, 100.0))
        self.opp_health   = float(np.clip(self.opp_health,   0.0, 100.0))
        self.agent_collision_cooldown = COLLISION_COOLDOWN
        self.opp_collision_cooldown   = COLLISION_COOLDOWN

        assert result['collision_type'] in ('FTF', 'FTR', 'TBONE')
        return result

    # ── Reward helpers (fresh implementation of the confirmed reward doc) ───

    def _wall_penalty(self, impact_speed: float) -> float:
        """
        Scales the wall-hit penalty between REWARD_WALL_HIT_MIN (softest)
        and REWARD_WALL_HIT_MAX (hardest) by how much of the vehicle's
        movement the wall cancelled this tick, relative to MAX_SPEED.
        """
        severity = float(np.clip(impact_speed / MAX_SPEED, 0.0, 1.0))
        penalty = REWARD_WALL_HIT_MIN + (REWARD_WALL_HIT_MAX - REWARD_WALL_HIT_MIN) * severity
        assert REWARD_WALL_HIT_MAX <= penalty <= REWARD_WALL_HIT_MIN, \
            "wall penalty escaped its configured [MAX, MIN] range"
        return penalty

    def _behind_distance(self) -> float:
        """
        Signed distance of the agent behind the opponent, measured along the
        opponent's own rear direction: positive and large = directly behind
        the opponent; near zero = at the opponent's side; negative = actually
        in front of it. Used by Survivor's positional reward.
        """
        opp_rad = math.radians(self.opp_heading)
        opp_fwd = np.array([math.cos(opp_rad), math.sin(opp_rad)], dtype=np.float32)
        to_agent = self.agent_pos - self.opp_pos
        return float(np.dot(to_agent, -opp_fwd))

    def _survivor_positional_reward(self) -> float:
        """
        Survivor's three continuous positional bonuses for one tick: being
        positioned in the opponent's blind side while being hunted, gaining
        more distance behind the opponent while still tracking it, and
        simply staying alive & undamaged. Only valid when reward_profile ==
        'survivor'. Has side effects: updates self.prev_behind_dist (needed
        to detect "increasing" distance next tick).

        OPEN ITEM carried over from the reward doc: "opponent is hunting me"
        has no formal definition yet. Placeholder used here: the opponent's
        velocity has a meaningful closing-speed component toward the agent
        (SURVIVOR_HUNTING_MIN_CLOSING_SPEED) — flagged for confirmation.
        """
        assert self.reward_profile == 'survivor'
        reward = 0.0

        # Named in both senses so each dot product below is unambiguous.
        agent_to_opp = self.opp_pos - self.agent_pos
        opp_to_agent = -agent_to_opp
        dist = float(np.linalg.norm(agent_to_opp))

        behind_dist = self._behind_distance()
        agent_sees_opp = (self.vis_state == 'VISIBLE')
        opp_sees_agent = self._can_see(self.opp_pos, self.opp_heading, self.agent_pos)

        if dist > 1e-6:
            closing_speed = float(np.dot(self.opp_vel, opp_to_agent / dist))
        else:
            closing_speed = 0.0
        opponent_hunting = closing_speed > SURVIVOR_HUNTING_MIN_CLOSING_SPEED

        # Blind-side positioning: agent sees the opponent, opponent can't see
        # the agent, far enough away to matter, and only while being hunted.
        if (agent_sees_opp and not opp_sees_agent and
                dist >= SURVIVOR_BLIND_SIDE_MIN_DIST and opponent_hunting):
            depth_score = float(np.clip(behind_dist / dist, 0.0, 1.0)) if dist > 1e-6 else 0.0
            reward += SURVIVOR_BLIND_SIDE_PER_TICK * depth_score

        # Gaining more "behind-ness" while still tracking the opponent.
        if agent_sees_opp:
            delta_behind = behind_dist - self.prev_behind_dist
            if delta_behind > 0:
                reward += (delta_behind / 5.0) * SURVIVOR_MOVE_BEHIND_PER_5PX
        self.prev_behind_dist = behind_dist

        # Staying alive & undamaged — stops forever once the agent has ever
        # taken damage this episode (see self.agent_ever_damaged in step()).
        if not self.agent_ever_damaged:
            reward += SURVIVOR_ALIVE_UNDAMAGED_PER_TICK

        return reward

    def _matador_timing_score(self, time_to_impact: float) -> float:
        """
        1.0 anywhere inside the doc's own 0.6-0.8s "should start dodging
        here" window; tapers linearly to 0.0 over MATADOR_DODGE_TIME_TAPER
        seconds outside that window on either side. Confirmed default
        (the doc gives the window but never a scoring formula) — see
        constants.py.
        """
        if MATADOR_DODGE_WINDOW_MIN <= time_to_impact <= MATADOR_DODGE_WINDOW_MAX:
            return 1.0
        if time_to_impact < MATADOR_DODGE_WINDOW_MIN:
            outside = MATADOR_DODGE_WINDOW_MIN - time_to_impact
        else:
            outside = time_to_impact - MATADOR_DODGE_WINDOW_MAX
        return float(np.clip(1.0 - outside / MATADOR_DODGE_TIME_TAPER, 0.0, 1.0))

    def _update_matador_dodge(self, dt: float) -> float:
        """
        Matador's dodge state machine. Only call when reward_profile ==
        'matador'. Returns the dodge-success reward for this tick (almost
        always 0.0 — nonzero only on the exact tick a dodge resolves).

        Two phases:
          1. Not armed: check whether the opponent just entered the 200px
             trigger circle on a collision course — "would hit me if I
             stayed still" is evaluated as the closest-approach distance of
             the opponent's current straight-line velocity against the
             agent's CURRENT (frozen) position. If that closest-approach
             distance is within MATADOR_DODGE_MIN_MISS_DIST, arm: snapshot
             the agent's position and the opponent's velocity ("charge
             direction") as the scoring reference, and record the predicted
             time-to-impact for the timing score.
          2. Armed: track the running minimum actual distance each tick.
             Resolves (scores and disarms) when any of: the agent was hit
             this tick (self.matador_hit_during_pass, set by step() before
             calling this), the distance has clearly started increasing
             again past its minimum (the opponent has passed by), a safety
             timeout past the predicted impact time, or the opponent left
             the trigger radius entirely. These exact resolution triggers
             aren't specified in the doc either — reasonable defaults,
             documented here rather than silently assumed.
        """
        assert self.reward_profile == 'matador'

        agent_to_opp = self.opp_pos - self.agent_pos
        dist = float(np.linalg.norm(agent_to_opp))

        if not self.matador_armed:
            if dist <= MATADOR_DODGE_TRIGGER_RADIUS:
                # "Would hit me if I stayed still": closest-approach distance
                # of the opponent's current velocity against the agent's
                # CURRENT, frozen position (relative velocity = opponent's
                # velocity only, since the agent is hypothetically stationary).
                # rel_pos MUST be opponent-relative-to-agent (not the other
                # way around) — the sign here determines the sign of
                # t_cpa_frames below, and getting it backwards silently
                # makes an incoming threat compute as moving away.
                rel_pos = agent_to_opp   # == self.opp_pos - self.agent_pos, already computed above
                rel_vel = self.opp_vel
                denom = float(np.dot(rel_vel, rel_vel))
                if denom > 1e-9:
                    t_cpa_frames = -float(np.dot(rel_pos, rel_vel)) / denom
                    if t_cpa_frames > 0:
                        closest = rel_pos + rel_vel * t_cpa_frames
                        if float(np.linalg.norm(closest)) <= MATADOR_DODGE_MIN_MISS_DIST:
                            self.matador_armed              = True
                            self.matador_arm_time_to_impact = t_cpa_frames * DT
                            self.matador_arm_agent_pos      = self.agent_pos.copy()
                            self.matador_arm_opp_vel        = self.opp_vel.copy()
                            self.matador_elapsed_since_arm  = 0.0
                            self.matador_min_dist_since_arm = dist
                            self.matador_hit_during_pass    = False
            return 0.0   # arming itself is never rewarded

        # Already armed: update tracking.
        self.matador_elapsed_since_arm += dt
        self.matador_min_dist_since_arm = min(self.matador_min_dist_since_arm, dist)

        resolve = (
            self.matador_hit_during_pass or
            dist > self.matador_min_dist_since_arm + 10.0 or
            self.matador_elapsed_since_arm > self.matador_arm_time_to_impact + 0.5 or
            dist > MATADOR_DODGE_TRIGGER_RADIUS * 1.5
        )
        if not resolve:
            return 0.0

        reward = 0.0
        if (not self.matador_hit_during_pass and
                self.matador_min_dist_since_arm >= MATADOR_DODGE_MIN_MISS_DIST):
            timing = self._matador_timing_score(self.matador_arm_time_to_impact)

            escape_vec = self.agent_pos - self.matador_arm_agent_pos
            disp = float(np.linalg.norm(escape_vec))
            opp_speed_at_arm = float(np.linalg.norm(self.matador_arm_opp_vel))
            if disp >= MATADOR_DODGE_MIN_DISPLACEMENT and opp_speed_at_arm > 1e-6:
                escape_dir = escape_vec / disp
                charge_dir = self.matador_arm_opp_vel / opp_speed_at_arm
                angle = float(np.sqrt(max(0.0, 1.0 - np.dot(escape_dir, charge_dir) ** 2)))
            else:
                angle = 0.0   # no meaningful escape movement -> not really a dodge

            assert 0.0 <= timing <= 1.0 and 0.0 <= angle <= 1.0
            reward = MATADOR_DODGE_BASE_REWARD * timing * angle
            if (timing >= MATADOR_PERFECT_DODGE_TIMING_MIN and
                    angle >= MATADOR_PERFECT_DODGE_ANGLE_MIN):
                reward += MATADOR_PERFECT_DODGE_BONUS

            self.matador_clean_dodge_timer = MATADOR_COUNTER_HIT_WINDOW

        self.matador_armed = False
        return reward

    # ── Gymnasium API ────────────────────────────────────────────────────────

    def reset(self, *, seed: int | None = None, options: dict | None = None):
        """
        Starts a new episode: spawns both vehicles on opposite sides of the
        arena facing each other and resets health/velocity/vision-memory
        state. The obstacle layout is NOT regenerated here — it was fixed
        once in __init__ (see the "Fixed obstacle layout" comment there)
        and every episode reuses that same `self.obstacles`, matching how
        sim/main.py reuses one fixed layout across an entire session.

        Args:
            seed: forwarded to `super().reset(seed=seed)`, which seeds
                `self.np_random`. Nothing in reset() currently draws from
                `self.np_random` (obstacle placement — the only source of
                per-episode randomness so far — is intentionally fixed, per
                the above), so different seeds currently produce identical
                episodes. `self.np_random` is still seeded here, ready for
                step() to use once it's implemented (e.g. for opponent
                behaviour or any other future randomness).
            options: accepted for Gymnasium API compatibility; unused for now.

        Returns:
            (observation, info) — observation is a float32 array of shape
            (OBS_SIZE,); info is a small debug dict (not used for training).
        """
        super().reset(seed=seed)   # sets self.np_random
        assert self.np_random is not None, "Gymnasium failed to seed np_random"

        # Spawn on opposite sides, facing each other (same convention sim/
        # uses: left spawn facing right, right spawn facing left).
        self.agent_pos = np.array([ARENA_WIDTH * 0.12, ARENA_HEIGHT * 0.50],
                                  dtype=np.float32)
        self.opp_pos = np.array([ARENA_WIDTH * 0.88, ARENA_HEIGHT * 0.50],
                                dtype=np.float32)
        self.agent_heading = 0.0
        self.opp_heading   = 180.0

        self.agent_vel = np.zeros(2, dtype=np.float32)
        self.opp_vel   = np.zeros(2, dtype=np.float32)

        self.agent_health = 100.0
        self.opp_health   = 100.0

        self.elapsed_time = 0.0

        assert len(self.obstacles) > 0 or self.obstacle_count == 0, \
            "fixed obstacle layout from __init__ went missing before reset()"

        # Vision/memory/hit-sense starts blind — matches sim/'s
        # in_search_mode=True default until the first sighting.
        self.vis_state = 'SEARCH'
        self.memory_timer = 0.0
        self.last_known_opp_pos = None
        self.last_known_opp_vel = None
        self.last_hit_pos = None
        self.last_hit_side = None
        self.last_hit_timer = 0.0

        self.agent_collision_cooldown = 0.0
        self.opp_collision_cooldown   = 0.0
        self.agent_wall_cooldown      = 0.0
        self.agent_ever_damaged       = False
        self.prev_behind_dist         = 0.0

        self.matador_armed              = False
        self.matador_arm_time_to_impact = 0.0
        self.matador_arm_agent_pos      = None
        self.matador_arm_opp_vel        = None
        self.matador_elapsed_since_arm  = 0.0
        self.matador_min_dist_since_arm = 0.0
        self.matador_hit_during_pass    = False
        self.matador_clean_dodge_timer  = 0.0

        self.vulture_hit_count = 0

        # First-frame tracking update (dt=0: no timers decay yet, but a
        # genuine visibility check still runs) so the initial observation is
        # accurate rather than defaulting every episode to "blind" even when
        # the opponent happens to start inside the vision cone. Shares the
        # exact same logic step() uses every tick — see _update_tracking.
        self._update_tracking(dt=0.0)

        # "Behind-ness" baseline for Survivor's "moving further behind" bonus
        # (see _survivor_positional_reward) — computed fresh here rather than
        # left at the placeholder 0.0 set above, so the very first step()
        # call doesn't see a spurious large jump from 0 to the real value.
        self.prev_behind_dist = self._behind_distance()

        # Basic spawn-state invariants — catch a bug here rather than let a
        # malformed episode silently reach the (not-yet-written) step loop.
        assert 0 <= self.agent_pos[0] <= ARENA_WIDTH
        assert 0 <= self.agent_pos[1] <= ARENA_HEIGHT
        assert 0 <= self.opp_pos[0] <= ARENA_WIDTH
        assert 0 <= self.opp_pos[1] <= ARENA_HEIGHT
        assert self.agent_health == 100.0 and self.opp_health == 100.0
        assert self.vis_state in _VIS_STATES

        observation = self._build_observation()
        assert self.observation_space.contains(observation), \
            "initial observation falls outside observation_space bounds"

        info = {
            "obstacle_count": len(self.obstacles),
            "vis_state": self.vis_state,
        }
        return observation, info

    def step(self, action):
        """
        Advances the episode by exactly one physics tick (DT).

        Order of operations: apply `action` to the agent and whatever
        `self.opponent_controller` returns to the opponent -> step both
        vehicles' physics -> resolve combat -> update collision/wall
        cooldowns and hit-memory -> update vision/memory tracking ->
        compute the reward for `self.reward_profile` -> check termination.

        Args:
            action: (steer, throttle), each in [-1, 1].

        Returns:
            (observation, reward, terminated, truncated, info) per the
            Gymnasium API.
              terminated: True the instant either vehicle's health hits 0
                  (episode = one engagement to the death, not a full
                  multi-respawn match — see the original env plan).
              truncated:  True once MATCH_DURATION is reached with nobody
                  dead yet (safety cap, not a "win").
        """
        assert self.agent_pos is not None, \
            "reset() must be called before the first step()"

        action = np.asarray(action, dtype=np.float32)
        assert action.shape == (2,), f"action must have shape (2,), got {action.shape}"
        agent_steer   = float(np.clip(action[0], -1.0, 1.0))
        agent_throttle = float(np.clip(action[1], -1.0, 1.0))

        # ── Opponent control ─────────────────────────────────────────────────
        # No sim/ agent classes are imported here (project decision — see the
        # module docstring), so real opponent behaviour is supplied
        # externally via opponent_controller(self) -> (steer, throttle); the
        # whole env instance is passed in (rather than a built observation)
        # so an external controller can read whatever raw state it needs. No
        # controller -> opponent simply doesn't move.
        if self.opponent_controller is not None:
            opp_steer, opp_throttle = self.opponent_controller(self)
            opp_steer    = float(np.clip(opp_steer, -1.0, 1.0))
            opp_throttle = float(np.clip(opp_throttle, -1.0, 1.0))
        else:
            opp_steer, opp_throttle = 0.0, 0.0

        # ── Physics ───────────────────────────────────────────────────────────
        (self.agent_pos, self.agent_vel, self.agent_heading,
         agent_hit_wall, agent_hit_box, agent_wall_impact) = self._step_vehicle_physics(
            self.agent_pos, self.agent_vel, self.agent_heading,
            agent_steer, agent_throttle,
        )
        (self.opp_pos, self.opp_vel, self.opp_heading,
         _opp_hit_wall, _opp_hit_box, _opp_wall_impact) = self._step_vehicle_physics(
            self.opp_pos, self.opp_vel, self.opp_heading,
            opp_steer, opp_throttle,
        )

        # ── Combat ────────────────────────────────────────────────────────────
        combat = self._resolve_combat()
        if combat['hit_from_pos'] is not None:
            self._register_hit(combat['hit_from_pos'])
        if combat['agent_took_hp'] > 0:
            self.agent_ever_damaged = True

        # Matador-only: this tick's combat result feeds the dodge state
        # machine (a hit while armed = failed dodge) and the counter-hit
        # check (uses the clean-dodge timer as it stood BEFORE this tick's
        # cooldown decrement below, i.e. "within 3s of a clean dodge").
        matador_counter_hit = False
        if self.reward_profile == 'matador':
            if self.matador_armed and combat['agent_took_hp'] > 0:
                self.matador_hit_during_pass = True
            if (combat['agent_dealt_hp'] > 0 and
                    combat['collision_type'] in ('FTR', 'TBONE') and
                    self.matador_clean_dodge_timer > 0):
                matador_counter_hit = True

        # ── Cooldowns ─────────────────────────────────────────────────────────
        if self.agent_collision_cooldown > 0: self.agent_collision_cooldown -= DT
        if self.opp_collision_cooldown   > 0: self.opp_collision_cooldown   -= DT
        if self.agent_wall_cooldown      > 0: self.agent_wall_cooldown      -= DT
        if self.matador_clean_dodge_timer > 0: self.matador_clean_dodge_timer -= DT

        # ── Vision / memory / hit-sense tracking ────────────────────────────
        self._update_tracking(dt=DT)

        self.elapsed_time += DT

        # ── Reward (per self.reward_profile — see constants.py) ────────────
        reward = 0.0
        if self.reward_profile == 'berserker':
            reward += combat['agent_dealt_hp'] * (
                REWARD_DAMAGE_DEALT_PER_HP + BERSERKER_DAMAGE_DEALT_BONUS_PER_HP)
            reward += combat['agent_took_hp'] * (
                REWARD_DAMAGE_TAKEN_PER_HP * BERSERKER_DAMAGE_TAKEN_MULTIPLIER)
            if self.vis_state != 'VISIBLE':
                reward += BERSERKER_OUT_OF_SIGHT_PER_TICK
        elif self.reward_profile == 'survivor':
            reward += combat['agent_dealt_hp'] * (
                REWARD_DAMAGE_DEALT_PER_HP + SURVIVOR_DAMAGE_DEALT_BONUS_PER_HP)
            reward += combat['agent_took_hp'] * (
                REWARD_DAMAGE_TAKEN_PER_HP + SURVIVOR_DAMAGE_TAKEN_BONUS_PER_HP)
            reward += self._survivor_positional_reward()
        elif self.reward_profile == 'matador':
            # No blanket per-HP bonus/multiplier — event-conditional instead.
            reward += combat['agent_dealt_hp'] * REWARD_DAMAGE_DEALT_PER_HP
            reward += combat['agent_took_hp']  * REWARD_DAMAGE_TAKEN_PER_HP
            if self.matador_hit_during_pass and combat['agent_took_hp'] > 0:
                # Extra penalty ONLY on the tick the hit actually landed
                # (matador_hit_during_pass stays True afterward purely to
                # suppress the dodge-success reward at resolution).
                reward += combat['agent_took_hp'] * MATADOR_HIT_DURING_PASS_BONUS_PER_HP
            if matador_counter_hit:
                reward += MATADOR_COUNTER_HIT_BONUS
            reward += self._update_matador_dodge(DT)
        else:   # 'vulture'
            reward += combat['agent_dealt_hp'] * REWARD_DAMAGE_DEALT_PER_HP
            if combat['agent_dealt_hp'] > 0:
                self.vulture_hit_count += 1
                # "my current HP - opponent's current HP", using health as
                # it stands right after this tick's combat resolution
                # (confirmed formula; pre/post-hit wasn't specified, this is
                # the value already naturally available here). Rewards
                # landing hits while ahead on health, penalizes landing
                # them while behind — replaces the old removed "no credit
                # if opponent is healthier" gate with a continuous version.
                reward += (self.agent_health - self.opp_health)
            reward += combat['agent_took_hp'] * (
                REWARD_DAMAGE_TAKEN_PER_HP * VULTURE_DAMAGE_TAKEN_MULTIPLIER)

        # Box hit: REWARD_BOX_HIT is 0 by design — nothing to add, left
        # unapplied on purpose rather than adding a literal zero.
        if agent_hit_wall and self.agent_wall_cooldown <= 0:
            reward += self._wall_penalty(agent_wall_impact)
            self.agent_wall_cooldown = REWARD_WALL_HIT_COOLDOWN

        # Death bonus per profile — Matador gets neither death nor kill
        # additions (the doc marks both as "(global value)" explicitly).
        _death_bonus = {
            'berserker': BERSERKER_DEATH_BONUS, 'survivor': SURVIVOR_DEATH_BONUS,
            'matador': 0.0, 'vulture': VULTURE_DEATH_BONUS,
        }

        terminated = False
        if self.opp_health <= 0.0:
            if self.reward_profile == 'vulture':
                # Not a fixed per-profile constant — depends on how many
                # hits this kill took (see VULTURE_KILL_EFFICIENCY_BONUS).
                kill_bonus = VULTURE_KILL_EFFICIENCY_BONUS.get(self.vulture_hit_count, 0.0)
            elif self.reward_profile == 'matador':
                kill_bonus = 0.0
            else:
                kill_bonus = BERSERKER_KILL_BONUS if self.reward_profile == 'berserker' else SURVIVOR_KILL_BONUS
            reward += REWARD_KILL_GLOBAL + kill_bonus
            terminated = True
        if self.agent_health <= 0.0:
            reward += REWARD_DEATH_GLOBAL + _death_bonus[self.reward_profile]
            terminated = True
        # Both can be true at once (simultaneous Front-to-Front kill) — both
        # reward components apply, which is correct: the agent both scored
        # the kill and died in the same exchange.

        truncated = (not terminated) and (self.elapsed_time >= MATCH_DURATION)

        observation = self._build_observation()
        assert self.observation_space.contains(observation), \
            "step observation falls outside observation_space bounds"
        assert math.isfinite(reward), f"reward is not finite: {reward}"

        info = {
            "agent_dealt_hp":  combat['agent_dealt_hp'],
            "agent_took_hp":   combat['agent_took_hp'],
            "collision_type":  combat['collision_type'],
            "agent_hit_wall":  agent_hit_wall,
            "agent_hit_box":   agent_hit_box,
            "vis_state":       self.vis_state,
        }
        return observation, float(reward), terminated, truncated, info

    def render(self):
        """NOT IMPLEMENTED YET. Will be added after step()."""
        raise NotImplementedError(
            "render() is intentionally not implemented yet — it comes "
            "after step(). See the module docstring."
        )
