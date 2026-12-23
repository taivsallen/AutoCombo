import * as ort from "onnxruntime-web/wasm";
import {makePlan} from "../unified/plan.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {space,pathOf,boardKey} from "../unified/routes/moves.mjs";
import {order} from "../../src/solver/unifiedSearch.js";
import {predict} from "./predict.mjs";
import {predict as originalPredict} from "../unified/learning/predict.mjs";
import {rescore as originalRescore} from "../v5/search.mjs";
import {context,action} from "../unified/learning/features.mjs";
import {masks,update} from "../v4/bits.mjs";
import {createBudget,timedSearch,refine} from "./timed.mjs";
import {rescore} from "./fast.mjs";
import {shortlist} from "../v5/search.mjs";
import {allocation,estimate} from "../v51/search.mjs";
import {features} from "../v51/features.mjs";
import {change} from "../v62/objective.mjs";
import {dominance,evaluations,reuse} from "../v64/states.mjs";
import {adjust,compete,layouts} from "./structure.mjs";
import {forward,input} from "./spatial.mjs";
import {compress} from "./compress.mjs";
import {context as local,ids} from "./rewrite.mjs";

export async function searchV11(q,session,{ms=3000,now=()=>performance.now(),valueModel,
  fast=true,structure=true,dynamic=true,shrink=true,l5=true,model}={}){
  const start=now(),clock=createBudget(start,ms,now),o=q.options,cap=o.maxSteps;
  const plan=makePlan(q.board,o),g=space(plan),verify=evaluator(plan).verify,short=o.priority==="steps";
  const top=()=>[...clock.pool.values()].sort((a,b)=>order(o,a,b)).slice(0,10);
  const cache=evaluations(plan),paths=reuse(o,g,verify);
  const stats={expanded:0,pruned:0,inferenceMs:0,batches:0,states:0,structures:0,promoted:0,predictions:0,lookahead:0,extraMs:0,rewrite:[],
    budgetMs:.08*ms,cache:cache.stats,paths:paths.stats,stages:[],passes:0};
  const shape=o.specials?.some(s=>["l","t","cross","rect"].includes(s.type));
  const explore=dynamic&&!shape&&cap>40&&!o.ruleProfile?.requirements?.length ? .28 : shape ? .68 : o.ruleProfile?.requirements?.length ? .53 : cap>40 ? .46 : .40;
  // Unsupported custom predicates can still be searched and exactly replayed.
  if(o.goals||plan.conditions.requirements.length>30)session=null;
  const ctx=session?context(plan,o):null;
  let hint,guide,phase,deadline;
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
    if(t>=end)return;
    const sub=createBudget(t,end-t,now);
    const result=timedSearch({...q,seed,options:{...o,maxSteps}},"v4",hint,sub);
    stats.passes+=result.passes;
    // Transfer only full paths. The short search has its own move legality.
    for(const y of result.candidates)clock.offer(maxSteps===cap?y:verify(y.path));
    compact();
  }
  const canInfer=()=>stats.inferenceMs<stats.budgetMs&&deadline-now()>Math.max(8,2*stats.inferenceMs/(stats.batches+1));
  async function beam(offset,width,interval){
    const visited=dominance(g,plan.limits.percent);
    let layer=g.roots,last=0,leader;
    paths.index(top());
    for(let d=1;d<=cap&&layer.length&&now()<deadline;d++){
      const next=[],active=new Set(),partial=plan.limits.percent>0&&plan.limits.percent<100;
      for(const s of layer)for(const to of g.neighbors[s.at]){
        if((++stats.expanded&63)===0&&now()>=deadline)return;
        const t=g.step(s,to);
        if(!t)continue;
        const key=boardKey(t.cells);
        const id=g.history?t.path:key+String.fromCharCode(t.at,+t.top,+t.stop,partial?t.diag:0);
        if(active.has(id)||visited.dominated(t,key)){stats.pruned++;continue;}
        active.add(id);
        t.bits=update(s.bits,s,t);
        const {ev,affinity}=cache.lookup(t,key);
        if(g.releasable(t)){
          const prev=clock.pool.get(ev.signature);
          if(g.history||!prev||compare(ev,prev)<0){
            const rank=ev.rank.slice();rank[rank.length-1]=-d;
            if(g.history||!prev||compare({rank},prev)<0)clock.offer(verify(pathOf(t)));
          }
        }
        if(t.stop||d===cap)continue;
        t.key=key;t.signature=ev.signature;
        const logit=s.policy?.[action(s.at,t.at)]??0;
        t.score=ev.combos*22+affinity*2-12*ev.error+35*Number(ev.success)
          +3*Math.max(-5,Math.min(5,logit))-10*Math.max(0,t.diag-d*plan.limits.percent/100);
        if(session&&valueModel){
          const [combo,hit,moves]=estimate(features(plan,t,ev,affinity),valueModel);
          t.score+=15*(combo-ev.combos)+24*hit-(short?3:1)*moves;
        }
        if(d===1&&s.startBonus)t.score+=s.startBonus;
        next.push(t);
      }
      if(!next.length||now()>=deadline)return;
      const infer=session&&(d+offset)%interval===0&&canInfer();
      const ts=now(),quota=ms*.075-stats.extraMs;
      const stop=()=>now()>=Math.min(deadline,ts+quota);
      const early=d<=10&&structure&&quota>0;
      const rerank=guide&&quota>0&&(dynamic||model?.trust>0)&&
        (d<=3||d<=10&&d%2===0||d-last>=5&&d%5===0);
      if(dynamic&&d%3===1){
        const best=top()[0];if(best!==leader){leader=best;last=d;}
      }
      const w=dynamic?Math.round(width*(d<=4?1.55:d-last>=5?1.25:1)):width;
      const batch=infer||early||rerank?shortlist(next,w*2):next;
      if(early)adjust(batch,d,guide,cache,stats,stop);
      if(early||rerank)stats.extraMs+=now()-ts;
      if(infer&&canInfer()){
        const t=now(),prev=stats.inferenceMs;
        await (fast?rescore:originalRescore)(batch,session,ctx,plan,stats,short);
        stats.inferenceMs=prev+now()-t;
      }
      layer=shortlist(batch,w);
      if(rerank&&layer.length===w){
        const begin=now(),end=Math.min(deadline,begin+ms*.075-stats.extraMs);
        compete({batch,layer,d,plan,g,cache,ctx,model,dynamic,layout:guide,stats,stop:()=>now()>=end});
        stats.extraMs+=now()-begin;
      }
      for(const t of layer){
        visited.remember(t,t.key);
        paths.tryTail(t,t.key,clock.offer);
      }
    }
  }
  try{
    stage("initial");
    if(session){
      const t=now();
      hint=await (fast?predict:originalPredict)({...o,board:q.board},(x,n)=>session.run({state_features:new ort.Tensor("float32",x,[n,882])}));
      stats.inferenceMs+=now()-t;
    }
    if(cap>30){
      stage("short");
      reverse(30,start+ms*explore*.4,q.seed);
    }
    stage("reverse");
    reverse(cap,start+ms*explore,q.seed);
    const {width,interval,repair}=allocation(o,top()[0],stats.passes);
    deadline=clock.end-ms*repair;
    stage("beam");
    if(!ctx)model=null;
    if(structure||dynamic||model?.trust>0)guide=layouts(plan);
    if(shrink)deadline=Math.min(deadline,clock.end-ms*(l5&&cap>40 ? .135:.055));
    for(const s of g.roots)s.bits=masks(s.cells);
    if(model?.trust>0&&g.roots.length>1){
      const ts=now();
      for(const s of g.roots){
        if(now()>=deadline)break;
        const {ev,affinity}=cache.lookup(s);
        const [rank,hit,combo,steps]=forward(model,input(ctx,plan,s,ev,affinity,guide(s)));
        s.startBonus=model.trust*Math.max(-6,Math.min(6,4*rank+2*hit+3*combo-steps));
        stats.origins=(stats.origins??0)+1;
      }
      stats.extraMs+=now()-ts;
    }
    const unassisted=new Set();
    for(let i=0;i<interval&&g.roots.length&&now()<deadline;i++){
      const phase=0,batches=stats.batches;
      if(unassisted.has(phase)&&(!session||!canInfer()))continue;
      await beam(i,width,interval);
      if(stats.batches===batches)unassisted.add(phase);
      if(short&&top()[0]?.success&&top()[0].steps<=2)break;
    }
    stage("repair");
    compact();
    if(shrink&&top()[0]?.steps>2&&clock.end-now()>12){
      stage("rewrite");
      const c=local({...o,board:q.board}),best=top()[0];
      const until=Math.min(clock.end-8,now()+ms*(l5&&best.steps>=24&&best.success ? .11 : .017));
      const r=compress(c,best,valueModel,{allowL5:l5,stop:()=>now()>=until});
      for(const t of r.result){
        stats.rewrite.push({level:t.level,saved:t.saved,ms:t.ms});
        if(t.saved)clock.offer(c.check(ids(t.best)));
      }
    }
    stage("refine");
    const reserve=clock.end-Math.min(8,ms*.02);
    for(let i=0;i<6&&now()<reserve;i++){
      const list=top().slice(0,4);
      if(!list.length)break;
      refine(q,clock,list,reserve);
      if(list.every((y,j)=>y===top()[j]))break;
    }
    if(reserve-now()>30&&g.roots.length){
      stage("extra");
      reverse(cap,reserve,(q.seed+0x9e3779b1)>>>0);
    }
    compact();
  }catch(err){if(err!==clock.stop)throw err;}
  stage("finish");
  const candidates=top();
  return {candidates,stats,...(q.prove?{control:clock}:{}),elapsed:now()-start,outcome:candidates.some(y=>y.success)?"witness":"unknown"};
}
