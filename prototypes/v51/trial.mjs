import {fixtures,verified} from "../unified/routes/fixtures.mjs";
import {guidance} from "../unified/learning/guide.mjs";
import {createBudget,timedSearch} from "../v4/timed.mjs";
import {searchV5} from "../v5/search.mjs";
import {searchV51} from "./search.mjs";
import {searchV61} from "../v61/search.mjs";
import {searchV6} from "../v6/search.mjs";

export const ids=["ordinary-1","ordinary-2","no_diagonal-1","no_skyfall-1","row0_start-1","start_end_markers-1","ordered_requirements-1","shape_shields-1"];
export const names=["plain","v4","v5","v51"];
export const labels={plain:"無模型 V4",v4:"有模型 V4",v5:"V5",v51:"V5.1",v6:"V6",swap:"V5.1＋V6 模型",noTree:"V6 關閉 PUCT",fixed:"V6 固定 balanced",v61:"V6.1"};
export const ablations=["v51","swap","noTree","fixed","v6","v61"];
export function repeated(smoke=false){
  const base=schedule(smoke,ablations),jobs=[];
  for(let rep=0;rep<(smoke?1:3);rep++){
    for(let i=0;i<base.length;i+=6){
      const group=base.slice(i,i+6);
      for(let j=0;j<6;j++)jobs.push({...group[(j+2*rep)%6],rep:rep+1,seed:20261217+rep});
    }
  }
  return jobs;
}

export function schedule(smoke=false,engines=names){
  const jobs=[];
  for(const [i,id] of (smoke?ids.slice(0,1):ids).entries())for(const maxSteps of [30,80]){
    const options={...fixtures.find(f=>f.options.id===id).options,maxSteps,priority:"combo",initTargetCombo:null};
    for(let j=0;j<engines.length;j++){
      const name=engines[(i*(engines.length/2)+Number(maxSteps===80)+j)%engines.length];
      jobs.push({name,options});
    }
  }
  return jobs;
}

export async function runTrial(name,o,budget,model,{interval=4,valueModel,seed=20261217,table,horizon,v62,spatial,noReverse,v63,feedback,trust}={}){
  const q={board:o.board,options:o,priority:o.priority,seed,maxNodes:50000};
  const start=performance.now();
  let r;
  if(name==="v61")r=await searchV61(q,model,{ms:budget,valueModel,table,horizon,v62,spatial,noReverse,v63,feedback,trust});
  else if(["v6","noTree","fixed"].includes(name))r=await searchV6(q,model,{ms:budget,valueModel,table,
    noTree:name==="noTree",arm:name==="fixed"?0:undefined});
  else if(name==="v51"||name==="swap")r=await searchV51(q,model,{ms:budget,valueModel});
  else if(name==="v5")r=await searchV5(q,model,{ms:budget,interval});
  else {
    const clock=createBudget(start,budget);
    const hint=name==="v4"?await guidance(o,model):undefined;
    r=timedSearch(q,"v4",hint,clock);
  }
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true);
  const y=all[0];
  return {combos:y?.combos??null,steps:y?.steps??null,success:y?.success??false,
    elapsed,verified:all.length,...r.stats,initial:y?.initialCombos,skyfall:y?.skyfallCombos,
    rank:y?.rank,path:y?.path};
}
