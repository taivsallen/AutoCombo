import {compileDomains} from "./domains.mjs";
import {infer} from "../v7/goals.mjs";
import {propagate} from "../v10/domains.mjs";
import {analyze} from "../unified/bounds.mjs";
import {pop,masks} from "./core.mjs";
export const timings=["start","first3","first10","periodic","stalled","late","solved"];
export function guide(c,level,when,witness){
  const start=performance.now(),plan=c.plan,cap=c.o.maxSteps;
  const stats={checked:0,removed:0,rejected:0,witnessChecks:0,witnessRejected:0,ms:0,activeLayers:0};
  const bounds=analyze(plan),info=infer(plan);
  const enriched={...plan,conditions:{...plan.conditions,
    requirements:[...plan.conditions.requirements,...info.derived]}};
  const dom=level>=2?compileDomains(enriched,level>=3):null;
  const reach=level>=5?propagate(plan):null;
  stats.slots=dom?.slots.map(x=>x.list.length);
  stats.incompatible=bounds.impossible;
  function penalty(t,audit=false){
    const k=cap-t.depth,b=t.bits??masks(t.cells);
    const counter=audit?{checked:0,removed:0}:stats;
    let gap=0,invalid=false,forced=0,common=0;
    const stock=b.map(pop);
    const capacity=stock.reduce((n,v,i)=>n+Math.floor(v/plan.limits.rules[i].min),0);
    // A last row-zero copy can supply only one missing bead.
    const deficit=stock.reduce((n,v,i)=>n+Math.max(0,bounds.minimumByOrb[i]-v),0);
    if(deficit>Number(plan.limits.useRow0&&!t.top&&k>0))invalid=true;
    if(dom)for(const s of dom.slots){
      let best=31,required=0x3fffffff,available=0;
      for(const p of s.list){
        const missing=p.mask&~b[p.orb],n=pop(missing);
        best=Math.min(best,n);
        if(n<=k){available++;required&=missing;}
      }
      if(available<s.min)invalid=true;
      gap+=best;
      if(available){common|=required;forced+=pop(required);}
    }
    if(level>=4){
      const transport=dom.lower(b);
      if(transport>k)invalid=true;
      gap+=Math.min(30,transport);
    }
    if(reach&&!reach({...t,bits:b},k,counter))invalid=true;
    if(level>=7&&pop(common)>2*k)invalid=true;
    if(audit){stats.witnessChecks++;stats.witnessRejected+=+invalid;return 0;}
    stats.rejected+=+invalid;
    // Scores only. Neither a relaxed bound nor a heuristic may erase a partial solution.
    const cascade=level>=6?t.groups.reduce((n,g)=>n+(g.wave?1+0.25*g.wave:0),0):0;
    const shared=level>=7?forced-pop(common):0;
    return 100*Number(invalid)+6*deficit+3*gap-4*cascade-2*shared-2*capacity;
  }
  if(witness?.success)for(const t of c.trace(witness.path.map(([r,k])=>6*r+k)).slice(1))penalty(t,true);
  stats.setupMs=performance.now()-start;
  function apply(next,d,stale,best){
    const fire={start:d===1,first3:d<=3,first10:d<=10,periodic:d%4===0,
      stalled:stale>=4,late:cap-d<=6,solved:!!best?.success}[when];
    if(!fire)return;
    const t0=performance.now();
    stats.activeLayers++;
    for(const t of next)t.score-=penalty(t);
    stats.assessed=(stats.assessed??0)+next.length;
    stats.ms+=performance.now()-t0;
  }
  return {stats,apply};
}
