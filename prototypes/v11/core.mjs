import {makePlan} from "../unified/plan.mjs";
import {space,point,pathOf,distance} from "../unified/routes/moves.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {engine,masks,pop} from "../v4/bits.mjs";
import {projection} from "../unified/routes/targets.mjs";
export {compare,masks,pop,distance};
export const ids=y=>y.path.map(p=>Array.isArray(p)?p[0]*6+p[1]:p.r*6+p.c);
export const better=(a,b)=>!!a&&(!b||compare(a,b)<0);
export function context(o){
  const plan=makePlan(o.board,o),g=space(plan),verify=evaluator(plan).verify;
  const physics=engine(plan),project=projection(plan);
  function trace(path){
    let t=g.roots.find(r=>r.at===path[0]);
    if(!t)return [];
    const states=[t];
    for(const to of path.slice(1)){
      if(!g.neighbors[t.at].includes(to)||!(t=g.step(t,to)))return [];
      states.push(t);
    }
    return states;
  }
  function check(path){
    const t=trace(path).at(-1);
    if(!t||!g.releasable(t))return null;
    const y=verify(path.map(point));
    return y.legal?y:null;
  }
  function pack(y){
    if(!y)return null;
    const [r]=verified(o,[y],true);
    return {rank:r.rank,success:r.success,combos:r.combos,initial:r.initialCombos,steps:r.steps,path:r.path};
  }
  const groups=t=>physics.settle(t.cells).groups;
  const evaluate=t=>{
    t.bits=masks(t.cells);
    const {groups,affinity}=physics.settle(t.cells,t.bits);
    const ev=project.evaluate(groups);
    return {groups,affinity,ev};
  };
  return {o,plan,g,trace,check,verify,pack,groups,evaluate};
}
export function exhaustive(o){
  const {g,verify,pack}=context(o);
  let best=null,expanded=0,legal=0;
  const byDepth=[];
  function visit(s){
    if(s.depth===o.maxSteps||s.stop)return;
    for(const to of g.neighbors[s.at]){
      const t=g.step(s,to);expanded++;
      if(!t)continue;
      if(g.releasable(t)){
        const y=verify(pathOf(t));
        if(y.legal){
          legal++;if(better(y,best))best=y;
          if(better(y,byDepth[t.depth]))byDepth[t.depth]=y;
        }
      }
      visit(t);
    }
  }
  g.roots.forEach(visit);
  return {expanded,legal,exact:true,best:pack(best),byDepth:byDepth.map(pack)};
}
export function measured(fn){
  const start=performance.now(),value=fn();
  return {value,ms:performance.now()-start};
}
