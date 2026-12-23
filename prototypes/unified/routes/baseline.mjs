// Read the live Web core with the same offline loader and options as the short-path benchmark.
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { loadWebSolver } from "../../../tools/load_web_solver.mjs";
import { config, fixtures, local, verified } from "./fixtures.mjs";

const web = await loadWebSolver();
async function run({ options: o, webSearchHint }) {
  const cfg = { ...config, maxSteps: o.maxSteps, hardStepLimit: o.maxSteps,
    hardStepLimitEnabled: true, searchSeed: o.searchSeed ?? 20261217 };
  return web.beamSolve(structuredClone(o.board), cfg, webSearchHint, "free", "combo",
    o.skyfall, o.diagonal, structuredClone(o.specials), o.initTargetCombo, o.useRow0,
    structuredClone(o.ruleProfile));
}
const results = [];
await run(fixtures[0]);
for (const fixture of fixtures) {
  const { key, digest, options } = fixture;
  const started = performance.now();
  const raw = await run(fixture);
  const ms = +(performance.now() - started).toFixed(2);
  const native = verified(options, raw.topCombos);
  const head = raw.path?.length ? verified(options, [raw])[0] : null;
  results.push({ key, digest, ms, nodes: raw.nodesExpanded, native, head,
    reported: raw.topCombos.map(s => [s.initialCombos, s.combos - s.initialCombos, s.path.length - 1]) });
  console.log(results.length, key, ms, raw.nodesExpanded, native[0]?.signature, native[0]?.steps);
}
writeFileSync(local("web-results.json"), JSON.stringify({
  sha256: web.sourceMetadata.sha256, config, node: process.version, results,
}) + "\n");
