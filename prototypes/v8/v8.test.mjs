import test from "node:test";
import assert from "node:assert/strict";
import {names,schedule,report,settings} from "./suite.mjs";
import {schedule as v7} from "../v7/suite.mjs";
import {base,baseDigest,pinned,validate} from "./models.mjs";
import {rotating} from "../v63/boards.mjs";
import {identity} from "../v62/boards.mjs";
import {reverseBoard,blocked} from "./boards.mjs";
import {samples} from "./samples.mjs";
import {challenge,query,lower,curve} from "./reach.mjs";
import {masks} from "../v4/bits.mjs";
import {space} from "../unified/routes/moves.mjs";
import {makePlan} from "../unified/plan.mjs";
import {evaluator,compare} from "../unified/solver.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {searchV8} from "./search.mjs";
import {decide} from "./gate.mjs";

const jobs=schedule(),vec=n=>Array(n).fill(.01);
const model=validate({engine:"V8",base:baseDigest,round:1,trust:Array(5).fill(.5),
  weights:[Array(24).fill(vec(40)),vec(24),Array(9).fill(vec(24)),vec(9)]});
test("paired nine arms, old 32 unchanged and new 16 excluded from training and gates",()=>{
  assert.deepEqual(jobs.filter(x=>x.name==="v51"&&x.group!=="new8"),v7().filter(x=>x.name==="v51"));
  assert.equal(jobs.length,864);
  assert.equal(schedule(false,3).length,2592);
  const ids=new Set(jobs.map(j=>identity(j.options)));
  assert.equal(ids.size,48);
  assert.ok([...ids].every(i=>blocked.has(i)));
  assert.ok(rotating.every(o=>!ids.has(identity(o))));
  for(let i=0;i<jobs.length;i+=9){
    const group=jobs.slice(i,i+9);
    assert.equal(new Set(group.map(j=>j.name)).size,9);
    assert.ok(group.every(j=>j.seed===group[0].seed&&j.options===group[0].options&&j.options.priority==="combo"));
  }
  const players={v51:{session:base().round},r52:pinned(52),r159:pinned(159),v8:model};
  const configs=names.map(k=>settings(k,players));
  assert.deepEqual(configs.map(c=>c.model),[132,132,132,132,null,null,132,132,132]);
  assert.deepEqual(configs.slice(2,4).map(c=>c.config.residual.round),[52,159]);
  assert.deepEqual({...configs[7].config,dynamic:true},configs[8].config);
  const results=jobs.map(({name,options:o,group,rep,seed})=>({name,id:o.id,group,cap:o.maxSteps,rep,seed,
    rank:[1,9,-18],success:true,verified:1,steps:18,combos:9,elapsed:3000}));
  const md=report({results,round:1,trust:model.trust,reps:1,workers:2,ms:3000});
  assert.ok(md.includes("V8 新盤 80")&&md.includes("H 加可達性 對 G 加 R132")&&md.includes("48/48"));
});
test("reverse witnesses, safe transport along replay and supervised samples",()=>{
  for(const n of [10,20,30,50,80]){
    const {o,path}=reverseBoard(411+n,n),plan=makePlan(o.board,o),g=space(plan);
    const y=evaluator(plan).verify(path.map(([r,c])=>({r,c})));
    const route=verified(o,[y],true)[0];
    assert.equal(query(plan,10,n,[y]).status,"SAT");
    assert.equal(query(plan,10,n-1,[y]).status,"UNKNOWN");
    assert.equal(query(plan,11,n,[y]).status,"UNSAT");
    let s=g.roots.find(x=>x.at===path[0][0]*6+path[0][1]);
    const states=[s];
    for(const [r,c] of path.slice(1)){s=g.step(s,6*r+c);states.push(s);}
    for(const t of states)assert.ok(lower(masks(t.cells),masks(s.cells),false,0)<=n-t.depth);
    const rows=samples(o,[route],17,true);
    assert.ok(rows.length>=n&&rows.every(r=>r[0]===1&&r.length===48&&r.every(Number.isFinite)));
    assert.ok(rows.some(r=>r[42]===10&&r[44]===1&&r[45]===1));
  }
});
test("monotone K/C, maximize before shortening, reject champion regression",()=>{
  const z=vec(9);
  assert.ok(curve(z,20,9)[1]>curve(z,10,9)[1]);
  assert.ok(curve(z,20,9)[1]<curve(z,20,8)[1]);
  assert.ok(curve(z,20,9)[2]>=curve(z,10,9)[2]);
  assert.ok(curve(z,20,9)[3]>=curve(z,20,8)[3]);
  const fixed={verified:1,rank:[1,8,-26],success:true,combos:8,steps:26};
  assert.deepEqual(challenge(10,30,fixed),{C:9,K:30});
  assert.deepEqual(challenge(8,30,fixed),{C:8,K:25});
  const rows=[30,80].map(cap=>({cap,fixed,champion:fixed,candidate:{...fixed,combos:9,steps:29,rank:[1,9,-29]}}));
  assert.ok(decide(rows).pass);
  rows[0].candidate={...fixed,steps:27,rank:[1,8,-27]};
  assert.ok(!decide(rows).pass);
});
test("node ceiling does not invoke ONNX or clock",async()=>{
  const o=jobs[0].options;
  const r=await searchV8({options:o,board:o.board,priority:o.priority,seed:17},true,
    {probeNodes:250,now:()=>{throw Error("No wall clock");},model,valueModel:base().value});
  assert.equal(r.stats.expanded,250);
  assert.ok(r.stats.ranked>0);
  verified(o,r.candidates,true);
});
test("virtual budget: front and beam both use learned scores, replay every result",async()=>{
  const o=jobs[9].options;
  let t=0;
  const r=await searchV8({options:o,board:o.board,priority:o.priority,maxNodes:1000,seed:17},null,
    {ms:3000,now:()=>++t,model});
  assert.ok(r.stats.front>0&&r.stats.ranked>0);
  assert.ok(r.candidates.length);
  verified(o,r.candidates,true);
  for(const s of r.stats.stages)if(s.before)assert.ok(compare(s.after,s.before)<=0);
});
