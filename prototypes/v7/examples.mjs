import {makePlan} from "../unified/plan.mjs";
import {labels} from "../v61/horizon.mjs";
import {stateKey} from "../v64/continuations.mjs";
import {space,pathOf,distance} from "../unified/routes/moves.mjs";
import {order,random} from "../unified/learning/explore.mjs";
import {evaluator} from "../unified/solver.mjs";
import {masks} from "../v4/bits.mjs";
import {guide,vector} from "./goals.mjs";
import {evaluations} from "./states.mjs";

// Restart from a verified prefix. Keep going past temporary Combo losses,
// even when the current best release occurs early.
export function extend(o,source,seed){
  const plan=makePlan(o.board,o),g=space(plan),cache=evaluations(plan);
  const check=evaluator(plan),rand=random(seed),goals=guide(plan,seed);
  const id=([r,c])=>6*r+c;
  let root=g.roots.find(t=>t.at===id(source.path[0]));
  for(const p of source.path.slice(1,1+Math.floor(source.steps*.35)))root=g.step(root,id(p));
  let layer=[root],best=null,last=null;
  while(layer.length){
    const next=[],seen=new Set();
    for(const s of layer)for(const to of g.neighbors[s.at]){
      const t=g.step(s,to);
      if(!t||seen.has(stateKey(g,t)))continue;
      seen.add(stateKey(g,t));
      t.bits=masks(t.cells);
      const {ev,groups,affinity}=cache.lookup(t);
      if(g.releasable(t)&&(!best||ev.success&&!best.success||ev.combos>=best.combos||!last||last.steps<t.depth)){
        const y=check.verify(pathOf(t));
        if(y.legal){
          last=y;
          if(!best||order(o,y,best)<0)best=y;
        }
      }
      if(t.stop||t.depth===o.maxSteps)continue;
      const cost=g.end==null?0:distance(t.at,g.end,plan.limits.percent>0);
      t.score=10*ev.combos-12*ev.error-7*goals.gap(groups)-5*goals.distance(t.bits)
        +affinity-cost+rand(24);
      next.push(t);
    }
    layer=next.sort((a,b)=>b.score-a.score).slice(0,10);
  }
  return [...new Set([best,last].filter(Boolean))];
}

export function pairs(o,routes,seed,valid){
  const plan=makePlan(o.board,o),g=space(plan),cache=evaluations(plan),goals=guide(plan,seed);
  const short=o.priority==="steps",ref=routes[0],levels=new Map(),rows=[];
  const goal=short?(ref.success?-ref.steps/8:0):Math.min(goals.upper,ref.success?ref.combos+1:1);
  const reaches=y=>+(y.success&&(short?(!ref.success||y.steps<ref.steps):y.combos>=goal));
  labels(o,routes,(s,y)=>{
    if(!levels.has(s.depth))levels.set(s.depth,new Map());
    const level=levels.get(s.depth),key=stateKey(g,s);
    if(level.has(key)&&order(o,level.get(key).y,y)<=0)return;
    s.bits=masks(s.cells);
    const {ev,affinity,groups}=cache.lookup(s);
    const x=vector(plan,s,ev,affinity,goals.gap(groups),goals.distance(s.bits),goal,short);
    level.set(key,{x,y});
  });
  for(const level of levels.values()){
    const list=[...level.values()].sort((a,b)=>order(o,a.y,b.y));
    const {x,y}=list[0];
    const used=new Set();
    for(const {x:b,y:z} of list.slice(1)){
      const both=y.success&&z.success;
      const signs=[+y.success-Number(z.success),both?Math.sign(y.combos-z.combos):0,
        both&&y.combos===z.combos?Math.sign(z.steps-y.steps):0,reaches(y)-reaches(z)];
      if(!signs.some(Boolean)||used.has(signs.join())||x.every((v,i)=>v===b[i]))continue;
      used.add(signs.join());
      const row=[+valid,...x,...b,...signs];
      if(row.length!==65||!row.every(Number.isFinite))throw Error("Invalid pair "+o.id);
      rows.push(row);
    }
  }
  return rows;
}
