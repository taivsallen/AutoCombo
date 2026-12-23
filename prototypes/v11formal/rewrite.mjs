import {makePlan} from "../unified/plan.mjs";
import {space,point,pathOf,distance} from "../unified/routes/moves.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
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
    const r=check(ids(y));
    if(!r||compare(r,y))throw Error('Invalid rewrite');
    return {rank:r.rank,success:r.success,combos:r.combos,initial:r.initialCombos,steps:r.steps,path:r.path.map(p=>[p.r,p.c])};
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
import {shortlist} from "../v5/search.mjs";
import {estimate} from "../v51/search.mjs";
import {features} from "../v51/features.mjs";

// Plain L5 beam. Keep the original release rules even with a shorter horizon.
export function beam(c,{nodes,width,value,limit,objective,accept}){
  const {g,plan}=c;
  let layer=g.roots,best=null,expanded=0;
  outer:for(let d=1;d<=limit&&layer.length;d++){
    const next=[],seen=new Set();
    for(const s of layer)for(const to of g.neighbors[s.at]){
      if(expanded>=nodes)break outer;
      expanded++;
      const t=g.step(s,to);
      if(!t)continue;
      const key=g.key(t);
      if(seen.has(key))continue;
      seen.add(key);
      const {ev,groups,affinity}=c.evaluate(t);
      t.groups=groups;
      t.signature=ev.signature;
      const rank=ev.rank.slice();
      rank[rank.length-1]=-d;
      if(g.releasable(t)&&(g.history||better({rank},best))){
        const y=c.verify(pathOf(t));
        if(y.legal&&accept(y,t)&&better(y,best))best=y;
      }
      if(t.stop||d===limit)continue;
      t.score=22*ev.combos+2*affinity-12*ev.error+35*Number(ev.success)
        -10*Math.max(0,t.diag-d*plan.limits.percent/100);
      if(value){
        const [combo,hit,moves]=estimate(features(plan,t,ev,affinity),value);
        t.score+=15*(combo-ev.combos)+24*hit-moves;
      }
      t.score+=objective(t);
      next.push(t);
    }
    layer=shortlist(next,width);
  }
  return {best:c.pack(best),expanded};
}
