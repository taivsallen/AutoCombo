import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {once} from "node:events";
import {Worker} from "node:worker_threads";
import {fixtures} from "./boards.mjs";
import {schedule,arms} from "./schedule.mjs";
import {context,exhaustive,compare,ids} from "./core.mjs";
import {beam,oracle} from "./beam.mjs";
import {compress} from "./compress.mjs";
import {forks,correlations} from "./branch.mjs";
import {restore,save,runAll} from "./run.mjs";
import {summary} from "./summary.mjs";
import {base,digest} from "../v7/models.mjs";
import {read} from "../v10/models.mjs";
import {execute} from "./tasks.mjs";
import {guide} from "./guide.mjs";
const all=fixtures(),small=all.find(x=>x.set==="tiny");
const o={...small.o,maxSteps:3},c=context(o);
const r15=read("reports/performance/v10/2026-12-20T01-55-33-169Z/v10.json");
test("balanced and isolated schedule",()=>{
  const jobs=schedule(all);
  assert.equal(all.length,580);
  assert.equal(new Set(jobs.map(x=>x.key)).size,jobs.length);
  assert(!jobs.some(j=>all[j.index]?.set==="sealed"));
  assert.equal(new Set(jobs.filter(j=>j.stage===1).map(j=>j.index)).size,480);
  assert.equal(new Set(jobs.map(j=>j.stage)).size,8);
  assert.deepEqual(new Set(jobs.filter(j=>j.stage===2).map(j=>j.arm)),new Set(arms));
  for(const x of all.filter(x=>x.set==="known"))assert.equal(context(x.o).check(ids(x)).combos,10);
});
test("enumeration, bounded beam, replay and all constraint levels",()=>{
  const truth=exhaustive(o);
  assert(truth.exact&&truth.legal>0);
  for(let level=0;level<=7;level++){
    const b=beam(c,{reference:truth.best,level,width:10000,when:"first10"});
    assert.equal(compare(b.best,truth.best),0);
  }
  const outputs=oracle(c,truth.best,base().value);
  assert(outputs.p10.best&&outputs.retain.hit);
  for(const x of Object.values(outputs))assert(!x.best||compare(x.best,truth.best)>=0);
});
test("compression removes reversals, preserves rank and legality",()=>{
  const y=c.pack(c.check([6,7,6,12]));
  const r=compress(c,y,null,{attempts:200,nodes:100});
  assert.equal(r.result.length,6);assert.equal(r.result[0].saved,2);
  for(const x of r.result)assert(compare(c.check(ids(x.best)),y)<=0);
  const d=context({...o,maxSteps:5,diagonal:true,diagonalPercent:40});
  const z=d.pack(d.check([6,7,6,13]));
  const compressed=compress(d,z,null,{attempts:100,nodes:100});
  assert.equal(compressed.result[0].saved,0);
});
test("all direction rollouts and spatial features",()=>{
  const data=forks(c,c.pack(c.check([6,7,8])),null,24);
  assert(data.starts.length===c.g.roots.length);
  assert(data.points.length>0);
  for(const p of data.points)for(const t of p.choices){
    assert(t.expanded<=24);
    if(t.best)assert(c.check(ids(t.best)));
    assert(Object.values(t.features).every(Number.isFinite));
  }
  assert(correlations(data).pairs>=0);
});
test("worker, serialized checkpoint, restart and tamper rejection",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"v11check-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  save(join(dir,"r132.json"),base());save(join(dir,"r15.json"),r15);
  const w=new Worker(new URL("./worker.mjs",import.meta.url),{workerData:{dir,boards:[{o,set:"tiny"}]}});
  try{
    assert((await once(w,"message"))[0].ready);
    const request=async job=>{
      w.postMessage({job});const [r]=await once(w,"message");assert(!r.error,r.error);return r.result;
    };
    const job={index:0,id:o.id,stage:1,cap:3,exact:true,key:"trial",set:"tiny"};
    const result=await request(job),body={job,result,signature:"test"};
    const f=join(dir,"part.json");
    save(f,{...body,bodyHash:digest(body)});
    writeFileSync(f+".tmp","unfinished");
    const recovered=restore(f,job,"test");
    assert.equal(compare(recovered.best,result.best),0);
    const s=summary();s.accept(job,recovered);
    for(const arm of arms){
      const j={...job,exact:false,stage:2,seed:3,mode:"work",nodes:400,arm};
      const r=await request(j);
      assert(r.used<=400&&r.wall>0);
      s.accept(j,r);
    }
    save(join(dir,"summary.json"),s.snapshot());
    assert(Object.keys(s.snapshot().paired).length);
    assert.throws(()=>restore(f,job,"other"));
    save(f,{...body,bodyHash:"bad"});
    assert.throws(()=>restore(f,job,"test"));
  }finally{await w.terminate();}
});
test("sealed input rejected at worker boundary",async()=>{
  await assert.rejects(execute({index:0,id:o.id},[{o,set:"sealed"}],{},null),/Invalid board/);
});
test("guide on representative compound, hard and historical conditions",()=>{
  for(const set of ["compound","hard","history"]){
    for(const {o} of all.filter(b=>b.set===set).slice(0,15)){
      const c=context(o),g=c.g;
      const t=g.roots.flatMap(s=>g.neighbors[s.at].map(to=>g.step(s,to))).find(Boolean);
      if(!t)continue;
      t.groups=c.evaluate(t).groups;t.score=0;
      const h=guide(c,7,"start");
      h.apply([t],1,0,null);
      assert(Number.isFinite(t.score));
    }
  }
});
test("isolated miniature pipeline reuses finished parts across restart",async t=>{
  const tmp=mkdtempSync(join(tmpdir(),"v11resume-"));
  t.after(()=>rmSync(tmp,{recursive:true,force:true}));
  const short={...o,maxSteps:2};
  const jobs=[1,2,3,4,5,6,7,8].map(stage=>({index:0,set:"tiny",id:o.id,cap:2,stage,
    key:"small-"+stage,exact:stage===1||stage===5,
    ...(stage===2?{arm:"pure",mode:"work",seed:8,nodes:300}:{}),
    ...(stage===8?{concurrency:1}:{})}));
  const p={boards:[{o:short,set:"tiny"}],signature:"fixture",models:{r132:base(),r15},
    stages:jobs.map(()=>({jobs:1,seconds:0})),jobs};
  await runAll(p,false,tmp);
  const dir=read(join(tmp,"latest.json")).dir,f=join(dir,"progress.json");
  const first=join(dir,"stage-1","small-1.json"),old=read(first);
  const progress=read(f);assert(progress.finished);
  delete progress.finished;progress.done=7;save(f,progress);
  rmSync(join(dir,"stage-8","small-8.json"));
  await runAll(p,false,tmp);
  assert.equal(read(f).done,8);assert(read(f).finished);
  assert.deepEqual(read(first),old);
  assert.equal(read(join(dir,"summary.json")).profiles.length,1);
});
