import { compile } from "../language.mjs";
import { demands } from "../bounds.mjs";
import { allConditions } from "../plan.mjs";
import { boardKey, blocked, col, copyType, distance, indices, row, touchesPath, xMark } from "./moves.mjs";

const lane = indices.slice(6);
const allowed = (v, filter) => filter === undefined ||
  (Array.isArray(filter) ? filter.includes(v) : filter === v);
const usable = (v, orb) => v >= 0 && v < 1000 && v % 10 === orb;
const test = expr => touchesPath(expr) ? () => true : compile(expr);

// Project expressions over group events only. Anything that depends on a visit
// is deferred to the exact path verifier, never certified by a layout.
export function projection(plan) {
  const { requirements, shields, finish, target } = plan.conditions;
  const hard = Object.entries(finish).filter(([key]) => key.startsWith("extra")).map(([,e]) => e);
  const needsPath = [...requirements, ...shields, ...hard, target].some(touchesPath);
  const req = requirements.map(test), slots = shields.map(e => e === null ? null : test(e));
  const guard = hard.map(test), hit = test(target);
  const fields = ["legal","combos","target","steps","s0","s1","s2",...req.map((_,i) => "r"+i)];
  const order = plan.order.map(([direction, expr]) => {
    const f = compile(expr,"int",fields);
    return direction === "max" ? f : obj => -f(obj);
  });

  // Reverse the comparison atoms into reusable count/size/shape hints.
  // Hints inside an alternative can suggest a layout but never prune it.
  const atoms = [], wants = [];
  function read(e) {
    if (!Array.isArray(e) || touchesPath(e)) return;
    const [op,left,right] = e;
    if (["=",">=",">","<=","<"].includes(op)) {
      const a = compile(left,"int"), b = compile(right,"int");
      atoms.push(data => {
        const d = a(data) - b(data);
        if (op === "=") return Math.abs(d);
        return op[0] === ">" ? Math.max(0, Number(op === ">") - d) : Math.max(0, d + Number(op === "<"));
      });
      if (left?.[0] === "count" && left[1] === "group" && left[2].wave === 0 &&
          ["=",">",">="].includes(op) && typeof right === "number" && (right > 0 || op === ">"))
        wants.push({ where: left[2], count: Math.min(30, right + Number(op === ">")) });
    }
    if (op === "and" || op === "or") e.slice(1).forEach(read);
  }
  [...requirements, ...shields, ...hard, target].forEach(read);
  function evaluate(group) {
    const data = { group }, initial = group.findIndex(g => g.wave > 0);
    const first = initial === -1 ? group.length : initial;
    const ok = guard.every(fn => fn(data));
    const scores = { legal: +ok, target: +hit(data), steps: 0, combos: group.length, s0: 0, s1: 0, s2: 0 };
    let success = ok && !!scores.target;
    req.forEach((fn,i) => { scores["r"+i] = +fn(data); if (!scores["r"+i]) success = false; });
    slots.forEach((fn,i) => {
      if (fn) { scores["s"+i] = +fn(data); if (!scores["s"+i]) success = false; }
    });
    const rank = order.map(fn => fn(scores));
    const error = atoms.reduce((sum,f) => sum + Math.min(30,f(data)), 0);
    const signature = first + "|" + (group.length - first);
    return { success, rank, first, signature, combos: group.length, error };
  }
  // Propagate lower bounds through equal-count and subset relationships.
  for (const {where,min} of demands(allConditions(plan.conditions)).values()) {
    if (!min || where.wave !== 0 || !Number.isInteger(where.orb)) continue;
    const previous = wants.find(w=>JSON.stringify(w.where)===JSON.stringify(where));
    if (previous) previous.count = Math.min(30,Math.max(previous.count,min));
    else wants.push({where,count:Math.min(30,min)});
  }
  return { evaluate, wants, needsPath };
}

function footprints({where}, rules) {
  const result = [];
  for (let orb = 0; orb < 6; orb++) {
    if (!allowed(orb, where.orb)) continue;
    const size = Number.isInteger(where.size) ? where.size : rules[orb].min;
    if (size < 1 || size > 30) continue;
    const patterns = [];
    if (where.pattern != null || where.mask != null) {
      for (const mask of [where.pattern ?? where.mask].flat())
        patterns.push(indices.slice(0,30).filter(i => mask & 1 << i));
    } else if (Number.isInteger(where.width) && Number.isInteger(where.height) &&
               where.width * where.height === size && where.width <= 6 && where.height <= 5) {
      patterns.push(Array.from({length:size}, (_,i) => 6*Math.floor(i/where.width) + i%where.width));
    } else {
      if (size <= 6) patterns.push(indices.slice(0,size));
      if (size <= 5) patterns.push(indices.slice(0,size).map(i => 6*i));
      if (rules[orb].mode === "connected" && size >= 3 && size <= 6) {
        patterns.push([0, ...indices.slice(0,size-1).map(i=>6+i)]);
        patterns.push(indices.slice(0,size).map(i=>6*Math.floor(i/2)+i%2));
      }
      if (size > 6) patterns.push(indices.slice(0,size));
    }
    for (const pattern of patterns) {
      if (!pattern.length) continue;
      const h = Math.max(...pattern.map(row)), w = Math.max(...pattern.map(col));
      for (let r = 1; r+h <= 5; r++) for (let c = 0; c+w < 6; c++) {
        const cells = pattern.map(i => i + r*6 + c);
        if (where.mask != null && !allowed(cells.reduce((m,i) => m | (1 << (i-6)),0), where.mask)) continue;
        result.push({ cells, orb });
      }
    }
  }
  return result;
}

// Boundary permutations impose the carried color at a forced release and
// place the original END bead one neighbor away. Interior swaps are relaxed.
// Row 0 contributes at most ONE color replacement, never an extra bead.
function anchors(plan, graph) {
  const { starts, useRow0 } = plan.limits, { end, neighbors } = graph;
  const original = plan.board.flat(), bases = [];
  const fixed = new Set(lane.filter(i => blocked(original[i]) || xMark(original[i]) === 2));
  const start = starts[0];
  const origins = [];
  if (start === undefined || start >= 6) origins.push({ cells: original, held: start });
  if (useRow0 && (start === undefined || start < 6) && !(end < 6)) {
    for (const s of graph.roots.filter(state => state.top)) for (const to of neighbors[s.at]) {
      if (blocked(original[to])) continue;
      const cells = original.slice();
      cells[to] = copyType(cells[to], cells[s.at]);
      origins.push({ cells, held: to });
    }
  }
  for (const { cells, held } of origins) {
    if (end === undefined) {
      bases.push({ cells, fixed });
      continue;
    }
    const landings = end < 6 ? neighbors[end] : [end];
    for (const final of landings) {
      if (blocked(cells[final])) continue;
      const stops = held === undefined || held === final ? [final] : neighbors[final].filter(i =>
        i >= 6 && !fixed.has(i));
      for (const prev of stops) {
        const out = cells.slice(), locked = new Set(fixed);
        locked.add(final);
        if (held !== undefined && held !== final) {
          out[held] = cells[prev];
          out[prev] = cells[final];
          out[final] = cells[held];
          locked.add(prev);
        }
        if (end < 6) out[final] = copyType(out[final], cells[end]);
        bases.push({ cells: out, fixed: locked });
      }
    }
  }
  return bases;
}

function place(board, locked, { cells, orb }) {
  const next = board.slice();
  const reserved = new Set([...locked,...cells]);
  for (const i of cells) {
    if (usable(next[i], orb)) continue;
    if (locked.has(i)) return null;
    let source = -1, cost = Infinity;
    for (const j of lane) if (!reserved.has(j) && usable(next[j], orb)) {
      const d = distance(i,j,true);
      if (d < cost) { cost = d; source = j; }
    }
    if (source < 0) return null;
    [next[i], next[source]] = [next[source], next[i]];
  }
  return next;
}

const mismatch = (a,b) => lane.reduce((n,i) => n + Number(a[i] !== b[i]),0);

// Work backwards from the required counts before placing anything. An exact
// count and bead budget induce small integer partitions of the remaining
// groups. This is a source of proposals only, never an impossibility test.
function recipes(plan, original) {
  const atoms = allConditions(plan.conditions).flatMap(function flatten(e) {
    return e?.[0] === "and" ? e.slice(1).flatMap(flatten) : [e];
  });
  const requested = op => atoms.find(e => e?.[0] === "=" && e[1]?.[0] === op &&
    e[1][1] === "group" && (op === "count" || e[1][2] === "size") &&
    e[1].at(-1).wave === 0 && Object.keys(e[1].at(-1)).length === 1 &&
    Number.isInteger(e[2]))?.[2];
  const count = requested("count"), beads = requested("sum"), {rules} = plan.limits;
  if (!count || !beads || count > 30 || beads > 30) return [];
  const fixed = [], remaining = rules.map((_,orb) => lane.filter(i => usable(original[i],orb)).length);
  const required = [...demands(atoms).values()].filter(({where}) =>
    where.wave === 0 && Number.isInteger(where.orb) && where.orb < 6)
    .sort((a,b) => Object.keys(b.where).length - Object.keys(a.where).length);
  for (const { min, where } of required) {
    const existing = fixed.filter(w => w.orb === where.orb && allowed(w.size, where.size)).length;
    const size = Number.isInteger(where.size) ? where.size : rules[where.orb].min;
    if (!size || min > count) return [];
    for (let n = existing; n < min; n++) {
      if ((remaining[where.orb] -= size) < 0) return [];
      fixed.push({ ...where, size });
    }
  }
  const results = [];
  let work = 0;
  function fill(left, lower) {
    if (++work > 2500 || results.length >= 32 || fixed.length > count || left < count-fixed.length) return;
    if (fixed.length === count) {
      if (left === 0) results.push(fixed.map(where => ({ count: 1, where })));
      return;
    }
    for (let orb = lower; orb < 6; orb++) {
      for (let size = rules[orb].min; size <= Math.min(left,remaining[orb]); size++) {
        fixed.push({orb,size});
        remaining[orb] -= size;
        fill(left-size,orb);
        remaining[orb] += size;
        fixed.pop();
      }
    }
  }
  fill(beads - fixed.reduce((n,w) => n+w.size,0),0);
  return results.map(recipe => recipe.map(w => ({ ...w, footprints: footprints(w,rules) }))
    .sort((a,b) => a.footprints.length-b.footprints.length)).filter(r => r.every(s => s.footprints.length));
}

export function design(plan, graph, inspect, budget, seed, policy = {near:6,high:4}) {
  const original = plan.board.flat();
  if (!budget) return {attempts: 0, unique: 0, valid: 0, selected: []};
  const bases = anchors(plan, graph);
  const byStock = new Map();
  function recipesFor(cells) {
    const key = plan.limits.rules.map((_,orb)=>lane.filter(i=>usable(cells[i],orb)).length).join(",");
    if (!byStock.has(key)) byStock.set(key,recipes(plan,cells));
    return byStock.get(key);
  }
  const specs = inspect.wants.map(w => ({ ...w, footprints: footprints(w, plan.limits.rules) }))
    .filter(s => s.footprints.length).sort((a,b) => a.footprints.length - b.footprints.length);
  const targets = [], seen = new Set();
  let attempts = 0, rng = seed >>> 0;
  const random = n => Math.floor(((rng = (Math.imul(rng,1664525) + 1013904223) >>> 0) / 2**32) * n);
  const pick = list => list[random(list.length)];
  function tryBoard(cells) {
    if (!cells || attempts >= budget) return null;
    attempts++;
    const key = boardKey(cells);
    if (seen.has(key)) return null;
    seen.add(key);
    const ev = inspect.lookup(cells);
    const changes = mismatch(cells, original);
    if (ev.success) targets.push({ cells, key, changes, combos: ev.combos, signature: ev.signature });
    return ev.error * 15 + changes - ev.combos * 2 - (ev.success ? 25 : 0);
  }
  // Near layouts and small multiset-preserving swaps are useful for shortest
  // paths. No route is recorded or given to the routing algorithm.
  for (const base of bases) tryBoard(base.cells);
  for (const base of bases) {
    for (const i of lane) for (const j of graph.neighbors[i]) {
      if (attempts >= budget * 0.26) break;
      if (j <= i || base.fixed.has(i) || base.fixed.has(j) || base.cells[i] === base.cells[j]) continue;
      const trial = base.cells.slice();
      [trial[i],trial[j]] = [trial[j],trial[i]];
      tryBoard(trial);
    }
  }
  // Both orientations of each three-cell subset of a 2x2 block. This also
  // covers bent orthogonal displacements without assuming any drag order.
  for (const base of bases) {
    if (attempts >= budget * 0.42) break;
    for (const i of lane) {
      if (i >= 30 || col(i) === 5 || attempts >= budget * 0.42) continue;
      const square = [i, i+1, i+6, i+7];
      for (const omit of square) {
        const [a,b,c] = square.filter(id => id !== omit);
        if ([a,b,c].some(id => base.fixed.has(id))) continue;
        for (const [j,k] of [[b,c],[c,b]]) {
          const trial = base.cells.slice();
          [trial[a],trial[j],trial[k]] = [trial[j],trial[k],trial[a]];
          tryBoard(trial);
        }
      }
    }
  }
  // Plant scarce footprints first. Share already filled cells across compatible
  // constraints. Repeated groups of one atom must use different footprints.
  let rounds = 0;
  while (attempts < budget && bases.length && ++rounds <= budget) {
    const base = rounds % 2 ? bases[0] : pick(bases);
    const partitions = recipesFor(base.cells);
    const pack = partitions.length && rounds % 3 !== 0 ? pick(partitions) : null;
    let board = base.cells, locked = new Set(base.fixed);
    const occupied = new Map();
    if (pack || rounds % 4 !== 0) for (const spec of pack ?? specs) {
      const used = new Set();
      for (let k = 0; k < spec.count; k++) {
        let best, bestCost = Infinity;
        for (let trial = 0; trial < Math.min(12, spec.footprints.length); trial++) {
          const fp = pick(spec.footprints);
          if (fp.cells.some(i => used.has(i))) continue;
          if (pack && fp.cells.some(i => occupied.has(i) ||
            [i-6,i+6,i-1,i+1].some(j => occupied.get(j) === fp.orb && distance(i,j,false) === 1))) continue;
          const changed = place(board, locked, fp);
          if (!changed) continue;
          const cost = mismatch(changed, original) + random(5);
          if (cost < bestCost) { best = { changed, fp }; bestCost = cost; }
        }
        if (!best) break;
        board = best.changed;
        for (const i of best.fp.cells) { locked.add(i); used.add(i); occupied.set(i,best.fp.orb); }
      }
    }
    let loss = tryBoard(board) ?? Infinity;
    const free = lane.filter(i => !locked.has(i));
    if (free.length < 2) continue;
    for (let t = 0; t < 24 && attempts < budget; t++) {
      const i = pick(free), j = pick(free);
      if (i === j || board[i] === board[j]) continue;
      const changed = board.slice();
      [changed[i],changed[j]] = [changed[j],changed[i]];
      const cost = tryBoard(changed);
      if (cost !== null && (cost <= loss || random(8) === 0)) { board = changed; loss = cost; }
    }
  }
  const near = targets.sort((a,b) => a.changes-b.changes || b.combos-a.combos);
  const high = [...near].sort((a,b) => b.combos-a.combos || a.changes-b.changes);
  const selected = [...new Set([...near.slice(0,policy.near), ...high.slice(0,policy.high)])];
  return { attempts, unique: seen.size, valid: targets.length, selected };
}
