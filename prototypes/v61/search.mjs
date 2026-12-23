import * as ort from "onnxruntime-web/wasm";
import {archive} from "../v63/states.mjs";
import {change,windows,decide,reward} from "../v62/objective.mjs";
import {analyze} from "../unified/bounds.mjs";
import {rankBatch} from "../v62/spatial.mjs";
import {makePlan} from "../unified/plan.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {projection} from "../unified/routes/targets.mjs";
import {evaluator,compare} from "../unified/solver.mjs";
import {order} from "../unified/learning/explore.mjs";
import {context,action} from "../unified/learning/features.mjs";
import {predict} from "../unified/learning/predict.mjs";
import {engine,masks,update} from "../v4/bits.mjs";
import {createBudget,timedSearch,refine} from "../v4/timed.mjs";
import {shortlist,rescore} from "../v5/search.mjs";
import {features} from "../v51/features.mjs";
import {estimate} from "../v51/search.mjs";
import {category} from "../v6/search.mjs";
import {bonus,inputs} from "./horizon.mjs";

const snapshot=y=>y?{success:y.success,combos:y.combos,steps:y.steps,rank:y.rank}:null;
export function chooseAction(table,key,best,last,stale,counts,noReverse=false){
  const canCut=best?.success&&best.steps>2;
  const priors={guide:1,reverse:canCut ? .55 : .95};
  if(canCut){
    priors.rebuild=best.steps>18 ? .98 : .64;
    priors.repair=stale>=2 ? .25 : .68;
  }
  let pick,high=-Infinity;
  for(const [arm,prior] of Object.entries(priors)){
    if(noReverse&&arm==="reverse")continue;
    const [wins,n]=table[key]?.[arm]??[0,0];
    const score=prior+1.8*wins/(n+3)+.4/Math.sqrt(n+1)
      -.32*(counts[arm]??0)-(arm===last&&stale ? .42 : 0);
    if(score>high){high=score;pick=arm;}
  }
  return pick;
}
export function credit(table,key,arm,reward){
  const bucket=table[key]??={};
  const [wins,n]=bucket[arm]??[0,0];
  bucket[arm]=[.98*wins+reward,.98*n+1];
}
export function shorter(steps,attempt){
  return Math.max(1,Math.min(steps-1,Math.floor(steps*[.75,.55,.9][attempt%3])));
}

export async function searchV61(q,session,{ms=3000,now=()=>performance.now(),valueModel,
  horizon,table={},learn=false,v62=false,spatial,noReverse=false,v63=false,feedback=true,trust=1}={}){
  const start=now(),o=q.options,plan=makePlan(q.board,o),g=space(plan),check=evaluator(plan);
  const project=projection(plan),fast=engine(plan),ctx=context(plan,o);
  const control=createBudget(start,ms,now),cmp=(a,b)=>order(o,a,b);
  const top=()=>[...control.pool.values()].sort(cmp).slice(0,10);
  const stats={expanded:0,repairs:0,batches:0,states:0,inferenceMs:0,valued:0,stages:[]};
  // Keep branches selected by the exact objective alongside spatial and heuristic picks.
  function retain(next,width){
    const raw=next.slice().sort((a,b)=>b.raw-a.raw);
    if(!v62)return raw.slice(0,width/4);
    const ranked=next.slice().sort((a,b)=>compare(a.ev,b.ev));
    return [...new Set([...ranked.slice(0,width/8),...raw.slice(0,width/4)])].slice(0,width/4);
  }
  const tt=v63?archive(o,g,check.verify,feedback):null;
  if(tt){tt.attach(g);stats.archive=tt.stats;stats.trust=trust;}
  function evaluate(t){
    const compute=()=>{
      const {groups,affinity}=fast.settle(t.cells,t.bits);
      return {ev:project.evaluate(groups),affinity};
    };
    return tt?tt.evaluate(t,compute):compute();
  }
  const schedule=v62?windows(o.maxSteps):[[o.maxSteps,.42]];
  const upper=v62?analyze(plan).goalTotalUpper:0;
  const explored=new Set();
  let chance,observed=0,repeated=0;
  function sample(s){
    if(!v62||s.depth%4)return;
    const k=g.key(s);
    observed++;
    if(explored.has(k))repeated++;
    explored.add(k);
  }
  if(v62){
    stats.upper=upper;stats.spatialMs=0;stats.spatialStates=0;
    // Use the same comparator for the shared archive as for training and output.
    control.offer=y=>{
      control.check();
      if(!y.legal)return;
      const old=control.pool.get(y.signature);
      if(!old||cmp(y,old)<0){control.pool.set(y.signature,y);tt?.backup(y);}
    };
  }
  const hint=await predict({...o,board:q.board},(x,n)=>session.run({state_features:new ort.Tensor("float32",x,[n,882])}));
  for(const s of g.roots)s.bits=masks(s.cells);
  // V4 calls its hint on intermediate states before pruning. Bring a few of
  // those same branches into the neural frontier at matching depths.
  const shared=new Map(),counts={};
  stats.shared=0;
  const guide=(s,t)=>{
    if(t.depth%4===0){
      sample(t);
      if(!shared.has(t.depth))shared.set(t.depth,[]);
      const layer=shared.get(t.depth);
      if(layer.length<96)layer.push(t);
    }
    return (hint?.(s,t)??0)+(tt?.value(t)??0);
  };
  let last="",stale=0,iteration=0,frontier;
  async function beam(end,cap,rebuild,incumbent){
    const short=rebuild||o.priority==="steps",width=rebuild?48:80;
    // Keep a partially expanded frontier across time slices. A new cap gets fresh roots.
    const state=!rebuild&&frontier?frontier:{layer:g.roots,seen:new Set(),offset:iteration%8};
    if(!rebuild)frontier=state;
    while(state.layer.length&&now()<end){
      const d=state.layer[0].depth+1,next=[];
      for(const s of state.layer)for(const to of g.neighbors[s.at]){
        if((++stats.expanded&63)===0&&now()>=end){
          // Revisit the unfinished layer next time, without losing its children.
          for(const child of next)state.seen.delete(g.key(child));
          return;
        }
        const t=g.step(s,to);
        if(!t||t.diag*100>cap*plan.limits.percent)continue;
        const key=g.key(t);
        if(state.seen.has(key))continue;
        state.seen.add(key);
        sample(t);
        t.bits=update(s.bits,s,t);
        const {ev,affinity}=evaluate(t);
        if(g.releasable(t)){
          ev.rank[ev.rank.length-1]=-d;
          const old=control.pool.get(ev.signature);
          if(g.history||!old||compare(ev,old)<0){
            const y=check.verify(pathOf(t));
            if(!rebuild||(v62&&y.legal&&cmp(y,incumbent)<0)||
               (y.success&&y.combos>=incumbent.combos&&y.steps<incumbent.steps))control.offer(y);
          }
        }
        if(t.stop||d>=cap)continue;
        const [combo,hit,moves]=estimate(features(plan,t,ev,affinity),valueModel);
        t.signature=ev.signature;
        t.ev=ev;t.affinity=affinity;
        t.raw=ev.combos*22+affinity*2-12*ev.error+35*Number(ev.success)
          -10*Math.max(0,t.diag-d*plan.limits.percent/100);
        t.score=t.raw+(tt?.value(t,control.offer)??0)+15*(combo-ev.combos)+24*hit-(short?3:1)*moves+
          3*Math.max(-5,Math.min(5,s.policy?.[action(s.at,t.at)]??0));
        next.push(t);
      }
      if(!rebuild&&shared.has(d)){
        const saved=shared.get(d).sort((a,b)=>b.focus-a.focus);
        shared.delete(d);
        let imported=0;
        for(const t of saved){
          const key=g.key(t);
          if(state.seen.has(key))continue;
          state.seen.add(key);
          const {ev,affinity}=evaluate(t);
          next.push({...t,ev,affinity,raw:t.focus,score:t.focus});
          stats.shared++;
          if(++imported>=12)break;
        }
      }
      if(!next.length){if(!rebuild)frontier=null;break;}
      const original=retain(next,width);
      const pool=shortlist(next,width*2);
      if(horizon){
        for(const t of pool){
          t.score+=bonus(inputs(plan,t,t.ev,t.affinity,incumbent,o.priority==="steps"),horizon,cap-d,short);
          stats.valued++;
        }
      }
      if((d+state.offset)%8===0&&stats.inferenceMs<ms*.08&&end-now()>12)
        await rescore(pool,session,ctx,plan,stats,short);
      if(spatial&&(d+state.offset)%5===0&&stats.spatialMs<ms*(v63 ? .035*trust : .055)&&end-now()>10){
        const stamp=now(),subset=shortlist(pool,Math.min(pool.length,64));
        const p=await rankBatch(spatial,ctx,plan,subset,incumbent,upper,short,trust);
        chance=chance==null?p:.65*chance+.35*p;
        stats.spatialMs+=now()-stamp;stats.spatialStates+=subset.length;
      }
      state.layer=[...new Set([...original,...shortlist(pool,width)])].slice(0,width);
    }
  }
  try{
    while(now()<control.end&&iteration<40){
      const before=top()[0],t0=now(),left=control.end-t0;
      if(left<=0)break;
      observed=0;repeated=0;
      const gap=before?Math.max(0,upper-before.combos):upper;
      const pressure=!before?.success?1:!gap?0:Math.min(1,.55*Math.min(1,gap/2)+.45*(chance??.6));
      const key=[category(o),!before?.success?"unmet":before.steps>18?"long":"short",
        stale>=2?"stuck":"fresh",left<ms*.3?"late":"early",...(v62?[!o.skyfall?"dry":"cascade",pressure>.55?"grow":"cut"]:[])].join("/");
      const window=schedule[iteration];
      const arm=window?"initial":iteration===schedule.length?"guide":v62?
        decide(table,key,before,pressure,counts,stale,last,o.priority==="steps"):
        chooseAction(table,key,before,last,stale,counts,noReverse);
      if(arm==="reverse"&&noReverse)throw Error("Reverse ablation violated");
      const cap=window?.[0]??(arm==="rebuild"?shorter(before.steps,counts.rebuild??0):o.maxSteps);
      const portion=arm==="initial" ? window[1] : arm==="repair" ? .055 : arm==="guide" ? .18 : .125;
      const end=Math.min(control.end,t0+ms*portion);
      const stage={arm,key,cap,before:snapshot(before)};
      stats.stages.push(stage);
      try{
        if(arm==="initial"||arm==="reverse"){
          const budget=createBudget(t0,end-t0,now);
          budget.pool=control.pool;
          if(tt&&cap===o.maxSteps){
            const watch=budget.watch;
            budget.watch=graph=>{tt.attach(graph);watch(graph);};
          }
          budget.offer=y=>{budget.check();control.offer(y);};
          const r=timedSearch({...q,options:cap===o.maxSteps?o:{...o,maxSteps:cap},seed:(q.seed+iteration*7919)>>>0},"v4",guide,budget);
          stage.visits=r.visits;stats.repairs+=r.repairs;
        }else if(arm==="repair")stats.repairs+=refine(q,control,top().slice(0,3),end);
        else await beam(end,cap,arm==="rebuild",before);
      }finally{
        const after=top()[0],improved=!!after&&(!before||cmp(after,before)<0);
        stage.after=snapshot(after);stage.ms=now()-t0;stage.improved=improved;
        if(v62){
          stage.delta=change(o,before,after);
          stage.samples=observed;stage.overlap=observed?repeated/observed:0;
          stage.pressure=pressure;stage.predictedGain=chance;
          if(learn&&!window&&left>=ms*portion)reward(table,stage);
          if(improved)chance=undefined;
        }else if(learn&&iteration>0&&stage.ms>=ms*portion*.8)
          credit(table,key,arm,improved?1:0);
        stale=improved?0:stale+1;
        counts[arm]=(counts[arm]??0)+1;last=arm;iteration++;
      }
    }
  }catch(e){if(e!==control.stop)throw e;}
  return {candidates:top(),stats};
}
