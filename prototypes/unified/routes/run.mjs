import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { evaluateReference, replayPath } from "../../../tools/solver_reference.mjs";
import { fixtures, local, config, verified } from "./fixtures.mjs";
import { search } from "./search.mjs";

const results = [];
function run(o) {
  return search(o.board, o, { maxNodes: config.maxNodes, seed: o.searchSeed ?? 20261217 });
}
run(fixtures[0].options);
for (const { options, key, digest } of fixtures) {
  const start = performance.now();
  const raw = run(options);
  const ms = +(performance.now() - start).toFixed(2);
  assert.ok(raw.nodes <= config.maxNodes);
  const list = verified(options, raw.top10, true);
  assert.equal(new Set(list.map(s => s.signature)).size, list.length);
  const shortest = raw.shortest ? verified(options, [raw.shortest], true)[0] : null;
  assert.equal(!!shortest, list.some(s => s.success));
  for (const t of raw.targets.boards) {
    const evaluated = evaluateReference(t.board, options);
    assert.ok(evaluated.success, "unqualified target " + key);
    assert.equal(evaluated.initialCombos + "|" + evaluated.skyfallCombos, t.signature);
    assert.deepEqual(t.board[0], options.board[0]);
  }
  const reached = raw.exact.reached;
  if (reached) {
    const witness = replayPath(options.board, reached.path, options);
    assert.ok(witness.legal);
    assert.deepEqual(witness.board, raw.targets.boards[reached.index].board);
  }
  console.log(results.length + 1, key, ms, raw.exact.status, shortest?.steps, raw.shortestProven,
    list[0]?.signature, list[0]?.steps, raw.beam.depth);
  results.push({ key, digest, ms, ...raw, top10: list, shortest, best: list[0] ?? null,
    bestStage: raw.best?.stage, shortestStage: raw.shortest?.stage });
}
writeFileSync(local("prototype-results.json"), JSON.stringify({
  node: process.version, config: { maxNodes: config.maxNodes }, results,
}) + "\n");
