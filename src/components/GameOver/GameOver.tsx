import type { Player } from '../../types/Player';
import { useGame } from '../../state/GameContext';
import { CharacterTile } from '../CharacterTile/CharacterTile';
import { NigelLogo } from '../NigelLogo/NigelLogo';

interface GameOverProps {
  winners: { player: Player; finalScore: number }[];
  onNewGame: () => void;
  onMainMenu: () => void;
  onReview: () => void;
}

export function GameOver({ winners, onNewGame, onMainMenu, onReview }: GameOverProps) {
  const { state } = useGame();
  const analysisEnabled = state.game.analysisEnabled !== false;

  return (
    <div className="modal-overlay">
      <div className="modal game-over">
        <div className="game-over-logo">
          <NigelLogo size="md" />
        </div>
        <h2>Game Over</h2>

        <div className="podium">
          {winners.map((w, idx) => (
            <div key={w.player.id} className={`podium-entry ${idx === 0 ? 'winner' : ''}`}>
              <span className="podium-rank">
                {idx === 0 ? '🥇' : idx === 1 ? '🥈' : '🥉'}
              </span>
              <span className="podium-player">
                <CharacterTile player={w.player} mini />
                <span className="podium-name">{w.player.name}</span>
              </span>
              <span className="podium-score">{w.finalScore} pts</span>
            </div>
          ))}
        </div>

        <div className="gameover-actions">
          {analysisEnabled && (
            <button className="btn btn-primary" onClick={onReview}>Review Game</button>
          )}
          <button className={`btn ${analysisEnabled ? 'btn-secondary' : 'btn-primary'}`} onClick={onNewGame}>Play Again</button>
          <button className="btn btn-secondary" onClick={onMainMenu}>Main Menu</button>
        </div>
      </div>
    </div>
  );
}
