import { useState, useRef, useCallback, useEffect } from 'react';
import { BoardGrid } from '../Board/BoardGrid';
import { GameSimulationRunner, SPEED_MS, type Speed } from '../../ai/GameSimulationRunner';
import type { GameReport, BatchResult, TurnRecord } from '../../ai/GameReporter';
import type { Player, BotId } from '../../types/Player';
import {
  BOT_PERSONAS,
  BOT_BY_ID,
  assignBotDisplayNames,
  createBotPlayer,
  playerSkillLabel,
} from '../../types/Player';
import { CharacterTile } from '../CharacterTile/CharacterTile';
import { NigelLogo } from '../NigelLogo/NigelLogo';
import { getLastMoveInfo } from '../../utils/lastMove';

interface GameSimulatorProps {
  onBack: () => void;
}

type SimPhase = 'config' | 'running' | 'paused' | 'complete' | 'batch';

export function GameSimulator({ onBack }: GameSimulatorProps) {
  const [phase, setPhase] = useState<SimPhase>('config');
  const [speed, setSpeed] = useState<Speed>('normal');
  const [botIds, setBotIds] = useState<BotId[]>(['hasty-hazel', 'better-beatrice']);
  const botDisplayNames = assignBotDisplayNames(botIds);
  const [batchCount, setBatchCount] = useState(10);
  const [seedInput, setSeedInput] = useState('');
  const [lastSeed, setLastSeed] = useState<number | null>(null);
  const [report, setReport] = useState<GameReport | null>(null);
  const [batchResult, setBatchResult] = useState<BatchResult | null>(null);
  const [turnRecords, setTurnRecords] = useState<TurnRecord[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [batchProgress, setBatchProgress] = useState(0);
  const [showReport, setShowReport] = useState(false);
  const runnerRef = useRef<GameSimulationRunner | null>(null);
  const runIdRef = useRef(0);
  const [, forceRender] = useState(0);

  useEffect(() => {
    return () => {
      runnerRef.current?.abort();
    };
  }, []);

  const buildPlayers = useCallback((): Player[] => {
    const names = assignBotDisplayNames(botIds);
    return botIds.map((botId, i) => createBotPlayer(botId, names[i]));
  }, [botIds]);

  const parseSeed = useCallback((): number => {
    const trimmed = seedInput.trim();
    if (!trimmed) return Math.floor(Math.random() * 0xffffffff) >>> 0;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return Math.abs(Math.floor(parsed)) >>> 0;
    // Allow arbitrary text seeds by hashing.
    let hash = 2166136261;
    for (let i = 0; i < trimmed.length; i++) {
      hash ^= trimmed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }, [seedInput]);

  const handleStart = useCallback(async () => {
    const runId = ++runIdRef.current;
    const players = buildPlayers();
    const seed = parseSeed();
    setLastSeed(seed);
    const runner = new GameSimulationRunner({
      onStateChange: () => {
        if (runIdRef.current !== runId) return;
        forceRender(n => n + 1);
      },
      onTurn: (turn) => {
        if (runIdRef.current !== runId) return;
        setTurnRecords(prev => [...prev, turn]);
      },
      onError: (err) => {
        if (runIdRef.current !== runId) return;
        setErrors(prev => [...prev, err]);
        console.error('[Sim] Error:', err);
      },
      onComplete: (r) => {
        if (runIdRef.current !== runId) return;
        setReport(r);
        setShowReport(true);
        setPhase('complete');
      },
    });
    runnerRef.current = runner;

    setPhase('running');
    setTurnRecords([]);
    setErrors([]);
    setReport(null);
    setProgress(0);

    setTimeout(() => {
      runner.runGame(players, speed, seed);
    }, 50);
  }, [buildPlayers, speed, parseSeed]);

  const handleBatchStart = useCallback(async () => {
    const runId = ++runIdRef.current;
    const players = buildPlayers();
    const seed = parseSeed();
    setLastSeed(seed);
    const runner = new GameSimulationRunner({
      onError: (err) => {
        if (runIdRef.current !== runId) return;
        setErrors(prev => [...prev, err]);
        console.error('[Sim] Batch Error:', err);
      },
      onProgress: (completed, total) => {
        if (runIdRef.current !== runId) return;
        setBatchProgress(total > 0 ? completed / total : 0);
      },
    });
    runnerRef.current = runner;

    setPhase('batch');
    setBatchResult(null);
    setErrors([]);
    setBatchProgress(0);

    setTimeout(async () => {
      const result = await runner.runBatch(players, batchCount, 'instant', seed);
      if (runIdRef.current !== runId) return;
      setBatchResult(result);
      setBatchProgress(1);
      setPhase('complete');
    }, 50);
  }, [buildPlayers, batchCount, parseSeed]);

  const handlePause = useCallback(() => {
    runnerRef.current?.pause();
    setPhase('paused');
  }, []);

  const handleResume = useCallback(() => {
    runnerRef.current?.resume();
    setPhase('running');
  }, []);

  const handleAbort = useCallback(() => {
    runIdRef.current++;
    runnerRef.current?.abort();
    setPhase('config');
    setTurnRecords([]);
  }, []);

  const handleStep = useCallback(async () => {
    const runner = runnerRef.current;
    if (!runner) return;
    runner.pause();
    setPhase('paused');
    await runner.runSingleTurn();
    setTurnRecords([...runner.currentTurnRecords]);
    forceRender(n => n + 1);
  }, []);

  const setBotAt = useCallback((index: number, botId: BotId) => {
    setBotIds(prev => prev.map((id, i) => (i === index ? botId : id)));
  }, []);

  const addPlayer = useCallback(() => {
    setBotIds(prev => [...prev, 'steady-steve']);
  }, []);

  const removePlayer = useCallback((index: number) => {
    setBotIds(prev => prev.filter((_, i) => i !== index));
  }, []);

  const currentState = runnerRef.current?.currentState;
  const game = currentState?.game;
  const lastMoveInfo = game ? getLastMoveInfo(game) : null;
  const isRunning = phase === 'running' || phase === 'paused';

  if (phase === 'config') {
    return (
      <div className="simulator">
        <div className="sim-header">
          <button className="btn btn-ghost" onClick={onBack}>← Back</button>
          <NigelLogo size="sm" className="sim-header-logo" />
          <h2>AI vs AI Simulator</h2>
        </div>

        <div className="sim-config">
          <div className="sim-config-section">
            <h3>Players</h3>
            {botIds.map((botId, i) => {
              const bot = BOT_BY_ID[botId];
              return (
                <div key={i} className="sim-player-row">
                  <CharacterTile player={{ type: 'computer', name: bot.name, botId }} mini />
                  <span className="sim-player-locked-name" title="Bot names are fixed">
                    🔒 {botDisplayNames[i]}
                  </span>
                  <select
                    className="select sim-bot-select"
                    aria-label={`Choose bot for player ${i + 1}`}
                    value={botId}
                    onChange={e => setBotAt(i, e.target.value as BotId)}
                  >
                    {BOT_PERSONAS.map(option => (
                      <option key={option.id} value={option.id}>
                        {option.emoji} {option.name} — {option.skill} · {option.rating}
                      </option>
                    ))}
                  </select>
                  {botIds.length > 2 && (
                    <button className="btn btn-danger sim-remove-btn" onClick={() => removePlayer(i)}>✕</button>
                  )}
                </div>
              );
            })}
            {botIds.length < 4 && (
              <button className="btn btn-ghost" onClick={addPlayer}>+ Add Player</button>
            )}
          </div>

          <div className="sim-config-section">
            <h3>Speed</h3>
            <div className="sim-speed-options">
              {(['instant', 'fast', 'normal', 'slow'] as Speed[]).map(s => (
                <button
                  key={s}
                  className={`btn ${speed === s ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setSpeed(s)}
                >
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="sim-config-section">
            <h3>Batch Size</h3>
            <div className="sim-batch-row">
              <input
                className="input"
                type="number"
                min={1}
                max={1000}
                value={batchCount}
                onChange={e => setBatchCount(Math.max(1, parseInt(e.target.value) || 1))}
              />
              <span className="sim-batch-label">games</span>
            </div>
          </div>

          <div className="sim-config-section">
            <h3>Seed (optional)</h3>
            <div className="sim-batch-row">
              <input
                className="input"
                type="text"
                inputMode="numeric"
                value={seedInput}
                onChange={e => setSeedInput(e.target.value)}
                placeholder="Random"
              />
              <span className="sim-batch-label">reproducible</span>
            </div>
          </div>

          <div className="sim-config-actions">
            <button className="btn btn-primary" onClick={handleStart}>Run Single Game</button>
            <button className="btn btn-secondary" onClick={handleBatchStart}>
              Run {batchCount} Games
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="simulator">
      <div className="sim-header">
        <button className="btn btn-ghost" onClick={handleAbort}>← Back</button>
        <NigelLogo size="sm" className="sim-header-logo" />
        <h2>AI vs AI Simulator</h2>
        <span className="sim-turn-counter">Turn {turnRecords.length}</span>
      </div>

      {game && (
        <div className="sim-body">
          <div className="sim-board-area">
            <BoardGrid
              board={game.board}
              onCommitMove={() => {}}
              rackTiles={[]}
              onRecallTiles={() => {}}
              readOnly
              lastMove={lastMoveInfo}
            />
          </div>

          <div className="sim-sidebar">
            <div className="sim-scores">
              <h3>Scores</h3>
              {game.players.map((p, i) => (
                <div key={i} className={`sim-score-row ${i === game.currentPlayerIndex ? 'active' : ''}`}>
                  <CharacterTile player={p} mini />
                  <span className="sim-player-name">{p.name}</span>
                  <span className="sim-diff-badge">{playerSkillLabel(p)}</span>
                  <span className="sim-score-value">{p.score}</span>
                </div>
              ))}
            </div>

            <div className="sim-movelog">
              <h3>Move Log</h3>
              <div className="sim-movelog-list">
                {turnRecords.length === 0 && <p className="sim-movelog-empty">Waiting for moves...</p>}
                {turnRecords.map((t, i) => (
                  <div key={i} className={`sim-move-row ${t.action}`}>
                    <span className="sim-move-turn">#{t.turnNumber}</span>
                    <span className="sim-move-player">{game.players[t.playerIndex]?.name}</span>
                    {t.action === 'play' && (
                      <>
                        <span className="sim-move-badge play">{t.word}</span>
                        <span className="sim-move-score">+{t.score}</span>
                        {t.isBingo && <span className="sim-move-bingo">BINGO!</span>}
                      </>
                    )}
                    {t.action === 'pass' && <span className="sim-move-badge pass">Pass</span>}
                    {t.action === 'exchange' && <span className="sim-move-badge exchange">Exchange</span>}
                  </div>
                ))}
              </div>
            </div>

            {errors.length > 0 && (
              <div className="sim-errors">
                <h3>Errors ({errors.length})</h3>
                <div className="sim-errors-list">
                  {errors.map((err, i) => (
                    <div key={i} className="sim-error-row">{err}</div>
                  ))}
                </div>
              </div>
            )}

            {report && showReport && phase === 'complete' && (
              <div className="sim-report">
                <h3>Game Over</h3>
                {report.players.slice().sort((a, b) => b.score - a.score).map((p, i) => (
                  <div key={i} className={`sim-report-row ${i === 0 ? 'winner' : ''}`}>
                    <span className="sim-report-rank">{i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'}</span>
                    <span className="sim-report-name">{p.name}</span>
                    <span className="sim-report-score">{p.score}</span>
                  </div>
                ))}
                <div className="sim-report-stats">
                  <p>Total Turns: {report.totalTurns}</p>
                  <p>Total Bingos: {report.totalBingos}</p>
                  <p>Best Word: {report.highestScoringWord.word} ({report.highestScoringWord.score}pts)</p>
                  <p>Longest Word: {report.longestWord}</p>
                </div>
                <button className="btn btn-secondary" onClick={() => setShowReport(false)}>Close</button>
              </div>
            )}

            {phase === 'batch' && (
              <div className="sim-report">
                <h3>Batch Running…</h3>
                <div className="sim-report-stats">
                  <p>{Math.round(batchProgress * batchCount)} / {batchCount} games</p>
                  <div className="batch-progress-track">
                    <div className="batch-progress-fill" style={{ width: `${Math.round(batchProgress * 100)}%` }} />
                  </div>
                </div>
              </div>
            )}

            {batchResult && phase === 'complete' && (
              <div className="sim-report">
                <h3>Batch Results ({batchResult.totalGames} games)</h3>
                <div className="sim-report-stats">
                  {lastSeed !== null && <p>Base seed: {lastSeed}</p>}
                  <p>Completed: {batchResult.completedGames} / {batchResult.totalGames}</p>
                  <p>Avg Turns: {batchResult.avgTurnsPerGame}</p>
                  <p>Avg Bingos/Game: {batchResult.avgBingosPerGame}</p>
                  <p>Avg Score/Game: {batchResult.avgScorePerGame}</p>
                  <p>Illegal Moves: {batchResult.totalIllegalMoves}</p>
                  <p>Fallback Passes: {batchResult.totalFallbackPasses}</p>
                  <h4>Win Counts</h4>
                  {Object.entries(batchResult.winCounts).sort((a, b) => b[1] - a[1]).map(([name, wins]) => (
                    <p key={name}>{name}: {wins} wins ({Math.round(wins / batchResult.totalGames * 100)}%)</p>
                  ))}
                  <h4>Avg Scores</h4>
                  {Object.entries(batchResult.avgScores).sort((a, b) => b[1] - a[1]).map(([name, avg]) => (
                    <p key={name}>{name}: {avg} avg</p>
                  ))}
                </div>
                <button className="btn btn-secondary" onClick={() => { setPhase('config'); setBatchResult(null); }}>Back</button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="sim-controls">
        <div className="sim-controls-left">
          <button className="btn btn-secondary" onClick={handleStep} disabled={phase !== 'running' && phase !== 'paused'}>
            ⏭ Step
          </button>
          {phase === 'running' ? (
            <button className="btn btn-secondary" onClick={handlePause}>⏸ Pause</button>
          ) : phase === 'paused' ? (
            <button className="btn btn-primary" onClick={handleResume}>▶ Resume</button>
          ) : null}
        </div>

        <div className="sim-controls-right">
          <span className="sim-speed-label">Speed:</span>
          {(['instant', 'fast', 'normal', 'slow'] as Speed[]).map(s => (
            <button
              key={s}
              className={`btn btn-sm ${speed === s ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => { setSpeed(s); runnerRef.current?.setSpeed(s); }}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
