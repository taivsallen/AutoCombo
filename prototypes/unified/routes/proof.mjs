import { makePlan } from "../plan.mjs";
import { focus } from "./focus.mjs";
import { deepen } from "./deepen.mjs";
import { reverseProof } from "./reverse.mjs";
import { searchPolicy } from "./policy.mjs";

// Separate work from the fixed-budget run. Never feed these paths into the
// comparison. A longer step ceiling cannot invalidate a minimum proved below
// the shorter ceiling with identical movement and goal predicates.
export function supplement(board,options,result) {
  const plan = makePlan(board,options);
  const policy = searchPolicy(options);
  const extra = [], layers = [];
  let witness = result.shortest;
  const finish = (shortestProven, exhaustedThrough, method, nodes = 0) => ({
    method, extra, layers, witness, shortestProven, exhaustedThrough,
    nodes: nodes + extra.reduce((sum,s)=>sum+s.nodes,0) + layers.reduce((sum,s)=>sum+s.nodes,0),
  });
  if (result.shortestProven || result.bounds.impossible || result.proof.status === "exhausted")
    return finish(result.shortestProven,result.proof.exhaustedThrough,result.proof.status);
  if (!witness) {
    for (const {board:goal} of result.targets.boards) {
      const trial = focus(plan,goal,policy.focusNodes);
      extra.push(trial);
      if (trial.witness && (!witness || trial.witness.steps < witness.steps)) witness = trial.witness;
    }
    // Dense, unmarked three-clear boards may be much cheaper to solve in
    // reverse. Unsupported shapes/limits fall back to the general verifier.
    let work = policy.reverseNodes;
    for (let d=1; d < (witness?.steps ?? plan.limits.maxSteps+1) && work>0; d++) {
      let layer;
      try {
        layer = reverseProof(board,{ ...options,maxSteps:d },null,{maxNodes:work});
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        break;
      }
      const { witness: found, ...stats } = layer;
      layers.push({depth:d,...stats});
      work -= layer.nodes;
      if (found) witness = found;
      if (found || !layer.complete) break;
    }
    const through = layers.filter(l=>l.complete && l.depth !== witness?.steps).at(-1)?.depth ?? 0;
    if (witness && through >= witness.steps-1) return finish(true,through,"reverse");
  }
  const verified = deepen(board,options,witness,policy.depthNodes);
  witness = verified.witness;
  return finish(verified.shortestProven,verified.exhaustedThrough,"depth",verified.nodes);
}
