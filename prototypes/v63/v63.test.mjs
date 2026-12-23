import test from "node:test";
import assert from "node:assert/strict";
import {schedule,settings,report,names} from "./suite.mjs";
import {archive} from "./states.mjs";
import {gateBoards,reserved,holdout} from "./boards.mjs";
import {identity} from "../v62/boards.mjs";
import {relabel} from "./continuations.mjs";
import {makePlan} from "../unified/plan.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {evaluator,compare} from "../unified/solver.mjs";
import {verified,fixtures} from "../unified/routes/fixtures.mjs";
import {searchV61} from "../v61/search.mjs";
const jobs=schedule(),o=jobs[8].options,plan=makePlan(o.board,o);
test("24 paired boards, old and new controls, 384 and 1152 trial schedules",()=>{
  assert.equal(jobs.length,384);
  assert.equal(schedule(false,3).length,1152);
  assert.equal(new Set(jobs.map(j=>identity(j.options))).size,24);
  assert.equal(new Set(reserved.map(identity)).size,72);
  for(let i=0;i<jobs.length;i+=8){
    const set=jobs.slice(i,i+8);
    assert.equal(new Set(set.map(x=>x.name)).size,8);
    assert.ok(set.every(x=>x.options===set[0].options&&x.seed===set[0].seed));
  }
  const models=Object.fromEntries(["v51","r13","v62","v63"].map(session=>[session,{session,cnn:"new",student:"small",old:"old"}]));
  const configs=names.map(n=>settings(n,models));
  assert.deepEqual(configs.map(x=>x.model),["v51","r13","v62","v62","v62","v63","v63","v63"]);
  assert.deepEqual(configs.slice(3).map(x=>x.config.spatial),["new","new","old","new","small"]);
  assert.equal(configs[3].config.feedback,false);
  assert.equal(configs[4].config.feedback,true);
  const results=jobs.map(({name,group,options:o,rep,seed})=>({name,group,id:o.id,cap:o.maxSteps,rep,seed,
    verified:1,success:true,steps:20,combos:5,rank:[1,5,-20],elapsed:3000}));
  assert.equal(report({results,reps:1,workers:2,round:1,ms:3000}).split("## ").length,7);
});
test("gate rotates and never accesses final boards",()=>{
  const fixed=fixtures.slice(0,8).map(x=>x.options);
  assert.notDeepEqual(gateBoards(1,fixed),gateBoards(2,fixed));
  for(const x of gateBoards(1,fixed))assert.ok(!holdout.some(y=>identity(y)===identity(x)));
});
test("archive preserves legal transitions, depth, diagonal resource and replay",()=>{
  const g=space(plan),v=evaluator(plan),a=archive(o,g,v.verify,true);
  a.attach(g);
  const s=g.roots[0],t=g.step(s,g.end),y=v.verify(pathOf(t));
  assert.notEqual(a.key(s),a.key({...s,depth:2}));
  assert.notEqual(a.key(t),a.key({...t,diag:t.diag+1}));
  a.backup(y);
  let got;
  a.value(s,z=>got=z);
  assert.deepEqual(got.rank,y.rank);
  assert.ok(a.stats.hits>0);
  verified(o,[got],true);
});
test("paired labels have equal rollout quotas, verified legal continuations",()=>{
  const g=space(plan),v=evaluator(plan),s=g.roots[0];
  const routes=[g.step(s,g.end),g.step(g.step(s,s.at+1),g.end),
    g.step(g.step(s,s.at+6),g.end)].map(t=>verified(o,[v.verify(pathOf(t))],true)[0]);
  const r=relabel(o,routes,1,17,32);
  assert.ok(r.old.length>0&&r.old.length===r.fresh.length);
  assert.equal(r.attempts%64,0);
  assert.ok(r.fresh.every(x=>x.length===1786&&x.every(Number.isFinite)&&x[893]>=0&&x[1785]>=0));
  verified(o,[r.winner],true);
});
test("virtual time, shared state backup and zero trust suppresses all student inference",async()=>{
  const fake={async run({state_features:x}){
    const out=n=>({data:new Float32Array(n*x.dims[0])});
    return {policy_logits:out(8),value_vector:out(4),target_board_logits:out(180),target_clear_logits:out(30)};
  }};
  let t=0;
  const r=await searchV61({options:o,board:o.board,priority:o.priority,maxNodes:400,seed:17},fake,
    {ms:1500,now:()=>++t,v62:true,v63:true,trust:0,spatial:{run(){throw Error("disabled");}}});
  assert.ok(r.stats.archive.hits&&r.stats.archive.backups);
  assert.ok(r.candidates.length);
  verified(o,r.candidates,true);
  for(const s of r.stats.stages)if(s.before)assert.ok(compare(s.after,s.before)<=0);
});
