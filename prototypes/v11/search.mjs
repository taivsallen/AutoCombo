import * as ort from "onnxruntime-web/wasm";
import {makePlan} from "../unified/plan.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {space,pathOf,boardKey} from "../unified/routes/moves.mjs";
import {order} from "../../src/solver/unifiedSearch.js";
import {predict} from "../unified/learning/predict.mjs";
import {context,action} from "../unified/learning/features.mjs";
import {masks,update} from "../v4/bits.mjs";
import {createBudget,timedSearch,refine} from "./timed.mjs";
import {rescore,shortlist} from "../v5/search.mjs";
import {allocation,estimate} from "../v51/search.mjs";
import {features} from "../v51/features.mjs";
import {change} from "../v62/objective.mjs";
import {dominance,evaluations,reuse} from "../v64/states.mjs";
import {propagate} from "../v10/domains.mjs";
import {selector,encode} from "../v10/rescue.mjs";

export async function instrument(q,session,{ms=3000,now=()=>performance.now(),valueModel,
  domains=false,model,adaptive=true,arm="r132",nodes=0}={}){
  const wall=performance.now(),timeline=[];
  const rotate=["rotation","v10","random","firstK","learn"].includes(arm);
  let used=0;
  const tick=()=>{if(nodes)used++;};
  if(nodes){now=()=>used;ms=nodes;q={...q,tick};}
  if(arm==="noRepair")q={...q,noRepair:true};
  if(arm==="pure")session=null;
  if(["policy","pure"].includes(arm))valueModel=null;
  if(session&&["policy","value"].includes(arm)){
    const raw=session;
    session={async run(input){
      const out=await raw.run(input);
      for(const key of ["policy_logits","value_vector","target_board_logits","target_clear_logits"]){
        if(key!==(arm==="policy"?"policy_logits":"value_vector"))out[key].data.fill(0);
      }
      return out;
    }};
  }
  let state=q.seed>>>0;
  const rand=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const start=now(),clock=createBudget(start,ms,now),o=q.options,cap=o.maxSteps;
  let incumbent;
  const record=budget=>{
    const offer=budget.offer;
    budget.offer=y=>{
      offer(y);
      if(y.legal&&(!incumbent||compare(y,incumbent)<0)){
        incumbent=y;timeline.push({ms:performance.now()-wall,used,rank:y.rank,path:encode(y.path)});
      }
    };
  };
  record(clock);
  const plan=makePlan(q.board,o),g=space(plan),verify=evaluator(plan).verify,short=o.priority==="steps";
  const top=()=>[...clock.pool.values()].sort((a,b)=>order(o,a,b)).slice(0,10);
  const cache=evaluations(plan),paths=reuse(o,g,verify);
  const stats={expanded:0,pruned:0,inferenceMs:0,batches:0,states:0,ranked:0,checked:0,removed:0,penalized:0,
    domainMs:0,rescueMs:0,merged:0,rescued:0,eligible:0,interventions:0,
    budgetMs:.08*ms,cache:cache.stats,paths:paths.stats,stages:[],passes:0};
  const shape=o.specials?.some(s=>["l","t","cross","rect"].includes(s.type));
  const explore=arm==="allocation"?.22:shape ? .68 : o.ruleProfile?.requirements?.length ? .53 : cap>40 ? .46 : .40;
  // Unsupported custom predicates can still be searched and exactly replayed.
  if(o.goals||plan.conditions.requirements.length>30)session=null;
  const ctx=session?context(plan,o):null;
  let hint,guide,phase,deadline;
  const rescues=new Set(),select=selector({plan,g,cache,model,stats,rescues});
  const room=()=>nodes||stats.rescueMs+stats.domainMs<ms*.06&&deadline-now()>5;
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
    if(q.noRepair)return;
    for(const y of top())clock.offer(paths.compact(y,clock.check));
  }
  function reverse(maxSteps,end,seed){
    const t=now();
    if(arm==="noReverse"||t>=end)return;
    const sub=createBudget(t,end-t,now);
    record(sub);
    if(nodes)sub.watch=graph=>{
      const step=graph.step;
      graph.step=(s,to)=>{sub.check();tick();return step(s,to);};
    };
    const result=timedSearch({...q,seed,options:{...o,maxSteps}},"v4",hint,sub);
    stats.passes+=result.passes;
    // Transfer only full paths. The short search has its own move legality.
    for(const y of result.candidates)clock.offer(maxSteps===cap?y:verify(y.path));
    compact();
  }
  const canInfer=()=>nodes||stats.inferenceMs<stats.budgetMs&&deadline-now()>Math.max(8,2*stats.inferenceMs/(stats.batches+1));
  async function beam(offset,width,interval){
    const visited=dominance(g,plan.limits.percent);
    let layer=g.roots,last=0,leader;
    if(!q.noRepair)paths.index(top());
    for(let d=1;d<=cap&&layer.length&&now()<deadline;d++){
      const next=[],active=new Set(),partial=plan.limits.percent>0&&plan.limits.percent<100;
      for(const s of layer)for(const to of g.neighbors[s.at]){
        if(nodes&&now()>=deadline)return;
        tick();
        if((++stats.expanded&63)===0&&!nodes&&now()>=deadline)return;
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
        if(arm==="jitter")t.score+=8*(rand()-.5);
        next.push(t);
      }
      if(!next.length||now()>=deadline)return;
      const infer=session&&(d+offset)%interval===0&&canInfer();
      if(domains&&guide!==false&&cap-d<=6&&room()&&(plan.conditions.shields.some(Boolean)||plan.conditions.requirements.length||o.goals)){
        const ts=now();
        guide??=propagate(plan)||false;
        if(guide)for(const t of next){
          if(!guide(t,cap-d,stats)){t.score-=120;stats.penalized++;}
          if((stats.checked&15)===0&&now()-ts+stats.domainMs+stats.rescueMs>=ms*.06)break;
        }
        stats.domainMs+=now()-ts;
      }
      const batch=infer?shortlist(next,width*2):next;
      if(infer&&canInfer()){
        const t=now(),prev=stats.inferenceMs;
        await rescore(batch,session,ctx,plan,stats,short);
        stats.inferenceMs=prev+now()-t;
      }
      layer=shortlist(batch,width);
      if(model?.trust>0||arm==="random"){
        const ts=now();
        const best=top()[0];
        if(best!==leader){last=d;leader=best;}
        const uncertain=layer.length===width&&Math.abs(layer[width-1].score-layer[Math.floor(width*.8)].score)<=3;
        const eligible=!adaptive||d<=3||((!best?.success||d-last>=3||uncertain)&&
          (d+offset)%((model?.trust??1)>=.5?2:4)===0);
        const enabled=eligible&&(model?.trust>0||arm==="random")&&room()&&next.length>layer.length;
        if(eligible)stats.eligible++;
        if(enabled)stats.interventions++;
        if(enabled&&arm==="random"){
          const chosen=new Set(layer),pool=next.filter(t=>!chosen.has(t));
          for(let j=0,n=Math.min(10,Math.floor(layer.length/10),pool.length);j<n;j++){
            const t=pool.splice(Math.floor(rand()*pool.length),1)[0];
            layer[layer.length-j-1]=t;stats.rescued++;rescues.add(t.path);
          }
        }else if(enabled)select(layer,next,d,true);
        stats.rescueMs+=now()-ts;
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
      hint=await predict({...o,board:q.board},(x,n)=>session.run({state_features:new ort.Tensor("float32",x,[n,882])}));
      stats.inferenceMs+=now()-t;
    }
    if(cap>30){
      stage("short");
      reverse(30,start+ms*explore*.4,q.seed);
    }
    stage("reverse");
    reverse(cap,start+ms*explore,q.seed);
    const {width,interval,repair}=allocation(o,top()[0],stats.passes);
    deadline=clock.end-ms*(q.noRepair?0:repair);
    stage("beam");

    for(const s of g.roots)s.bits=masks(s.cells);
    const unassisted=new Set();
    for(let i=0;i<interval*(arm==="restarts"?2:1)&&g.roots.length&&now()<deadline;i++){
      const phase=arm==="restarts"?i:rotate?i%4:0,batches=stats.batches;
      if(unassisted.has(phase)&&(!session||!canInfer()))continue;
      await beam(i,arm==="wide"?width*2:arm==="restarts"?Math.max(24,width-i*3):width,interval);
      if(stats.batches===batches)unassisted.add(phase);
      if(short&&top()[0]?.success&&top()[0].steps<=2)break;
    }
    stage("repair");
    compact();
    const reserve=clock.end-Math.min(8,ms*.02);
    for(let i=0;!q.noRepair&&i<6&&now()<reserve;i++){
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
  if(incumbent&&(!candidates.length||compare(incumbent,candidates[0])<0)){
    const restored=verify(incumbent.path);
    if(restored.legal)candidates.unshift(restored);
  }
  const path=candidates.length?encode(candidates[0].path):"";
  stats.onBest=[...rescues].filter(prefix=>path.startsWith(prefix)).length;
  return {candidates,stats,timeline,used,wall:performance.now()-wall,...(q.prove?{control:clock}:{}),elapsed:now()-start,outcome:candidates.some(y=>y.success)?"witness":"unknown"};
}
