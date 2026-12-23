import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { verifySolution } from "../../../tools/solver_reference.mjs";
import { evaluator, compare } from "../solver.mjs";
import { makePlan } from "../plan.mjs";

export const local = name => new URL(name, import.meta.url);
export const hash = data => createHash("sha256").update(data).digest("hex");
export const snapshot = JSON.parse(readFileSync(local("../comparison.json"), "utf8"));
export const config = snapshot.config;
export const fixtures = snapshot.runs.flatMap(({ input, hash: digest, webSearchHint }, i) => {
  assert.equal(hash(JSON.stringify(input.board)), digest);
  return (i % 2 ? [80, 30] : [30, 80]).map(maxSteps => ({
    options: { ...input, maxSteps }, digest, webSearchHint,
    key: input.id + "/" + maxSteps,
  }));
});

export function verified(options, list, strict = false) {
  const checker = evaluator(makePlan(options.board, options));
  return list.map(candidate => {
    const reference = verifySolution(options.board, candidate, options);
    const replay = checker.verify(candidate.path);
    assert.equal(replay.legal, reference.pathLegal && candidate.path.length > 1, options.id);
    if (replay.legal) {
      assert.equal(replay.initialCombos, reference.evaluation.initialCombos);
      assert.equal(replay.combos, reference.evaluation.combos);
      assert.equal(replay.success, reference.evaluation.success);
      assert.deepEqual(replay.requirements, reference.evaluation.requirements.map(r => r.satisfied));
      assert.deepEqual(replay.shields, reference.evaluation.specials.map(r => r.satisfied));
    }
    if (strict) {
      assert.ok(reference.legal && replay.legal, JSON.stringify(reference.errors));
      assert.deepEqual(candidate.rank, replay.rank);
      assert.equal(candidate.success, replay.success);
      assert.equal(candidate.signature, replay.signature);
    }
    return { ...replay, errors: [...new Set([...replay.errors, ...reference.errors])],
      path: replay.path.map(({ r, c }) => [r, c]) };
  });
}

export const best = list => list.filter(s => s.legal).sort(compare)[0] ?? null;
export const shortest = list => list.filter(s => s.success).sort((a, b) => a.steps - b.steps || compare(a,b))[0] ?? null;
