import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { evaluateReference, replayPath, verifySolution } from "../../tools/solver_reference.mjs";
import { enumerateOracle } from "../../tools/solver_oracle.mjs";
import { compile, count, first, sum, variants } from "./language.mjs";
import { makePlan } from "./plan.mjs";
import { evaluator, solve, compare } from "./solver.mjs";
import { analyze } from "./bounds.mjs";
import { encodeCNF } from "./cnf.mjs";

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const example = read("example.json");
const original = example.board;
const cases = read("../../reports/solver-update-20260909/oracle-comparison.json").cases;
const blank = () => Array.from({ length: 6 }, () => Array(6).fill(-1));
const engine = (board, options = {}) => evaluator(makePlan(board, options));
const goal = (n, target) => {
  const options = structuredClone(example);
  options.specials[0].clearCount = n;
  options.initTargetCombo = target;
  return options;
};
const ids = group => group.cells.map(([r, c]) => r * 6 + c);

test("Web setup and handwritten DSL produce identical plans, groups and shortest representatives", () => {
  const direct = read("example.dsl.json");
  assert.deepEqual(makePlan(original, example), makePlan(original, direct));
  const a = solve(original, example);
  const b = solve(original, goal(20, 6));
  assert.deepEqual([a.complete, a.candidates, a.simulations, a.groupCount, a.top10.length], [true, 1508, 450, 14, 10]);
  assert.deepEqual([a.best.signature, a.best.steps, a.best.success], ["7|1", 1, true]);
  assert.deepEqual([b.best.signature, b.best.steps, b.best.success], ["6|2", 2, true]);
  assert.equal(a.bounds.totalUpper, 8);
  assert.equal(a.bounds.minimumFirstBeads, 23);
  assert.deepEqual(a.bounds.minimumByOrb, [6, 8, 0, 0, 0, 0]);
  assert.equal(new Set(a.top10.map(s => s.signature)).size, 10);
  for (const sol of a.top10) assert.ok(verifySolution(original, sol, example).legal);
  assert.deepEqual(original, direct.board);
});

test("1508 observations relabelled against four independent verifications, including two empty targets", () => {
  const scenarios = [goal(23, 7), goal(20, 6), goal(23, 6), goal(21, 7)];
  const compilers = scenarios.map(o => engine(original, o));
  const totals = [0, 0, 0, 0];
  const stats = compilers[0].enumerate((sol, facts) => {
    for (const [i, impl] of compilers.entries()) {
      const result = impl.assess(facts);
      const v = verifySolution(original, sol, scenarios[i]);
      assert.equal(v.legal, true);
      assert.equal(result.success, v.success);
      totals[i] += Number(result.success);
    }
  });
  assert.equal(stats.candidates, 1508);
  assert.deepEqual(totals, [10, 8, 0, 0]);
});

test("strict priorities, equal color sets and X1 each affect results independently", () => {
  const board = ["234523","234502","111101","452304","523452","500023"].map(r => Array.from(r, Number));
  const options = { maxSteps: 5, ruleProfile: structuredClone(example.ruleProfile) };
  const a = [[2,4],[2,5],[3,5],[4,5],[5,5],[5,4]], b = [[2,4],[1,4]];
  const fire = engine(board, options);
  assert.ok(compare(fire.verify(a), fire.verify(b)) < 0);
  options.ruleProfile.requirements.reverse();
  const water = engine(board, options);
  assert.ok(compare(water.verify(a), water.verify(b)) > 0);
  options.specials = [{ type: "equalFirst", equalOrbs: [0, 1] }];
  assert.deepEqual(engine(board, options).verify(a).shields, [true]);
  options.specials[0].equalOrbs = [3, 4];
  assert.deepEqual(engine(board, options).verify(a).shields, [false]);
  board[1][4] += 10;
  assert.equal(engine(board, options).verify(b).legal, false);
});

test("facts can change goals but cannot silently change board or elimination mechanics", () => {
  const facts = engine(original, example).observe([[4,2],[4,3]]);
  for (const plan of [makePlan(original, { ...example, skyfall: false }),
    makePlan(original, { ...example, ruleProfile: { orbRules: [{ minClear: 4 }] } }),
    makePlan(blank(), example)]) {
    assert.throws(() => evaluator(plan).assess(facts), /physics changed/);
    assert.throws(() => encodeCNF(plan, [facts]), /physics changed/);
  }
});

test("all eight shield ranks come from the order expressions", () => {
  for (let i = 0; i < 8; i++) {
    const shields = [4,2,1].map(bit => Boolean(bit & i));
    const result = engine(original, { goals: { shields } }).verify([[4,2],[4,3]]);
    assert.equal(result.rank[1], [0,1,2,4,3,5,6,7][i]);
  }
});

test("row0 only copies color, preserves N2 and cannot be revisited or used twice", () => {
  const board = structuredClone(original);
  board[0][0] = 101;
  board[1][0] = 2002;
  const impl = engine(board, { maxSteps: 4, skyfall: true });
  const path = [[0,0],[1,0],[1,1]];
  const v = verifySolution(board, { path }, { skyfall: true });
  const events = impl.observe(path);
  assert.equal(v.board[1][1], 2001);
  assert.deepEqual(events.group.map(ids), v.evaluation.batches.flatMap(b => b.groups.map(g => g.cellIds)));
  assert.equal(impl.verify([...path,[0,1]]).legal, false);
  assert.equal(impl.verify([[0,0]]).legal, false);
  assert.equal(impl.verify([[0,0],[0,1]]).legal, false);
  board[0][0] = 1;
  const exit = engine(board);
  assert.equal(exit.verify([[1,0],[0,1]]).legal, true);
  assert.equal(exit.verify([[1,0],[0,1],[1,2]]).legal, false);
  assert.equal(engine(board, { useRow0: false }).verify([[1,0],[0,1]]).legal, false);
});

test("START, END, X2, X1, revisits, invalid paths and final diagonal percentage", () => {
  const board = structuredClone(original);
  board[2][2] += 100;
  board[3][4] += 220;
  board[2][3] += 10;
  const options = { diagonal: "medium", diagonalLevels: { low: 20, medium: 50, high: 100 } };
  const impl = engine(board, options);
  const path = [[2,2],[3,3],[3,4]];
  assert.ok(impl.verify(path).legal);
  assert.ok(!engine(board, { ...options, diagonal: "low" }).verify(path).legal);
  assert.ok(solve(board, options).best);
  for (const bad of [[[2,2],[2,3],[3,4]], [[2,2],[3,4]], [[2,2],[3,3]], [[3,3],[3,4]],
    [[2,2],[3,3],[3,4],[3,3]]]) assert.equal(impl.verify(bad).legal, false);
  assert.ok(engine(original).verify([[2,2],[2,3],[2,2]]).legal);
  assert.throws(() => impl.verify([[0,0],[6,0]]), /coordinate/);
  assert.throws(() => impl.verify([]), /Empty/);
});

test("new shape and a relation involving paths, cascades, multiple colors and arithmetic are just data", () => {
  const board = blank();
  for (const [r, c] of [[3,0],[3,1],[4,1],[4,2]]) board[r][c] = 0;
  const custom = { ruleProfile: { orbRules: [{ clearMode: "connected" }] },
    goals: { shields: [[">=", first({ ...variants(["110", "011"]), orb: 0 }), 1]] } };
  assert.equal(engine(board, custom).verify([[3,0],[3,1]]).success, true);
  assert.equal(engine(board, { goals: custom.goals }).verify([[3,0],[3,1]]).success, false);
  const impl = engine(original, { ...example, goals: {
    hard: [["=", count("visit", { r: 4 }), 2]],
    requirements: [["and", ["=", sum("group", "size", { wave: 1, orb: 5 }), 3],
      ["=", first({ orb: [0, 1] }), ["*", 2, first({ orb: 0 })]],
      ["or", ["not", ["=", first(), 7]], ["=", ["+", first(), 1], 8]]]],
  } });
  assert.ok(impl.verify([[4,2],[4,3]]).success);
  assert.ok(!impl.verify([[4,2],[5,2]]).legal);
});

test("exact shapes, rectangle orientation, minimum 1..5 and a sixth attached bead", () => {
  for (const [type, rows] of [["t", ["111","010","010"]], ["l", ["111","001","001"]], ["cross", ["010","111","010"]]]) {
    const board = blank();
    rows.forEach((s, r) => [...s].forEach((v, c) => { if (v === "1") board[r+1][c] = 0; }));
    const opts = { specials: [{ type, orb: 0 }] };
    const path = type === "cross" ? [[1,1],[2,1]] : [[1,0],[1,1]];
    assert.ok(engine(board, opts).verify(path).success);
    board[type === "cross" ? 2 : 1][3] = 0;
    assert.ok(!engine(board, opts).verify(path).success);
  }
  for (let h = 3; h <= 5; h++) for (let w = 3; w <= 5; w++) {
    const board = blank();
    for (let r = 1; r <= h; r++) board[r].fill(1, 0, w);
    const ok = (m, n) => engine(board, { specials: [{ type: "rect", rectOrb: 1, rectM: m, rectN: n }] })
      .verify([[1,0],[1,1]]).success;
    assert.ok(ok(h, w));
    assert.equal(ok(w, h), w === h);
  }
  const board = blank();
  board[1].fill(1);
  for (let minClear = 1; minClear <= 5; minClear++) {
    const groups = engine(board, { ruleProfile: { orbRules: [{}, { minClear }] } }).observe([[1,0],[1,1]]).group;
    assert.deepEqual(groups.map(g => g.size), [6]);
  }
});

test("infeasibility, exhaustion and truncation stay distinct and preserve partial solutions", () => {
  const bad = solve(original, goal(21, 7));
  assert.equal(bad.allGoals, "impossible");
  assert.equal(bad.bounds.minimumFirstBeads, 23);
  assert.equal(bad.best.success, false);
  assert.equal(solve(original, goal(23, 6)).allGoals, "none_within_limit");
  const capped = solve(original, example, { maxNodes: 1 });
  assert.equal(capped.complete, false);
  assert.equal(capped.allGoals, "unknown");
  const failed = analyze(makePlan(original, { specials: [{ type: "rect", rectOrb: 1, rectM: 3, rectN: 4 }] }));
  assert.ok(failed.impossible);
  const board = structuredClone(original);
  board[1][0] += 100;
  board[5][5] += 200;
  assert.ok(analyze(makePlan(board)).impossible);
  const flex = { goals: { requirements: [["or", ["=", first(), 30], ["not", ["=", first(), 10]]]] } };
  assert.ok(!analyze(makePlan(original, flex)).impossible);
});

test("preflight respects N1, N2, row0 one replacement, minClear and no random refill", () => {
  const board = blank();
  board[1] = [0,0,1,1,1,1];
  board[0][0] = 0;
  assert.equal(analyze(makePlan(board)).totalUpper, 2);
  assert.equal(analyze(makePlan(board, { useRow0: false })).totalUpper, 1);
  board[1][2] = 2001;
  board[1][3] = 1001;
  board[0][0] = 10;
  const bounds = analyze(makePlan(board, { skyfall: true }));
  assert.deepEqual([bounds.initialUpper, bounds.totalUpper], [0, 1]);
});

test("conditional bounds conserve material, overlapping requirements and line geometry", () => {
  const board = blank();
  board[1].fill(1);
  board[2].fill(1, 0, 3);
  const options = { ruleProfile: { requirements: [{ orb: 1, size: 5, count: 1 }] },
    specials: [{ type: "cross", orb: 1 }] };
  const bound = analyze(makePlan(board, options));
  assert.deepEqual([bound.initialUpper, bound.goalInitialUpper, bound.minimumFirstBeads], [3, 2, 5]);
  assert.ok(!bound.impossible);
  options.ruleProfile.orbRules = [{}, { minClear: 4 }];
  assert.ok(analyze(makePlan(board, options)).impossible);
  options.ruleProfile.orbRules[1].clearMode = "connected";
  assert.ok(!analyze(makePlan(board, options)).impossible);
});

test("18 existing scenarios agree with exhaustive oracle on all group representatives", () => {
  for (const options of cases) {
    const result = solve(options.board, options);
    const oracle = enumerateOracle(options.board, options);
    assert.ok(result.complete && oracle.exhaustive);
    const list = rows => rows.map(s => [s.signature, s.rank]);
    assert.deepEqual(list(result.top10), list(oracle.top10), options.id);
    if (oracle.best?.success) assert.equal(result.bounds.impossible, false);
  }
});

test("500 mixed movement/settling comparisons, including known-witness safety of preflight", () => {
  let state = 20261217;
  const random = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  for (let i = 0; i < 500; i++) {
    const board = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () =>
      random(6) + (random(5) === 0 ? (random(2) + 1) * 1000 : 0)));
    const options = { skyfall: !!(i % 2), useRow0: true, diagonal: true, maxSteps: 4,
      ruleProfile: { orbRules: Array.from({ length: 6 }, () => ({
        minClear: 1 + random(5), clearMode: random(2) ? "line" : "connected",
      })) } };
    const path = [[[0,2],[1,1],[2,1]], [[3,2],[2,2],[1,2],[0,3]], [[2,3],[1,2],[1,3],[2,3]]][i % 3];
    const replay = replayPath(board, path, options);
    assert.ok(replay.legal);
    const ref = evaluateReference(replay.board, options);
    const events = engine(board, options).observe(path);
    assert.deepEqual(events.group.map(g => [g.wave, g.orb, ids(g)]),
      ref.batches.flatMap((batch, w) => batch.groups.map(g => [w, g.orb, g.cellIds])));
    options.initTargetCombo = ref.initialCombos;
    options.specials = [{ type: "clearCount", clearCount: ref.initialClearedCount }];
    options.goals = { requirements: ref.groups.map(g => [">=", first({ orb: g.orb, size: g.size }), 1]) };
    const result = analyze(makePlan(board, options));
    assert.ok(!result.impossible && ref.combos <= result.totalUpper && ref.initialCombos <= result.initialUpper);
    assert.ok(ref.combos <= result.goalTotalUpper && ref.initialCombos <= result.goalInitialUpper);
  }
});

test("grammar errors and fourth shield are rejected", () => {
  for (const expr of [["=", count("group", { colour: 1 }), 0], ["??", 1, 2], ["and", 1],
    ["<", true, 1], ["=", ["field", "wave"], 0], ["=", ["sum", "group", "missing", {}], 1]])
    assert.throws(() => compile(expr));
  assert.doesNotThrow(() => makePlan(original, { specials: Array(3).fill({ type: "cross" }) }));
  assert.throws(() => makePlan(original, { specials: Array(4).fill({ type: "cross" }) }), /three shield/);
  assert.throws(() => makePlan(original, { diagonal: "low" }));
  assert.throws(() => makePlan(original, { ruleProfile: { orbRules: [{ minClear: 0 }] } }));
  assert.throws(() => makePlan(original, { specials: [{ type: "unknown" }] }));
});

function checkCNF(plan, observations) {
  const formula = encodeCNF(plan, observations);
  const direct = evaluator(plan);
  for (const clause of formula.clauses) {
    assert.equal(new Set(clause.map(Math.abs)).size, 3);
    assert.ok(clause.every(v => Math.abs(v) <= formula.variables && v !== 0));
  }
  for (let i = 0; i < 2 ** formula.selector.length; i++) {
    const values = formula.assignment(i);
    const holds = lit => lit > 0 ? values[lit] : !values[-lit];
    const sat = formula.clauses.every(([a, b, c]) => holds(a) || holds(b) || holds(c));
    assert.equal(sat, i < observations.length && direct.assess(observations[i]).success, "selector " + i);
  }
  assert.match(formula.dimacs(), /^p cnf \d+ \d+$/m);
}

test("independent propagation on the exported DIMACS forces exactly the valid path selectors", () => {
  // Read only DIMACS. With selectors and padding assigned, gate equivalences
  // must propagate to a full model or contradiction without a guessed gate.
  const plan = makePlan(original, example), impl = evaluator(plan);
  const paths = [[[4,2],[4,3]], [[4,2],[5,2],[4,3]], [[4,3],[4,2]], [[0,0],[1,0],[0,0]], [[1,1],[1,2]]];
  const text = encodeCNF(plan, paths.map(p => impl.observe(p))).dimacs().trim().split("\n");
  const bits = text[0].split(" ").slice(4).map(Number);
  const [, , n, countClauses] = text.find(line => line.startsWith("p ")).split(" ");
  const clauses = text.filter(line => !/^[cp]/.test(line)).map(line => line.split(" ").slice(0, -1).map(Number));
  assert.equal(clauses.length, +countClauses);
  function propagate(index, pad) {
    const fixed = new Map(bits.map((id, i) => [id, Boolean(index & (1 << i))]));
    fixed.set(+n, Boolean(pad & 1));
    fixed.set(n - 1, Boolean(pad & 2));
    for (;;) {
      const before = fixed.size;
      let satisfied = true;
      for (const clause of clauses) {
        if (clause.some(lit => fixed.get(Math.abs(lit)) === (lit > 0))) continue;
        satisfied = false;
        const unknown = clause.filter(lit => !fixed.has(Math.abs(lit)));
        if (!unknown.length) return false;
        if (unknown.length === 1) fixed.set(Math.abs(unknown[0]), unknown[0] > 0);
      }
      if (satisfied) return true;
      assert.ok(fixed.size > before, "undetermined circuit");
    }
  }
  for (let i = 0; i < 8; i++) for (let pad = 0; pad < 4; pad++)
    assert.equal(propagate(i, pad), i === 0 || i === 2);
});

test("3-CNF on all 1508 paths and all unused selector indices agrees with direct evaluation", () => {
  const plan = makePlan(original, example), rows = [];
  evaluator(plan).enumerate((_, facts) => rows.push(facts));
  checkCNF(plan, rows);
});

test("3-CNF covers empty, illegal, singleton and mixed arithmetic/Boolean selections", () => {
  const plan = makePlan(original, { skyfall: true, diagonalPercent: 50, goals: {
    hard: [["<=", count("visit"), 3]],
    requirements: [["or", ["not", ["!=", ["+", first(), 1], 8]], ["<", first(), 4]]],
    shields: [[">=", ["*", first(), first()], 30], ["=", ["flag", [">", first(), 6]], 1]],
    target: [">", count("group"), 5],
  } });
  const impl = evaluator(plan);
  const paths = [[[4,2],[4,3]], [[1,1],[5,5]], [[0,1],[1,1],[0,1]], [[5,2],[4,3]], [[4,2],[5,2],[4,3]]];
  const rows = paths.map(path => impl.observe(path));
  for (const size of [0, 1, 2, 3, 5]) checkCNF(plan, rows.slice(0, size));
});
