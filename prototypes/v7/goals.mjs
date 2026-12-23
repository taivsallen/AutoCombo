import {allConditions} from "../unified/plan.mjs";
import {demands,inventory,analyze} from "../unified/bounds.mjs";
import {first} from "../unified/language.mjs";
import {design,projection} from "../unified/routes/targets.mjs";
import {space} from "../unified/routes/moves.mjs";
import {engine,masks,pop} from "../v4/bits.mjs";
import {features} from "../v51/features.mjs";

// First-wave count domains. Propagate necessary conjuncts only. The actual
// solver always verifies the original expressions, including partial solves.
export function infer(plan){
  const atoms=allConditions(plan.conditions).flatMap(function walk(e){
    return e?.[0]==="and"?e.slice(1).flatMap(walk):[e];
  });
  const exact=op=>atoms.find(e=>e?.[0]==="="&&e[1]?.[0]===op&&e[1][1]==="group"&&
    (op==="count"||e[1][2]==="size")&&e[1].at(-1).wave===0&&
    Object.keys(e[1].at(-1)).length===1&&Number.isInteger(e[2]))?.[2];
  const beads=exact("sum"),count=exact("count"),stock=inventory(plan,true);
  const low=Array(6).fill(0),rules=plan.limits.rules;
  const high=rules.map(({min},i)=>Math.floor(Math.max(...stock.map(s=>s[i]))/min));
  const color=e=>e?.[0]==="count"&&e[1]==="group"&&e[2].wave===0&&
    Object.keys(e[2]).length===2&&Number.isInteger(e[2].orb)&&e[2].orb<6?e[2].orb:null;
  const equal=[];
  for(const {where:w,min} of demands(atoms).values()){
    if(w.wave===0&&Number.isInteger(w.orb)&&w.orb<6)low[w.orb]=Math.max(low[w.orb],min);
  }
  for(const e of atoms)if(e?.[0]==="="){
    const a=color(e[1]),b=color(e[2]);
    if(a!=null&&b!=null)equal.push([a,b]);
    if(a!=null&&Number.isInteger(e[2]))high[a]=Math.min(high[a],e[2]);
  }
  const sum=a=>a.reduce((s,x)=>s+x,0);
  let minimum,groups;
  for(let pass=0;pass<32;pass++){
    const before=low.join()+":"+high.join();
    for(const [i,j] of equal){
      low[i]=low[j]=Math.max(low[i],low[j]);
      high[i]=high[j]=Math.min(high[i],high[j]);
    }
    groups=sum(low);minimum=sum(low.map((v,i)=>v*rules[i].min));
    const maximum=sum(high);
    if(low.some((v,i)=>v>high[i])||beads<minimum||count<groups||count>maximum)break;
    for(let i=0;i<6;i++){
      const floor=low[i];
      if(count!=null){
        low[i]=Math.max(floor,count-maximum+high[i]);
        high[i]=Math.min(high[i],floor+count-groups);
      }
      if(beads!=null)high[i]=Math.min(high[i],floor+Math.floor((beads-minimum)/rules[i].min));
    }
    if(before===low.join()+":"+high.join())break;
  }
  const tight=beads===minimum&&low.every((n,i)=>n<=high[i]);
  const derived=[];
  low.forEach((n,orb)=>{
    if(n)derived.push([tight?"=":">=",first(tight?{orb,size:rules[orb].min}:{orb}),n]);
    if(!high[orb])derived.push(["=",first({orb}),0]);
  });
  if(tight)derived.push(["=",first(),groups]);
  return {low,high,beads,count:tight?groups:count,tight,derived};
}

export function guide(plan,seed,layouts=true){
  const limits=infer(plan),upper=analyze(plan).goalTotalUpper;
  const projected=projection(plan),fast=engine(plan);
  const enriched={...plan,conditions:{...plan.conditions,
    requirements:[...plan.conditions.requirements,...limits.derived]}};
  const wants=projection(enriched).wants.filter(w=>!limits.tight||w.where.size||w.where.pattern);
  const lookup=cells=>projected.evaluate(fast.settle(cells).groups);
  const targets=layouts?design(enriched,space(plan),{wants,lookup},limits.tight?768:384,seed,{near:3,high:5})
    .selected.map(t=>({...t,bits:masks(t.cells)})):[];
  function distance(bits){
    let best=30;
    for(const t of targets){
      let d=0;
      for(let i=0;i<6;i++)d+=pop(bits[i]^t.bits[i]);
      best=Math.min(best,d/2+Math.max(0,upper-t.combos));
    }
    return targets.length?best:0;
  }
  function gap(groups){
    const counts=[0,0,0,0,0,0];
    let total=0;
    for(const g of groups){
      if(g.wave)break;
      counts[g.orb]++;total+=g.size;
    }
    let loss=limits.beads==null?0:Math.abs(total-limits.beads)/3;
    for(let i=0;i<6;i++)loss+=Math.max(0,limits.low[i]-counts[i],counts[i]-limits.high[i]);
    return loss;
  }
  return {limits,targets,upper,distance,gap};
}

// Inputs are shared by generation and inference. A goal means full success
// at or above the requested Combo, with a separate cost head for ties.
export function vector(plan,t,ev,affinity,gap,near,goal,short){
  return [...features(plan,t,ev,affinity),gap/10,near/30,goal/10,
    short?(-goal*8-t.depth)/80:(goal-ev.combos)/10,t.depth/80,(plan.limits.maxSteps-t.depth)/80,+short,
    +t.top,t.diag/80,+!!plan.conditions.requirements.length];
}
export function correction(model,x){
  const [w,b,v,c]=model.weights;
  const y=c.slice();
  for(let i=0;i<b.length;i++){
    let z=b[i];
    for(let j=0;j<x.length;j++)z+=w[i][j]*x[j];
    if(z>0)for(let k=0;k<4;k++)y[k]+=z*v[k][i];
  }
  const short=x[26],trust=model.trust[short?"steps":"combo"];
  return y.reduce((s,z,k)=>s+trust[k]*Math.tanh(z)*[14,short?4:14,short?14:7,9][k],0);
}
