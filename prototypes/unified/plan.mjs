import { check, count, diagonals, first, firstSize, steps, total, variants } from "./language.mjs";

const shapes = {
  cross: variants(["010", "111", "010"]),
  l: variants(["100", "100", "111"]),
  t: variants(["111", "010", "010"]),
};
const int = (n, lo, hi) => {
  if (!Number.isInteger(n) || n < lo || n > hi) throw new RangeError(`Expected ${lo}..${hi}, got ${n}`);
  return n;
};
const color = orb => int(orb, 0, 5);
const optionalColor = orb => orb == null || orb === -1 ? {} : { orb: color(orb) };

// This adapter is the only layer aware of Web shield names.
function shield(s) {
  if (!s || s.type === "none") return null;
  if (s.type === "clearCount") return ["=", firstSize, int(s.clearCount, 0, 30)];
  if (s.type === "equalFirst") {
    const ids = [...new Set(s.equalOrbs?.map(color))];
    if (!ids.length) throw new TypeError("equalFirst requires colors");
    const ref = first({ orb: ids[0] });
    return ["and", [">", ref, 0], ...ids.slice(1).map(orb => ["=", ref, first({ orb })])];
  }
  if (s.type === "rect") {
    const height = int(s.rectM, 3, 5), width = int(s.rectN, 3, 5);
    return [">=", first({ ...optionalColor(s.rectOrb), height, width, size: height * width }), 1];
  }
  if (!Object.hasOwn(shapes, s.type)) throw new TypeError("Unknown shield " + s.type);
  return [">=", first({ ...optionalColor(s.orb), ...shapes[s.type] }), int(s.count ?? 1, 1, 30)];
}

function percentage(options) {
  const { diagonal = true, diagonalPercent, diagonalLevels } = options;
  if (diagonal === false || diagonal === "none") return 0;
  if (diagonal === true) return int(diagonalPercent ?? 100, 0, 100);
  if (["low", "medium", "high"].includes(diagonal)) return int(diagonalLevels?.[diagonal], 0, 100);
  throw new TypeError("Invalid diagonal option");
}

export function validateBoard(board) {
  if (!Array.isArray(board) || board.length !== 6 || board.some(r => !Array.isArray(r) || r.length !== 6))
    throw new TypeError("Expected 6x6 board");
  for (const row of board) for (const n of row) {
    if (!Number.isInteger(n) || n < -1 || n >= 3000 || n % 10 > 5 ||
        Math.floor(n / 10) % 10 > 2 || Math.floor(n / 100) % 10 > 2)
      throw new TypeError("Invalid cell " + n);
  }
}

const field = key => ["field", key];
const none = where => ["=", count("visit", where), 0];
// Order lives in the data too. Three binary slots are ordered by number
// completed then slot index, yielding legacy ranks 0,1,2,4,3,5,6,7.
function order(requirements) {
  const [a,b,c] = [0,1,2].map(i => field("s" + i));
  const completed = ["+", ["+", a, b], c];
  const shieldRank = ["+", ["+", ["*", 3, a], ["+", ["*", 2, b], c]],
    ["flag", [">=", completed, 2]]];
  const maximize = [field("legal"), ...requirements.map((_, i) => field("r" + i)),
    shieldRank, field("target"), field("combos")];
  return [...maximize.map(expr => ["max", expr]), ["min", field("steps")]];
}
const bool = x => {
  if (typeof x !== "boolean") throw new TypeError("Expected boolean");
  return x;
};

export function makePlan(board, options = {}) {
  validateBoard(board);
  const useRow0 = bool(options.useRow0 ?? true);
  const skyfall = bool(options.skyfall ?? false);
  const maxSteps = int(options.maxSteps ?? 2, 1, 250);
  const percent = percentage(options);
  const profile = options.ruleProfile ?? {};
  if (profile.orbRules != null && (!Array.isArray(profile.orbRules) || profile.orbRules.length > 6))
    throw new TypeError("Expected up to six orb rules");
  const rules = Array.from({ length: 6 }, (_, orb) => {
    const rule = profile.orbRules?.[orb] ?? {};
    const mode = rule.clearMode ?? "line";
    if (!["line", "connected"].includes(mode)) throw new TypeError("Invalid clear mode");
    return { mode, min: int(rule.minClear ?? 3, 1, 5) };
  });
  const cells = board.flat();
  const marked = mark => cells.flatMap((v, i) =>
    (useRow0 || i >= 6) && Math.floor(v / 100) % 10 === mark ? [i] : []);
  const starts = marked(1), ends = marked(2);
  const limits = { maxSteps, percent, skyfall, useRow0, rules, starts, ends };
  // Predicates on a single observation. The simulator implements the corresponding
  // physical operations (swap, copy, connected components, gravity).
  const physics = {
    eligible: ["and", ["!=", field("n"), 1], ["or", ["!=", field("n"), 2], [">", field("wave"), 0]]],
    clear: rules.map(({ mode, min }) => [">=", field(mode === "line" ? "run" : "component"), min]),
    fallAgain: ["and", skyfall, [">", field("cleared"), 0]],
    enter: ["and", ["=", field("fromTop"), 1], ["=", field("r"), 1]],
    exit: ["and", ["=", field("top"), 1], ["=", field("first"), 0]],
  };
  // These conditions remain false on every extension of a rejected prefix.
  const prefix = {
    uniqueMarkers: starts.length <= 1 && ends.length <= 1,
    start: starts.length ? none({ first: 1, start: 0 }) : true,
    noEmpty: none({ empty: 1 }),
    adjacent: none({ adjacent: 0 }),
    noX1: none({ x: 1 }),
    terminalX2: none({ x: 2, last: 0 }),
    terminalEnd: none({ end: 1, last: 0 }),
    row0Enabled: useRow0 || none({ top: 1 }),
    noReturn: none({ top: 1, originTop: 1, first: 0 }),
    stopOnCollision: none({ top: 1, first: 0, last: 0 }),
    limit: ["<=", steps, maxSteps],
  };
  const finish = {
    moved: [">=", steps, 1],
    end: ends.length ? none({ last: 1, end: 0 }) : true,
    diagonal: ["<=", ["*", diagonals, 100], ["*", steps, percent]],
  };
  const goals = options.goals ?? {};
  for (const [key, value] of Object.entries(goals)) {
    if (!["hard", "requirements", "shields", "target"].includes(key) ||
        (key !== "target" && !Array.isArray(value))) throw new TypeError("Invalid goal " + key);
  }
  for (const [i, condition] of (goals.hard ?? []).entries()) finish["extra" + i] = condition;
  const requirements = (profile.requirements ?? []).map(req => {
    const op = req.match ?? "exact";
    if (!["exact", "atLeast"].includes(op)) throw new TypeError("Invalid requirement match");
    return [op === "exact" ? "=" : ">=", first({ orb: color(req.orb), size: int(req.size, 1, 30) }),
      int(req.count, 1, 999)];
  });
  requirements.push(...(goals.requirements ?? []));
  const shields = [...(options.specials ?? []).map(shield), ...(goals.shields ?? [])];
  if (shields.length > 3) throw new RangeError("At most three shield slots");
  const initial = options.initTargetCombo;
  if (initial != null && initial !== -1 && goals.target != null) throw new TypeError("Two targets");
  const target = goals.target ?? (initial == null || initial === -1 ? true : ["=", first(), int(initial, 0, 30)]);
  const conditions = { prefix, finish, requirements, shields, target };
  for (const expr of allConditions(conditions)) check(expr);
  return structuredClone({ version: 1, board, limits, physics, conditions, order: order(requirements),
    groupBy: [first(), count("group", { cascade: 1 })], combos: total, steps });
}

export function allConditions({ prefix, finish, requirements, shields, target }) {
  return [...Object.values(prefix), ...Object.values(finish), ...requirements, ...shields.filter(x => x !== null), target];
}

// Goal changes are safe to replay. Changing the source or event generator
// requires new facts, even if two boards happen to have the same counts.
export function observationKey({ version, board, limits, physics }) {
  return JSON.stringify([version, board, limits.useRow0, physics]);
}
