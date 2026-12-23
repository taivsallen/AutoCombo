import {fixtures} from "../unified/routes/fixtures.mjs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {fresh,identity} from "../v62/boards.mjs";
import {reserved} from "../v63/boards.mjs";
import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
export const blocked=new Set([...fixtures.map(f=>f.options),...fresh,...reserved].map(identity));
export const added=[0,2,3,5,7,8,14,18].map((family,i)=>{
  for(let k=0;k<100;k++){
    const o=scenario(1872000000+i*20+family+1280*k).options;
    o.id="v7-"+["normal","row0","marks","ordered","equal","cross","mixed","double"][i];
    o.initTargetCombo=null;o.priority="combo";
    if(blocked.has(identity(o))||analyze(makePlan(o.board,{...o,maxSteps:30})).impossible)continue;
    blocked.add(identity(o));return o;
  }
  throw Error("No eligible V7 holdout");
});
