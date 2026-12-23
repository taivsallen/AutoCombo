import {compileDomains} from "./domains.mjs";
import {infer} from "../v7/goals.mjs";
import {pop} from "../v4/bits.mjs";
import {shortlist} from "../v5/search.mjs";
import {input,forward} from "./spatial.mjs";
import {distance} from "../unified/routes/moves.mjs";
export function layouts(plan){
  const {derived}=infer(plan);
  const {slots}=compileDomains({...plan,conditions:{...plan.conditions,
    requirements:[...plan.conditions.requirements,...derived]}});
  const nearby=Array.from({length:36},(_,a)=>{
    let b=0;for(let i=6;i<36;i++)if(distance(a,i,plan.limits.percent>0)<=2)b|=1<<(i-6);
    return b;
  });
  return t=>{
    let gap=0,ready=0,near=0,goal="";
    for(const s of slots){
      let best=Infinity,chosen;
      for(const p of s.list){
        const missing=p.mask&~t.bits[p.orb];
        const cost=pop(missing)*32-pop(missing&nearby[t.at]);
        if(cost<best){best=cost;chosen=p;}
      }
      if(!chosen)continue;
      const missing=chosen.mask&~t.bits[chosen.orb];
      gap+=pop(missing);ready+=+!missing;near+=pop(missing&nearby[t.at]);
      goal+=chosen.orb+"."+chosen.mask+"/";
    }
    return {gap,ready,near,goal};
  };
}
export function adjust(batch,d,layout,cache,stats,stop){
  for(const t of batch){
    if((stats.structures&15)===0&&stop())break;
    const l=t.layout=layout(t),{ev}=cache.lookup(t,t.key);
    t.score+=(d<=3?1:.7)*(-3*l.gap+2*l.near+3*l.ready+4*(ev.combos-ev.first));
    stats.structures++;
  }
}
// Keep the main frontier. Marginal slots are contested by distinct structures,
// two-step evidence, and a separately ablated learned rank.
export function compete({batch,layer,d,plan,g,cache,ctx,model,dynamic,layout,stats,stop}){
  const selected=new Set(layer),width=layer.length;
  const seen=new Set(layer.slice(0,Math.ceil(width*.75)).map(t=>t.layout?.goal).filter(Boolean));
  const challengers=[],defer=dynamic&&d<=10;
  const cut=layer.at(-1).score;
  const scratch=new Float32Array(912);
  for(const t of batch){
    if(selected.has(t)||t.stop)continue;
    if(stop())break;
    const l=t.layout??layout(t),{ev,affinity}=cache.lookup(t,t.key);
    let z=.05*(t.score-cut);
    if(defer){
      let gain=0;
      for(const to of g.neighbors[t.at]){
        const u=g.step(t,to);
        if(!u)continue;
        const y=cache.lookup(u).ev;stats.lookahead++;
        gain=Math.max(gain,2*(y.combos-ev.combos)+ev.error-y.error);
      }
      z+=gain;
    }
    if(model?.trust>0){
      const [rank,hit,combo,steps]=forward(model,input(ctx,plan,t,ev,affinity,l,scratch));
      z+=model.trust*(4*rank+2*hit+3*combo-steps);
      stats.predictions++;
    }
    challengers.push({t,z,goal:l.goal||t.signature});
  }
  challengers.sort((a,b)=>b.z-a.z);
  let count=0;
  for(const {t,goal} of challengers){
    if(count>=Math.floor(width*.08))break;
    if(dynamic&&seen.has(goal))continue;
    seen.add(goal);layer[width-1-count++]=t;
  }
  stats.promoted+=count;
}
