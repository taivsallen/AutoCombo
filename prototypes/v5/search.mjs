import * as ort from "onnxruntime-web/wasm";
import {makePlan} from "../unified/plan.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {space,pathOf,point,distance} from "../unified/routes/moves.mjs";
import {projection} from "../unified/routes/targets.mjs";
import {context,encode,action} from "../unified/learning/features.mjs";
import {compareBySteps} from "../../src/solver/unifiedSearch.js";
import {engine,masks,update} from "../v4/bits.mjs";
import {createBudget,timedSearch} from "../v4/timed.mjs";

// Reserve half the frontier for the original heuristic. Sample distinct
// cursor positions and combo signatures for the neural half.
export function shortlist(states,n) {
  states.sort((a,b)=>b.score-a.score);
  const picks=new Set(states.slice(0,Math.ceil(n/2))),seen=new Set();
  for(const s of states){
    if(picks.size>=n)break;
    const key=s.at+":"+s.signature;
    if(!seen.has(key)){seen.add(key);picks.add(s);}
  }
  for(const s of states){if(picks.size>=n)break;picks.add(s);}
  return [...picks];
}

export async function rescore(states,session,ctx,plan,stats,short){
  const x=new Float32Array(states.length*882);
  states.forEach((s,i)=>x.set(encode(ctx,s,plan),i*882));
  const before=performance.now();
  const out=await session.run({state_features:new ort.Tensor("float32",x,[states.length,882])});
  stats.inferenceMs+=performance.now()-before;
  stats.batches++;stats.states+=states.length;
  const values=out.value_vector.data,logits=out.policy_logits.data;
  states.forEach((s,i)=>{
    const [combo,,success,remaining]=values.subarray(i*4,i*4+4);
    s.policy=logits.slice(i*8,i*8+8);
    s.score+=Math.max(-40,Math.min(40,combo*90+success*24-remaining*(short?55:18)));
    if(!Number.isFinite(s.score))throw Error("Invalid inference");
  });
}

export async function searchV5(q,session,{ms=3000,interval=4,width=96,explore=.55,repair=.12,now=()=>performance.now(),adaptive}={}){
  if(!(ms>0&&interval>=1&&width>=2&&explore>0&&repair>0&&explore+repair<1))throw RangeError("Invalid search settings");
  const start=adaptive?.start??now(),control=adaptive?.control??createBudget(start,ms,now);
  let until=start+ms*(1-repair);
  const stats={batches:0,states:0,inferenceMs:0,expanded:0,repairs:0};
  const o=q.options,short=q.priority==="steps";
  const order=short?(a,b)=>compareBySteps(a,b,o.initTargetCombo):compare;
  const top=()=>[...control.pool.values()].sort(order).slice(0,10);
  // Share the time limit, never discard a verified incumbent.
  const first=timedSearch(q,"v4",adaptive?.hint,createBudget(start,ms*explore,now,adaptive?.progress));
  const plan=makePlan(q.board,o),check=evaluator(plan),graph=space(plan);
  const ctx=context(plan,o),project=projection(plan),fast=engine(plan);
  try{
    for(const y of first.candidates) control.offer(y);
    if(adaptive){
      const policy=adaptive.allocate(first.candidates[0],first.passes);
      width=policy.width;
      interval=policy.interval;
      until=control.end-ms*policy.repair;
      Object.assign(stats,policy,{explore,valued:0});
    }
    graph.roots.forEach(s=>s.bits=masks(s.cells));
    let round=0;
    while(now()<until && graph.roots.length){
      let layer=graph.roots,visited=new Set();
      const offset=round++%interval;
      for(let d=1;d<=o.maxSteps&&layer.length&&now()<until;d++){
        if(adaptive)control.check();
        const next=[];
        expand: for(const s of layer)for(const to of graph.neighbors[s.at]){
          if((++stats.expanded&63)===0 && now()>=until)break expand;
          const t=graph.step(s,to);
          if(!t)continue;
          const key=graph.key(t);
          if(visited.has(key))continue;
          visited.add(key);
          t.bits=update(s.bits,s,t);
          const {groups,affinity}=fast.settle(t.cells,t.bits),ev=project.evaluate(groups);
          if(graph.releasable(t)){
            const old=control.pool.get(ev.signature);
            ev.rank[ev.rank.length-1]=-d;
            if(graph.history||!old||compare(ev,old)<0)control.offer(check.verify(pathOf(t)));
          }
          if(t.stop||d===o.maxSteps)continue;
          const logit=s.policy?.[action(s.at,t.at)]??0;
          t.signature=ev.signature;
          t.score=ev.combos*22+affinity*2-12*ev.error+35*Number(ev.success)
            +3*Math.max(-5,Math.min(5,logit))-10*Math.max(0,t.diag-d*plan.limits.percent/100);
          if(adaptive){
            t.score+=adaptive.value(plan,t,ev,affinity,short);
            stats.valued++;
          }
          next.push(t);
        }
        if(!next.length||now()>=until)break;
        if(session && (d+offset)%interval===0 && (!adaptive || adaptive.canInfer(stats,until-now()))){
          const candidates=shortlist(next,width*2);
          await rescore(candidates,session,ctx,plan,stats,short);
          layer=shortlist(candidates,width);
        }else layer=shortlist(next,width);
      }
      if(round>=interval)break;
      if(adaptive && short && top()[0]?.success && top()[0].steps<=2)break;
    }
    // Try inexpensive long cuts first. Restart from each improved incumbent.
    const diag=plan.limits.percent>0,seen=new Set();
    for(let pass=0;pass<8;pass++){
      const before=top();
      for(const y of adaptive?before.slice(0,4):before){
        const ids=y.path.map(p=>p.r*6+p.c);
        for(let span=ids.length-1;span>=2;span--)for(let i=0;i+span<ids.length;i++){
          control.check();
          const j=i+span,a=ids[i],b=ids[j],cuts=[];
          if(i===0&&!plan.limits.starts.length&&j<ids.length-1)cuts.push(ids.slice(j));
          if(j===ids.length-1&&i>0&&graph.end===undefined)cuts.push(ids.slice(0,i+1));
          if(distance(a,b,diag)<=2){
            if(graph.neighbors[a].includes(b))cuts.push([...ids.slice(0,i+1),...ids.slice(j)]);
            if(span>2)for(const k of graph.neighbors[a])if(k>=6&&graph.neighbors[k].includes(b))
              cuts.push([...ids.slice(0,i+1),k,...ids.slice(j)]);
          }
          for(const cut of cuts){
            const key=String.fromCharCode(...cut);
            if(seen.has(key))continue;
            seen.add(key);stats.repairs++;
            control.offer(check.verify(cut.map(point)));
          }
        }
      }
      if(top().every((y,i)=>y===before[i]))break;
    }
    if(adaptive && control.end-now()>40 && graph.roots.length){
      const extra=timedSearch({...q,seed:(q.seed+0x9e3779b1)>>>0},"v4",adaptive.hint,control);
      stats.extraPasses=extra.passes;
    }
  }catch(e){if(e!==control.stop)throw e;}
  const candidates=top();
  return {candidates:candidates.length?candidates:first.candidates,outcome:first.outcome,first:first.candidates[0],stats,elapsed:now()-start};
}
