import {makePlan} from "../unified/plan.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {evaluator,compare} from "../unified/solver.mjs";
import {masks} from "../v4/bits.mjs";
import {evaluations} from "../v7/states.mjs";
import {compile,encode} from "./reach.mjs";

// Back up legal releases along exact prefixes. Unobserved outcomes are
// censored search results, never logical UNSAT labels.
export function samples(o,routes,seed,valid){
  const plan=makePlan(o.board,o),g=space(plan),check=evaluator(plan),scores=evaluations(plan);
  const goals=compile(plan,seed),states=new Map(),rows=[];
  const id=([r,c])=>r*6+c;
  const winner=routes.slice().sort(compare)[0],best=String.fromCharCode(...winner.path.map(id));
  const target=Math.max(1,winner.combos);
  for(const route of routes){
    let s=g.roots.find(x=>x.at===id(route.path[0]));
    const parents=[];
    for(const p of route.path.slice(1)){
      s=g.step(s,id(p));
      if(!states.has(s.path))states.set(s.path,{s,ends:new Map()});
      parents.push(states.get(s.path));
      if(!g.releasable(s))continue;
      const y=check.verify(pathOf(s));
      if(!y.legal||!y.success)continue;
      const end={y,cells:s.cells};
      for(const a of parents)a.ends.set(s.path,end);
    }
  }
  for(const {s,ends} of states.values()){
    const on=best.startsWith(s.path);
    if(!on&&s.depth>5&&(s.depth+seed)%4)continue;
    s.bits=masks(s.cells);
    const info=scores.lookup(s),remaining=o.maxSteps-s.depth;
    const x=encode(plan,goals,s,info,goals.near(s.bits,remaining),goals.gap(info.groups));
    const list=[...ends.values()].sort((a,b)=>compare(a.y,b.y));
    const known=list[0]?.y;
    const needed=known?known.steps-s.depth:remaining;
    for(const k of new Set([remaining,needed,Math.max(0,needed-1),Math.min(remaining,4)])){
      const result=list.find(e=>e.y.steps-s.depth<=k);
      const h=result?.y.combos??0;
      const thresholds=new Set([target,k===remaining?target+1:Math.max(1,h),Math.max(1,target-1)]);
      for(const c of thresholds){
        const first=list.reduce((m,e)=>e.y.combos>=c?Math.min(m,e.y.steps-s.depth):m,Infinity);
        const layout=result?s.cells.slice(6).filter((v,j)=>v%10===result.cells[6+j]%10).length/30:-1;
        const row=[+valid,...x,k,c,+on,+!!(first<=k),h/10,Number.isFinite(first)?first/80:-1,layout];
        if(row.length!==48||!row.every(Number.isFinite))throw Error("Bad V8 sample");
        rows.push(row);
      }
    }
  }
  return rows;
}
