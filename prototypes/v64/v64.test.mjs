import test from "node:test";
import assert from "node:assert/strict";
import {schedule,settings,names,report} from "./suite.mjs";
import {schedule as previous} from "../v63/suite.mjs";
import {identity} from "../v62/boards.mjs";
import {reserved,holdout} from "../v63/boards.mjs";
import {gateSelection} from "./gate.mjs";
import {fixtures,verified} from "../unified/routes/fixtures.mjs";
import {makePlan} from "../unified/plan.mjs";
import {space,point,pathOf,boardKey} from "../unified/routes/moves.mjs";
import {evaluator,compare} from "../unified/solver.mjs";
import {masks,clearMask} from "../v4/bits.mjs";
import {evaluations,dominance,reuse} from "./states.mjs";
import {structures,compatible,rim} from "./structures.mjs";
import {relabel,stateKey} from "./continuations.mjs";
import {searchV64} from "./search.mjs";

const jobs=schedule(),o=jobs[6].options,plan=makePlan(o.board,o);
test("24 previous boards x two caps x six groups, same settings and seed",()=>{
  assert.deepEqual(jobs.filter(x=>x.name==="v51"),previous().filter(x=>x.name==="v51"));
  assert.equal(jobs.length,288);
  assert.equal(schedule(false,3).length,864);
  assert.equal(schedule(true).length,36);
  assert.equal(new Set(jobs.map(j=>identity(j.options))).size,24);
  const gate=new Set(reserved.filter(x=>!holdout.includes(x)).map(identity));
  assert.ok(jobs.every(j=>!gate.has(identity(j.options))));
  for(let i=0;i<jobs.length;i+=6){
    const set=jobs.slice(i,i+6);
    assert.equal(new Set(set.map(x=>x.name)).size,6);
    assert.ok(set.every(x=>x.options===set[0].options&&x.seed===set[0].seed));
  }
  const players=Object.fromEntries(["v51","v63","v64"].map(session=>[session,{session,value:session,trust:.5,cnn:"direct",student:"small"}]));
  const configs=names.map(n=>settings(n,players));
  assert.deepEqual(configs.map(x=>x.model),["v51","v63",null,"v51","v51","v64"]);
  assert.equal(configs[2].config.valueModel,undefined);
  assert.deepEqual(configs.slice(2).map(x=>x.config.structure),[false,false,true,true]);
  assert.deepEqual(configs.map(x=>x.config.spatial),[undefined,"small",null,null,null,"direct"]);
  const results=jobs.map(({name,group,options:o,rep,seed})=>({name,group,id:o.id,cap:o.maxSteps,rep,seed,
    verified:1,success:true,steps:20,combos:5,rank:[1,5,-20],elapsed:3000}));
  const sample={results,reps:1,workers:2,round:1,ms:3000};
  assert.equal(report(sample).split("## ").length,10);
  assert.throws(()=>report({...sample,results:results.slice(1)}),/Incomplete/);
});
test("promotion and confirmation use distinct boards outside the final 24",()=>{
  const fixed=["row0_start-2","no_diagonal-2","row0_collision-2","no_skyfall-2"]
    .map(id=>fixtures.find(f=>f.options.id===id).options);
  const final=new Set(jobs.map(j=>identity(j.options)));
  for(let r=1;r<=64;r++){
    const timed=gateSelection(r,fixed,false,false),repeat=gateSelection(r,fixed,false,true);
    const all=new Set([...timed,...repeat].map(identity));
    assert.equal(all.size,8);
    assert.deepEqual(all,new Set(gateSelection(r,fixed,true,false).map(identity)));
    assert.ok([...all].every(k=>!final.has(k)));
  }
});
test("loop erasure preserves diagonal quota and suffix replay uses a shorter prefix",()=>{
  const opts={...o,diagonalPercent:50};
  const p=makePlan(opts.board,opts),g=space(p),v=evaluator(p),a=reuse(opts,g,v.verify);
  const y=v.verify([14,15,14,21].map(point));
  assert.ok(y.legal);
  assert.equal(a.compact(y).steps,3);
  assert.ok(!v.verify([14,21].map(point)).legal);
  const long=v.verify([14,15,14,15,21].map(point));
  assert.ok(long.legal);
  a.index([long]);
  const t=g.step(g.roots[0],15);
  let got;
  a.tryTail(t,boardKey(t.cells),z=>got=z);
  assert.equal(got.steps,2);
  verified(opts,[got],true);
});
test("two real R20 routes shorten without losing any higher objective",()=>{
  for(const [id,steps,ids] of [
    ["fresh-ordered",50,[23,29,28,27,21,22,28,34,27,20,26,31,32,33,34,28,27,26,20,21,15,16,22,28,27,21,27,21,27,28,22,28,27,28,27,20,21,22,21,15,16,22,16,22,28,34,33,27,21,15,21,27,28,27,26,25,19,20,15]],
    ["unseen-connected",60,[24,25,20,14,13,18,19,26,21,16,22,23,29,34,33,32,27,26,32,26,32,33,27,26,20,21,22,27,28,23,22,23,22,17,10,11,17,11,17,23,29,35,34,27,28,29,23,16,10,15,14,21,16,15,9,8,9,8,14,7,6,12,7,8,2]]
  ]){
    const o=jobs.find(j=>j.options.id===id&&j.options.maxSteps===80).options;
    const plan=makePlan(o.board,o),g=space(plan),v=evaluator(plan);
    const y=v.verify(ids.map(point)),a=reuse(o,g,v.verify),z=a.compact(y);
    verified(o,[y,z],true);
    assert.deepEqual(z.rank.slice(0,-1),y.rank.slice(0,-1));
    assert.equal(z.signature,y.signature);
    assert.equal(z.steps,steps);
    assert.equal(a.stats.loopSaved,y.steps-z.steps);
  }
});
test("bounded board cache still inserts after eviction and never mutates ranks",()=>{
  const e=evaluations(plan,3),g=space(plan),s=g.roots[0];
  const children=g.neighbors[s.at].map(i=>g.step(s,i)).filter(Boolean);
  for(const t of children)e.lookup(t);
  const t=children.at(-1),a=e.lookup(t),b=e.lookup({...t,at:0,diag:7,depth:8});
  assert.equal(a,b);
  assert.ok(e.stats.evictions>0&&e.stats.hits>=2);
  assert.throws(()=>{a.ev.rank[0]=0;});
});
test("dominance preserves diagonal slack, release phase and path predicates",()=>{
  const g=space(plan),s={...g.roots[0],depth:4,diag:1},k=boardKey(s.cells);
  const a=dominance(g,25);
  a.remember(s,k);
  assert.ok(a.dominated({...s,depth:6,diag:2},k));
  for(const t of [{depth:0},{depth:3},{depth:6},{stop:true},{top:true},{at:8}]){
    assert.equal(a.dominated({...s,...t},k),false);
  }
  const b=dominance({history:true},25);
  b.remember(s,k);assert.equal(b.dominated(s,k),false);
  assert.notEqual(stateKey(g,s),stateKey(g,{...s,diag:0}));
  assert.notEqual(stateKey(g,s),stateKey(g,{...s,depth:6}));
});
test("geometry, stock and wave constraints apply only to heuristic allocation",()=>{
  const x={mask:7,orb:1,wave:0,edge:rim(7)},y={mask:56,orb:1,wave:0,edge:rim(56)};
  assert.equal(compatible(x,y),false);
  assert.equal(compatible(x,{...y,orb:2}),true);
  assert.equal(compatible(x,{...x,wave:1}),true);
  assert.equal(compatible(x,{...x,orb:0}),false);
  let hits=0;
  for(const {options:o} of jobs.filter(j=>j.name==="structure"&&j.options.maxSteps===30)){
    const p=makePlan(o.board,o),d=structures(p),bits=masks(o.board.flat());
    const {picked,bonus,hit,potential}=d.layout(bits);
    assert.ok(Number.isFinite(bonus)&&potential<=d.upper);
    hits+=hit;
    for(const [i,a] of picked.entries()){
      assert.equal(clearMask(a.mask,p.limits.rules[a.orb]),a.mask);
      for(const b of picked.slice(i+1))assert.ok(compatible(a,b));
    }
  }
  assert.ok(hits>0);
});
test("verified targets survive failed exploration and equal-budget fresh rollouts",()=>{
  const g=space(plan),s=g.roots[0],v=evaluator(plan);
  const routes=[g.step(s,g.end),g.step(g.step(s,s.at+1),g.end),
    g.step(g.step(s,s.at+6),g.end)].map(t=>verified(o,[v.verify(pathOf(t))],true)[0]);
  const r=relabel(o,routes,1,17,32);
  assert.ok(r.fresh.length>0&&r.stats.attempts===r.fresh.length*64);
  assert.ok(r.fresh.every(x=>x.length===1786&&x.every(Number.isFinite)&&x[893]>=0&&x[1785]>=0));
  verified(o,[r.winner],true);
  for(const {known,chosen,explored} of r.evidence){
    assert.ok(compare({rank:chosen},{rank:known})<=0);
    if(explored)assert.ok(compare({rank:chosen},{rank:explored})<=0);
  }
  const failed=relabel(o,routes,1,31,0,r.witnesses);
  assert.equal(failed.stats.noRelease,failed.stats.retained);
  assert.ok(failed.fresh.length>0&&failed.evidence.every(x=>x.explored===null));
});
test("virtual clock, short incumbents, shared inference ceiling, strict replay",async()=>{
  const fake={async run({state_features:x}){
    const out=n=>({data:new Float32Array(n*x.dims[0])});
    return {policy_logits:out(8),value_vector:out(4),target_board_logits:out(180),target_clear_logits:out(30)};
  }};
  const ranker={async run({features:x}){return {scores:{data:new Float32Array(14*x.dims[0])}};}};
  for(const [session,trust] of [[null,0],[fake,0],[fake,1]]){
    let t=0;
    const r=await searchV64({options:o,board:o.board,priority:o.priority,maxNodes:400,seed:17},session,
      {ms:2300,now:()=>++t,trust,spatial:ranker});
    assert.ok(r.candidates.length);
    assert.equal(r.stats.budgetMs,184);
    assert.ok(r.stats.stages.some(s=>s.arm==="short"&&s.after));
    assert.ok(r.stats.cache.hits&&r.stats.pruned&&r.stats.layouts);
    assert.equal(!!r.stats.batches,!!session);
    assert.equal(!!r.stats.ranked,!!trust);
    verified(o,r.candidates,true);
    for(const s of r.stats.stages)if(s.before)assert.ok(compare(s.after,s.before)<=0);
  }
});
