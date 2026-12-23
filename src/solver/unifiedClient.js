import { replaySolverPath } from "./pathReplay.js";

export const v4BudgetMs = level => [3000,5000,8000,13000,20000][level-1] ?? 3000;

export function makeUnifiedRequest(board, config, { priority, diagonal, skyfall, useRow0,
  specials, initTargetCombo, ruleProfile }) {
  const ceiling = config.hardStepLimitEnabled ? config.hardStepLimit : config.maxSteps;
  const maxSteps = Math.max(1, Math.min(250, Math.floor(ceiling)));
  const options = {
    maxSteps, diagonal, diagonalPercent:diagonal ? config.diagonalPercent ?? 100 : 0,
    skyfall, useRow0, initTargetCombo, ruleProfile, priority,
    level:config.performanceLevel ?? 1, beamWidth:config.beamWidth ?? 440,
    specials: specials.map(s => s.type === "clearCount" ? {...s, clearCount:Number(s.clearCount)} : s),
  };
  return { board, options, priority, maxNodes:config.maxNodes, seed:config.searchSeed || 20261217,
    prove:!!config.proveShortest };
}

// Replay before passing any path or statistics to the renderer.
export function renderCandidates(request, result, evaluateBoard) {
  const {board, options} = request;
  return result.candidates.map(candidate => {
    const final = replaySolverPath(board, candidate.path, options);
    if (!final || candidate.steps !== candidate.path.length - 1 || candidate.steps < 1)
      throw new Error("Invalid route");
    const stats = evaluateBoard(final, options.skyfall, null, options.ruleProfile);
    if (stats.initialCombos !== candidate.initialCombos || stats.combos !== candidate.combos)
      throw new Error("Route replay mismatch");
    // Keep the exact target in search/proof success, independent of card color.
    const conditionsMet = candidate.legal && candidate.requirements.every(Boolean)
      && !candidate.shields.includes(false);
    return {...candidate, ...stats, unified:true, conditionsMet, outcome:result.outcome};
  });
}

export function runUnifiedWorker(request, signal, onProgress) {
  return new Promise((resolve,reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./unifiedWorker.js", import.meta.url), {type:"module"});
    const finish = (callback, value) => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
      callback(value);
    };
    const abort = () => finish(reject, signal.reason);
    signal.addEventListener("abort",abort,{once:true});
    worker.onmessage = ({data}) => {
      if (data.type === "progress") onProgress(data.progress);
      else if (data.type === "done") finish(resolve,data.result);
      else finish(reject,new Error(data.message));
    };
    worker.onerror = event => finish(reject,new Error(event.message));
    worker.onmessageerror = () => finish(reject,new Error("Unreadable solver response"));
    try {
      worker.postMessage(request);
    } catch (error) {
      finish(reject,error);
    }
  });
}
