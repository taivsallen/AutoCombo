import { search } from "../../prototypes/unified/routes/search.mjs";
import { supplement } from "../../prototypes/unified/routes/proof.mjs";
import { compare } from "../../prototypes/unified/solver.mjs";

// The last two rank fields are total combos and negative path length.
export function order(options, a, b) {
  for (let i = 0; i < a.rank.length - 2; i++) {
    if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i];
  }
  const target = options.initTargetCombo;
  if (Number.isInteger(target) && target >= 0) {
    const gap = Math.abs(a.initialCombos - target) - Math.abs(b.initialCombos - target);
    if (gap) return gap;
  }
  if (options.priority === "steps" && a.steps !== b.steps) return a.steps - b.steps;
  return compare(a,b);
}

export const compareBySteps = (a,b,initTargetCombo) =>
  order({priority:"steps",initTargetCombo},a,b);

export function solveUnified(request, progress, hint) {
  const { board, options, maxNodes, seed, prove } = request;
  const raw = search(board, options, {
    maxNodes, seed, includeGroups: true, hint, control:request.control,
    onProgress: current => progress?.({ current, max: maxNodes }),
  });
  let extra;
  if (prove && !raw.shortestProven && !raw.bounds.impossible && raw.outcome !== "none-within-limit") {
    progress?.({ current: raw.nodes, max: maxNodes, proving: true });
    extra = supplement(board, options, raw);
  }

  const pool = new Map(raw.groups.map(item => [item.signature, item]));
  if (extra?.witness) {
    const item = extra.witness;
    const old = pool.get(item.signature);
    if (!old || compare(item, old) < 0) pool.set(item.signature, item);
  }
  const rank = (a,b) => order(options,a,b);
  const shortest = extra?.witness ?? raw.shortest;
  const proven = extra?.shortestProven ?? raw.shortestProven;
  const candidates = [...pool.values()].sort(rank).slice(0,10).map(item => ({
    ...item,
    shortestProven: proven && item.success && item.steps === shortest?.steps,
  }));
  return {
    candidates, outcome: shortest ? "witness" : raw.outcome,
    nodes: raw.nodes, extraNodes: extra?.nodes ?? 0,
  };
}
