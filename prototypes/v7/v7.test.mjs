import test from "node:test";
import assert from "node:assert/strict";
import {schedule,settings,names,report} from "./suite.mjs";
import {schedule as previous} from "../v64/suite.mjs";
import {identity} from "../v62/boards.mjs";
import {rotating} from "../v63/boards.mjs";
import {blocked} from "./boards.mjs";
import {decide} from "./gate.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {makePlan} from "../unified/plan.mjs";
import {compare} from "../unified/solver.mjs";
import {guide,correction} from "./goals.mjs";
import {base,baseDigest,validate} from "./models.mjs";
import {pairs,extend} from "./examples.mjs";
import {searchV7} from "./search.mjs";

const jobs=schedule(),o=jobs[7].options;
const zeros=n=>Array(n).fill(0);
const model=validate({engine:"V7",base:baseDigest,round:1,trust:{steps:zeros(4),combo:[1,0,0,0]},
  weights:[Array(16).fill(zeros(30)),zeros(16),Array(4).fill(zeros(16)),[1,0,0,0]]});
test("paired 24 + 8, blocked from training and distinct from gates",()=>{
  assert.deepEqual(jobs.filter(j=>j.name==="v51"&&j.group!=="new7"),previous().filter(j=>j.name==="v51"));
  assert.equal(jobs.length,448);
  assert.equal(schedule(false,3).length,1344);
  const ids=new Set(jobs.map(j=>identity(j.options)));
  assert.equal(ids.size,32);
  assert.ok([...ids].every(id=>blocked.has(id)));
  assert.ok(rotating.every(r=>!ids.has(identity(r))));
  for(let i=0;i<jobs.length;i+=7){
    const set=jobs.slice(i,i+7);
    assert.equal(new Set(set.map(x=>x.name)).size,7);
    assert.ok(set.every(x=>x.options===set[0].options&&x.seed===set[0].seed));
  }
  const players={v51:{session:132},r32:{session:32},v7:model};
  const cfg=names.map(k=>settings(k,players));
  assert.deepEqual(cfg.map(c=>c.model),[132,132,32,132,132,132,132]);
  assert.deepEqual({...cfg[6].config,residual:null},cfg[5].config);
  const results=jobs.map(({name,group,options:o,rep,seed})=>({name,group,id:o.id,cap:o.maxSteps,rep,seed,
    verified:1,success:true,steps:20,combos:5,rank:[1,5,-20],elapsed:3000}));
  const md=report({results,reps:1,workers:2,round:1,ms:3000});
  assert.ok(md.includes("G 加自主學習 對 F 加動態分配")&&md.includes("V7 新盤 80"));
});
test("equal + six beads forces exactly two minimum triples",()=>{
  const opt=jobs.find(j=>j.options.id==="unseen-double").options;
  const g=guide(makePlan(opt.board,opt),20261217);
  assert.deepEqual(g.limits.low,[1,0,0,0,1,0]);
  assert.deepEqual(g.limits.high,g.limits.low);
  assert.equal(g.limits.count,2);
  assert.ok(g.targets.length);
});
test("no promotion on solved regressions or same-Combo step losses",()=>{
  const fixed={verified:1,rank:[1,6,-24],success:true,combos:6,steps:24};
  const rows=[30,80].map(cap=>({cap,fixed,champion:fixed,candidate:{...fixed,steps:23,rank:[1,6,-23]}}));
  assert.ok(decide(rows).pass);
  rows[0].candidate.steps=25;
  assert.ok(!decide(rows).pass);
  rows[0].candidate.steps=23;rows[0].candidate.success=false;
  assert.ok(!decide(rows).pass);
});
test("separate confidence masks, frozen model and strict replay on virtual clock",async()=>{
  assert.equal(base().round,132);
  assert.ok(correction(model,zeros(30))>0);
  const x=zeros(30);x[26]=1;assert.equal(correction(model,x),0);
  let t=0;
  const r=await searchV7({options:o,board:o.board,priority:o.priority,maxNodes:400,seed:17},null,
    {ms:2300,now:()=>++t,residual:model});
  assert.ok(r.stats.ranked&&r.stats.layouts);
  for(const s of r.stats.stages)if(s.before)assert.ok(compare(s.after,s.before)<=0);
  const routes=verified(o,r.candidates,true);
  assert.ok(routes.length);
  const extra=verified(o,extend(o,routes[0],31),true);
  assert.ok(extra.length);
  const rows=pairs(o,[...routes,...extra],17,true);
  assert.ok(rows.length&&rows.every(row=>row.length===65&&row[0]&&row.every(Number.isFinite)));
});
