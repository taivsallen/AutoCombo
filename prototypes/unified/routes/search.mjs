import { simulator } from "../events.mjs";
import { analyze } from "../bounds.mjs";
import { makePlan } from "../plan.mjs";
import { compare, evaluator } from "../solver.mjs";
import { boardKey, distance, grid, pathOf, point, space } from "./moves.mjs";
import { design, projection } from "./targets.mjs";
import { certify, routeTargets } from "./shortest.mjs";
import { searchPolicy } from "./policy.mjs";

function affinity(cells) {
  let score = 0;
  for (let i = 6; i < 36; i++) {
    const v = cells[i];
    if (v < 0 || v >= 1000) continue;
    const orb = v % 10;
    if (i % 6 < 5 && cells[i+1] % 10 === orb) score += 2;
    if (i % 6 < 4 && cells[i+2] % 10 === orb) score++;
    if (i < 30 && cells[i+6] % 10 === orb) score += 2;
    if (i < 24 && cells[i+12] % 10 === orb) score++;
  }
  return score;
}

function features(plan) {
  const projected = projection(plan), { settle } = simulator(plan);
  const cache = new Map();
  let simulations = 0;
  function lookup(cells) {
    const key = boardKey(cells);
    let ev = cache.get(key);
    if (!ev) {
      ev = projected.evaluate(settle(cells));
      ev.affinity = affinity(cells);
      if (cache.size >= 30000) cache.clear();
      cache.set(key, ev);
      simulations++;
    }
    return ev;
  }
  return { ...projected, lookup, simulations: () => simulations };
}

// Score hints only select which partial paths to expand. Final representatives
// come exclusively from the DSL verifier and its lexicographic order.
function guide(state, ev, layouts) {
  let distanceToLayout = 30;
  for (const t of layouts) {
    let d = 0;
    for (let i = 6; i < 36 && d < distanceToLayout; i++) d += +(t.cells[i] !== state.cells[i]);
    distanceToLayout = Math.min(distanceToLayout, d);
  }
  const flags = ev.rank.slice(1,-3);
  const shield = flags.pop() ?? 0;
  const progress = flags.reduce((v,bit,i) => v + bit * 60 / (i+1), 0) + shield * 13;
  const base = 21 * ev.combos + ev.affinity * 1.6 + progress;
  state.focus = base - ev.error * 9 + 25 * ev.rank.at(-3);
  state.combo = 32 * ev.combos + ev.affinity * 2 + progress * 0.4;
  state.layout = -distanceToLayout * 15 + state.focus * 0.3;
  state.shape = ev.affinity * 3 + ev.combos * 10 + progress * 0.7 - ev.error * 2;
  state.signature = ev.signature;
}

function select(candidates, width) {
  if (candidates.length <= width) return candidates;
  const selected = new Set();
  const take = (field, fraction, diverse) => {
    const cap = Math.ceil(width * fraction), used = new Set();
    candidates.sort((a,b) => b[field] - a[field]);
    for (const s of candidates) {
      if (selected.size >= cap) break;
      const group = s.signature + ":" + s.at;
      if (!selected.has(s) && (!diverse || !used.has(group))) {
        used.add(group);
        selected.add(s);
      }
    }
  };
  take("focus", 0.35, false);
  take("layout", 0.51, true);
  take("combo", 0.73, true);
  take("shape", 0.86, true);
  take("focus", 1, false);
  return [...selected];
}

function explore(plan, graph, inspect, targets, limit, accept, policy, progress) {
  const { maxSteps, percent } = plan.limits;
  let beam = graph.roots, nodes = 0, depth = 0;
  const visited = new Set();
  const active = new Set();
  const stop = () => ({ nodes, depth, unique: visited.size });
  const endDistance = i => distance(i, graph.end, percent > 0);
  // A high-quality intermediate arrangement may still require several swaps
  // to end at END. Try short legal completions without altering the frontier.
  function close(s) {
    while (s.at !== graph.end && !s.stop && nodes < limit) {
      const to = graph.neighbors[s.at].find(j =>
        endDistance(j) < endDistance(s.at) && graph.step(s,j));
      if (to === undefined) return;
      s = graph.step(s,to);
      nodes++;
    }
    if (graph.releasable(s)) accept(s,"closure");
  }
  for (let d = 1; d <= maxSteps && beam.length; d++) {
    progress?.(nodes);
    const candidates = [];
    active.clear();
    for (const s of beam) for (const to of graph.neighbors[s.at]) {
      if (nodes >= limit) return stop();
      const next = graph.step(s,to);
      if (!next) continue;
      nodes++;
      depth = d;
      const key = graph.key(next);
      if (visited.has(key) || active.has(key)) continue;
      active.add(key);
      if (graph.releasable(next)) accept(next, "beam");
      if (next.stop || d === maxSteps) continue;
      guide(next, inspect.lookup(next.cells), targets);
      if (policy.short) {
        next.focus += next.layout * 0.22 - 5 * inspect.lookup(next.cells).error;
        next.combo = next.focus + next.combo * 0.2;
      }
      const debt = Math.max(0, next.diag - percent * next.depth / 100);
      next.focus -= 12 * debt;
      next.layout -= 12 * debt;
      if (policy.hint) {
        const bonus = policy.hint(s,next);
        next.focus += bonus;
        next.layout += bonus;
        next.shape += bonus;
      }
      candidates.push(next);
    }
    // Transitions generated per retained node depend on the movement rule.
    // Keep width proportional to the remaining budget and remaining depth.
    const branching = percent > 0 ? 6.2 : 3.5;
    const remaining = maxSteps - d;
    const width = Math.min(policy.width, Math.max(4, Math.floor((limit-nodes) /
      (branching * Math.max(1, remaining)) * (remaining > 40 ? 1.32 : 1))));
    beam = select(candidates, width);
    for (const s of beam) visited.add(graph.key(s));
    if (graph.end !== undefined) for (let i = 0; i < beam.length && i < 12; i++) close(beam[i]);
  }
  return stop();
}

function shorten(plan, graph, engine, candidates, offer, limit) {
  let attempts = 0;
  const seen = new Set();
  for (const sol of candidates) {
    let path = sol.path.map(p => 6*p.r+p.c);
    for (let span = path.length - 1; span >= 2 && attempts < limit; span--) {
      for (let i = 0; i + span < path.length && attempts < limit; i++) {
        const j = i + span;
        const options = [];
        if (graph.neighbors[path[i]].includes(path[j])) options.push([]);
        if (span >= 3) for (const k of graph.neighbors[path[i]])
          if (graph.neighbors[k].includes(path[j])) options.push([k]);
        if (!plan.limits.starts.length && i === 0 && j < path.length - 1) options.push(null);
        if (!plan.limits.ends.length && j === path.length - 1 && i > 0) options.push(false);
        for (const mid of options) {
          if (attempts >= limit) break;
          const trial = mid === null ? path.slice(j) : mid === false ? path.slice(0,i+1)
            : [...path.slice(0,i+1), ...mid, ...path.slice(j)];
          const key = String.fromCharCode(...trial);
          if (seen.has(key)) continue;
          seen.add(key);
          attempts++;
          const candidate = engine.verify(trial.map(point));
          if (!candidate.legal) continue;
          offer(candidate,"repair");
          if (candidate.signature === sol.signature && compare(candidate,sol) < 0) {
            path = trial;
            break;
          }
        }
      }
    }
  }
  return attempts;
}

export function search(board, options = {}, {
  maxNodes = 50000, seed = 20261217, onProgress, includeGroups = false, hint, control,
} = {}) {
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) throw new RangeError("Invalid maxNodes");
  const plan = makePlan(board, options);
  const policy = searchPolicy(options);
  policy.hint = hint;
  const bounds = analyze(plan), graph = space(plan), engine = evaluator(plan);
  control?.watch(graph);
  const inspect = features(plan);
  const quota = fraction => Math.floor(maxNodes*fraction);
  const layouts = design(plan, graph, inspect, bounds.impossible ? 0 : Math.min(policy.proposals,quota(0.03)), seed, policy);
  const { selected } = layouts;
  const pool = new Map();
  let shortest = null;
  const sorted = () => [...pool.values()].sort((a,b) => compare(a,b) || a.signature.localeCompare(b.signature));
  function offer(sol, stage) {
    if (!sol.legal) return;
    control?.offer(sol);
    const previous = pool.get(sol.signature);
    sol.stage = stage;
    if (!previous || compare(sol,previous) < 0) pool.set(sol.signature, sol);
    if (sol.success && (!shortest || sol.steps < shortest.steps ||
        (sol.steps === shortest.steps && compare(sol,shortest) < 0))) shortest = sol;
  }
  function accept(state, stage) {
    // Discard dominated outcomes cheaply only for goals independent of visits.
    if (!graph.history && stage !== "target") {
      const ev = inspect.lookup(state.cells);
      const previous = pool.get(ev.signature);
      if (previous && (!ev.success || shortest?.steps <= state.depth)) {
        const rank = ev.rank.slice();
        rank[rank.length-1] = -state.depth;
        if (compare({ rank }, previous) >= 0) return null;
      }
    }
    const result = engine.verify(pathOf(state));
    if (!result.legal) return null;
    offer(result, stage);
    return result;
  }
  onProgress?.(layouts.attempts);
  const exact = routeTargets(plan, graph, selected, quota(policy.route), accept);
  onProgress?.(layouts.attempts + exact.nodes);
  const proof = bounds.impossible ? { status: "contradiction", nodes: 0, exhaustedThrough: 0 } :
    certify(plan, graph, quota(policy.breadth), accept, () => shortest);
  const used = layouts.attempts + exact.nodes + proof.nodes;
  const repairCap = Math.min(policy.repair,quota(policy.repairShare));
  const beam = explore(plan, graph, inspect, selected, maxNodes - used - repairCap, accept, policy,
    onProgress && (nodes => onProgress(used + nodes)));
  const seeds = sorted().slice(0,10);
  if (policy.short) seeds.sort((a,b)=>Number(b.success)-Number(a.success)||a.steps-b.steps);
  if (shortest && !seeds.includes(shortest)) seeds.push(shortest);
  const repair = shorten(plan, graph, engine, seeds, offer, repairCap);
  const top10 = sorted().slice(0,10), best = top10[0] ?? null;
  if (bounds.impossible && shortest) throw new Error("A solution contradicts preflight");
  const proven = !!shortest && shortest.steps <= proof.exhaustedThrough + 1;
  const outcome = shortest ? "witness" : bounds.impossible ? "impossible" :
    proof.status === "exhausted" ? "none-within-limit" : "unknown";
  return {
    bounds, outcome, best, shortest, shortestProven: proven, top10,
    ...(includeGroups ? { groups: sorted() } : {}),
    optimalRankProven: !!best?.success && proven && best.steps === shortest.steps &&
      best.combos === bounds.goalTotalUpper,
    targets: { proposals: layouts.attempts, unique: layouts.unique, qualified: layouts.valid,
      deferredPathTests: inspect.needsPath,
      boards: selected.map(({cells,changes,combos,signature}) => ({board:grid(cells),changes,combos,signature})) },
    exact, proof, beam, repair, simulations: inspect.simulations(), nodes: used + beam.nodes + repair,
  };
}
