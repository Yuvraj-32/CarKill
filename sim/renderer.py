"""
renderer.py  –  All pygame drawing: arena, obstacles, vehicles, HUD, debug overlays.

Visual layers (back to front):
  1. Arena background + grid
  2. Obstacles
  3. Vision cones (translucent wedge per vehicle)
  4. Debug lines (green=live, red=memory projection, yellow=hit location)
  5. Vehicles (shadow + body + heading arrow + health bar + label + state badge)
  6. HUD strip (bottom of window)
"""

from __future__ import annotations
import math
import pygame
from utils import (
    ARENA_WIDTH, ARENA_HEIGHT, HUD_HEIGHT, WIN_WIDTH, WIN_HEIGHT,
    VISION_HALF_ANGLE, VISION_CONE_LENGTH,
    AVOIDANCE_RAY_LENGTH, AVOIDANCE_RAY_ANGLE,
    C_BG, C_ARENA, C_GRID, C_WHITE, C_GREY, C_DARK_GREY,
    C_RED, C_GREEN, C_YELLOW, C_CYAN, C_HUD_BG, C_HUD_LINE,
    AGENT_COLOURS,
)


class Renderer:
    """Stateless-ish renderer: receives vehicles + game state and draws everything."""

    def __init__(self, screen: pygame.Surface, obstacles: list):
        self.screen    = screen
        self.obstacles = obstacles

        # Translucent surface for cone rendering (avoids per-frame alloc)
        self._cone_surf = pygame.Surface((ARENA_WIDTH, ARENA_HEIGHT), pygame.SRCALPHA)

        # Fonts
        pygame.font.init()
        preferred = 'Segoe UI'
        self.font_lg = pygame.font.SysFont(preferred, 30, bold=True)
        self.font_md = pygame.font.SysFont(preferred, 20)
        self.font_sm = pygame.font.SysFont(preferred, 14)

        # Cached grid surface (drawn once, re-blitted)
        self._grid_surf = self._build_grid()

    # ── One-time setup ─────────────────────────────────────────────────────────

    def _build_grid(self) -> pygame.Surface:
        surf = pygame.Surface((ARENA_WIDTH, ARENA_HEIGHT))
        surf.fill(C_ARENA)
        for x in range(0, ARENA_WIDTH + 1, 60):
            pygame.draw.line(surf, C_GRID, (x, 0), (x, ARENA_HEIGHT), 1)
        for y in range(0, ARENA_HEIGHT + 1, 60):
            pygame.draw.line(surf, C_GRID, (0, y), (ARENA_WIDTH, y), 1)
        pygame.draw.rect(surf, (65, 68, 85), surf.get_rect(), 3)
        return surf

    # ── Main draw call ─────────────────────────────────────────────────────────

    def draw(self, va, vb, game_manager, speed_mult: int,
             match_num: int = 0, total_matches: int = 0) -> None:
        scr = self.screen

        # Layer 1: arena background + grid
        scr.blit(self._grid_surf, (0, 0))

        # Layer 2: obstacles
        for obs in self.obstacles:
            obs.draw(scr)

        # Layer 3: vision cones (translucent)
        self._cone_surf.fill((0, 0, 0, 0))
        self._draw_cone(va)
        self._draw_cone(vb)
        scr.blit(self._cone_surf, (0, 0))

        # Layer 4: debug lines
        self._draw_debug_lines(va)
        self._draw_debug_lines(vb)

        # Layer 5: vehicles
        self._draw_vehicle(va)
        self._draw_vehicle(vb)

        # Layer 6: HUD strip (below arena)
        self._draw_hud(va, vb, game_manager, speed_mult,
                       match_num, total_matches)

    # ── Vision cone ────────────────────────────────────────────────────────────

    def _draw_cone(self, v) -> None:
        base_col = AGENT_COLOURS[v.name]
        color    = (*base_col, 42)
        steps    = 14
        half     = VISION_HALF_ANGLE
        length   = VISION_CONE_LENGTH

        pts = [(int(v.pos.x), int(v.pos.y))]
        for i in range(steps + 1):
            ang = v.heading - half + (2.0 * half * i / steps)
            rad = math.radians(ang)
            px  = v.pos.x + math.cos(rad) * length
            py  = v.pos.y + math.sin(rad) * length
            pts.append((int(px), int(py)))

        if len(pts) >= 3:
            pygame.draw.polygon(self._cone_surf, color, pts)

    # ── Debug lines ────────────────────────────────────────────────────────────

    def _draw_debug_lines(self, v) -> None:
        if v.target_pos is None:
            return

        # Green = live vision,  Red = memory projection,
        # Yellow = the spot an opponent's hit came from (hit-impact sense)
        if v.in_hit_mode:
            color = C_YELLOW
        elif v.in_memory_mode:
            color = (200, 80, 60)
        else:
            color = (55, 200, 80)
        start = (int(v.pos.x),        int(v.pos.y))
        end   = (int(v.target_pos.x), int(v.target_pos.y))

        pygame.draw.line(self.screen, color, start, end, 1)
        pygame.draw.circle(self.screen, color, end, 4)

        # Avoidance ray stubs (thin grey lines from nose)
        for offset in [0, -AVOIDANCE_RAY_ANGLE, AVOIDANCE_RAY_ANGLE]:
            rad = math.radians(v.heading + offset)
            tip = (int(v.pos.x + math.cos(rad) * AVOIDANCE_RAY_LENGTH),
                   int(v.pos.y + math.sin(rad) * AVOIDANCE_RAY_LENGTH))
            pygame.draw.line(self.screen, (50, 55, 70),
                             (int(v.pos.x), int(v.pos.y)), tip, 1)

    # ── Vehicle rendering ──────────────────────────────────────────────────────

    def _draw_vehicle(self, v) -> None:
        scr   = self.screen
        cx    = int(v.pos.x)
        cy    = int(v.pos.y)
        color = AGENT_COLOURS[v.name]
        r     = v.radius

        # Soft shadow
        pygame.draw.circle(scr, (10, 10, 15), (cx + 3, cy + 4), r)

        # Body fill
        pygame.draw.circle(scr, color, (cx, cy), r)

        # Rim
        rim = tuple(max(0, c - 55) for c in color)
        pygame.draw.circle(scr, rim, (cx, cy), r, 2)

        # Heading arrow
        fwd = v.forward
        tip = (int(cx + fwd.x * (r + 9)), int(cy + fwd.y * (r + 9)))
        pygame.draw.line(scr, C_WHITE, (cx, cy), tip, 3)
        pygame.draw.circle(scr, C_WHITE, tip, 3)

        # Health bar (above vehicle)
        bw   = 42
        bh   = 5
        bx   = cx - bw // 2
        by   = cy - r - 13
        pct  = max(0.0, v.health / 100.0)
        bar_r = int(200 * (1.0 - pct))
        bar_g = int(200 * pct)
        pygame.draw.rect(scr, (55, 12, 12), (bx,              by, bw, bh))
        pygame.draw.rect(scr, (bar_r, bar_g, 25),
                              (bx, by, int(bw * pct), bh))
        pygame.draw.rect(scr, C_DARK_GREY, (bx, by, bw, bh), 1)

        # Name label
        label = self.font_sm.render(v.name, True, color)
        scr.blit(label, (cx - label.get_width() // 2, cy + r + 4))

        # State badge (SEARCH / MEMORY) and custom badge text
        y_offset = cy + r + 18
        if getattr(v, 'badge_text', None):
            custom_badge = self.font_sm.render(v.badge_text, True, color)
            scr.blit(custom_badge, (cx - custom_badge.get_width() // 2, y_offset))
            y_offset += 14

        if v.in_search_mode:
            badge = self.font_sm.render('SEARCH', True, C_YELLOW)
            scr.blit(badge, (cx - badge.get_width() // 2, y_offset))
        elif v.in_hit_mode:
            badge = self.font_sm.render(f'HIT {v.last_hit_side}', True, C_YELLOW)
            scr.blit(badge, (cx - badge.get_width() // 2, y_offset))
        elif v.in_memory_mode:
            badge = self.font_sm.render('MEMORY', True, (210, 120, 50))
            scr.blit(badge, (cx - badge.get_width() // 2, y_offset))

    # ── HUD strip ─────────────────────────────────────────────────────────────

    def _draw_hud(self, va, vb, gm, speed_mult: int,
                  match_num: int, total_matches: int) -> None:
        scr   = self.screen
        hud_y = ARENA_HEIGHT

        # HUD background
        pygame.draw.rect(scr, C_HUD_BG, (0, hud_y, WIN_WIDTH, HUD_HEIGHT))
        pygame.draw.line(scr, C_HUD_LINE, (0, hud_y), (WIN_WIDTH, hud_y), 2)

        # Timer (centre)
        secs_left  = int(gm.time_remaining())
        mins       = secs_left // 60
        secs       = secs_left % 60
        time_str   = f"{mins}:{secs:02d}"
        time_color = C_RED if secs_left < 15 else C_WHITE
        t_surf     = self.font_lg.render(time_str, True, time_color)
        scr.blit(t_surf,
                 (WIN_WIDTH // 2 - t_surf.get_width() // 2, hud_y + 8))

        # Speed indicator
        spd_surf = self.font_sm.render(f"{speed_mult}×", True, C_CYAN)
        scr.blit(spd_surf, (WIN_WIDTH // 2 + t_surf.get_width() // 2 + 8,
                             hud_y + 14))

        # Match counter
        if total_matches > 0:
            mc_str  = f"Match {match_num}/{total_matches}"
            mc_surf = self.font_sm.render(mc_str, True, C_GREY)
            scr.blit(mc_surf,
                     (WIN_WIDTH // 2 - mc_surf.get_width() // 2, hud_y + 48))

        # Controls hint
        hint = self.font_sm.render("[1] 1×  [2] 2×  [0] 10×  [ESC] quit",
                                   True, C_DARK_GREY)
        scr.blit(hint, (WIN_WIDTH - hint.get_width() - 12, hud_y + 50))

        # Agent panels
        self._draw_agent_panel(va, 16, hud_y, 'left')
        self._draw_agent_panel(vb, WIN_WIDTH - 16, hud_y, 'right')

    def _draw_agent_panel(self, v, x: int, y: int, align: str) -> None:
        scr   = self.screen
        color = AGENT_COLOURS[v.name]

        info  = f"{v.name}  ·  {v.points} pts  ·  HP {int(v.health)}"
        surf  = self.font_md.render(info, True, color)

        if align == 'left':
            scr.blit(surf, (x, y + 8))
            bx = x
        else:
            scr.blit(surf, (x - surf.get_width(), y + 8))
            bx = x - 170

        # Health bar
        bw   = 170
        bh   = 6
        pct  = max(0.0, v.health / 100.0)
        bar_r = int(200 * (1.0 - pct))
        bar_g = int(200 * pct)
        pygame.draw.rect(scr, (40, 12, 12), (bx, y + 34, bw, bh))
        pygame.draw.rect(scr, (bar_r, bar_g, 25),
                              (bx, y + 34, int(bw * pct), bh))
        pygame.draw.rect(scr, C_DARK_GREY, (bx, y + 34, bw, bh), 1)

        # Deaths
        d_str  = f"Deaths: {v.deaths}"
        d_surf = self.font_sm.render(d_str, True, C_GREY)
        if align == 'left':
            scr.blit(d_surf, (x, y + 48))
        else:
            scr.blit(d_surf, (x - d_surf.get_width(), y + 48))

    # ── Results / summary screen ───────────────────────────────────────────────

    def draw_results_screen(self, df) -> None:
        """Render a full-window tournament summary until a key is pressed."""
        clock    = pygame.time.Clock()
        end_time = pygame.time.get_ticks() + 15_000

        # Count wins
        win_counts: dict[str, int] = {}
        for _, row in df.iterrows():
            w = row['Winner']
            if w != 'Draw':
                win_counts[w] = win_counts.get(w, 0) + 1

        sorted_agents = sorted(win_counts.items(), key=lambda x: -x[1])

        while pygame.time.get_ticks() < end_time:
            for event in pygame.event.get():
                if event.type == pygame.QUIT:
                    pygame.quit()
                    import sys; sys.exit()
                if event.type == pygame.KEYDOWN:
                    return

            scr = self.screen
            scr.fill(C_BG)

            # Title
            title = self.font_lg.render('TOURNAMENT RESULTS', True, C_WHITE)
            scr.blit(title, (WIN_WIDTH // 2 - title.get_width() // 2, 20))

            # Win leaderboard
            y = 60
            for idx, (name, wins) in enumerate(sorted_agents):
                col  = AGENT_COLOURS.get(name, C_WHITE)
                line = f"  {idx+1}.  {name:<12}  {wins} wins"
                s    = self.font_md.render(line, True, col)
                scr.blit(s, (WIN_WIDTH // 2 - 130, y))
                y += 26

            # Divider
            pygame.draw.line(scr, C_DARK_GREY,
                             (40, y + 4), (WIN_WIDTH - 40, y + 4), 1)
            y += 12

            # Match log header
            header = "Matchup                   A Pts B Pts Deaths Winner"
            hs = self.font_sm.render(header, True, C_GREY)
            scr.blit(hs, (40, y)); y += 16

            for _, row in df.iterrows():
                mid = row['Matchup ID']
                line = (f"{mid:<25} {row['Agent A Total Points']:>4}"
                        f"  {row['Agent B Total Points']:>4}"
                        f"  {row['Agent A Total Deaths']:>2}/{row['Agent B Total Deaths']:<2}"
                        f"  {row['Winner']}")
                col = AGENT_COLOURS.get(row['Winner'], C_GREY)
                s   = self.font_sm.render(line, True, col)
                scr.blit(s, (40, y)); y += 15

                # Prevent overflow past window bottom
                if y > WIN_HEIGHT - 30:
                    more = self.font_sm.render("... (see match_results.csv)",
                                              True, C_DARK_GREY)
                    scr.blit(more, (40, y))
                    break

            # Footer
            footer = self.font_sm.render(
                "Results saved to match_results.csv  –  Press any key",
                True, C_DARK_GREY)
            scr.blit(footer,
                     (WIN_WIDTH // 2 - footer.get_width() // 2, WIN_HEIGHT - 20))

            pygame.display.flip()
            clock.tick(60)
