import * as ort from "onnxruntime-web/wasm";
import {searchV51} from "../v51/search.mjs";
import {createBudget} from "../v4/timed.mjs";
import {order} from "../unified/learning/explore.mjs";
import {trees} from "./tree.mjs";

export const arms=[
  {name:"balanced",tree:.10},
  {name:"explore",tree:.23,explore:.35,repair:.06},
  {name:"shorten",tree:.06,explore:.44,repair:.24}
];
export function category(o){
  const needs=o.specials?.some(s=>s.type!=="none")||o.ruleProfile?.requirements?.length;
  return [o.priority,o.maxSteps>40?"long":"short",needs?"constrained":"free"].join("-");
}
export function choose(table,o){
  const scores=table[category(o)]??[0,0,0];
  return scores.indexOf(Math.max(...scores));
}
export function learn(table,o,outcomes){
  const key=category(o),old=table[key]??[0,0,0];
  // Paired full-feedback bandit. Keep ties neutral; an empty search loses to any legal path.
  table[key]=outcomes.map((y,i)=>.9*old[i]+outcomes.reduce((sum,z)=>
    sum+(y&&z?Math.sign(order(o,z,y)):Number(!!y)-Number(!!z)),0)/2);
}

export async function searchV6(q,session,{valueModel,table={},arm=choose(table,q.options),noTree=false,ms=3000,now=()=>performance.now()}={}){
  const start=now(),control=createBudget(start,ms,now),strategy=arms[arm];
  if(!strategy)throw Error("Unknown V6 allocation");
  const base=await searchV51(q,session,{ms:noTree?ms:ms*(1-strategy.tree),now,valueModel,
    strategy:arm===0?undefined:strategy});
  const before=base.candidates[0];
  const baseBest=before?{combos:before.combos,steps:before.steps,success:before.success,rank:before.rank}:null;
  if(noTree)return {...base,stats:{...base.stats,baseBest,arm:strategy.name,treeBatches:0,treeLeaves:0}};
  let batches=0,leaves=0;
  const infer=async xs=>{
    const inputs=new Float32Array(xs.length*882);
    xs.forEach((x,i)=>inputs.set(x,i*882));
    const output=await session.run({state_features:new ort.Tensor("float32",inputs,[xs.length,882])});
    const values=new Float32Array(xs.length*12);
    for(let i=0;i<xs.length;i++){
      values.set(output.policy_logits.data.subarray(i*8,i*8+8),12*i);
      values.set(output.value_vector.data.subarray(i*4,i*4+4),12*i+8);
    }
    batches++;leaves+=xs.length;
    return values;
  };
  try{
    for(const y of base.candidates)control.offer(y);
    if(base.candidates.length){
      await trees([{options:q.options,seed:q.seed,baseline:base.candidates[0]}],infer,
        {iterations:1024,parallel:16,check:control.check,offer:control.offer});
    }
  }catch(e){if(e!==control.stop)throw e;}
  const ranked=[...control.pool.values()].sort((a,b)=>order(q.options,a,b)).slice(0,10);
  return {candidates:ranked.length?ranked:base.candidates,
    stats:{...base.stats,baseBest,arm:strategy.name,treeBatches:batches,treeLeaves:leaves}};
}
