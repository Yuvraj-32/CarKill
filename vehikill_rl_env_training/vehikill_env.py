"""
vehikill_env.py — Gymnasium environment for training a single combat agent
against an opponent, 1v1, in the Vehikill arena.

STATUS: constructor + reset() only, by design.
  - step()   is intentionally NOT implemented yet — waiting on the reward
    design to be finalized before writing it. Calling it raises
    NotImplementedError on purpose.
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
)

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
    obstacle_count : int
        Number of obstacle boxes generated each episode. Must be >= 0.
    opponent_controller : callable | None
        Optional callable(observation_for_opponent) -> (steer, throttle),
        intended to drive the opposing vehicle once step() is implemented.
        Not used by reset(); accepted now purely so the constructor's
        signature won't need to change later when step() is added.
    render_mode : str | None
        Accepted for Gymnasium API compatibility. render() isn't
        implemented yet, so only None is currently a valid value.
    """

    metadata = {"render_modes": []}   # no render modes until render() exists

    def __init__(self,
                obstacle_count: int = OBSTACLE_COUNT,
                opponent_controller=None,
                render_mode: str | None = None):
        super().__init__()

        if render_mode is not None:
            # User-facing misuse, not an internal invariant -> raise, not assert.
            raise NotImplementedError(
                "render() is not implemented yet — pass render_mode=None for now."
            )
        assert obstacle_count >= 0, "obstacle_count cannot be negative"
        assert opponent_controller is None or callable(opponent_controller), \
            "opponent_controller must be a callable or None"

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
        self.last_hit_side = None     # one of _HIT_SIDES
        self.last_hit_timer = 0.0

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
        self.last_hit_side = None
        self.last_hit_timer = 0.0

        # First-frame visibility check so the initial observation is accurate
        # (mirrors what the first update_memory() call would report) rather
        # than defaulting every episode to "blind" even when the opponent
        # happens to start inside the vision cone.
        if self._can_see(self.agent_pos, self.agent_heading, self.opp_pos):
            self.vis_state = 'VISIBLE'
            self.memory_timer = MEMORY_DURATION
            self.last_known_opp_pos = self.opp_pos.copy()
            self.last_known_opp_vel = self.opp_vel.copy()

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
        NOT IMPLEMENTED YET.

        Will apply `action` (steer, throttle) to the agent vehicle, advance
        physics by one tick, resolve combat, compute the reward, and return
        (observation, reward, terminated, truncated, info) per the
        Gymnasium API — once the reward design is finalized.
        """
        raise NotImplementedError(
            "step() is intentionally not implemented yet — reward design "
            "is still being finalized. See the module docstring."
        )

    def render(self):
        """NOT IMPLEMENTED YET. Will be added after step()."""
        raise NotImplementedError(
            "render() is intentionally not implemented yet — it comes "
            "after step(). See the module docstring."
        )
