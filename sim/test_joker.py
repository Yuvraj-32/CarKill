"""Quick Joker personality-switching test."""
import sys, os
sys.path.insert(0, '.')
os.environ['SDL_VIDEODRIVER'] = 'dummy'
import pygame; pygame.init()
from utils import DT, AGENT_COLOURS, OBSTACLE_COUNT, MATCH_DURATION, ARENA_WIDTH, ARENA_HEIGHT
from arena import generate_obstacles
from vehicle import Vehicle
from game_manager import GameManager
from agents.joker import Joker
from agents.berserker import Berserker

obs = generate_obstacles(OBSTACLE_COUNT)
va = Vehicle('Joker',     AGENT_COLOURS['Joker'],     (ARENA_WIDTH*0.12, ARENA_HEIGHT*0.5))
vb = Vehicle('Berserker', AGENT_COLOURS['Berserker'], (ARENA_WIDTH*0.88, ARENA_HEIGHT*0.5))
va.heading = 0; vb.heading = 180

ja = Joker(va)
jb = Berserker(vb)
gm = GameManager(va, vb, obs)

steps = int(MATCH_DURATION / DT)
personalities_used = set()

for _ in range(steps):
    if gm.is_over():
        break
    ja.get_steer_throttle(vb, obs, DT)
    jb.get_steer_throttle(va, obs, DT)
    gm.step(DT)
    personalities_used.add(ja.current_personality)

r = gm.get_results()
print("=== Joker vs Berserker ===")
print(f"Joker used personalities: {personalities_used}")
print(f"Joker:     {r['points_a']} pts, {r['deaths_a']} deaths")
print(f"Berserker: {r['points_b']} pts, {r['deaths_b']} deaths")
print(f"Winner:    {r['winner']}")
assert len(personalities_used) >= 2, "Joker should switch personalities!"
print("\nJOKER TEST PASSED")
