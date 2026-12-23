// Optional exact reverse solver for dense first-wave constraints on plain
// three-in-line boards. Enumerate supersets of the possible clear masks.
// Unmatched positions are wildcards. A final forward replay is mandatory.
import { makePlan, allConditions } from "../plan.mjs";
import { demands } from "../bounds.mjs";
import { evaluator } from "../solver.mjs";
import { distance, indices, point, space } from "./moves.mjs";
import { pattern } from "../language.mjs";

const ids = indices.slice(0,30);
const bits = mask => ids.filter(i => (1<<i)&mask);
const size = mask => { let n=0; for (;mask;mask &= mask-1) n++; return n; };
const adjacent = mask => (mask | (mask<<6) | (mask>>>6) |
  ((mask & 0x1f7df7df)<<1) | ((mask & 0x3efbefbe)>>>1)) & 0x3fffffff;

// Match required beads injectively to original same-color positions. A
// coincident pair can always stay matched by the triangle inequality.
function transport(original, diag) {
  const distances = ids.map(i => ids.map(j => distance(i,j,diag)));
  const cache = Array.from({length:6},()=>new Map());
  const sources = cache.map((_,orb) => ids.reduce((m,i)=>original[i]===orb ? m|(1<<i) : m,0));
  function assign(todo, free, best) {
    if (!todo) return 0;
    const i = 31-Math.clz32(todo);
    let low = best;
    for (let left = free; left; left &= left-1) {
      const j = 31-Math.clz32(left & -left), cost = distances[i][j];
      if (cost >= low) continue;
      low = Math.min(low,cost+assign(todo^(1<<i),free^(1<<j),low-cost));
    }
    return low;
  }
  return (orb, mask) => {
    const known = cache[orb].get(mask);
    if (known !== undefined) return known;
    const todo = mask & ~sources[orb], free = sources[orb] & ~mask;
    const result = size(todo) > size(free) ? 999 : assign(todo,free,999);
    if (cache[orb].size > 200000) cache[orb].clear();
    cache[orb].set(mask,result);
    return result;
  };
}

// Every cell cleared under line-3 belongs to at least one length-three
// segment. Connected unions include parallel adjacent lines and intersections.
function masksThrough(maxSize) {
  const lines = [];
  for (const i of ids) {
    if (i%6 <= 3) lines.push(7<<i);
    if (i < 18) lines.push((1+64+4096)<<i);
  }
  const masks = new Set(lines);
  for (const m of masks) {
    const near = adjacent(m);
    for (const segment of lines)
      if ((near & segment) && size(m|segment) <= maxSize) masks.add(m|segment);
  }
  return [...masks].map(mask => {
    const cells = bits(mask);
    return { mask, cells, size: cells.length, avoid: adjacent(mask),
      pattern: pattern(cells.map(i => [Math.floor(i/6), i%6])) };
  });
}

function inventories(plan) {
  const atoms = allConditions(plan.conditions).flatMap(function flatten(e) {
    return e?.[0] === "and" ? e.slice(1).flatMap(flatten) : [e];
  });
  const exact = op => atoms.find(e => e?.[0] === "=" && e[1]?.[0] === op &&
    e[1][1] === "group" && (op === "count" || e[1][2] === "size") &&
    e[1].at(-1).wave === 0 && Object.keys(e[1].at(-1)).length === 1 &&
    Number.isInteger(e[2]))?.[2];
  const count = exact("count"), beads = exact("sum");
  if (!count || !beads || count > 10 || beads > 30) throw new RangeError("Need exact first count and bead sum");
  const stock = Array(6).fill(0);
  for (const v of plan.board.slice(1).flat()) stock[v]++;
  // Over-approximate by granting one bonus to *every* possible source color.
  if (plan.limits.useRow0) for (const orb of new Set(plan.board[0])) stock[orb]++;
  const mins = [...demands(atoms).values()].filter(({where,min}) => min > 0 &&
    where.wave === 0 && Number.isInteger(where.orb));
  const partitions = [], parts = [];
  function fill(left, low) {
    const missing = count - parts.length;
    if (left < 3*missing) return;
    for (const {where,min} of mins) {
      const hits = parts.filter(p => p.orb === where.orb &&
        (!Number.isInteger(where.size) || p.n === where.size)).length;
      if (hits < min && (low > where.orb || hits + missing < min)) return;
    }
    if (missing === 0) {
      if (left === 0) partitions.push(parts.slice());
      return;
    }
    for (let orb = low; orb < 6; orb++) {
      const min = parts.at(-1)?.orb === orb ? parts.at(-1).n : 3;
      for (let n = min; n <= Math.min(stock[orb], left-3*(missing-1)); n++) {
        stock[orb] -= n;
        parts.push({orb,n});
        fill(left-n,orb);
        parts.pop();
        stock[orb] += n;
      }
    }
  }
  fill(beads,0);
  const largest = partitions.reduce((m,parts) => Math.max(m,...parts.map(p=>p.n)),3);
  if (largest > 6 || partitions.length > 128) throw new RangeError("Too many mask possibilities for this proof mode");
  const masks = masksThrough(largest);
  return partitions.map(parts => parts.map(({orb,n}) => {
    // If this size is unique, any required pattern of that size must be it.
    const unique = parts.filter(g => g.orb === orb && g.n === n).length === 1;
    const must = mins.filter(({where:w}) => unique && w.orb === orb && w.size === n && w.pattern != null);
    const choices = masks.filter(m => m.size === n && must.every(({where}) => [where.pattern].flat().includes(m.pattern)));
    return { orb, n, choices };
  }).sort((a,b)=>a.choices.length-b.choices.length));
}

export function reverseProof(board, options, incumbent, {maxNodes=50000000, maxLayouts=1000000} = {}) {
  const plan = makePlan(board,options), graph = space(plan), engine = evaluator(plan);
  if (board.flat().some(v => v < 0 || v > 5) || graph.history ||
      plan.limits.rules.some(r => r.mode !== "line" || r.min !== 3) ||
      ![0,100].includes(plan.limits.percent)) throw new RangeError("Unsupported proof rules");
  const sets = inventories(plan), original = board.flat().slice(6);
  const diag = plan.limits.percent > 0;
  const costs = Array.from({length:6}, (_,orb) => ids.map(i =>
    Math.min(99,...ids.filter(j=>original[j]===orb).map(j=>distance(i,j,diag)))));
  const layouts = [];
  const placed = [], border = Array(6).fill(0);
  let calls = 0;
  function pack(sets, index, occupied, cost, peak) {
    if (++calls > maxLayouts) throw new RangeError("Mask enumeration budget exceeded");
    if (index === sets.length) {
      const colors = new Int8Array(30).fill(-1);
      for (const {orb,shape} of placed) for (const i of shape.cells) colors[i] = orb;
      layouts.push({ colors, bound: cost - peak, cost });
      return;
    }
    const {orb, n, choices} = sets[index], prev = placed.at(-1);
    for (const shape of choices) {
      if ((shape.mask & (occupied|border[orb])) ||
        (prev?.orb === orb && prev.shape.size === n && prev.shape.mask >= shape.mask)) continue;
      const old = border[orb];
      border[orb] |= shape.avoid;
      placed.push({orb,shape});
      let c = cost, p = peak;
      for (const i of shape.cells) { const d = costs[orb][i]; c += d; p = Math.max(p,d); }
      pack(sets,index+1,occupied|shape.mask,c,p);
      placed.pop();
      border[orb] = old;
    }
  }
  for (const set of sets) pack(set,0,0,0,0);
  layouts.sort((a,b)=>a.bound-b.bound);
  let nodes = 0, witness = incumbent ? engine.verify(incumbent.path) : null;
  if (witness && !witness.success) throw new Error("Invalid proof incumbent");
  const neighbors = ids.map(i=>graph.neighbors[i+6].filter(j=>j>=6).map(j=>j-6));
  const exits = ids.map(i=>graph.neighbors[i+6].filter(j=>j<6));
  const path = [], match = transport(original,diag);
  const positions = new Int32Array(6), expense = new Int32Array(6);
  const far = ids.map(i => Array.from({length:11}, (_,r) => ids.reduce((m,j)=>
    distance(i,j,diag)>r ? m|(1<<j) : m,0)));
  // Undo a release by holding one cell fixed in the hand. Each reverse swap
  // moves one other bead at most one step. Minimum matching transport of
  // required non-held beads is therefore an admissible lower bound.
  function attempt(start,exit) {
    const forward = path.slice().reverse().map(i=>point(i+6));
    if (start != null) forward.unshift(point(start));
    if (exit != null) forward.push(point(exit));
    if (forward.length < 2 || forward.length > (witness?.steps ?? plan.limits.maxSteps+1)) return;
    const checked = engine.verify(forward);
    if (checked.success) witness = checked;
  }
  function undo(colors, held, at, previous, h, exit, wrong) {
    if (nodes >= maxNodes) return;
    nodes++;
    const used = path.length-1 + Number(exit != null);
    const limit = (witness?.steps ?? plan.limits.maxSteps+1)-1;
    if (used+h > limit || (limit-used < 11 && (wrong & far[at][limit-used]))) return;
    if (h === 0) {
      if (exit != null || held < 0 || original[at] === held) attempt(null,exit);
      if (exit == null && used < limit)
        for (const s of exits[at]) if (held < 0 || board[0][s] === held) attempt(s,null);
    }
    if (used >= limit) return;
    for (const j of neighbors[at]) {
      // An immediate reversal cancels. Retain a two-edge round trip in case
      // it is the only way to realize an unchanged board with minSteps=1.
      if (j === previous && (used !== 1 || exit != null)) continue;
      const moving = colors[j];
      const known = moving >= 0;
      const saved = known ? expense[moving] : 0;
      const changed = known ? positions[moving] ^ (1<<j) ^ (1<<at) : 0;
      const next = known ? match(moving,changed) : 0;
      const updated = h + next - saved;
      if (used+1+updated > limit) continue;
      if (known) { positions[moving] = changed; expense[moving] = next; }
      const left = (wrong & ~(1<<j)) | (known && moving !== original[at] ? 1<<at : 0);
      colors[at] = moving;
      colors[j] = -1;
      path.push(j);
      undo(colors,held,j,at,updated,exit,left);
      path.pop();
      colors[j] = moving;
      colors[at] = -1;
      if (known) { positions[moving] ^= (1<<j) ^ (1<<at); expense[moving] = saved; }
      if (nodes >= maxNodes) return;
    }
  }
  for (const { colors, bound } of layouts) {
    if (bound >= (witness?.steps ?? plan.limits.maxSteps+1) || nodes >= maxNodes) break;
    positions.fill(0);
    let misplaced = 0;
    for (const j of ids) if (colors[j] >= 0) {
      positions[colors[j]] |= 1<<j;
      if (colors[j] !== original[j]) misplaced |= 1<<j;
    }
    let all = 0;
    for (let orb = 0; orb < 6; orb++) all += expense[orb] = match(orb,positions[orb]);
    for (const i of ids) {
      const held = colors[i], saved = held < 0 ? 0 : expense[held];
      const adjusted = held < 0 ? 0 : match(held,positions[held] ^ (1<<i));
      const h = all - saved + adjusted;
      if (h >= (witness?.steps ?? plan.limits.maxSteps+1)) continue;
      if (held >= 0) { positions[held] ^= 1<<i; expense[held] = adjusted; }
      path.push(i);
      colors[i] = -1;
      undo(colors,held,i,-1,h,null,misplaced & ~(1<<i));
      for (const exit of exits[i]) if (held < 0 || board[0][exit] === held)
        undo(colors,held,i,-1,h,exit,misplaced & ~(1<<i));
      path.pop();
      colors[i] = held;
      if (held >= 0) { positions[held] ^= 1<<i; expense[held] = saved; }
    }
  }
  return { partitions: sets.length, masks: layouts.length, calls, nodes, complete: nodes < maxNodes,
    shortestProven: !!witness && nodes < maxNodes, witness };
}
