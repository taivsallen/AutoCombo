import test from "node:test";
import assert from "node:assert/strict";
import {boards,dir,sources,testBoards,load,examples,validation} from "./data.mjs";
import {context,ids,compare} from "../v11/core.mjs";
import {base,open,read,validate,forward} from "./models.mjs";
import {baseDigest} from "../v7/models.mjs";
import {compileDomains} from "./domains.mjs";
import {context as neural,encode} from "../unified/learning/features.mjs";
import {writeState} from "./fast.mjs";
import {searchV11} from "./search.mjs";
import {schedule,standard,extended,report} from "./suite.mjs";
import {decide} from "./gate.mjs";
import {compress} from "./compress.mjs";
const model=validate({engine:"V11",round:1,trust:1,base:baseDigest,weights:[
  Array.from({length:32},()=>Array(912).fill(.001)),Array(32).fill(.01),
  Array.from({length:4},()=>Array(32).fill(.01)),[0,0,0,0]]});
test("fixed demands retain mixed-color witnesses for both caps",()=>{
  const refs=read(dir+"/summary.json").references;
  let n=0;
  for(const b of boards){
    for(const ref of refs.filter(r=>r.id===b.o.id&&r.best?.success)){
      const c=context({...b.o,maxSteps:ref.cap});
      const t=c.trace(ids(ref.best)).at(-1),groups=c.groups(t);
      for(const s of compileDomains(c.plan).slots){
        const hit=groups.filter(g=>!g.wave&&s.list.some(p=>p.orb===g.orb&&p.mask===g.mask));
        assert(hit.length>=s.min,b.o.id);
        if(["compound-18","compound-68","hard-6","hard-31"].includes(b.o.id))n++;
      }
    }
  }
  assert.equal(n,8);
});
test("R132 input parity, including marks and row zero",()=>{
  const x=new Float32Array(1764).fill(7);
  for(const {o} of boards.slice(0,80)){
    const {g,plan}=context(o),ctx=neural(plan,o);
    for(const s of g.roots.slice(0,3)){
      for(const t of [s,...g.neighbors[s.at].map(i=>g.step(s,i)).filter(Boolean)]){
        writeState(x,882,ctx,t,plan);
        assert.deepEqual(x.subarray(882),encode(ctx,t,plan));
      }
    }
  }
});
test("isolation, schedule parity and research rankings",()=>{
  assert(sources.every(j=>!testBoards.includes(boards[j.index])));
  const rows=examples({...boards[sources[0].index].o,maxSteps:sources[0].cap},load(sources[0]),false);
  assert(rows.length);
  for(const r of rows)assert(r.candidates.some(x=>!x.target[0])&&r.candidates.some(x=>x.target[0]));
  assert.equal(sources.filter(j=>validation(boards[j.index].o)).length,72);
  const jobs=schedule(false,2);
  assert.equal(jobs.length,3640);
  assert.equal(schedule(false,2,false,extended).length,5200);
  for(let i=0;i<jobs.length;i+=7){
    const group=jobs.slice(i,i+7);
    assert.deepEqual(new Set(group.map(x=>x.name)),new Set(standard));
    assert(group.every(x=>x.options===jobs[i].options&&x.seed===jobs[i].seed));
  }
});
test("integrated beam on virtual clock and strict replay",async()=>{
  const p=await open(base());
  for(const id of ["compound-18","ordinary-1"]){
    const o={...boards.find(b=>b.o.id===id).o,maxSteps:30};
    let n=0;
    const r=await searchV11({board:o.board,options:o,priority:"combo",seed:1,maxNodes:500},p.session,
      {ms:250,now:()=>++n/10,valueModel:p.value,model});
    assert(r.candidates.length);
    const c=context(o);
    r.candidates.forEach(c.pack);
    assert(r.stats.structures>0&&r.stats.predictions>0&&r.stats.lookahead>0,JSON.stringify([r.stats.structures,r.stats.predictions,r.stats.lookahead]));
  }
  assert(forward(model,new Float32Array(912)).every(Number.isFinite));
});
test("compression keeps the original diagonal fraction and order",()=>{
  const o={...boards.find(b=>b.set==="tiny").o,maxSteps:5,diagonal:true,diagonalPercent:40};
  const c=context(o),y=c.check([6,7,6,13]);
  for(const stage of compress(c,y,null).result){
    const z=c.check(ids(stage.best));assert(z&&compare(z,y)<=0);
  }
});
test("gate must beat algorithm-only V11 too and pair on rank",()=>{
  const y={verified:1,rank:[1,5,-8],success:true,combos:5,steps:8};
  const x={...y,steps:6,rank:[1,5,-6]};
  const rows=[30,80].map(cap=>({cap,fixed:y,champion:y,plain:y,candidate:x}));
  assert(decide(rows).pass);
  assert(!decide(rows.map(r=>({...r,plain:x}))).pass);
  const results=schedule(true).map(({name,group,options:o,rep})=>({name,rep,group,id:o.id,cap:o.maxSteps,elapsed:10,...(name==="v11"?x:y)}));
  assert.match(report({results,names:standard,ms:10}),/v11\|dynamic\|2\/0\/0\|0\|2\|0.000\|2\|2.000/);
});
