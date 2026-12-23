// The only expression grammar. A plan is data, with no callbacks or eval().
export const count = (table, where = {}) => ["count", table, where];
export const sum = (table, field, where = {}) => ["sum", table, field, where];
export const first = (filter = {}) => count("group", { wave: 0, ...filter });
export const firstSize = sum("group", "size", { wave: 0 });
export const steps = count("visit", { first: 0 });
export const diagonals = count("visit", { diagonal: 1 });
export const total = count("group");

const fields = {
  visit: ["id", "r", "c", "first", "last", "diagonal", "adjacent", "empty",
    "x", "start", "end", "top", "fromTop", "originTop"],
  group: ["wave", "cascade", "orb", "size", "width", "height", "mask", "pattern"],
};
const operators = new Set(["and", "or", "not", "flag", "=", "!=", "<", "<=", ">", ">=", "+", "*"]);

export function check(expr, expected = "bool", localFields = [], depth = 0) {
  if (depth > 64) throw new RangeError("expression nesting exceeds 64");
  const bad = () => { throw new TypeError("Invalid " + expected + " expression " + JSON.stringify(expr)); };
  if (Number.isSafeInteger(expr) && expr >= 0 && expected === "int") return;
  if (typeof expr === "boolean" && expected === "bool") return;
  if (!Array.isArray(expr)) bad();
  const [op, ...args] = expr;
  if (op === "field") {
    if (expected !== "int" || args.length !== 1 || !localFields.includes(args[0])) bad();
    return;
  }
  if (op === "count" || op === "sum") {
    const schema = Object.hasOwn(fields, args[0]) && fields[args[0]];
    const where = args.at(-1);
    if (localFields.length || expected !== "int" || !schema || typeof args[0] !== "string" ||
        args.length !== (op === "sum" ? 3 : 2) || (op === "sum" && !schema.includes(args[1])) ||
        !where || typeof where !== "object" || Array.isArray(where)) bad();
    for (const [key, v] of Object.entries(where)) {
      const choices = Array.isArray(v) ? v : [v];
      if (!schema.includes(key) || !choices.length || choices.some(x => !Number.isSafeInteger(x) || x < 0)) bad();
    }
    return;
  }
  const logical = ["and", "or", "not", "flag"].includes(op);
  if (!operators.has(op) || expected !== (["+", "*", "flag"].includes(op) ? "int" : "bool") ||
      (op === "not" || op === "flag" ? args.length !== 1 : logical ? args.length < 1 : args.length !== 2)) bad();
  for (const arg of args) check(arg, logical ? "bool" : "int", localFields, depth + 1);
}

function integer(n) {
  if (!Number.isSafeInteger(n)) throw new RangeError("integer outside safe range");
  return n;
}

// Compile once per query. Local physics predicates and global goals share operators.
export function compile(expr, type = "bool", locals = []) {
  check(expr, type, locals);
  function build(node) {
    if (!Array.isArray(node)) return () => node;
    const [op, ...args] = node;
    if (op === "field") return row => row[args[0]];
    if (op === "count" || op === "sum") {
      const entries = Object.entries(args.at(-1));
      return facts => {
        let n = 0;
        rows: for (const row of facts[args[0]]) {
          for (const [key, value] of entries) {
            if (Array.isArray(value) ? !value.includes(row[key]) : value !== row[key]) continue rows;
          }
          n += op === "count" ? 1 : row[args[1]];
        }
        return integer(n);
      };
    }
    const children = args.map(build);
    const [a, b] = children;
    switch (op) {
      case "and": return row => children.every(fn => fn(row));
      case "or": return row => children.some(fn => fn(row));
      case "not": return row => !a(row);
      case "flag": return row => Number(a(row));
      case "=": return row => a(row) === b(row);
      case "!=": return row => a(row) !== b(row);
      case "<": return row => a(row) < b(row);
      case "<=": return row => a(row) <= b(row);
      case ">": return row => a(row) > b(row);
      case ">=": return row => a(row) >= b(row);
      case "+": return row => integer(a(row) + b(row));
      case "*": return row => integer(a(row) * b(row));
    }
  }
  return build(expr);
}

// A group's location and translation-normalized shape both fit into 30 bits.
export function pattern(cells) {
  const top = Math.min(...cells.map(([r]) => r));
  const left = Math.min(...cells.map(([, c]) => c));
  return cells.reduce((mask, [r, c]) => mask | (1 << ((r - top) * 6 + c - left)), 0);
}

export function variants(rows, reflect = true) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 5 || !rows[0]?.length ||
      rows[0].length > 6 || rows.some(row => typeof row !== "string" ||
        row.length !== rows[0].length || !/^[01]+$/.test(row))) throw new TypeError("Invalid shape");
  const cells = rows.flatMap((row, r) => [...row].flatMap((x, c) => x === "1" ? [[r, c]] : []));
  if (!cells.length) throw new TypeError("Empty shape");
  const masks = new Set();
  for (const sign of reflect ? [1, -1] : [1]) {
    let points = cells.map(([r, c]) => [r, sign * c]);
    for (let turn = 0; turn < 4; turn++) {
      if (Math.max(...points.map(([r]) => r)) - Math.min(...points.map(([r]) => r)) < 5)
        masks.add(pattern(points));
      points = points.map(([r, c]) => [c, -r]);
    }
  }
  return { size: cells.length, pattern: [...masks].sort((a, b) => a - b) };
}
