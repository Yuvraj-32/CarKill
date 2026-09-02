"""
vulture.py  –  Personality: The Vulture

Orbits opponent while healthy/fast. Attacks when the opponent is weak,
immobilized, or fleeing. Uses vision/memory from base_agent pipeline.

Two opportunistic reads on the opponent's own velocity, relative to us:
  - Opponent moving AWAY (running) → it's not a threat right now and it's
    an easy chase-down, so attack.
  - Opponent moving IN FAST (charging) → it *is* a threat. Whether we hold
    and clash or bail out now depends on our own health, not theirs — a
    healthy Vulture can afford the trade, a wounded one can't.
"""

from agents.base_agent import BaseAgent
from utils import (steer_toward,
                   VULTURE_ORBIT_DIST, VULTURE_HP_THRESHOLD,
                   VULTURE_SPEED_THRESHOLD, VULTURE_CHARGE_SPEED,
                   VULTURE_SELF_SURVIVE_HP)


class Vulture(BaseAgent):
    NAME = 'Vulture'

    def compute(self, target_pos, opponent, dt: float,
                is_visible: bool) -> tuple[float, float]:
        v = self.vehicle

        # Decide attack vs orbit using live opponent data (only when visible)
        if opponent is not None and is_visible:
            to_opp = target_pos - v.pos
            dist   = to_opp.length()

            # + closing_speed = opponent moving toward us, − = moving away
            closing_speed = (opponent.vel.dot(-to_opp / dist)
                              if dist > 0.01 else 0.0)

            opponent_weak      = opponent.health < VULTURE_HP_THRESHOLD
            opponent_immobile  = opponent.vel.length() < VULTURE_SPEED_THRESHOLD
            opponent_fleeing   = closing_speed < -VULTURE_SPEED_THRESHOLD
            opponent_charging  = closing_speed > VULTURE_CHARGE_SPEED

            if opponent_weak or opponent_immobile or opponent_fleeing:
                attack_mode = True
            elif opponent_charging:
                # Opponent is coming for a clash — only stand and fight if
                # we're healthy enough to survive the trade.
                attack_mode = v.health >= VULTURE_SELF_SURVIVE_HP
            else:
                attack_mode = False
        elif opponent is not None and not is_visible:
            # In memory mode — can't reliably read HP/speed, default to orbit
            attack_mode = False
        else:
            attack_mode = True

        if attack_mode:
            # Berserker mode — full charge
            return steer_toward(v, target_pos), 1.0
        else:
            # Orbit at safe distance Z
            dist = (target_pos - v.pos).length()
            if dist < VULTURE_ORBIT_DIST:
                away_vec = v.pos - target_pos
                if away_vec.length_squared() > 0.01:
                    flee_pt = v.pos + away_vec.normalize() * 200
                else:
                    flee_pt = v.pos + v.forward * 200
                return steer_toward(v, flee_pt), 1.0
            else:
                return steer_toward(v, target_pos), 0.28
