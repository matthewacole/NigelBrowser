import type { RecordedMove, GameState } from '../../types/GameState';
import { MoveLogEntries } from './MoveLogEntries';

interface MoveLogProps {
  moveHistory: RecordedMove[];
  players: GameState['players'];
}

export function MoveLog({ moveHistory, players }: MoveLogProps) {
  if (moveHistory.length === 0) {
    return (
      <div className="move-log">
        <h3>Move Log</h3>
        <p className="empty-log">No moves yet</p>
      </div>
    );
  }

  return (
    <div className="move-log">
      <h3>Move Log</h3>
      <div className="move-list">
        <MoveLogEntries moveHistory={moveHistory} players={players} variant="desktop" />
      </div>
    </div>
  );
}
