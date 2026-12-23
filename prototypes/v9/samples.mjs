import {makePlan} from "../unified/plan.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {evaluator,compare} from "../unified/solver.mjs";
import {masks} from "../v4/bits.mjs";
import {evaluations} from "../v7/states.mjs";
import {compile,encode} from "../v8/reach.mjs";
import {cursorGuide} from "./frontier.mjs";
import {searchV9} from "./search.mjs";

// Back up legal releases along exact prefixes. Unobserved outcomes are
// censored search results, never logical UNSAT labels.
export function samples(o,routes,seed,valid){
  const plan=makePlan(o.board,o),g=space(plan),check=evaluator(plan),scores=evaluations(plan);
  const goals=compile(plan,seed),states=new Map(),rows=[];
  const near=cursorGuide(goals,plan);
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
    const x=encode(plan,goals,s,info,near(s.bits,remaining,s.at),goals.gap(info.groups));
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
        // +1 proven by replay, -1 logically impossible, 0 unresolved.
        const status=first<=k?1:(!k||s.stop||goals.bounds.impossible||c>goals.bounds.totalUpper?-1:0);
        const row=[+valid,...x,k,c,+on,+!!(first<=k),h/10,Number.isFinite(first)?first/80:-1,layout,status];
        if(row.length!==49||!row.every(Number.isFinite))throw Error("Bad V9 sample");
        rows.push(row);
      }
    }
  }
  return rows;
}

// Observe the first real width loss of a replayed winning prefix. Never
// force it into the beam. Peers are weak ranking examples, not proof of loss.
export async function mine(o,winner,seed,valid,model,valueModel){
  const pairs=[];
  if(!winner?.success)return {pairs,reason:"partial"};
  const key=String.fromCharCode(...winner.path.map(([r,c])=>6*r+c));
  let reason="budget",depth=0;
  await searchV9({options:o,board:o.board,priority:o.priority,seed},true,{
    model,valueModel,probeNodes:9000,probeWidth:64,share:false,keep:false,
    observe(d,next,layer){
      depth=d;
      if(d>=winner.steps){reason="survived";return true;}
      const t=next.find(s=>key.startsWith(s.path));
      if(!t){reason="merged";return true;}
      if(layer.includes(t))return false;
      reason="width";
      for(const s of layer){
        if(!t.input||!s.input||t.input.every((v,j)=>v===s.input[j]))continue;
        pairs.push([+valid,...t.input,...s.input]);
      }
      return true;
    }
  });
  return {pairs,reason,depth};
}
