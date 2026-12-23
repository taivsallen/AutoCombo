import {compare} from "../unified/solver.mjs";
import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
import {grid} from "../unified/routes/moves.mjs";
import {supplement} from "../unified/routes/proof.mjs";
import {order as rankSolutions} from "../../src/solver/unifiedSearch.js";

// Optional proof is separate from the timed competition. Preserve every
// winning group when an additional, shorter witness is discovered.
export function finishV4(q,raw,control){
  const plan=makePlan(q.board,q.options),bounds=analyze(plan);
  if(!q.prove||bounds.impossible){
    return {candidates:raw.candidates,outcome:bounds.impossible?"impossible":raw.outcome};
  }
  const pool=new Map(control.pool);
  const shortest=[...pool.values()].filter(y=>y.success).sort((a,b)=>a.steps-b.steps||compare(a,b))[0];
  const proof=supplement(q.board,q.options,{
    shortest,shortestProven:shortest?.steps===1,bounds,proof:{status:"budget",exhaustedThrough:0},
    targets:{boards:(q.proofTargets??[]).slice(0,10).map(t=>({board:grid(t.cells)}))}
  });
  const y=proof.witness;
  if(y&&(!pool.has(y.signature)||compare(y,pool.get(y.signature))<0))pool.set(y.signature,y);
  const rank=(a,b)=>rankSolutions(q.options,a,b);
  const candidates=[...pool.values()].sort(rank).slice(0,10).map(c=>({
    ...c,shortestProven:!!proof.shortestProven&&c.success&&c.steps===y?.steps
  }));
  return {candidates,outcome:y?"witness":raw.outcome,extraNodes:proof.nodes};
}
