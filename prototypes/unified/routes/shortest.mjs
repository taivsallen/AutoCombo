import { boardKey, distance } from "./moves.mjs";

// With a fixed cursor each swap displaces just ONE non-held bead one
// neighbor. Sum distances to the nearest equal destination, allowing
// collisions between destinations (a relaxation). The carried bead can be
// recolored at a row-0 exit so contributes nothing. A row-0 start gets h=0.
export function targetBound(plan, targets) {
  const diagonal = plan.limits.percent > 0;
  const tables = targets.map(({cells}) => {
    const byValue = new Map();
    for (let j = 6; j < 36; j++) {
      if (!byValue.has(cells[j])) byValue.set(cells[j], new Uint8Array(36).fill(255));
      const costs = byValue.get(cells[j]);
      for (let i = 6; i < 36; i++) costs[i] = Math.min(costs[i], distance(i,j,diagonal));
    }
    return byValue;
  });
  return state => {
    if (state.at < 6) return 0;
    let best = Infinity;
    for (const table of tables) {
      let sum = 0;
      for (let i = 6; i < 36 && sum < best; i++) {
        if (i === state.at) continue;
        const costs = table.get(state.cells[i]);
        if (!costs) { sum = Infinity; break; }
        sum += costs[i];
      }
      best = Math.min(best, sum);
    }
    return best;
  };
}

// Integer f buckets avoid an external priority queue. Reopen on a smaller g.
// Return a proof only after popping a goal from the minimum f bucket. This
// proof concerns this finite target set, never all boards satisfying the DSL.
export function routeTargets(plan, graph, targets, limit, accept) {
  const max = plan.limits.maxSteps, lower = targetBound(plan, targets);
  const goals = new Map(targets.map((t,i) => [t.key,i]));
  const buckets = Array.from({length:max+1},() => []);
  const dist = new Map();
  let low = max + 1, nodes = 0, reached = null, deepest = 0;
  const result = status => ({status, nodes, deepest, reached});
  if (!targets.length) return result("no-layout");
  function push(s) {
    const f = s.depth + lower(s);
    if (f > max) return;
    const key = graph.key(s);
    if (dist.has(key) && dist.get(key) <= s.depth) return;
    dist.set(key, s.depth);
    low = Math.min(low, f);
    buckets[f].push({ s, key });
  }
  graph.roots.forEach(push);
  while (low <= max) {
    if (!buckets[low].length) { low++; continue; }
    const { s, key } = buckets[low].pop();
    if (dist.get(key) !== s.depth) continue;
    if (graph.releasable(s)) {
      const index = goals.get(boardKey(s.cells));
      if (index !== undefined) {
        const sol = accept(s, "target");
        if (sol?.success) {
          reached = { index, path: sol.path, steps: sol.steps, signature: sol.signature };
          return result("shortest-to-set");
        }
      }
    }
    if (s.depth === max || s.stop) continue;
    for (const to of graph.neighbors[s.at]) {
      const next = graph.step(s,to);
      if (!next) continue;
      if (nodes === limit) return result("budget");
      nodes++;
      deepest = Math.max(deepest, next.depth);
      push(next);
    }
  }
  return result("unreachable-within-limit");
}

// A separate breadth-first search can prove a shorter solution to *any*
// acceptable board, even one the layout generator never considered.
export function certify(plan, graph, limit, accept, incumbent) {
  let layer = graph.roots, nodes = 0, finished = 0;
  const seen = new Set();
  const result = status => ({ status, nodes, exhaustedThrough: finished });
  for (let d = 1; d <= plan.limits.maxSteps; d++) {
    if (incumbent()?.steps <= d) return result("shortest");
    const nextLayer = [];
    for (const state of layer) for (const to of graph.neighbors[state.at]) {
      const next = graph.step(state,to);
      if (!next) continue;
      if (nodes === limit) return result("budget");
      nodes++;
      const k = graph.key(next);
      if (seen.has(k)) continue;
      seen.add(k);
      if (graph.releasable(next) && accept(next, "breadth")?.success) return result("shortest");
      if (!next.stop) nextLayer.push(next);
    }
    finished = d;
    if (!nextLayer.length) return result("exhausted");
    layer = nextLayer;
  }
  return result("exhausted");
}
