"""
generate_heatmap.py  –  Builds a win/loss heatmap from match_results.csv.

Reads the round-robin tournament results (produced by main.py) and renders
a 6x6 "Agent A vs Agent B" grid, colored by points margin (A - B), annotated
with the raw score. Run after a tournament:

    python generate_heatmap.py
"""

import sys
import pandas as pd
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np

AGENT_ORDER = ['Berserker', 'Survivor', 'Matador', 'Vulture', 'Random', 'Joker']


def build_matrix(df: pd.DataFrame):
    n = len(AGENT_ORDER)
    margin = np.full((n, n), np.nan)
    label  = np.full((n, n), '', dtype=object)

    for _, row in df.iterrows():
        a_name, b_name = row['Matchup ID'].split(' vs ')
        if a_name not in AGENT_ORDER or b_name not in AGENT_ORDER:
            continue
        i, j = AGENT_ORDER.index(a_name), AGENT_ORDER.index(b_name)
        margin[i, j] = row['Agent A Total Points'] - row['Agent B Total Points']
        label[i, j]  = f"{row['Agent A Total Points']}-{row['Agent B Total Points']}"

    return margin, label


def plot_heatmap(margin: np.ndarray, label: np.ndarray, output_path: str) -> None:
    n = len(AGENT_ORDER)
    fig, ax = plt.subplots(figsize=(9, 8))

    vmax = np.nanmax(np.abs(margin)) if not np.all(np.isnan(margin)) else 1
    im = ax.imshow(margin, cmap='RdBu_r', vmin=-vmax, vmax=vmax)

    ax.set_xticks(range(n))
    ax.set_yticks(range(n))
    ax.set_xticklabels(AGENT_ORDER, rotation=30, ha='right')
    ax.set_yticklabels(AGENT_ORDER)
    ax.set_xlabel('Agent B (opponent)')
    ax.set_ylabel('Agent A (row)')
    ax.set_title('Wreckoning Tournament — Points Margin Heatmap\n'
                  '(row score − column score; red = row wins, blue = column wins)')

    for i in range(n):
        for j in range(n):
            if i == j:
                ax.add_patch(plt.Rectangle((j - 0.5, i - 0.5), 1, 1,
                                            facecolor='#333333'))
                continue
            if label[i, j]:
                m = margin[i, j]
                text_color = 'white' if abs(m) > vmax * 0.5 else 'black'
                ax.text(j, i, label[i, j], ha='center', va='center',
                        fontsize=10, color=text_color)

    cbar = fig.colorbar(im, ax=ax, shrink=0.85)
    cbar.set_label('Points margin (Agent A − Agent B)')

    fig.tight_layout()
    fig.savefig(output_path, dpi=150)
    print(f'[Heatmap] Saved → {output_path}')


def main():
    csv_path    = sys.argv[1] if len(sys.argv) > 1 else 'match_results.csv'
    output_path = sys.argv[2] if len(sys.argv) > 2 else 'heatmap.png'

    df = pd.read_csv(csv_path)
    margin, label = build_matrix(df)
    plot_heatmap(margin, label, output_path)


if __name__ == '__main__':
    main()
