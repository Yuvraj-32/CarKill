"""
test_features.py  –  Assertion-based checks for the behaviours added after the
                     original spec build. Run:  python test_features.py
"""
import sys, os, random, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ['SDL_VIDEODRIVER'] = 'dummy'
import pygame; pygame.init()

from utils import (DT, AGENT_COLOURS, ARENA_WIDTH, ARENA_HEIGHT, steer_toward,
                   HIT_MEMORY_DURATION, SURVIVOR_SAFE_DIST)
from arena import Obstacle
from vehicle import Vehicle
from game_manager import GameManager
from agents.base_agent import BaseAgent
from agents.berserker    import Berserker
from agents.survivor     import Survivor
from agents.matador      import Matador
from agents.vulture      import Vulture
from agents.random_agent import RandomAgent
from agents.joker        import Joker, PERSONALITIES

V = pygame.math.Vector2


def make(name, x, y, heading):
    v = Vehicle(name, AGENT_COLOURS[name], (x, y))
    v.heading = float(heading)
    return v


def rear_hit_scenario():
    """va faces +x; vb rams it from directly behind (front-to-rear). va = victim."""
    va = make('Berserker', 300, 300, 0)
    vb = make('Survivor',  270, 300, 0)
    GameManager(va, vb, []).step(DT)
    return va, vb


# ── Boxes are solid but cost no health ─────────────────────────────────────────

def test_box_is_solid_but_free():
    box = Obstacle(400, 270, 60, 60)
    v = make('Berserker', 300, 300, 0)
    v.throttle = 1.0
    for _ in range(int(3 / DT)):
        v.physics_step([box], DT)
        assert not box.rect.collidepoint(v.pos.x, v.pos.y), "must be pushed out of the box"
    assert v.health == 100.0, "hitting a box must not cost health"
    assert v.points == 0


# ── Hit-impact sense ───────────────────────────────────────────────────────────

def test_hit_side_recorded():
    va, vb = rear_hit_scenario()
    assert va.last_hit_side == 'REAR', va.last_hit_side
    assert va.last_hit_timer > 0 and va.last_hit_pos is not None
    assert vb.last_hit_pos is None, "the attacker of a rear-hit takes no damage → no hit sense"


def test_hit_side_classification():
    for (hx, hy, want) in [(340, 300, 'FRONT'), (260, 300, 'REAR'),
                           (300, 340, 'RIGHT'), (300, 260, 'LEFT')]:
        v = make('Berserker', 300, 300, 0)
        v.register_hit(V(hx, hy))
        assert v.last_hit_side == want, (hx, hy, v.last_hit_side, want)


def test_hit_berserker_turns_and_attacks():
    va, vb = rear_hit_scenario()
    Berserker(va).get_steer_throttle(vb, [], DT)
    assert va.in_hit_mode, "unseen attacker behind → hit mode"
    assert abs(va.steer) == 1.0 and va.throttle == 1.0, "turn toward hit spot at full throttle"


def test_hit_survivor_backs_away_facing_it():
    va, vb = rear_hit_scenario()
    Survivor(va).get_steer_throttle(vb, [], DT)
    assert va.in_hit_mode and abs(va.steer) == 1.0, "turns to look at the hit spot"
    assert va.throttle == -1.0, "and reverses away while doing so"


def test_hit_matador_turns_to_look():
    va, vb = rear_hit_scenario()
    Matador(va).get_steer_throttle(vb, [], DT)
    assert va.in_hit_mode and abs(va.steer) == 1.0


def test_hit_random_ignores_it():
    va, vb = rear_hit_scenario()
    ra = RandomAgent(va)
    ra.get_steer_throttle(vb, [], DT)
    assert abs(va.steer - ra.rand_steer) < 1e-9, "Random must ignore the hit sense"


def test_hit_consumed_on_sight_and_expires():
    va, vb = rear_hit_scenario()
    vb.pos = V(500, 300)                       # now in front of va
    va.update_memory(vb, [], DT)
    assert not va.in_hit_mode and va.last_hit_timer == 0, "sighting the opponent consumes it"

    va, vb = rear_hit_scenario()
    vb.pos = V(100, 100)                       # stays out of the cone
    for _ in range(int((HIT_MEMORY_DURATION + 0.5) / DT)):
        va.physics_step([], DT)
        va.update_memory(vb, [], DT)
    assert not va.in_hit_mode and va.in_search_mode, "expires, then it searches"


# ── Wall escape ────────────────────────────────────────────────────────────────

def test_wall_escape():
    v = make('Berserker', 25, 300, 180)        # nose against the left wall
    v.in_search_mode = False                   # chasing something, not searching
    ag = BaseAgent(v)
    saw_recovery = False
    for _ in range(int(4 / DT)):
        ag.apply_controls(0.0, 1.0, [], DT)    # keeps pushing into the wall
        v.physics_step([], DT)
        saw_recovery |= v.recover_timer > 0
    assert saw_recovery, "must detect being jammed and start the escape"
    assert v.pos.x > 100, f"must end up away from the wall (x={v.pos.x:.0f})"


def test_search_does_not_drive_into_wall():
    v = make('Berserker', 60, 300, 180)        # searching, wall 42px dead ahead
    v.in_search_mode = True
    BaseAgent(v).apply_controls(0.0, 0.65, [], DT)
    assert abs(v.steer) == 1.0, "must turn for open ground"


# ── Personality fixes ──────────────────────────────────────────────────────────

def test_survivor_never_approaches_then_reverses():
    va = make('Survivor', 300, 300, 0)
    vb = make('Berserker', 800, 300, 180)      # stationary, far, in view
    sv = Survivor(va)
    for _ in range(int(3 / DT)):
        sv.get_steer_throttle(vb, [], DT)
        va.physics_step([], DT)
    assert va.pos.x <= 302, f"Survivor must not close the gap (x={va.pos.x:.0f})"

    vb.pos = V(va.pos.x + 120, 300)            # opponent comes inside X
    for _ in range(40):
        sv.get_steer_throttle(vb, [], DT)
        va.physics_step([], DT)
    assert va.vel.dot(va.forward) < -0.5, "must be reversing"
    assert abs((va.heading + 180) % 360 - 180) < 15, "…while still facing the opponent"


def test_survivor_reacts_early_to_a_charge():
    # Same distance (500px, well outside X=260): a stationary opponent is no threat,
    # but one charging at full speed would reach us in ~2s → start backing off now.
    va = make('Survivor', 300, 300, 0)
    vb = make('Berserker', 800, 300, 180)
    Survivor(va).get_steer_throttle(vb, [], DT)
    assert va.throttle == 0.0, "stationary far opponent: hold"

    va = make('Survivor', 300, 300, 0)
    vb = make('Berserker', 800, 300, 180)
    vb.vel = V(-4.0, 0)                        # charging straight at us
    Survivor(va).get_steer_throttle(vb, [], DT)
    assert va.throttle == -1.0, "charging opponent: reverse early, before it is within X"


def test_matador_roams_then_brakes_on_sighting():
    va = make('Matador', 300, 300, 0)
    vb = make('Berserker', 800, 60, 180)       # 25.6° off the nose → outside the 22.5° half-cone
    Matador(va).get_steer_throttle(vb, [], DT)
    assert va.in_search_mode and va.throttle == 0.65, "roams while it hasn't seen the opponent"

    va = make('Matador', 300, 300, 0)
    va.vel = V(2.5, 0)
    vb = make('Berserker', 500, 300, 180)      # dead ahead, in view, not charging
    Matador(va).get_steer_throttle(vb, [], DT)
    assert va.throttle == -1.0, "brakes on sighting"


def test_random_throttle_range():
    ra = RandomAgent(make('Random', 100, 100, 0))
    vb = make('Berserker', 800, 500, 180)
    vals = []
    for _ in range(400):
        ra.switch_timer = 0
        ra.get_steer_throttle(vb, [], DT)
        vals.append(ra.rand_throttle)
    assert min(vals) < -0.5 and max(vals) > 0.5 and all(-1 <= t <= 1 for t in vals)


def test_berserker_pursues_and_handles_sharper():
    from utils import TURN_RATE, BERSERKER_TURN_MULTIPLIER
    va = make('Berserker', 100, 300, 0)
    vb = make('Survivor', 400, 300, 180)       # stationary target dead ahead
    ag = Berserker(va)
    assert abs(va.turn_rate - TURN_RATE * BERSERKER_TURN_MULTIPLIER) < 1e-9
    ag.get_steer_throttle(vb, [], DT)
    assert abs(va.steer - steer_toward(va, vb.pos)) < 1e-3, "stationary target → aims at it"
    assert va.throttle == 1.0


def test_vulture_rule_and_handling():
    from utils import TURN_RATE, BERSERKER_TURN_MULTIPLIER
    for opp_hp, want_badge, want_turn in [(100.0, 'Survivor', TURN_RATE),     # equal → Survivor
                                          (120.0, 'Survivor', TURN_RATE),     # opponent stronger
                                          (60.0,  'Berserker', TURN_RATE * BERSERKER_TURN_MULTIPLIER)]:
        va = make('Vulture', 300, 300, 0)
        vb = make('Berserker', 500, 300, 180)
        vb.health = opp_hp
        va.health = 100.0
        Vulture(va).get_steer_throttle(vb, [], DT)
        assert va.badge_text == want_badge, (opp_hp, va.badge_text)
        assert abs(va.turn_rate - want_turn) < 1e-9


def test_joker_delegates_to_real_agents():
    va = make('Joker', 300, 300, 0)
    vb = make('Survivor', 800, 500, 180)
    j = Joker(va)
    seen = set()
    for _ in range(60):
        j.switch_timer = 0
        j.get_steer_throttle(vb, [], DT)
        seen.add(type(j.delegate).__name__)
        assert isinstance(j.delegate, PERSONALITIES[j.current_personality])
    assert len(seen) >= 2
    # the Berserker handling boost must not leak into other personas
    from utils import TURN_RATE
    for _ in range(200):
        j.switch_timer = 0
        j.get_steer_throttle(vb, [], DT)
        if j.current_personality in ('Survivor', 'Matador'):
            assert abs(va.turn_rate - TURN_RATE) < 1e-9, j.current_personality


def test_headless_match_runs():
    import main
    random.seed(1)
    from arena import generate_obstacles
    obs = generate_obstacles(10)
    t0 = time.time()
    r = main.run_match(Berserker, Survivor, None, obs, headless=True)
    assert set(r) == {'points_a', 'points_b', 'deaths_a', 'deaths_b', 'winner'}
    assert time.time() - t0 < 30, "headless must not be real-time paced"


if __name__ == '__main__':
    tests = [(n, f) for n, f in sorted(globals().items())
             if n.startswith('test_') and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS  {name}")
        except Exception as e:
            failed += 1
            print(f"FAIL  {name}: {type(e).__name__}: {e}")
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
