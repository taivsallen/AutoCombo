import * as ort from "onnxruntime-web/wasm";
import {makePlan} from "../unified/plan.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {space,pathOf,boardKey} from "../unified/routes/moves.mjs";
import {order} from "../../src/solver/unifiedSearch.js";
import {predict} from "../unified/learning/predict.mjs";
import {context,action} from "../unified/learning/features.mjs";
import {masks,update} from "../v4/bits.mjs";
import {createBudget,timedSearch,refine} from "../v4/timed.mjs";
import {rescore,shortlist} from "../v5/search.mjs";
import {allocation,estimate} from "../v51/search.mjs";
import {features} from "../v51/features.mjs";
import {change} from "../v62/objective.mjs";
import {dominance,evaluations,reuse} from "../v7/states.mjs";
import {compile,challenge,encode,infer as predictReach,query} from "./reach.mjs";

export async function searchV8(q,session,{ms=3000,now=()=>performance.now(),valueModel,
  bounded=true,dynamic=true,model,probeNodes=0}={}){
  if(q.options.priority!=="combo"||q.priority!=="combo")throw Error("V8 requires unified lexicographic rank");
  if(model&&!model.trust.some(x=>x>0))model=null;
  // Isolated, fixed-expansion diagnostic. Ignore wall time only in this mode.
  if(probeNodes)now=()=>0;
  const start=now(),clock=createBudget(start,ms,now),o=q.options,cap=o.maxSteps;
  const plan=makePlan(q.board,o),g=space(plan),verify=evaluator(plan).verify;
  const top=()=>[...clock.pool.values()].sort((a,b)=>order(o,a,b)).slice(0,10);
  const cache=evaluations(plan),paths=reuse(o,g,verify);
  const stats={expanded:0,pruned:0,inferenceMs:0,batches:0,states:0,ranked:0,layouts:0,
    budgetMs:.08*ms,cache:cache.stats,paths:paths.stats,stages:[],passes:0};
  const shape=o.specials?.some(s=>["l","t","cross","rect"].includes(s.type));
  const explore=shape ? .68 : o.ruleProfile?.requirements?.length ? .53 : cap>40 ? .46 : .40;
  // Unsupported custom predicates can still be searched and exactly replayed.
  if(o.goals||plan.conditions.requirements.length>30)session=null;
  const ctx=session?context(plan,o):null;
  let hint,goals,phase,deadline;
  stats.front=0;stats.queries=[];
  function augment(s,t,limit){
    const {C,K}=limit;
    if(t.depth>K)return 0;
    const info=cache.lookup(t),near=goals.near(t.bits,K-t.depth);
    const x=encode(plan,goals,t,info,near,goals.gap(info.groups));
    stats.front++;
    return predictReach(model,x,K-t.depth,C);
  }
  const summary=y=>y&&({combos:y.combos,steps:y.steps,success:y.success,rank:y.rank});
  function stage(arm){
    const t=now(),best=top()[0];
    if(phase){
      const delta=change(o,phase.best,best);
      stats.stages.push({arm:phase.arm,ms:t-phase.t,before:summary(phase.best),
        after:summary(best),improved:delta.kind!=="none",delta});
    }
    phase={arm,t,best};
  }
  function compact(){
    for(const y of top())clock.offer(paths.compact(y,clock.check));
  }
  function reverse(maxSteps,end,seed){
    const t=now();
    if(probeNodes||t>=end)return;
    const sub=createBudget(t,end-t,now);
    const limit=challenge(goals.upper,maxSteps,top()[0],maxSteps<cap&&phase.arm==="extra");
    if(!top()[0]?.success)limit.C=Math.max(1,goals.upper-1);
    const front=model?(s,t)=>(hint?.(s,t)??0)+(t.depth<=6?augment(s,t,limit):0):hint;
    stats.queries.push({...limit,arm:phase.arm});
    const result=timedSearch({...q,seed,options:{...o,maxSteps}},"v4",front,sub);
    stats.passes+=result.passes;
    // Transfer only full paths. The short search has its own move legality.
    for(const y of result.candidates)clock.offer(maxSteps===cap?y:verify(y.path));
    compact();
  }
  const canInfer=()=>!probeNodes&&stats.inferenceMs<stats.budgetMs&&deadline-now()>Math.max(8,2*stats.inferenceMs/(stats.batches+1));
  async function beam(offset,width,interval){
    const visited=dominance(g,plan.limits.percent);
    let layer=g.roots;
    paths.index(top());
    const limit=challenge(goals.upper,cap,top()[0],dynamic&&offset%3===2);
    if(!top()[0]?.success)limit.C=Math.max(1,goals.upper-1);
    if(probeNodes)limit.C=goals.upper;
    stats.queries.push({...limit,arm:"beam"});
    for(let d=1;d<=limit.K&&layer.length&&now()<deadline;d++){
      const next=[],active=new Set(),partial=plan.limits.percent>0&&plan.limits.percent<100;
      for(const s of layer)for(const to of g.neighbors[s.at]){
        if(probeNodes&&stats.expanded>=probeNodes)throw clock.stop;
        if((++stats.expanded&63)===0&&now()>=deadline)return;
        const t=g.step(s,to);
        if(!t)continue;
        const key=boardKey(t.cells);
        const id=g.history?t.path:key+String.fromCharCode(t.at,+t.top,+t.stop,partial?t.diag:0);
        if(active.has(id)||visited.dominated(t,key)){stats.pruned++;continue;}
        active.add(id);
        t.bits=update(s.bits,s,t);
        const {ev,affinity,groups}=cache.lookup(t,key);
        if(g.releasable(t)){
          const prev=clock.pool.get(ev.signature);
          if(g.history||!prev||compare(ev,prev)<0){
            const rank=ev.rank.slice();rank[rank.length-1]=-d;
            if(g.history||!prev||compare({rank},prev)<0)clock.offer(verify(pathOf(t)));
          }
        }
        if(t.stop||d===limit.K)continue;
        t.key=key;t.signature=ev.signature;
        const logit=s.policy?.[action(s.at,t.at)]??0;
        t.score=ev.combos*22+affinity*2-12*ev.error+35*Number(ev.success)
          +3*Math.max(-5,Math.min(5,logit))-10*Math.max(0,t.diag-d*plan.limits.percent/100);
        if(session&&valueModel){
          const [combo,hit,moves]=estimate(features(plan,t,ev,affinity),valueModel);
          t.score+=15*(combo-ev.combos)+24*hit-moves;
        }
        // Apply constraints to all successors BEFORE the beam cutoff.
        const gap=goals.gap(groups);
        const near=goals.near(t.bits,limit.K-d);
        if(Number.isFinite(near))stats.layouts++;
        t.learned=0;
        if(model){
          const x=encode(plan,goals,t,{ev,affinity},near,gap);
          t.learned=predictReach(model,x,limit.K-d,limit.C);
          stats.ranked++;
        }
        t.score+=t.learned-8*gap-3*Math.max(0,limit.C-ev.combos);
        t.goalScore=t.score*.35-7*near-12*gap-ev.error*5;
        next.push(t);
      }
      if(!next.length||now()>=deadline)return;
      const infer=!probeNodes&&session&&(d+offset)%interval===0&&canInfer();
      // Reserve independent slots for goal-directed paths even when
      // progress temporarily destroys existing groups.
      const quota=goals.targets.length?Math.ceil(width*.22):0;
      const directed=quota?next.filter(t=>Number.isFinite(t.goalScore)).sort((a,b)=>b.goalScore-a.goalScore).slice(0,quota):[];
      // Give promising low-immediate-Combo children a seat before shortlisting.
      const reserved=model?next.slice().sort((a,b)=>b.learned-a.learned).slice(0,Math.ceil(width*(d<=4 ? .18:.08))):[];
      const batch=infer?shortlist(next,width*2):next;
      if(infer&&canInfer()){
        const t=now(),prev=stats.inferenceMs;
        await rescore(batch,session,ctx,plan,stats,false);
        stats.inferenceMs=prev+now()-t;
      }
      layer=[...new Set([...reserved,...directed,...shortlist(batch,width)])].slice(0,width);
      for(const t of layer){
        visited.remember(t,t.key);
        paths.tryTail(t,t.key,clock.offer);
      }
    }
  }
  try{
    stage("initial");
    goals=compile(plan,q.seed,bounded);
    stats.bounds=goals.stats;
    if(!probeNodes&&session){
      const t=now();
      hint=await predict({...o,board:q.board},(x,n)=>session.run({state_features:new ort.Tensor("float32",x,[n,882])}));
      stats.inferenceMs+=now()-t;
    }
    if(cap>30){
      stage("short");
      const constrained=plan.conditions.shields.some(Boolean)||plan.conditions.requirements.length;
      reverse(30,start+ms*explore*(dynamic&&constrained ? .65:.4),q.seed);
    }
    stage("reverse");
    reverse(cap,start+ms*explore,q.seed);
    const {width,interval,repair}=allocation(o,top()[0],stats.passes);
    deadline=clock.end-ms*repair;
    stage("beam");

    stats.targets=goals.targets.length;
    stats.tight=goals.limits.tight;
    if(dynamic){
      const incumbent=top()[0];
      const fraction=!incumbent?.success ? .19 : incumbent.combos>=goals.upper ? .25 : repair;
      deadline=clock.end-ms*fraction;
    }
    for(const s of g.roots)s.bits=masks(s.cells);
    const unassisted=new Set();
    for(let i=0;i<interval&&g.roots.length&&now()<deadline;i++){
      // Without a fresh inference batch only the structure phase can vary.
      const phase=dynamic?i%3:0,batches=stats.batches;
      if(unassisted.has(phase)&&(!session||!canInfer()))continue;
      const before=top()[0];
      await beam(i,probeNodes?160:width,interval);
      if(dynamic&&before===top()[0]&&i>=1&&before?.success&&
        before.combos>=goals.upper)break;
      if(stats.batches===batches)unassisted.add(phase);

    }
    if(probeNodes)throw clock.stop;
    stage("repair");
    compact();
    const reserve=clock.end-Math.min(8,ms*.02);
    for(let i=0;i<6&&now()<reserve;i++){
      const list=top().slice(0,4);
      if(!list.length)break;
      refine(q,clock,list,reserve);
      if(list.every((y,j)=>y===top()[j]))break;
    }
    if(reserve-now()>30&&g.roots.length){
      stage("extra");
      const y=top()[0];
      const cut=dynamic&&y?.success&&y.steps>2?y.steps-1:cap;
      reverse(cut,reserve,(q.seed+0x9e3779b1)>>>0);
    }
    compact();
  }catch(err){if(err!==clock.stop)throw err;}
  stage("finish");
  const candidates=top();
  const witness=candidates.find(y=>y.success);
  for(const request of stats.queries)request.status=query(plan,request.C,request.K,[...clock.pool.values()],goals.bounds).status;
  return {candidates,stats,...(q.prove?{control:clock}:{}),elapsed:now()-start,outcome:witness?"witness":goals.bounds.impossible?"impossible":"unknown"};
}
