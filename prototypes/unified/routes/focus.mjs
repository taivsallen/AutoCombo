import { space, boardKey, distance, pathOf } from "./moves.mjs";
import { evaluator } from "../solver.mjs";

// Optional, larger-budget search when exact multi-target A* runs out of
// nodes. Concentrate on one verified layout. This heuristic is NOT a bound:
// it prefers keeping correct beads fixed, but allows disturbing them.
function effort(s, target, diagonal) {
  const deficits = new Map(), displaced = [];
  let approach = 10, cost = 0;
  for (let i = 6; i < 36; i++) {
    if (s.cells[i] === target[i]) continue;
    if (!deficits.has(target[i])) deficits.set(target[i], []);
    deficits.get(target[i]).push(i);
    if (i !== s.at) {
      displaced.push(i);
      approach = Math.min(approach, distance(i,s.at,diagonal));
    }
  }
  if (!deficits.size) return 0;
  for (const i of displaced) {
    let d = 10;
    for (const j of deficits.get(s.cells[i]) ?? []) d = Math.min(d,distance(i,j,diagonal));
    cost += d;
  }
  return 4*cost + 2*displaced.length + 3*approach;
}

export function focus(plan, targetBoard, maxNodes = 250000) {
  const graph = space(plan), check = evaluator(plan);
  const target = targetBoard.flat(), key = boardKey(target);
  const {maxSteps,percent} = plan.limits;
  let beam = graph.roots, nodes = 0, deepest = 0;
  const seen = new Set();
  const result = witness => ({nodes,deepest,witness});
  for (let d = 1; d <= maxSteps && beam.length; d++) {
    const next = [];
    deepest = d;
    for (const s of beam) for (const to of graph.neighbors[s.at]) {
      if (nodes >= maxNodes) return result(null);
      const child = graph.step(s,to);
      if (!child) continue;
      nodes++;
      const id = graph.key(child);
      if (seen.has(id)) continue;
      seen.add(id);
      if (graph.releasable(child) && boardKey(child.cells) === key) {
        const sol = check.verify(pathOf(child));
        if (sol.success) return result(sol);
      }
      if (child.stop) continue;
      child.score = effort(child,target,percent > 0);
      next.push(child);
    }
    next.sort((a,b)=>a.score-b.score);
    beam = next.slice(0, Math.max(4,Math.floor((maxNodes-nodes)/Math.max(1,maxSteps-d)/(percent ? 6 : 3.5))));
  }
  return result(null);
}
