import test from "node:test";
import assert from "node:assert/strict";
import {schedule,standard,extended,report} from "./suite.mjs";
import {schedule as old} from "../v9/suite.mjs";
import {identity} from "../v62/boards.mjs";
import {diagnostics,added} from "./boards.mjs";
import {base,open,validate,score,read,pinned,r20} from "./models.mjs";
import {baseDigest,digest} from "../v7/models.mjs";
import {searchV10} from "./search.mjs";
import {searchV64} from "../v64/search.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {makePlan} from "../unified/plan.mjs";
import {propagate} from "./domains.mjs";
import {masks} from "../v4/bits.mjs";
import {decide} from "./gate.mjs";
const model=validate({engine:"V10",round:1,trust:1,base:baseDigest,weights:[
  Array.from({length:12},()=>Array(32).fill(1)),Array(12).fill(0),[Array(12).fill(1)],[1]]});
test("same 64 plus 16, balanced and isolated",()=>{
  const jobs=schedule();
  assert.equal(jobs.length,640);
  assert.equal(schedule(false,1,true).length,128);
  assert.equal(schedule(false,1,false,extended).length,1760);
  const options=j=>j.filter(x=>x.name==="r132").map(x=>x.options);
  assert.deepEqual(options(jobs).slice(0,128),options(old()));
  assert.equal(new Set([...options(jobs),...diagnostics.map(e=>e.o)].map(identity)).size,110);
  for(let i=0;i<jobs.length;i+=4){
    const group=jobs.slice(i,i+4);
    assert.deepEqual(new Set(group.map(j=>j.name)),new Set(standard));
    assert(group.every(j=>j.seed===jobs[i].seed&&j.options===jobs[i].options&&j.options.priority==="combo"));
  }
  pinned(52);pinned(159);r20();
  assert.equal(digest(read("prototypes/v10/frozen/r21.json")),"b2fc7a88e14ba7ce35ff71b738a89504d465bbedf5a9bfd4115736be5abd15e3");
});
test("list replay, ONNX, strict verification and no teacher at deployment",async()=>{
  const p=await open(base()),{o,path}=diagnostics[2],q={board:o.board,options:o,seed:5,priority:"combo"};
  const teacher={path,rows:[]},depths=[];
  const config={probeNodes:1600,probeWidth:12,valueModel:p.value,model};
  const result=await searchV10(q,p.session,{...config,teacher,observe:d=>depths.push(d)});
  assert(depths.includes(path.length-2));
  assert(teacher.rows.length>=2&&result.stats.rescued>0);
  for(const {data,at,n,k} of teacher.rows){
    assert(at>=0&&at<n&&k<n);
    assert.equal(Buffer.from(data,"base64").length,n*32);
  }
  assert.equal(score(model,Array(32).fill(32)),385);
  assert(verified(o,result.candidates,true).length);
  await assert.rejects(searchV10(q,p.session,{teacher}),/Teacher/);
});
test("R132 compatibility with additions disabled on a virtual clock",async()=>{
  const o=added[0],q={board:o.board,options:o,priority:"combo",seed:17,maxNodes:500};
  const run=f=>{let n=0;return f(q,null,{ms:200,now:()=>++n,domains:false,structure:false});};
  const a=await run(searchV64),b=await run(searchV10);
  assert(a.candidates.length);assert.deepEqual(b.candidates,a.candidates);
});
test("mandatory footprints only guide, zero distance witness survives",()=>{
  const o=added.find(x=>x.id==="v10-cross"),plan=makePlan(o.board,o);
  const f=propagate(plan),stats={checked:0,removed:0};
  assert(f({at:6,bits:masks(o.board.flat())},0,stats));
  assert(!f({at:6,bits:Array(6).fill(0)},1,stats));
  assert(stats.removed>0);
});
test("promotion and reports distinguish equal-combo savings",()=>{
  const y={success:true,steps:8,combos:5,verified:1,rank:[1,5,-8]};
  const x={...y,steps:6,rank:[1,5,-6]};
  const rows=[30,80].map(cap=>({cap,candidate:x,champion:y,fixed:y}));
  assert(decide(rows).pass);
  const results=schedule(true).map(({name,group,options:o,rep})=>({name,rep,group,id:o.id,cap:o.maxSteps,elapsed:10,...(name==="v10"?x:y)}));
  assert.match(report({results,names:standard,ms:10}),/v10\|r132\|2\/0\/0\|0\|2\|0.000\|2\|2.000/);
  assert(!decide(rows.slice(1)).pass);
});
