import {order} from "../../src/solver/unifiedSearch.js";
import {action,context,encode} from "../unified/learning/features.mjs";
import {analyze} from "../unified/bounds.mjs";

// The solver's comparator is authoritative, including near misses in target mode.
export function change(o,a,b){
  const result={kind:"none",gain:0,requirements:0,shields:0,target:0,combos:0,saved:0};
  if(!b||a&&order(o,b,a)>=0)return result;
  if(!a)return {...result,kind:"legal",gain:1};
  const diff=b.rank.map((v,i)=>v-a.rank[i]),n=diff.length;
  const first=diff.findIndex(v=>v!==0);
  result.slots=diff.slice(1,-4);
  result.requirements=result.slots.reduce((s,d)=>s+d,0);
  result.shields=b.shields.filter(Boolean).length-a.shields.filter(Boolean).length;
  result.target=diff[n-3];result.combos=b.combos-a.combos;result.saved=a.steps-b.steps;
  if(first<n-4&&first>=0)return {...result,kind:"requirement",gain:32+1/(1+first)};
  if(diff[n-4])return {...result,kind:"shield",gain:16+diff[n-4]};
  if(diff[n-3])return {...result,kind:"target",gain:12};
  if(o.priority==="steps"&&!a.target&&!b.target&&o.initTargetCombo!=null){
    const d=Math.abs(a.initialCombos-o.initTargetCombo)-Math.abs(b.initialCombos-o.initTargetCombo);
    if(d>0)return {...result,kind:"near",gain:8+d/30};
  }
  if(result.combos>0&&(o.priority!=="steps"||!result.saved))
    return {...result,kind:"combo",gain:2+Math.min(5,result.combos)};
  return {...result,kind:"steps",gain:Math.max(0,result.saved)/Math.max(1,a.steps)};
}

export function spatialInput(ctx,plan,s,best,upper){
  return [...encode(ctx,s,plan),(best?.combos??0)/10,(best?.steps??0)/80,+!!best?.success,upper/10];
}

// Only rank states on the same puzzle, at the same depth and against the
// same reference. Pair high and low observed returns, including failed routes.
export function collect(o,plan,reference,split){
  const ctx=context(plan,o),upper=analyze(plan).goalTotalUpper,levels=new Map();
  function observe(s,y){
    if(!levels.has(s.depth))levels.set(s.depth,[]);
    levels.get(s.depth).push({s,y});
  }
  function finish(){
    const rows=[];
    for(const group of levels.values()){
      group.sort((a,b)=>order(o,a.y,b.y));
      const row=({s,y})=>{
        const next=y.path[s.depth+1];
        const improved=order(o,y,reference)<0;
        return [...spatialInput(ctx,plan,s,reference,upper),
          +(improved&&y.success&&y.combos>reference.combos),+improved,+y.success,
          y.combos/10,(y.steps-s.depth)/80,action(s.at,6*next.r+next.c)];
      };
      for(let i=0;i<Math.ceil(group.length/2);i++){
        const a=group[i],b=group[group.length-1-i];
        rows.push([split,change(o,b.y,a.y).gain,...row(a),...row(b)]);
      }
    }
    return rows;
  }
  return {observe,finish};
}

export function windows(cap){
  return cap>50?[[30,.22],[50,.105],[cap,.145]]:cap>30?[[30,.23],[cap,.21]]:[[cap,.42]];
}
export function reward(table,stage){
  const bucket=table[stage.key]??={};
  const [gain,time,count]=bucket[stage.arm]??[0,0,0];
  const utility=stage.delta.gain*(1-.5*stage.overlap);
  bucket[stage.arm]=[gain*.97+utility,time*.97+stage.ms,count*.97+1];
}
export function decide(table,key,best,pressure,counts,stale,last,short){
  const priors={guide:1,reverse:.42};
  if(best?.success&&best.steps>4){
    priors.rebuild=(short?1.1:1.06-.94*pressure);
    priors.repair=short ? .9 : .83-.74*pressure;
  }
  let high=-Infinity,pick;
  for(const [arm,prior] of Object.entries(priors)){
    if(arm==="reverse"&&counts.reverse>=1)continue;
    const [gain,time,n]=table[key]?.[arm]??[0,0,0];
    const value=prior+Math.min(.65,250*gain/(time+500))+.2/Math.sqrt(n+1)
      -.19*(counts[arm]??0)-(last===arm&&stale ? .21 : 0);
    if(value>high){pick=arm;high=value;}
  }
  return pick;
}
