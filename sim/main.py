"""
main.py  –  Entry point for the Vehicle Combat Agent Simulation.

Usage:
    python main.py                       # Full 30-match round-robin tournament (rendered)
    python main.py --headless            # Same tournament with no window, as fast as possible
    python main.py --match BER VUL       # Single match (Berserker vs Vulture)
    python main.py --speed 10            # Default speed multiplier (1 | 2 | 10)

Agent codes: BER SUR MAT VUL RND JOK

Keyboard controls during any rendered match:
    [1]   1× speed
    [2]   2× speed
    [0]  10× speed
    [ESC] quit
"""

from __future__ import annotations
import sys
import os
import argparse
import pygame

# Ensure sim/ directory is on the path when run directly
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from utils import (
    ARENA_WIDTH, ARENA_HEIGHT,
    WIN_WIDTH, WIN_HEIGHT, DT,
    AGENT_COLOURS, OBSTACLE_COUNT,
)
from arena    import generate_obstacles
from vehicle  import Vehicle
from game_manager import GameManager
from renderer import Renderer
import data_logger

from agents.berserker    import Berserker
from agents.survivor     import Survivor
from agents.matador      import Matador
from agents.vulture      import Vulture
from agents.random_agent import RandomAgent
from agents.joker        import Joker

# ── Registry ───────────────────────────────────────────────────────────────────

ALL_AGENTS = [Berserker, Survivor, Matador, Vulture, RandomAgent, Joker]

AGENT_REGISTRY = {
    'BER': Berserker,
    'SUR': Survivor,
    'MAT': Matador,
    'VUL': Vulture,
    'RND': RandomAgent,
    'JOK': Joker,
}

# ── Single match ───────────────────────────────────────────────────────────────

def run_match(AgentA_cls, AgentB_cls, screen,
              obstacles: list,
              default_speed: int = 1,
              match_num: int = 0, total_matches: int = 0,
              headless: bool = False) -> dict:
    """
    Run one 2-minute match between AgentA and AgentB.
    Returns a results dict with keys: points_a, points_b, deaths_a, deaths_b, winner.

    headless=True: no window, no renderer, no real-time pacing — the same fixed
    60 Hz physics steps run back-to-back as fast as Python can execute them
    (`screen` may be None). This is separate from the 10x spectator speed,
    which is still rendered and paced.
    """
    # Spawn on opposite sides, facing each other
    va = Vehicle(AgentA_cls.NAME, AGENT_COLOURS[AgentA_cls.NAME],
                 (ARENA_WIDTH * 0.12, ARENA_HEIGHT * 0.50))
    vb = Vehicle(AgentB_cls.NAME, AGENT_COLOURS[AgentB_cls.NAME],
                 (ARENA_WIDTH * 0.88, ARENA_HEIGHT * 0.50))
    va.heading = 0.0    # facing right
    vb.heading = 180.0  # facing left

    agent_a  = AgentA_cls(va)
    agent_b  = AgentB_cls(vb)
    gm       = GameManager(va, vb, obstacles)

    if headless:
        while not gm.is_over():
            agent_a.get_steer_throttle(vb, obstacles, DT)
            agent_b.get_steer_throttle(va, obstacles, DT)
            gm.step(DT)
        return gm.get_results()

    ren      = Renderer(screen, obstacles)
    clock    = pygame.time.Clock()
    speed    = default_speed

    while not gm.is_over():
        # ── Event handling ────────────────────────────────────────────────────
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                _quit()
            if event.type == pygame.KEYDOWN:
                if   event.key == pygame.K_1:      speed = 1
                elif event.key == pygame.K_2:      speed = 2
                elif event.key == pygame.K_0:      speed = 10
                elif event.key == pygame.K_ESCAPE: _quit()

        # ── Physics ticks (speed-multiplied) ─────────────────────────────────
        for _ in range(speed):
            if gm.is_over():
                break
            agent_a.get_steer_throttle(vb, obstacles, DT)
            agent_b.get_steer_throttle(va, obstacles, DT)
            gm.step(DT)

        # ── Render ────────────────────────────────────────────────────────────
        screen.fill((18, 20, 26))
        ren.draw(va, vb, gm, speed, match_num, total_matches)
        pygame.display.flip()
        clock.tick(60)

    results = gm.get_results()
    return results

# ── Full tournament ────────────────────────────────────────────────────────────

def run_tournament(screen, obstacles: list, default_speed: int = 1,
                   headless: bool = False) -> None:
    """
    Run all 30 directed round-robin matches (6 agents × 5 opponents).
    Writes the results to match_results.csv.
    """
    matchups = [(A, B) for A in ALL_AGENTS for B in ALL_AGENTS if A is not B]
    total    = len(matchups)   # 30

    _print_header(total)

    for i, (AgentA, AgentB) in enumerate(matchups, start=1):
        label = f"Match {i:2d}/{total}: {AgentA.NAME:10s} vs {AgentB.NAME}"
        print(label, end='  ', flush=True)

        result = run_match(AgentA, AgentB, screen, obstacles, default_speed,
                           match_num=i, total_matches=total, headless=headless)

        data_logger.record_match(
            matchup_id = f"{AgentA.NAME} vs {AgentB.NAME}",
            points_a   = result['points_a'],
            points_b   = result['points_b'],
            deaths_a   = result['deaths_a'],
            deaths_b   = result['deaths_b'],
            winner     = result['winner'],
        )
        print(f"→ Winner: {result['winner']:10s}  "
              f"({AgentA.NAME}: {result['points_a']} pts, "
              f"{AgentB.NAME}: {result['points_b']} pts)")

    # Save CSV
    df = data_logger.save('match_results.csv')

    # Print summary table
    _print_summary(df)

    # Show on-screen results (skipped when running headless)
    if not headless:
        ren = Renderer(screen, [])
        ren.draw_results_screen(df)


def _print_header(total: int) -> None:
    print()
    print('=' * 58)
    print(f'  VEHICLE COMBAT TOURNAMENT  –  {total} matches')
    print('=' * 58)


def _print_summary(df) -> None:
    print()
    print('─' * 58)
    print('  RESULTS SUMMARY')
    print('─' * 58)
    win_counts: dict[str, int] = {}
    for _, row in df.iterrows():
        w = row['Winner']
        if w != 'Draw':
            win_counts[w] = win_counts.get(w, 0) + 1
    for name, wins in sorted(win_counts.items(), key=lambda x: -x[1]):
        print(f"    {name:<12}  {wins} wins")
    print('─' * 58)
    print()

# ── Helpers ────────────────────────────────────────────────────────────────────

def _quit() -> None:
    pygame.quit()
    sys.exit()

# ── CLI entry point ────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description='Vehicle Combat Agent Simulation')
    parser.add_argument(
        '--speed', type=int, choices=[1, 2, 10], default=1,
        help='Simulation speed multiplier: 1 (real-time), 2 (2×), 10 (10×)')
    parser.add_argument(
        '--match', nargs=2, metavar=('A', 'B'),
        help='Run a single match, e.g. --match BER VUL  '
             '(codes: BER SUR MAT VUL RND JOK)')
    parser.add_argument(
        '--headless', action='store_true',
        help='No window and no real-time pacing: run matches as fast as possible '
             '(--speed is ignored)')
    args = parser.parse_args()

    if args.headless:
        os.environ['SDL_VIDEODRIVER'] = 'dummy'   # must be set before pygame.init()
    pygame.init()
    screen = None
    if not args.headless:
        screen = pygame.display.set_mode((WIN_WIDTH, WIN_HEIGHT))
        pygame.display.set_caption('Wreckoning – Agent Combat Simulation')

    import random
    
    # Save current random state, seed with a constant for fixed environment
    state = random.getstate()
    random.seed(42)  # Fixed seed for obstacles
    obstacles = generate_obstacles(OBSTACLE_COUNT)
    # Restore random state so agents still behave stochastically
    random.setstate(state)

    if args.match:
        key_a, key_b = args.match[0].upper(), args.match[1].upper()
        if key_a not in AGENT_REGISTRY or key_b not in AGENT_REGISTRY:
            print(f'Unknown agent key. Valid codes: {list(AGENT_REGISTRY.keys())}')
            sys.exit(1)
        AgentA = AGENT_REGISTRY[key_a]
        AgentB = AGENT_REGISTRY[key_b]
        print(f'\nRunning single match: {AgentA.NAME} vs {AgentB.NAME}\n')

        result = run_match(AgentA, AgentB, screen, obstacles, args.speed,
                           match_num=1, total_matches=1, headless=args.headless)
        data_logger.record_match(
            matchup_id = f"{AgentA.NAME} vs {AgentB.NAME}",
            points_a   = result['points_a'],
            points_b   = result['points_b'],
            deaths_a   = result['deaths_a'],
            deaths_b   = result['deaths_b'],
            winner     = result['winner'],
        )
        df = data_logger.save('match_results.csv')
        print(df.to_string(index=False))
    else:
        run_tournament(screen, obstacles, args.speed, headless=args.headless)

    pygame.quit()


if __name__ == '__main__':
    main()
