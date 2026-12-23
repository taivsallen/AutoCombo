import { writeFileSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fixtures, local, verified } from "./fixtures.mjs";
import { supplement } from "./proof.mjs";
import { replayPath } from "../../../tools/solver_reference.mjs";

const raw = JSON.parse(readFileSync(local("prototype-results.json"),"utf8"));
const certificates = [];
for (const {options:o,key} of fixtures) {
  if (o.maxSteps !== 30) continue;
  const both = raw.results.filter(r => r.key.split("/")[0] === o.id);
  assert.equal(both.length,2);
  if (both.every(r=>r.shortestProven || r.bounds.impossible)) continue;
  const started = performance.now();
  const primary = both.find(r=>r.key===key);
  const result = supplement(o.board,o,primary);
  const ms = Math.round(performance.now()-started);
  for (const [i,trial] of result.extra.entries()) if (trial.witness) {
    verified(o,[trial.witness],true);
    assert.deepEqual(replayPath(o.board,trial.witness.path,o).board,primary.targets.boards[i].board);
  }
  verified(o,[result.witness],true);
  certificates.push({id:o.id,incumbent:primary.shortest?.steps ?? null,ms,...result});
  console.log(key,ms,result.nodes,result.exhaustedThrough,result.witness.steps,result.shortestProven);
}
writeFileSync(local("certificates.json"),JSON.stringify(certificates,null,2)+"\n");
