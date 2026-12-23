import { readFileSync } from "node:fs";
import { search } from "./search.mjs";
import { supplement } from "./proof.mjs";
import { simulator } from "../events.mjs";
import { makePlan } from "../plan.mjs";
import { grid } from "./moves.mjs";

const args = process.argv.slice(2);
const prove = args[0] === "--prove";
if (prove) args.shift();
const [input, steps, nodes, ...rest] = args;
if (rest.length) throw new Error("Usage: node cli.mjs [--prove] [request.json] [maxSteps] [maxNodes]");
const options = JSON.parse(readFileSync(input ?? new URL("../example.json",import.meta.url), "utf8").replace(/^\uFEFF/,""));
options.maxSteps = Number(steps ?? (input ? options.maxSteps : 30) ?? 30);
const result = search(options.board,options,{
  maxNodes: Number(nodes ?? options.maxNodes ?? 50000), seed: options.searchSeed ?? 20261217,
});
if (prove) result.supplement = supplement(options.board,options,result);
// Keep the budgeted ranking intact. Expose the shortest full match separately
// with its exact pre-clear board, including goals reached outside the shortlist.
const witness = result.supplement?.witness ?? result.shortest;
if (witness) {
  const sim = simulator(makePlan(options.board,options));
  const {cells} = sim.move(witness.path);
  result.route = {
    steps:witness.steps, shortestProven:result.supplement?.shortestProven ?? result.shortestProven,
    combos:witness.signature.replace("|","+"), path:witness.path.map(({r,c})=>[r,c]),
    goal:grid(cells), groups:sim.settle(cells),
  };
} else result.route = null;
console.log(JSON.stringify(result,null,2));
