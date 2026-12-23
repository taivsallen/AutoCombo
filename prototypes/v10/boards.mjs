import {blocked as old,diagnostics as prior,reverseBoard} from "../v9/boards.mjs";
import {identity} from "../v62/boards.mjs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
export {reverseBoard};
export const blocked=new Set(old);
export const added=[0,1,2,3,4,5,6,7,8,9,10,11,12,14,15,18].map((family,i)=>{
  for(let j=0;j<100;j++){
    const {options:o,family:name}=scenario(2100000000+i*20+family+1280*j);
    o.id="v10-"+name;o.priority="combo";
    if(i%2===0)o.initTargetCombo=null;
    if(blocked.has(identity(o))||analyze(makePlan(o.board,{...o,maxSteps:30})).impossible)continue;
    blocked.add(identity(o));return o;
  }
  throw Error("No V10 fixture");
});
export const diagnostics=[...prior,...Array.from({length:10},(_,i)=>{
  const e=reverseBoard(1040071+i,[10,20,30,50,80][i%5]);
  if(blocked.has(identity(e.o)))throw Error("Duplicate reverse fixture");
  blocked.add(identity(e.o));return e;
})];
