import {makePlan} from "../unified/plan.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {projection} from "../unified/routes/targets.mjs";
import {evaluator} from "../unified/solver.mjs";
import {order} from "../unified/learning/explore.mjs";
import {engine,masks} from "../v4/bits.mjs";
import {features} from "../v51/features.mjs";

export const horizons=[4,8,16,32,Infinity];
export function inputs(plan,s,ev,affinity,best,short){
  return [...features(plan,s,ev,affinity),(plan.limits.maxSteps-s.depth)/80,
    s.depth/80,best?.combos/10||0,(best?.steps??0)/80,+!!best?.success,+short];
}

// Collect alternatives sharing a prefix. Only legal releases can supply labels.
// Missing continuations (e.g. forced END) are masked, never labelled as failures.
export function labels(o,routes,observe){
  const plan=makePlan(o.board,o),g=space(plan),check=evaluator(plan);
  const project=projection(plan),fast=engine(plan),nodes=new Map();
  const cmp=(a,b)=>order(o,a,b),id=([r,c])=>6*r+c;
  const reference=routes[0];
  for(const route of routes){
    let s=g.roots.find(t=>t.at===id(route.path[0]));
    const ancestors=[];
    for(const p of route.path.slice(1)){
      if(!nodes.has(s.path))nodes.set(s.path,{s,targets:Array(5).fill(null)});
      ancestors.push(nodes.get(s.path));
      s=g.step(s,id(p));
      if(!g.releasable(s))continue;
      const y=check.verify(pathOf(s));
      if(!y.legal)continue;
      for(const n of ancestors)for(let i=0;i<5;i++)
        if(s.depth-n.s.depth<=horizons[i]&&(!n.targets[i]||cmp(y,n.targets[i])<0))n.targets[i]=y;
    }
  }
  const rows=[];
  for(const {s,targets} of nodes.values()){
    if(!targets[4])continue;
    observe?.(s,targets[4]);
    s.bits=masks(s.cells);
    const {groups,affinity}=fast.settle(s.cells,s.bits);
    const x=inputs(plan,s,project.evaluate(groups),affinity,reference,o.priority==="steps");
    rows.push([...x,...targets.flatMap(y=>y?[
      +y.requirements.every(Boolean),+!y.shields.includes(false),y.combos/10,
      (y.steps-s.depth)/80,+ (cmp(y,reference)<0),+y.success]:Array(6).fill(-1))]);
  }
  return rows;
}

// Evaluate one or two relevant heads per shortlisted state.
export function bonus(x,model,remaining,short){
  if(!model)return 0;
  const [w,b,out,bias]=model;
  const h=b.map((v,i)=>{
    for(let j=0;j<x.length;j++)v+=x[j]*w[i][j];
    return Math.max(0,v);
  });
  function score(i){
    const vals=[];
    for(let k=i*6;k<i*6+6;k++){
      let v=bias[k];
      for(let j=0;j<h.length;j++)v+=out[k][j]*h[j];
      vals.push(Math.max(0,Math.min(k===i*6+2?3:1,v)));
    }
    const [req,shield,combo,steps,improve,success]=vals;
    return 16*req+14*shield+combo*80-steps*(short?42:14)+16*improve+18*success;
  }
  const i=horizons.findIndex(n=>n>=remaining);
  return i===4?score(4):.65*score(i)+.35*score(4);
}
