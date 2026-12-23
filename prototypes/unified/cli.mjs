import { readFileSync } from "node:fs";
import { makePlan } from "./plan.mjs";
import { evaluator, solve } from "./solver.mjs";
import { analyze } from "./bounds.mjs";
import { encodeCNF } from "./cnf.mjs";

const args = process.argv.slice(2);
const mode = args[0]?.startsWith("--") ? args.shift() : "--solve";
if (args.length > 1 || !["--solve", "--plan", "--bounds", "--events", "--cnf"].includes(mode))
  throw new Error("Usage: node cli.mjs [--solve|--plan|--bounds|--events|--cnf] [input.json]");
const options = JSON.parse(readFileSync(args[0] ?? new URL("example.json", import.meta.url), "utf8").replace(/^\uFEFF/, ""));
const plan = makePlan(options.board, options);
const engine = evaluator(plan);
const output = data => console.log(JSON.stringify(data, null, 2));
const budget = { maxNodes: options.maxNodes ?? 100000 };

if (mode === "--plan") output(plan);
else if (mode === "--bounds") output(analyze(plan));
else if (mode === "--cnf") {
  const observations = [];
  if (options.paths) {
    for (const path of options.paths) observations.push(engine.observe(path));
  } else {
    const stats = engine.enumerate((_, facts) => observations.push(facts), budget);
    if (!stats.complete) throw new Error("Incomplete enumeration. Reduce maxSteps or raise maxNodes before exporting.");
  }
  process.stdout.write(encodeCNF(plan, observations).dimacs());
} else if (mode === "--events" && options.paths) {
  output(options.paths.map(path => {
    const events = engine.observe(path);
    return { events, result: engine.assess(events) };
  }));
} else {
  const result = solve(options.board, options, budget);
  if (mode === "--events") output(result.best ? engine.observe(result.best.path) : null);
  else output(result);
}
