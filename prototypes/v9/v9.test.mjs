import test from "node:test";
import assert from "node:assert/strict";
import {schedule,settings,names,report,fixturesForReport} from "./suite.mjs";
import {schedule as prior} from "../v8/suite.mjs";
import {active,r20,base,validate,pinned} from "./models.mjs";
import {diagnostics,blocked,reverseBoard} from "./boards.mjs";
import {identity} from "../v62/boards.mjs";
import {rotating} from "../v63/boards.mjs";
import {makePlan} from "../unified/plan.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {space} from "../unified/routes/moves.mjs";
import {masks} from "../v4/bits.mjs";
import {infer} from "../v8/reach.mjs";
import {frontier,cursorLower,swapLower} from "./frontier.mjs";
import {samples,mine} from "./samples.mjs";
import {searchV9} from "./search.mjs";
import {decide} from "./gate.mjs";
const jobs=schedule(),old=r20(),valueModel=base().value,vec=n=>Array(n).fill(.01);
const m=validate({...active(old),engine:"V9",round:1,keepTrust:.8,
  keep:[Array(16).fill(vec(40)),vec(16),[vec(16)],vec(1)]});
test("64 boards paired by options and seed, no gate or known overlap",()=>{
  assert.equal(jobs.length,1408);
  assert.equal(fixturesForReport(jobs).length,128);
  assert.equal(schedule(false,3).length,4224);
  assert.deepEqual(jobs.filter(j=>j.name==="r132"&&j.group!=="new9"),prior().filter(j=>j.name==="r132"));
  const ids=new Set(jobs.map(j=>identity(j.options)));
  assert.equal(ids.size,64);
  assert.ok([...ids].every(id=>blocked.has(id)));
  assert.ok(rotating.every(o=>!ids.has(identity(o))));
  assert.equal(diagnostics.length,20);
  for(const {o} of diagnostics)assert.ok(!ids.has(identity(o))&&blocked.has(identity(o)));
  for(let i=0;i<jobs.length;i+=11){
    const batch=jobs.slice(i,i+11);
    assert.equal(new Set(batch.map(b=>b.name)).size,11);
    assert.ok(batch.every(j=>j.options===batch[0].options&&j.seed===batch[0].seed&&j.options.priority==="combo"));
  }
  const players={v51:{session:132},r52:pinned(52),r159:pinned(159),r20:old,v9:m};
  const c=names.map(n=>settings(n,players));
  assert.deepEqual(c.slice(1,3).map(x=>x.config.residual.round),[52,159]);
  assert.deepEqual(c.slice(3,6).map(x=>x.config.model.trust[1]),[0,.38,.38]);
  assert.deepEqual(c[9].config,{...c[10].config,keep:false});
  const results=jobs.map(({name,options:o,group,rep,seed})=>({name,id:o.id,group,cap:o.maxSteps,rep,seed,
    rank:[1,9,-18],success:true,verified:1,steps:18,combos:9,elapsed:3000}));
  const md=report({results,round:1,trust:m.trust,keepTrust:.8,reps:1,workers:2,ms:3000});
  assert.ok(md.includes("64/64")&&md.includes("48/48")&&md.includes("V9 新盤 80")&&md.includes("K 加分支保留 對 J V9 學習"));
});
test("logit calibration is exact, nonmutating and applied once",()=>{
  const p=b=>infer({...b,trust:[0,1,0,0,0]},vec(40),25,8)/24;
  const a=p(old),b=p(active(old));
  assert.ok(Math.abs(b-.15*a/(1-.85*a))<1e-10);
  assert.equal(old.trust[1],0);
  assert.throws(()=>active(active(old)));
});
test("Pareto removes only dominated points before width truncation",()=>{
  const candidates=Array.from({length:30},(_,i)=>({debt:i%7,combo:i%9,cost:10-i%11,at:i,score:i}));
  const good=candidates.filter(x=>!candidates.some(y=>y.debt<=x.debt&&y.combo>=x.combo&&y.cost<=x.cost&&
    (y.debt<x.debt||y.combo>x.combo||y.cost<x.cost)));
  assert.deepEqual(new Set(frontier(candidates,30)),new Set(good));
});
test("cursor MST and cycle bounds do not exclude replayable suffixes",()=>{
  for(const {o,path} of diagnostics){
    const g=space(makePlan(o.board,o));
    let s=g.roots.find(t=>t.at===path[0][0]*6+path[0][1]);
    const states=[s];
    for(const [r,c] of path.slice(1)){s=g.step(s,r*6+c);states.push(s);}
    const b=masks(s.cells);
    for(const t of states){
      const a=masks(t.cells),diff=a.reduce((x,y,i)=>x|(y^b[i]),0);
      assert.ok(cursorLower(diff,t.at,s.at,false)<=s.depth-t.depth);
      assert.ok(swapLower(a,b,false)<=s.depth-t.depth);
    }
  }
  assert.equal(cursorLower(1,0,6,true),1);
});
test("copy and diagonal suffixes respect visit lower bounds",()=>{
  let checked=0;
  for(const f of fixturesForReport(jobs).filter(o=>o.useRow0&&o.maxSteps===30)){
    const plan=makePlan(f.board,f),g=space(plan);
    for(const s of g.roots)for(const to of g.neighbors[s.at]){
      const t=g.step(s,to);
      if(!t)continue;
      const a=masks(s.cells),b=masks(t.cells),diff=a.reduce((x,y,i)=>x|(y^b[i]),0);
      assert.ok(cursorLower(diff,s.at,t.at,plan.limits.percent)<=1);
      assert.ok(swapLower(a,b,true)<=1);
      if(s.at<6||t.at<6)checked++;
    }
  }
  assert.ok(checked>0);
});
test("observed positives, proof negatives, unknowns and first-drop peers",async()=>{
  const {o,path}=reverseBoard(411,50);
  const y=evaluator(makePlan(o.board,o)).verify(path.map(([r,c])=>({r,c})));
  const route=verified(o,[y],true)[0];
  const rows=samples(o,[route],17,true);
  assert.ok(rows.every(r=>r.length===49&&r.every(Number.isFinite)&&r[0]===1));
  assert.deepEqual(new Set(rows.map(r=>r[48])),new Set([-1,0,1]));
  const p=await mine(o,route,17,true,m,valueModel);
  assert.equal(p.reason,"width");
  assert.ok(p.pairs.length&&p.pairs.every(r=>r.length===81&&r[0]===1&&r.every(Number.isFinite)));
});
test("virtual clock search replays legal answers, uses rescue and retains horizon records",async()=>{
  const o=jobs[11].options;
  let t=0;
  const result=await searchV9({options:o,board:o.board,priority:o.priority,maxNodes:1000,seed:17},null,
    {ms:3000,now:()=>++t,model:m,valueModel});
  assert.ok(result.candidates.length&&result.stats.rescued&&result.stats.pareto);
  verified(o,result.candidates,true);
  assert.deepEqual(result.stats.horizons.map(y=>y.K),[15,30,80]);
  for(const s of result.stats.stages)if(s.before)assert.ok(compare(s.after,s.before)<=0);
  const y=result.candidates[0],rows=[30,80].map(cap=>({cap,fixed:y,champion:y,candidate:y}));
  assert.ok(!decide(rows).pass);
});
