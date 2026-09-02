"""
data_logger.py  –  Accumulates per-match statistics and exports to CSV via pandas.
"""

from __future__ import annotations
import pandas as pd
from utils import MATCH_DURATION

_rows: list[dict] = []


def record_match(matchup_id: str,
                 points_a: int, points_b: int,
                 deaths_a: int, deaths_b: int,
                 winner: str) -> None:
    """Append one match row to the in-memory log."""
    _rows.append({
        'Matchup ID':            matchup_id,
        'Session Time':          int(MATCH_DURATION),
        'Agent A Total Points':  points_a,
        'Agent B Total Points':  points_b,
        'Agent A Total Deaths':  deaths_a,
        'Agent B Total Deaths':  deaths_b,
        'Winner':                winner,
    })


def save(output_path: str = 'match_results.csv') -> pd.DataFrame:
    """
    Write all recorded matches to *output_path* as a CSV.
    Returns the DataFrame for display / further analysis.
    """
    df = pd.DataFrame(_rows, columns=[
        'Matchup ID', 'Session Time',
        'Agent A Total Points', 'Agent B Total Points',
        'Agent A Total Deaths', 'Agent B Total Deaths',
        'Winner',
    ])
    df.to_csv(output_path, index=False)
    print(f"\n[DataLogger] {len(_rows)} match(es) saved → {output_path}")
    return df


def reset() -> None:
    """Clear the log (used between separate tournament runs)."""
    _rows.clear()
