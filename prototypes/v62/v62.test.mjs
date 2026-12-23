import test from "node:test";
import assert from "node:assert/strict";
import {schedule,names,settings,report} from "./suite.mjs";
import {change,collect,decide,reward} from "./objective.mjs";
import {searchV61} from "../v61/search.mjs";
import {labels} from "../v61/horizon.mjs";
import {makePlan} from "../unified/plan.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {evaluator,compare} from "../unified/solver.mjs";
import {identity} from "./boards.mjs";
const jobs=schedule(false),o=jobs[7].options;
const fake={async run({state_features:x}){
  const out=n=>({data:new Float32Array(n*x.dims[0])});
  return {policy_logits:out(8),value_vector:out(4),target_board_logits:out(180),target_clear_logits:out(30)};
}};
const cnn={async run({features:x}){
  assert.equal(x.dims[1],886);
  assert.ok(x.data.every(Number.isFinite));
  return {scores:{data:new Float32Array(14*x.dims[0])}};
}};
test("672 paired trials with distinct holdouts and separate summary tables",()=>{
  assert.equal(jobs.length,672);
  assert.equal(new Set(jobs.map(j=>identity(j.options))).size,16);
  for(let i=0;i<jobs.length;i+=7){
    const group=jobs.slice(i,i+7);
    assert.equal(new Set(group.map(j=>j.name)).size,7);
    assert.ok(group.every(j=>j.options===group[0].options&&j.seed===group[0].seed));
  }
  const results=jobs.map(({group,name,options:o,rep,seed})=>{
    const steps=name==="v62"?12-rep:12;
    return {group,id:o.id,name,rep,seed,cap:o.maxSteps,steps,rank:[1,7,-steps],success:true,verified:1,combos:7,elapsed:3000};
  });
  const text=report({results,round:1,ms:3000});
  assert.equal(text.split("24/0/0|0/24/0|0|24/0/0|48|").length,25);
  assert.equal(text.split("## ").length,5);
});
test("ablation settings isolate the intended weights and switches",()=>{
  const models=Object.fromEntries(["v51","r3","r13","v62"].map(session=>[session,{session,table:{},horizon:session==="v51"?null:session}]));
  const ab=names.map(n=>settings(n,models));
  assert.deepEqual(ab.map(a=>a.model),["v51","r3","r13","r13","r13","v51","v62"]);
  assert.equal(ab[3].config.horizon,undefined);
  assert.equal(ab[4].config.noReverse,true);
  assert.equal(ab[6].config.table,ab[5].config.table);
});
test("actual priorities dominate shortcuts and rewards decay with time",()=>{
  const y=(c,s,r=1)=>({rank:[1,r,0,1,c,-s],combos:c,steps:s,shields:[]});
  const a=y(1,4),b=y(3,18);
  assert.equal(change(o,b,a).gain,0);
  assert.equal(change(o,a,b).kind,"combo");
  assert.ok(change(o,y(8,3,0),a).gain>change(o,a,b).gain);
  assert.equal(change({...o,priority:"steps"},b,a).kind,"steps");
  const table={};
  for(const arm of ["guide","reverse"])reward(table,{key:"k",arm,delta:change(o,a,b),ms:arm==="guide"?100:900,overlap:0});
  assert.equal(decide(table,"k",null,1,{},0,"",false),"guide");
});
test("spatial labels use the verified best continuation and valid next action",()=>{
  const p=makePlan(o.board,o),g=space(p),v=evaluator(p),s=g.roots[0];
  const routes=[g.step(s,g.end),g.step(g.step(s,s.at+1),g.end)]
    .map(x=>verified(o,[v.verify(pathOf(x))],true)[0]);
  const collector=collect(o,p,routes[0],1);
  labels(o,routes,collector.observe);
  const rows=collector.finish();
  assert.ok(rows.length);
  for(const row of rows){
    assert.equal(row.length,1786);
    assert.ok(row.every(Number.isFinite));
    for(const i of [893,1785])assert.ok(row[i]>=0&&row[i]<8);
  }
});
test("virtual budget shares verified incumbents across 30,50,80 and calls CNN",async()=>{
  const q={board:o.board,options:o,priority:o.priority,maxNodes:500,seed:9};
  let ticks=0;
  const table={};
  const r=await searchV61(q,fake,{v62:true,spatial:cnn,table,now:()=>++ticks,ms:2600});
  assert.deepEqual(r.stats.stages.slice(0,3).map(s=>s.cap),[30,50,80]);
  assert.deepEqual(table,{});
  assert.ok(r.stats.spatialStates>0);
  assert.ok(r.candidates.length);
  verified(o,r.candidates,true);
  for(const s of r.stats.stages)if(s.before)assert.ok(compare(s.after,s.before)<=0);
  ticks=0;
  const off=await searchV61(q,fake,{noReverse:true,now:()=>++ticks,ms:650});
  assert.ok(off.stats.stages.every(s=>s.arm!=="reverse"));
});
