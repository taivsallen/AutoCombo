import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {space,boardKey,pathOf,distance} from "../unified/routes/moves.mjs";
import {projection,design} from "../unified/routes/targets.mjs";
import {routeTargets} from "../unified/routes/shortest.mjs";
import {focus} from "../unified/routes/focus.mjs";
import {searchPolicy} from "../unified/routes/policy.mjs";
import {compareBySteps} from "../../src/solver/unifiedSearch.js";
import {engine,masks,update} from "../v4/bits.mjs";
import {compileDomains} from "../v4/domains.mjs";

// Projection depends only on first-wave groups and cascade count for the
// standard UI predicates. Keep the complete event projection for custom DSL.
function scorer(plan,options){
  const fast=engine(plan),project=projection(plan),cache=new Map(),ranks=new Map();
  const stats={simulations:0,rankHits:0};
  const shape=options.specials?.some(s=>["l","t","cross","rect"].includes(s.type));
  const simple=!options.goals&&!options.conditions;
  function lookup(cells,bits,key=boardKey(cells)){
    const cached=cache.get(key);
    if(cached)return cached;
    stats.simulations++;
    const {groups,affinity}=fast.settle(cells,bits);
    let tag=String.fromCharCode(groups.length),score;
    if(simple){
      for(const g of groups){
        if(g.wave)break;
        tag+=String.fromCharCode(1+g.orb*32+g.size);
        if(shape)tag+=String.fromCharCode(g.pattern&65535,g.pattern>>>16);
      }
      score=ranks.get(tag);
    }
    if(score)stats.rankHits++;
    else{
      score=project.evaluate(groups);
      if(simple){
        if(ranks.size>=16384)ranks.clear();
        ranks.set(tag,score);
      }
    }
    const result={...score,affinity};
    if(cache.size>=60000)cache.clear();
    cache.set(key,result);
    return result;
  }
  return {...project,lookup,stats};
}

function select(states,width){
  if(states.length<=width)return states;
  const chosen=new Set();
  for(const [field,share] of [["focus",.35],["layout",.51],["combo",.73],["shape",.86],["focus",1]]){
    const used=new Set(),cap=Math.ceil(width*share);
    states.sort((a,b)=>b[field]-a[field]);
    for(const s of states){
      if(chosen.size>=cap)break;
      const key=s.at+":"+s.signature;
      if(chosen.has(s)||(field!=="focus"&&used.has(key)))continue;
      chosen.add(s);used.add(key);
    }
  }
  return [...chosen];
}

export function solve(q,hint){
  const {board,options:o,maxNodes,seed}=q;
  const plan=makePlan(board,o),graph=space(plan),check=evaluator(plan);
  q.control?.watch(graph);
  const {maxSteps,percent}=plan.limits,policy=searchPolicy(o),bounds=analyze(plan);
  const inspect=scorer(plan,o),domains=compileDomains(plan);
  const details={domains:domains.slots.map(d=>d.list.length),boundCuts:0,duplicates:0,
    targets:0,breadth:0,beam:0,repair:0,guided:0,focus:0};
  const pool=new Map(),quota=f=>Math.floor(f*maxNodes);
  const layouts=design(plan,graph,inspect,bounds.impossible?0:Math.min(policy.proposals,quota(.03)),seed,policy);
  const targets=layouts.selected;
  if(q.proofTargets)q.proofTargets.push(...targets);
  details.targets=layouts.valid;
  let nodes=layouts.attempts,shortest=null;
  function accept(s,stage,ev){
    if(!graph.history&&stage!=="target"){
      ev??=inspect.lookup(s.cells,s.bits);
      const old=pool.get(ev.signature);
      if(old){
        const rank=ev.rank.slice();
        rank[rank.length-1]=-s.depth;
        if(compare({rank},old)>=0&&(!ev.success||shortest?.steps<=s.depth))return;
      }
    }
    const y=check.verify(pathOf(s));
    if(!y.legal)return;
    return offer(y,stage);
  }
  function offer(y,stage){
    q.control?.offer(y);
    y.stage=stage;
    const prev=pool.get(y.signature);
    if(!prev||compare(y,prev)<0)pool.set(y.signature,y);
    if(y.success&&(!shortest||y.steps<shortest.steps))shortest=y;
    return y;
  }
  const exact=routeTargets(plan,graph,targets,quota(policy.route),accept);
  nodes+=exact.nodes;
  details.route=exact.nodes;
  const base=masks(board.flat());
  for(const s of graph.roots)s.bits=base;
  // When multi-goal A* stalls, allocate short, independent searches to
  // several layouts. Charge these nodes against the same overall limit.
  if(!shortest&&exact.status==="budget"&&targets.length){
    const allowance=Math.min(quota(.48),Math.floor((maxNodes-nodes)*.60));
    const slice=Math.min(quota(.08),Math.floor(allowance/targets.length));
    for(const goal of targets){
      q.control?.check();
      if(!slice||shortest?.steps===1)break;
      const trial=focus(plan,goal.cells,slice);
      details.focus+=trial.nodes;
      nodes+=trial.nodes;
      if(trial.witness)offer(trial.witness,"focus");
    }
  }
  // Branch and bound only in the search for shorter full witnesses.
  // A branch that cannot finish all goals may still improve a partial group.
  const symbolic=!targets.length&&domains.slots.length>0;
  const breadthCap=bounds.impossible?0:Math.min(quota(policy.short ? .32 : shortest ? .10 : symbolic ? .19 : .14),
    Math.floor((maxNodes-nodes)*.45));
  let layer=graph.roots;
  const seen=new Set();
  breadth: for(let depth=1;layer.length&&depth<=maxSteps&&depth<(shortest?.steps??Infinity);depth++){
    const next=[];
    for(const s of layer)for(const to of graph.neighbors[s.at]){
      if(details.breadth>=breadthCap)break breadth;
      const t=graph.step(s,to);
      if(!t)continue;
      details.breadth++;nodes++;
      const key=graph.key(t);
      if(seen.has(key))continue;
      seen.add(key);
      t.bits=update(s.bits,s,t);
      if(graph.releasable(t)&&accept(t,"breadth")?.success)break breadth;
      if(t.stop)continue;
      const cap=Math.min(maxSteps,(shortest?.steps??Infinity)-1);
      t.gap=domains.lower(t.bits);
      if(t.depth+t.gap>cap){details.boundCuts++;continue;}
      next.push(t);
    }
    if(symbolic)next.sort((a,b)=>a.gap-b.gap);
    layer=next;
  }

  // Redirect unused route/proof budget to a depth-adaptive beam.
  const reserve=q.noRepair?0:Math.min(policy.repair,quota(policy.repairShare));
  const end=maxNodes-reserve;
  const visited=new Set(),active=new Set();
  const dist=i=>distance(i,graph.end,percent>0);
  const close=s=>{
    while(s.at!==graph.end&&!s.stop&&nodes<end){
      const to=graph.neighbors[s.at].find(i=>dist(i)<dist(s.at)&&graph.step(s,i));
      if(to===undefined)return;
      s=graph.step(s,to);nodes++;details.beam++;
    }
    if(graph.releasable(s))accept(s,"closure");
  };
  layer=graph.roots;
  beam: for(let d=1;d<=maxSteps&&layer.length;d++){
    const next=[];
    active.clear();
    for(const s of layer)for(const to of graph.neighbors[s.at]){
      if(nodes>=end)break beam;
      const t=graph.step(s,to);
      if(!t)continue;
      nodes++;details.beam++;
      const key=graph.key(t);
      if(visited.has(key)||active.has(key)){details.duplicates++;continue;}
      active.add(key);
      t.bits=update(s.bits,s,t);
      const ev=inspect.lookup(t.cells,t.bits);
      if(graph.releasable(t))accept(t,"beam",ev);
      if(t.stop||d===maxSteps)continue;
      const rank=ev.rank;
      let progress=13*rank.at(-4);
      for(let j=1;j<rank.length-4;j++)progress+=rank[j]*60/j;
      const debt=12*Math.max(0,t.diag-d*percent/100);
      const gap=domains.lower(t.bits);
      const penalty=Number.isFinite(gap)?gap:0;
      let near=30;
      for(const target of targets){
        let cost=0;
        for(let j=6;j<36&&cost<near;j++)cost+=Number(t.cells[j]!==target.cells[j]);
        near=Math.min(near,cost);
      }
      const focus=21*ev.combos+ev.affinity*1.6+progress-9*ev.error+25*rank.at(-3);
      const bonus=hint?hint(s,t):0;
      if(hint)details.guided++;
      t.focus=focus+bonus-debt-penalty*4;
      t.combo=32*ev.combos+ev.affinity*2+progress*.4;
      t.shape=ev.affinity*3+ev.combos*10+progress*.7-ev.error*2+bonus-penalty*12;
      t.layout=focus*.3+bonus-debt-(targets.length?near*15:0)-penalty*15;
      if(policy.short){t.focus+=t.layout*.22-5*ev.error;t.combo=t.focus+t.combo*.2;}
      t.signature=ev.signature;
      next.push(t);
    }
    // Without a verified layout a long ceiling can starve the early beam.
    // Until a witness appears, fund the first two grid traversals as if
    // the horizon were the number of playable cells. Keep the true cap.
    const warm=symbolic&&!bounds.impossible&&!shortest&&d<=12;
    const left=(warm?Math.min(maxSteps,30):maxSteps)-d;
    const width=Math.min(policy.width,Math.max(4,Math.floor((end-nodes)/
      ((percent>0?6.2:3.5)*Math.max(1,left))*(left>40?1.32:1))));
    layer=select(next,width);
    for(const s of layer)visited.add(graph.key(s));
    if(graph.end!==undefined)for(const s of layer.slice(0,12))close(s);
  }
  const order=policy.short?(a,b)=>compareBySteps(a,b,o.initTargetCombo):compare;
  const top=()=>[...pool.values()].sort(order).slice(0,10);
  // Verify splice legality with the same move graph before replaying improvements.
  const tried=new Set();
  function splice(ids){
    const key=String.fromCharCode(...ids);
    if(tried.has(key))return;
    tried.add(key);nodes++;details.repair++;
    let s=graph.roots.find(r=>r.at===ids[0]);
    for(let j=1;s&&j<ids.length;j++)s=graph.step(s,ids[j]);
    if(s&&graph.releasable(s))return accept(s,"repair");
  }
  const repairEnd=Math.min(maxNodes,nodes+reserve);
  repair: for(const y of top()){
    let path=y.path.map(p=>p.r*6+p.c);
    for(let span=path.length-1;span>=2;span--)for(let i=0;i+span<path.length;i++){
      const j=i+span,a=path[i],b=path[j],variants=[];
      if(graph.neighbors[a].includes(b))variants.push([]);
      if(span>=3)for(const k of graph.neighbors[a])if(graph.neighbors[k].includes(b))variants.push([k]);
      const cuts=variants.map(mid=>[...path.slice(0,i+1),...mid,...path.slice(j)]);
      if(!i&&j<path.length-1&&!plan.limits.starts.length)cuts.push(path.slice(j));
      if(i&&j===path.length-1&&graph.end===undefined)cuts.push(path.slice(0,i+1));
      for(const cut of cuts){
        if(nodes>=repairEnd)break repair;
        const result=splice(cut);
        if(result?.signature===y.signature&&compare(result,y)<0){path=cut;break;}
      }
    }
  }
  return {candidates:top(),nodes,extraNodes:0,details:{...details,...inspect.stats},
    outcome:shortest?"witness":bounds.impossible?"impossible":"unknown"};
}
