/** Consistent accent colours for seats 0–3 across the score pane, win graph and board highlights. */
export const PLAYER_COLORS = ['#875EF7', '#FF9500', '#34C759', '#FF2D55'];

export function playerColor(index: number): string {
  return PLAYER_COLORS[((index % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length];
}
