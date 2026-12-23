import * as ort from "onnxruntime-web/wasm";
import {predict} from "../unified/learning/predict.mjs";
import {createBudget} from "../v4/timed.mjs";
import {searchV5} from "../v5/search.mjs";
import {features} from "./features.mjs";
import {weights} from "./weights.mjs";

export function estimate(x,model=weights){
  const [hidden,bias,outputs,base]=model;
  const result=base.slice();
  for(let i=0;i<hidden.length;i++){
    let z=bias[i];
    for(let j=0;j<x.length;j++)z+=hidden[i][j]*x[j];
    if(z>0)for(let k=0;k<3;k++)result[k]+=z*outputs[k][i];
  }
  return [Math.max(0,result[0]*10),Math.max(0,Math.min(1,result[1])),Math.max(0,Math.min(6,result[2]*6))];
}

export function allocation(options,best,passes){
  const solved=!!best?.success;
  const long=solved&&best.steps>Math.min(24,options.maxSteps*.6);
  const constrained=options.priority==="steps"||options.specials?.some(s=>s.type!=="none");
  return {
    width:passes===0?48:!solved?120:long?80:96,
    interval:passes===0?12:constrained&&!solved?4:8,
    repair: !solved ? .045 : long ? .17 : best.steps<=8 ? .04 : .09,
  };
}

export async function searchV51(q,session,{ms=3000,progress,now=()=>performance.now(),valueModel=weights,strategy}={}){
  const start=now(),o=q.options,control=createBudget(start,ms,now,progress);
  const shape=o.specials?.some(s=>["l","t","cross","rect"].includes(s.type));
  // Target construction is most expensive on shapes. Leave more time for
  // alternative routes on free boards, especially under a short step cap.
  const explore=shape ? .68 : o.ruleProfile?.requirements?.length ? .53 : o.maxSteps>40 ? .46 : .4;
  const hint=await predict({...o,board:q.board},(x,n)=>session.run({
    state_features:new ort.Tensor("float32",x,[n,882])
  }));
  const adaptive={start,control,hint,
    progress:p=>progress?.({...p,max:ms}),
    allocate:(best,passes)=>{
      const policy=allocation(o,best,passes);
      if(strategy&&best?.success)policy.repair=strategy.repair;
      return policy;
    },
    canInfer:(stats,left)=>stats.inferenceMs<ms*.08 && left>Math.max(12,2*stats.inferenceMs/(stats.batches||1)),
    value(plan,t,ev,affinity,short){
      const [combos,hit,moves]=estimate(features(plan,t,ev,affinity),valueModel);
      return 15*(combos-ev.combos)+24*hit-(short?3:1)*moves;
    }
  };
  const raw=await searchV5(q,session,{ms,now,explore:strategy?.explore??explore,adaptive});
  return {...raw,control,outcome:raw.candidates.some(y=>y.success)?"witness":raw.outcome};
}
