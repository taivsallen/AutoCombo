import { compile } from "./language.mjs";
import { simulator } from "./events.mjs";
import { makePlan, observationKey } from "./plan.mjs";
import { analyze } from "./bounds.mjs";

export function compare(a, b) {
  if (a.rank.length !== b.rank.length) throw new Error("Ranks must refer to the same goals");
  for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i];
  return 0;
}

export function archive() {
  const best = new Map();
  return {
    offer(candidate) {
      if (!candidate.legal) return;
      const prev = best.get(candidate.signature);
      if (!prev || compare(candidate, prev) < 0) best.set(candidate.signature, candidate);
    },
    groups() {
      return [...best.values()].sort((a, b) => compare(a, b) || a.signature.localeCompare(b.signature));
    },
  };
}

const named = obj => Object.entries(obj).map(([name, expr]) => [name, compile(expr)]);
const failed = (checks, facts) => checks.filter(([, test]) => !test(facts)).map(([name]) => name);

export function evaluator(plan) {
  const { move, settle } = simulator(plan);
  const source = observationKey(plan);
  const { prefix, finish, requirements, shields, target } = plan.conditions;
  const early = named(prefix), late = named(finish);
  const req = requirements.map(x => compile(x)), slots = shields.map(x => x === null ? null : compile(x));
  const exact = compile(target);
  const [initial, cascade] = plan.groupBy.map(x => compile(x, "int"));
  const countCombos = compile(plan.combos, "int"), countSteps = compile(plan.steps, "int");
  const fields = ["legal", "target", "combos", "steps", "s0", "s1", "s2", ...req.map((_, i) => "r" + i)];
  const order = plan.order.map(([direction, expr]) => {
    const fn = compile(expr, "int", fields);
    return direction === "min" ? row => -fn(row) : fn;
  });

  function assess(facts) {
    if (facts.source !== source) throw new Error("Board or physics changed. Regenerate observations.");
    const errors = [...failed(early, facts), ...failed(late, facts)];
    const done = req.map(fn => fn(facts));
    const solved = slots.map(fn => fn ? fn(facts) : null);
    const hit = exact(facts), combos = countCombos(facts), steps = countSteps(facts);
    const legal = !errors.length;
    const scores = { legal: Number(legal), target: Number(hit), combos, steps, s0: 0, s1: 0, s2: 0 };
    solved.forEach((yes, i) => { scores["s" + i] = Number(yes); });
    done.forEach((yes, i) => { scores["r" + i] = Number(yes); });
    const initialCombos = initial(facts), skyfallCombos = cascade(facts);
    return {
      legal, errors, requirements: done, shields: solved, target: hit,
      success: legal && done.every(Boolean) && !solved.includes(false) && hit,
      signature: initialCombos + "|" + skyfallCombos, initialCombos, skyfallCombos, combos, steps,
      rank: order.map(fn => fn(scores)),
      path: facts.visit.map(({ r, c }) => ({ r, c })),
    };
  }

  function observe(path) {
    const { cells, visit } = move(path);
    return { source, visit, group: settle(cells) };
  }

  // This deliberately simple enumerator is a bounded correctness baseline.
  // Prefix checks exclude only irrevocable violations. END and diagonal ratio
  // are checked at release, and revisits (including reversals) remain possible.
  function enumerate(onCandidate, { maxNodes = 100000 } = {}) {
    if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) throw new RangeError("Invalid maxNodes");
    let nodes = 0, candidates = 0, complete = true, simulations = 0;
    const cache = new Map();
    const { maxSteps, starts, useRow0, percent } = plan.limits;
    const path = [];
    function walk(r, c) {
      if (nodes >= maxNodes) { complete = false; return; }
      nodes++;
      path.push({ r, c });
      const { cells, visit } = move(path);
      if (!failed(early, { visit }).length) {
        if (path.length > 1) {
          const key = cells.join(",");
          if (!cache.has(key)) {
            if (cache.size >= 4096) cache.clear();
            cache.set(key, settle(cells));
            simulations++;
          }
          const facts = { source, visit, group: cache.get(key) };
          const result = assess(facts);
          if (result.legal) {
            candidates++;
            onCandidate(result, facts);
          }
        }
        const last = visit.at(-1);
        if (path.length <= maxSteps && !last.end && last.x !== 2 && (!last.top || last.first)) {
          for (let y = Math.max(useRow0 ? 0 : 1, r - 1); y <= Math.min(5, r + 1) && complete; y++)
            for (let x = Math.max(0, c - 1); x <= Math.min(5, c + 1) && complete; x++) {
              if ((y === r && x === c) || (!percent && y !== r && x !== c)) continue;
              walk(y, x);
            }
        }
      }
      path.pop();
    }
    for (let i = useRow0 ? 0 : 6; i < 36 && complete; i++)
      if (!starts.length || starts.includes(i)) walk(Math.floor(i / 6), i % 6);
    return { complete, nodes, candidates, simulations };
  }
  return { assess, observe, enumerate, verify: path => assess(observe(path)) };
}

export function solve(board, options = {}, budget = {}) {
  const plan = makePlan(board, options), bounds = analyze(plan);
  const engine = evaluator(plan), pool = archive();
  const stats = engine.enumerate(sol => pool.offer(sol), budget);
  const groups = pool.groups(), top10 = groups.slice(0, 10);
  const feasible = top10.some(s => s.success);
  if (feasible && bounds.impossible) throw new Error("Bound contradicted a witness");
  return {
    bounds, ...stats, groupCount: groups.length, top10, best: top10[0] ?? null,
    allGoals: feasible ? "witness" : bounds.impossible ? "impossible" :
      stats.complete ? "none_within_limit" : "unknown",
  };
}
