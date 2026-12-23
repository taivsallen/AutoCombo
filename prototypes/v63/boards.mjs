import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {fresh,identity} from "../v62/boards.mjs";
import {fixtures} from "../unified/routes/fixtures.mjs";

// Reject proven infeasibility before any solver is run. Keep the first
// admissible seed in each family, without looking at engine results.
function fixture(seed,family,withTarget){
  for(let attempt=0;attempt<100;attempt++){
    const o=scenario(seed+attempt*1280+family).options;
    const targets=withTarget?[null,o.initTargetCombo]:[null];
    if(targets.every(initTargetCombo=>!analyze(makePlan(o.board,{...o,initTargetCombo,maxSteps:30})).impossible))return o;
  }
  throw Error("No admissible scenario");
}
const known=new Set([...fresh,...fixtures.map(f=>f.options)].map(identity));
export const holdout=[19,2,3,5,9,10,14,18].map((family,i)=>{
  const o=fixture(1621000000+20*i,family,false);
  o.id="unseen-"+["normal","row0","marks","ordered","L","T","connected","double"][i];
  if(i===0)o.skyfall=false;
  if(known.has(identity(o)))throw Error("Duplicate final fixture");
  known.add(identity(o));
  return o;
});
export const rotating=Array.from({length:64},(_,i)=>{
  const o=fixture(1740000000+20*i,[0,3,1,5,7,8,14,10][i%8],true);
  o.id="gate-"+i;
  if(known.has(identity(o)))throw Error("Duplicate promotion fixture");
  known.add(identity(o));
  return o;
});
export const reserved=[...holdout,...rotating];
export function gateBoards(round,fixed){
  const pick=(n,i)=>n[(round*3+i)%n.length];
  return [...fixed.slice(0,4),...Array.from({length:4},(_,i)=>pick(rotating,i))];
}
