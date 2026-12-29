import { SolverEngine } from '../solver/solverCore';
import { fetchWordListText } from '../solver/wordList';
import { initSimulationDictionary, runSimulatedGame } from '../ai/simulationCore';
import type { SimulationWorkerRequest, SimulationWorkerResponse } from '../ai/simulationProtocol';

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<SimulationWorkerRequest>) => void) | null;
  postMessage: (message: SimulationWorkerResponse) => void;
};

const engine = new SolverEngine();
let ready = false;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

workerScope.onmessage = async (event: MessageEvent<SimulationWorkerRequest>) => {
  const message = event.data;

  if (message.type === 'init') {
    try {
      const text = await fetchWordListText(message.wordListUrl);
      initSimulationDictionary(engine, text);
      ready = true;
      workerScope.postMessage({ type: 'ready' });
    } catch (error) {
      workerScope.postMessage({ type: 'ready-error', error: errorMessage(error) });
    }
    return;
  }

  if (message.type === 'run') {
    if (!ready) {
      workerScope.postMessage({ type: 'job-error', jobId: message.jobId, error: 'Simulation worker is not initialized' });
      return;
    }
    try {
      const result = await runSimulatedGame(message.players, message.seed, engine);
      workerScope.postMessage({ type: 'done', jobId: message.jobId, result });
    } catch (error) {
      workerScope.postMessage({ type: 'job-error', jobId: message.jobId, error: errorMessage(error) });
    }
  }
};
