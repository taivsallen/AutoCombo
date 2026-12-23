import { allConditions } from "./plan.mjs";
import { first } from "./language.mjs";

// Relax the route and geometry. A single row0 copy can change one eligible
// bead's type. The no-copy vector also covers copying onto an ineligible bead.
export function inventory(plan, initial) {
  const counts = Array(6).fill(0), sources = new Set();
  for (const v of plan.board.slice(1).flat()) {
    const n = Math.floor(v / 1000);
    if (v >= 0 && n !== 1 && !(initial && n === 2)) counts[v % 10]++;
  }
  if (plan.limits.useRow0) for (const v of plan.board[0])
    if (v >= 0 && Math.floor(v / 10) % 10 !== 1) sources.add(v % 10);
  const stocks = [counts];
  for (const to of sources) for (let from = 0; from < 6; from++) {
    if (!counts[from] || from === to) continue;
    const changed = counts.slice();
    changed[from]--;
    changed[to]++;
    stocks.push(changed);
  }
  return stocks;
}

// Per-color limits are conditional on the other allocations. Only a single
// row-0 replacement can be used across the whole request.
export function editorCapacity(board, useRow0, allocated) {
  const stocks = inventory({board,limits:{useRow0}},true);
  return allocated.map((_,orb)=>Math.max(0,...stocks
    .filter(stock=>stock.every((n,i)=>i===orb || n>=allocated[i]))
    .map(stock=>stock[orb])));
}

const allows = (expected, value) =>
  expected === undefined || (Array.isArray(expected) ? expected.includes(value) : expected === value);
const initialOnly = where => where.wave === 0 || where.cascade === 0;
const countGroup = expr => Array.isArray(expr) && expr[0] === "count" && expr[1] === "group";
const key = where => JSON.stringify(Object.entries(where).sort(([a], [b]) => a.localeCompare(b)));

// Extract only necessary conjuncts. A disjunct or negated subgoal is never
// assumed mandatory. Repeated and overlapping filters share their lower bound.
export function demands(expressions) {
  const minima = new Map(), edges = [];
  function walk(expr) {
    if (!Array.isArray(expr)) return;
    const [op, a, b] = expr;
    if (op === "and") { expr.slice(1).forEach(walk); return; }
    function requireAtLeast(left, right, strict) {
      if (!countGroup(left)) return;
      const where = left[2], id = key(where);
      if (!minima.has(id)) minima.set(id, { where, min: 0 });
      const dest = minima.get(id);
      if (Number.isInteger(right)) dest.min = Math.max(dest.min, right + Number(strict));
      if (countGroup(right)) edges.push({ dest, from: key(right[2]), strict });
    }
    if (["=", ">", ">="].includes(op)) requireAtLeast(a, b, op === ">");
    if (["=", "<", "<="].includes(op)) requireAtLeast(b, a, op === "<");
  }
  expressions.forEach(walk);
  // A subset also gives a lower bound on its parent count, e.g. two water
  // triples imply two water groups, which can propagate through equality.
  for (const dest of minima.values()) for (const [from, source] of minima) {
    if (dest === source) continue;
    if (Object.entries(dest.where).every(([field, value]) =>
      Object.hasOwn(source.where, field) && [source.where[field]].flat().every(v => allows(value, v))))
      edges.push({ dest, from, strict: false });
  }
  for (let i = 0; i <= minima.size; i++) {
    let changed = false;
    for (const { dest, from, strict } of edges) {
      const update = (minima.get(from)?.min ?? 0) + Number(strict);
      if (update > dest.min) { dest.min = update; changed = true; }
    }
    if (!changed) break;
  }
  return minima;
}

function reservation(minima, rules) {
  const colors = rules.map(() => ({ groups: 0, sizes: new Map() }));
  let groups = minima.get(key(first()[2]))?.min ?? 0;
  for (const { where, min } of minima.values()) {
    if (!initialOnly(where) || !Number.isInteger(where.orb) || where.orb > 5) continue;
    const c = colors[where.orb];
    c.groups = Math.max(c.groups, min);
    // Different sizes for one color are disjoint. Same-size shapes may overlap
    // a size request, so max is safe even when distinct masks would allow more.
    if (Number.isInteger(where.size)) c.sizes.set(where.size, Math.max(c.sizes.get(where.size) ?? 0, min));
  }
  let reservedGroups = 0, beads = 0;
  const extra = [];
  const byColor = colors.map((c, orb) => {
    let required = 0, n = 0;
    for (const [size, min] of c.sizes) {
      n += min;
      required += min * Math.max(size, rules[orb].min);
    }
    required += Math.max(0, c.groups - n) * rules[orb].min;
    extra.push(required - Math.max(c.groups, n) * rules[orb].min);
    reservedGroups += Math.max(c.groups, n);
    beads += required;
    return required;
  });
  const cheapest = Math.min(...rules.map(rule => rule.min));
  beads += Math.max(0, groups - reservedGroups) * cheapest;
  groups = Math.max(groups, reservedGroups);
  return { byColor, groups, beads, extra };
}

// Abstract interpretation of the same expression tree. All operands are
// nonnegative. Intervals err on the wide side and [0,1] means undecided.
function range(expr, aggregate) {
  if (!Array.isArray(expr)) return [Number(expr), Number(expr)];
  const [op, ...children] = expr;
  if (op === "count" || op === "sum") return aggregate(expr);
  const values = children.map(child => range(child, aggregate));
  const [[a, b], [c, d] = []] = values;
  const truth = (yes, no) => [Number(yes), Number(!no)];
  switch (op) {
    case "and": return truth(values.every(([lo]) => lo), values.some(([, hi]) => !hi));
    case "or": return truth(values.some(([lo]) => lo), values.every(([, hi]) => !hi));
    case "not": return [1 - b, 1 - a];
    case "flag": return [a, b];
    case "+": return [a + c, b + d];
    case "*": return [a * c, b * d];
    case "=": return truth(a === b && b === c && c === d, b < c || d < a);
    case "!=": return truth(b < c || d < a, a === b && b === c && c === d);
    case "<": return truth(b < c, a >= d);
    case "<=": return truth(b <= c, a > d);
    case ">": return truth(a > d, b <= c);
    case ">=": return truth(a >= d, b < c);
    default: throw new TypeError("Unexpected operator " + op);
  }
}

// In line mode each cleared cell must lie on a long enough run within
// this exact group. Every bead of its qualifying run was cleared as well.
function supportsLine(mask, min) {
  if (!mask || mask >= 2 ** 30) return false;
  let covered = 0;
  for (const delta of [1, 6]) for (let i = 0; i < 30; i++) {
    if (delta === 1 ? i % 6 + min > 6 : i + (min - 1) * 6 >= 30) continue;
    let segment = 0;
    for (let j = 0; j < min; j++) segment |= 1 << (i + j * delta);
    if ((mask & segment) === segment) covered |= segment;
  }
  return covered === mask;
}

function capacity(stock, rules, where = {}, beads = false) {
  return stock.reduce((n, available, orb) => {
    if (!allows(where.orb, orb)) return n;
    const { min, mode } = rules[orb];
    if (mode === "line" && Number.isInteger(where.width) && Number.isInteger(where.height) &&
        Math.max(where.width, where.height) < min) return n;
    if (mode === "line" && where.pattern != null &&
        ![where.pattern].flat().some(mask => supportsLine(mask, min))) return n;
    let size = min;
    if (where.size !== undefined) {
      const sizes = [where.size].flat().filter(v => v >= min);
      if (!sizes.length) return n;
      size = Math.min(...sizes);
    }
    return n + (beads ? (available >= size ? available : 0) : Math.floor(available / size));
  }, 0);
}

function routeConflict({ board, limits }) {
  const { starts, ends, useRow0, percent, maxSteps } = limits;
  const cells = board.flat();
  const blocked = i => cells[i] < 0 || Math.floor(cells[i] / 10) % 10 === 1;
  if (starts.length > 1 || ends.length > 1) return "duplicate-marker";
  if (starts.some(blocked) || ends.some(blocked)) return "blocked-marker";
  if (starts.length && Math.floor(cells[starts[0]] / 10) % 10 === 2) return "terminal-only-start";
  if (starts.length && ends.length) {
    const [s] = starts, [t] = ends;
    if (s < 6 && t < 6) return "row0-return";
    const dr = Math.abs(Math.floor(s / 6) - Math.floor(t / 6)), dc = Math.abs(s % 6 - t % 6);
    if (Math.max(dr, dc) > maxSteps || dr + dc > maxSteps + Math.floor(maxSteps * percent / 100))
      return "endpoint-distance";
  }
  if (!cells.some((_, i) => (useRow0 || i >= 6) && !blocked(i))) return "no-start";
  return null;
}

export function analyze(plan) {
  const { rules, skyfall, maxSteps } = plan.limits;
  const initial = inventory(plan, true), total = skyfall ? inventory(plan, false) : initial;
  const bound = stocks => Math.max(...stocks.map(s => capacity(s, rules)));
  const expressions = allConditions(plan.conditions);
  const minima = demands(expressions);
  const reserve = reservation(minima, rules);
  // For threshold one every eligible bead of the color must clear. Combine
  // with mandatory per-color reservations by max to avoid double counting.
  const forcedFirst = stock => stock.reduce((n, qty, orb) =>
    n + (rules[orb].min === 1 ? Math.max(qty, reserve.byColor[orb]) : reserve.byColor[orb]), 0);
  const minimumFirstBeads = Math.max(reserve.beads, Math.min(...initial.map(forcedFirst)));
  // If a five-bead group is mandatory for a three-clear color, at least
  // two beads of this color cannot contribute to another combo.
  function conditioned(stocks) {
    return Math.max(0, ...stocks.filter(s => s.every((n, i) => n >= reserve.byColor[i]))
      .map(s => capacity(s.map((n, i) => n - reserve.extra[i]), rules)));
  }
  const goalInitialUpper = conditioned(initial), goalTotalUpper = conditioned(total);
  const reasons = new Set();
  const pathError = routeConflict(plan);
  if (pathError) reasons.add(pathError);
  function aggregate(expr, stock) {
    const [op, table, field] = expr, where = expr.at(-1);
    if (table === "visit") return [0, op === "count" ? maxSteps + 1 : Number.MAX_SAFE_INTEGER];
    if (!skyfall && (!allows(where.wave, 0) || !allows(where.cascade, 0))) return [0, 0];
    const isFirst = initialOnly(where);
    const globalFirst = isFirst && Object.keys(where).length === 1;
    if (op === "sum" && field !== "size") return [0, Number.MAX_SAFE_INTEGER];
    const min = op === "count" ? Math.max(minima.get(key(where))?.min ?? 0, globalFirst ? reserve.groups : 0)
      : globalFirst ? Math.max(reserve.beads, forcedFirst(stock)) : 0;
    let max = Math.max(...(isFirst ? [stock] : total).map(s => capacity(s, rules, where, op === "sum")));
    if (op === "count") max = Math.min(max, isFirst ? goalInitialUpper : goalTotalUpper);
    return [min, max];
  }
  const possible = initial.some(stock => {
    if (reserve.byColor.some((n, i) => n > stock[i])) { reasons.add("color-stock"); return false; }
    for (const expr of expressions) {
      let invalid = false;
      const [, hi] = range(expr, query => {
        const span = aggregate(query, stock);
        if (span[0] > span[1]) invalid = true;
        return span;
      });
      if (!hi || invalid) {
        reasons.add("incompatible: " + JSON.stringify(expr));
        return false;
      }
    }
    return true;
  });
  const impossible = !!pathError || !possible;
  return { initialUpper: bound(initial), totalUpper: bound(total), goalInitialUpper, goalTotalUpper,
    minimumFirstBeads,
    minimumByOrb: reserve.byColor, impossible, reasons: impossible ? [...reasons] : [] };
}
