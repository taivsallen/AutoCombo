import { compile } from "./language.mjs";
import { allConditions, observationKey } from "./plan.mjs";

// A finite relation of observations, indexed by the binary path selector.
// Only count/sum columns are grounded. Arithmetic, comparisons and Boolean
// connectives are bit-blasted to gates, then encoded by Tseitin equivalences.
export function encodeCNF(plan, observations) {
  const source = observationKey(plan);
  if (observations.some(row => row.source !== source)) throw new Error("Board or physics changed. Regenerate observations.");
  const clauses = [[1]], gates = [], memo = new Map();
  const width = Math.ceil(Math.log2(Math.max(2, observations.length)));
  const selector = Array.from({ length: width }, (_, i) => i + 2);
  let variables = width + 1;

  const and = (a, b) => {
    if (a === -1 || b === -1 || a === -b) return -1;
    if (a === 1 || a === b) return b;
    if (b === 1) return a;
    const key = Math.min(a, b) + "," + Math.max(a, b);
    if (memo.has(key)) return memo.get(key);
    const g = ++variables;
    clauses.push([-g, a], [-g, b], [g, -a, -b]);
    gates.push([g, a, b]);
    memo.set(key, g);
    return g;
  };
  const or = (a, b) => -and(-a, -b);
  const xor = (a, b) => and(or(a, b), -and(a, b));
  const at = (bits, i) => bits[i] ?? -1;
  const constant = n => [...n.toString(2)].reverse().map(bit => bit === "1" ? 1 : -1);
  function add(x, y) {
    let carry = -1;
    const z = [];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const a = at(x, i), b = at(y, i), ab = xor(a, b);
      z.push(xor(ab, carry));
      carry = or(and(a, b), and(ab, carry));
    }
    if (carry !== -1) z.push(carry);
    return z;
  }
  function multiply(x, y) {
    return y.reduce((acc, bit, i) => bit === -1 ? acc :
      add(acc, [...Array(i).fill(-1), ...x.map(a => and(a, bit))]), [-1]);
  }
  function compare(x, y, op) {
    let eq = 1, lt = -1;
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const a = at(x, i), b = at(y, i), same = -xor(a, b);
      eq = and(eq, same);
      lt = or(and(-a, b), and(same, lt));
    }
    return { "=": eq, "!=": -eq, "<": lt, ">=": -lt, ">": and(-lt, -eq), "<=": or(lt, eq) }[op];
  }

  const columns = new Map();
  function column(expr) {
    const key = JSON.stringify(expr);
    if (columns.has(key)) return columns.get(key);
    const fn = compile(expr, "int");
    const rows = observations.map(row => constant(fn(row)));
    const bits = Array.from({ length: rows.reduce((w, r) => Math.max(w, r.length), 1) }, (_, bit) => {
      let layer = rows.map(row => at(row, bit));
      for (const s of selector) {
        const next = [];
        for (let i = 0; i < layer.length; i += 2) {
          const a = layer[i], b = layer[i + 1] ?? a;
          next.push(a === b ? a : or(and(-s, a), and(s, b)));
        }
        layer = next;
      }
      return layer[0] ?? -1;
    });
    columns.set(key, bits);
    return bits;
  }
  function circuit(expr) {
    if (typeof expr === "boolean") return expr ? 1 : -1;
    if (typeof expr === "number") return constant(expr);
    const [op, ...children] = expr;
    if (op === "count" || op === "sum") return column(expr);
    const args = children.map(circuit);
    switch (op) {
      case "and": return args.reduce(and);
      case "or": return args.reduce(or);
      case "not": return -args[0];
      case "flag": return [args[0]];
      case "+": return add(...args);
      case "*": return multiply(...args);
      default: return compare(...args, op);
    }
  }
  const roots = [compare(selector, constant(observations.length), "<"),
    ...allConditions(plan.conditions).map(circuit)];
  for (const root of new Set(roots)) if (root !== 1) clauses.push([root]);

  // Pad short clauses to exactly three distinct variables. Every choice for
  // these two free variables gives the same answer for the original formula.
  const x = ++variables, y = ++variables;
  const triples = clauses.flatMap(c => c.length === 3 ? [c] :
    c.length === 2 ? [[...c, x], [...c, -x]] :
      [[...c, x, y], [...c, x, -y], [...c, -x, y], [...c, -x, -y]]);
  function assignment(index) {
    const values = new Uint8Array(variables + 1);
    const read = lit => lit > 0 ? values[lit] : 1 - values[-lit];
    values[1] = 1;
    selector.forEach((id, bit) => { values[id] = Math.floor(index / 2 ** bit) % 2; });
    for (const [id, a, b] of gates) values[id] = read(a) & read(b);
    return values;
  }
  function dimacs() {
    return [
      "c selector LSB first " + selector.join(" "),
      ...observations.map(({ visit }, i) => "c path " + i + " " + visit.map(v => v.id).join(" ")),
      "p cnf " + variables + " " + triples.length,
      ...triples.map(c => c.join(" ") + " 0"), "",
    ].join("\n");
  }
  return { variables, selector, clauses: triples, roots, assignment, dimacs };
}
