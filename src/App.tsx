import { useEffect, useState } from 'react';
import { GameProvider, useGame } from './state/GameContext';
import { SettingsProvider } from './state/SettingsContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MainMenu } from './components/Menu/MainMenu';
import { GameBoard } from './components/GameBoard/GameBoard';
import { GameOver } from './components/GameOver/GameOver';
import { GameReview } from './components/GameReview/GameReview';
import { GameSimulator } from './components/GameSimulator/GameSimulator';
import { PlayerProgress } from './components/Progress/PlayerProgress';
import { NigelLogo } from './components/NigelLogo/NigelLogo';
import { solverManager } from './solver/SolverManager';
import { wordValidator } from './engine/WordValidator';
import { fetchWordListText, parseWordListUpper } from './solver/wordList';
import './styles/theme.css';
import './styles/board.css';
import './styles/tiles.css';
import './styles/animations.css';

function AppContent() {
  const { state, dispatch, startNewGame } = useGame();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showSimulator, setShowSimulator] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const [showReview, setShowReview] = useState(false);

  useEffect(() => {
    if (state.game.phase !== 'gameOver') setShowReview(false);
  }, [state.game.phase, state.game.gameId]);

  useEffect(() => {
    async function init() {
      try {
        // Fetch the word list once and share it with the validator and solver worker.
        const text = await fetchWordListText(`${import.meta.env.BASE_URL}twl06.txt`);
        wordValidator.loadWords(parseWordListUpper(text));
        await solverManager.load(text);
        setLoading(false);
      } catch (e) {
        setLoadError(String(e));
        setLoading(false);
      }
    }
    init();
  }, []);

  if (loading) {
    return (
      <div className="loading-screen">
        <NigelLogo size="lg" />
        <div className="loading-spinner" />
        <p>Loading game engine...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="loading-screen error">
        <p>Failed to load: {loadError}</p>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>Retry</button>
      </div>
    );
  }

  const phase = state.game.phase;

  if (showSimulator) {
    return (
      <div className="app">
        <GameSimulator onBack={() => setShowSimulator(false)} />
      </div>
    );
  }

  if (showProgress) {
    return (
      <div className="app">
        <PlayerProgress onClose={() => setShowProgress(false)} />
      </div>
    );
  }

  return (
    <div className="app">
      {phase === 'setup' && <MainMenu onSimulatorLaunch={() => setShowSimulator(true)} onProgressLaunch={() => setShowProgress(true)} />}
      {phase === 'playing' && <GameBoard onSimulatorLaunch={() => setShowSimulator(true)} />}
      {phase === 'gameOver' && (
        showReview ? (
          <GameReview onClose={() => setShowReview(false)} />
        ) : (
          <GameOver
            winners={state.ui.winners}
            onNewGame={() => { setShowReview(false); dispatch({ type: 'CLEAR_GAME' }); }}
            onMainMenu={() => { setShowReview(false); dispatch({ type: 'CLEAR_GAME' }); }}
            onReview={() => setShowReview(true)}
          />
        )
      )}
    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <GameProvider>
        <ErrorBoundary>
          <AppContent />
        </ErrorBoundary>
      </GameProvider>
    </SettingsProvider>
  );
}
