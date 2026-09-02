import sys, os
sys.path.insert(0, '.')
os.environ['SDL_VIDEODRIVER'] = 'dummy'
import pygame; pygame.init()
from utils import DT, AGENT_COLOURS, OBSTACLE_COUNT, MATCH_DURATION, ARENA_WIDTH, ARENA_HEIGHT
from arena import generate_obstacles
from vehicle import Vehicle
from game_manager import GameManager
from agents.berserker import Berserker
from agents.survivor import Survivor

steps = int(MATCH_DURATION / DT)

# Test 1: Berserker vs Survivor
obstacles = generate_obstacles(OBSTACLE_COUNT)
va = Vehicle('Berserker', AGENT_COLOURS['Berserker'],
             (ARENA_WIDTH * 0.12, ARENA_HEIGHT * 0.5))
vb = Vehicle('Survivor',  AGENT_COLOURS['Survivor'],
             (ARENA_WIDTH * 0.88, ARENA_HEIGHT * 0.5))
va.heading = 0; vb.heading = 180
ag_a = Berserker(va); ag_b = Survivor(vb)
gm = GameManager(va, vb, obstacles)
for _ in range(steps):
    if gm.is_over(): break
    ag_a.get_steer_throttle(vb, obstacles, DT)
    ag_b.get_steer_throttle(va, obstacles, DT)
    gm.step(DT)
r = gm.get_results()
print("=== Berserker vs Survivor ===")
print("Berserker:", r['points_a'], "pts,", r['deaths_a'], "deaths")
print("Survivor: ", r['points_b'], "pts,", r['deaths_b'], "deaths")
print("Winner:   ", r['winner'])
print()

# Test 2: Survivor vs Berserker (reversed roles)
obstacles2 = generate_obstacles(OBSTACLE_COUNT)
va2 = Vehicle('Survivor',  AGENT_COLOURS['Survivor'],
              (ARENA_WIDTH * 0.12, ARENA_HEIGHT * 0.5))
vb2 = Vehicle('Berserker', AGENT_COLOURS['Berserker'],
              (ARENA_WIDTH * 0.88, ARENA_HEIGHT * 0.5))
va2.heading = 0; vb2.heading = 180
ag_a2 = Survivor(va2); ag_b2 = Berserker(vb2)
gm2 = GameManager(va2, vb2, obstacles2)
for _ in range(steps):
    if gm2.is_over(): break
    ag_a2.get_steer_throttle(vb2, obstacles2, DT)
    ag_b2.get_steer_throttle(va2, obstacles2, DT)
    gm2.step(DT)
r2 = gm2.get_results()
print("=== Survivor vs Berserker ===")
print("Survivor: ", r2['points_a'], "pts,", r2['deaths_a'], "deaths")
print("Berserker:", r2['points_b'], "pts,", r2['deaths_b'], "deaths")
print("Winner:   ", r2['winner'])
print()
print("ALL TESTS PASSED")
