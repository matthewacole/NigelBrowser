import { SolverEngine } from '../solver/solverCore';
import type { SolverWorkerRequest, SolverWorkerResponse } from '../solver/protocol';

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<SolverWorkerRequest>) => void) | null;
  postMessage: (message: SolverWorkerResponse) => void;
};

const engine = new SolverEngine();

workerScope.onmessage = (event: MessageEvent<SolverWorkerRequest>) => {
  const message = event.data;

  if (message.type === 'init') {
    try {
      engine.initFromText(message.text);
      workerScope.postMessage({
        type: 'init',
        requestId: message.requestId,
        ok: true,
        wordCount: engine.wordCount,
      });
    } catch (error) {
      workerScope.postMessage({
        type: 'init',
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (message.type === 'solve') {
    try {
      const candidates = engine.solveRows(message.rows, message.rack);
      workerScope.postMessage({
        type: 'solve',
        requestId: message.requestId,
        ok: true,
        candidates,
      });
    } catch (error) {
      workerScope.postMessage({
        type: 'solve',
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
