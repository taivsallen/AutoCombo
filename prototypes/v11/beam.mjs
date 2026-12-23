import {pathOf,boardKey} from "../unified/routes/moves.mjs";
import {shortlist} from "../v5/search.mjs";
import {estimate} from "../v51/search.mjs";
import {features} from "../v51/features.mjs";
import {better,ids,pop,masks} from "./core.mjs";
import {guide} from "./guide.mjs";

export function beam(c,{nodes=12000,width=64,reference,mode="plain",prefix,level=0,when,
  value,objective,accept=()=>true,limit=c.o.maxSteps}={}){
  const start=performance.now(),{g,plan}=c;
  const hints=level?guide(c,level,when,reference):null;
  const route=reference?c.trace(ids(reference)):[];
  const target=route.at(-1),bits=target&&masks(target.cells);
  const goals=target?c.groups(target).filter(g=>!g.wave):[];
  let layer=prefix?[prefix]:g.roots;
  if(mode==="origin")layer=[route[0]];
  let best=null,expanded=0,last=0,firstLoss,hit=false,depth=prefix?.depth??0;
  let futureEvaluations=0;
  // Diagnostic only. Label alternative prefixes by the verified outcome of
  // rejoining the known suffix. The suffix is never offered as a solution.
  const suffix=mode==="value"?ids(reference):[];
  const trace=[];
  function offer(t){
    if(!g.releasable(t))return;
    const y=c.verify(pathOf(t));
    if(y.legal&&accept(y,t)&&better(y,best)){best=y;last=t.depth;}
    if(t.path===target?.path)hit=true;
  }
  if(prefix)offer(prefix);
  outer:for(let d=depth+1;d<=limit&&layer.length;d++){
    const next=[],seen=new Map(),wanted=route[d];
    for(const s of layer)for(const to of g.neighbors[s.at]){
      if(expanded>=nodes)break outer;
      expanded++;
      const t=g.step(s,to);
      if(!t)continue;
      const key=g.key(t);
      if(seen.has(key)){
        if(mode==="retain"&&wanted?.path===t.path)seen.get(key).path=t.path;
        continue;
      }
      seen.set(key,t);
      const {ev,groups,affinity}=c.evaluate(t);
      t.groups=groups;t.signature=ev.signature;
      const rank=ev.rank.slice();rank[rank.length-1]=-d;
      if(g.releasable(t)&&(g.history||better({rank},best)||t.path===target?.path))offer(t);
      if(t.stop||d===limit)continue;
      t.score=22*ev.combos+2*affinity-12*ev.error+35*Number(ev.success)
        -10*Math.max(0,t.diag-d*plan.limits.percent/100);
      if(value){
        const [combo,hit,moves]=estimate(features(plan,t,ev,affinity),value);
        t.score+=15*(combo-ev.combos)+24*hit-moves;
      }
      if(mode==="terminal")t.score-=10*t.bits.reduce((n,b,i)=>n+pop(b^bits[i]),0);
      if(mode==="groups")for(const x of goals)t.score-=16*pop(x.mask&~t.bits[x.orb]);
      if(mode==="value"&&wanted&&d<suffix.length-1&&g.neighbors[t.at].includes(suffix[d+1])){
        futureEvaluations++;
        t.future=c.check([...Array.from(t.path,x=>x.charCodeAt(0)),...suffix.slice(d+1)]);
      }
      if(objective)t.score+=objective(t);
      next.push(t);
    }
    depth=d;
    if(!next.length)break;
    if(mode==="value"){
      const viable=next.filter(t=>t.future).sort((a,b)=>better(a.future,b.future)?-1:better(b.future,a.future)?1:0);
      for(const [i,t] of viable.slice(0,width).entries())t.score+=1e6-1000*i;
    }
    hints?.apply(next,d,d-last,best);
    layer=shortlist(next,width);
    if(wanted&&!wanted.stop&&d<route.length-1){
      const exact=next.find(t=>t.path===wanted.path);
      const matched=seen.get(g.key(wanted));
      const lost=!layer.includes(exact);
      if(lost&&!firstLoss)firstLoss={d,why:exact?"rank":matched?"merged":"absent",rank:exact?1+next.indexOf(exact):null};
      if(mode==="retain"&&lost&&matched)layer[layer.length-1]=matched;
      trace.push({d,exact:layer.includes(exact),equivalent:layer.includes(matched),n:next.length});
    }
  }
  return {best:c.pack(best),expanded,depth,trace,firstLoss,hit,futureEvaluations,guide:hints?.stats,ms:performance.now()-start};
}

export function oracle(c,reference,value){
  const states=c.trace(ids(reference));
  if(!states.length||!c.check(ids(reference))?.legal)throw Error("Invalid reference");
  const results={};
  for(const mode of ["plain","origin","p1","p3","p5","p10","terminal","groups","retain","value"]){
    const prefix=/^p\d/.test(mode)?states[Math.min(states.length-1,+mode.slice(1))]:null;
    results[mode]=beam(c,{mode,prefix,value,reference,nodes:24000});
  }
  return results;
}
