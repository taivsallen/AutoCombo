import { makePlan } from "../plan.mjs";
import { evaluator } from "../solver.mjs";
import { simulator } from "../events.mjs";
import { boardKey, pathOf, space } from "./moves.mjs";
import { projection } from "./targets.mjs";

// Optional extra proof pass. Exhaust depth d before attempting d+1.
// At each d it is enough to test new endpoints at d: every shorter valid
// release has already been checked. END distance is pruned against d itself.
export function deepen(board, options, incumbent, maxNodes = 1000000) {
  if (!Number.isSafeInteger(maxNodes) || maxNodes <= 0) throw new Error("Invalid search limit");
  const plan = makePlan(board,options), check = evaluator(plan);
  const {settle} = simulator(plan), guide = projection(plan);
  const cache = new Map();
  let witness = incumbent ? check.verify(incumbent.path) : null;
  if (witness && !witness.success) throw new Error("Invalid incumbent");
  let nodes = 0, exhaustedThrough = 0, capped = false;
  for (let d = 1; d < (witness?.steps ?? plan.limits.maxSteps + 1); d++) {
    const graph = space({...plan, limits: {...plan.limits,maxSteps:d}});
    const seen = new Map();
    function walk(s) {
      if (s.depth === d) {
        if (!graph.releasable(s)) return false;
        if (!graph.history) {
          const key = boardKey(s.cells);
          if (!cache.has(key)) {
            if (cache.size >= 150000) cache.clear();
            cache.set(key,guide.evaluate(settle(s.cells)).success);
          }
          if (!cache.get(key)) return false;
        }
        const solution = check.verify(pathOf(s));
        if (solution.success) { witness = solution; return true; }
        return false;
      }
      if (s.stop) return false;
      const id = graph.key(s);
      // If a shorter equivalent prefix could reach a goal, that would
      // contradict exhaustion of a previous depth. Eviction loses speed only.
      if (seen.has(id) && seen.get(id) <= s.depth) return false;
      if (seen.size >= 150000) seen.clear();
      seen.set(id,s.depth);
      for (const to of graph.neighbors[s.at]) {
        const next = graph.step(s,to);
        if (!next) continue;
        if (nodes === maxNodes) { capped = true; return true; }
        nodes++;
        if (walk(next)) return true;
      }
      return false;
    }
    if (graph.roots.some(walk)) break;
    exhaustedThrough = d;
  }
  return { nodes, exhaustedThrough, capped, witness,
    shortestProven: !!witness && witness.steps <= exhaustedThrough+1 };
}
