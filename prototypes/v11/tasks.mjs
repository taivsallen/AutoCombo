import {context,exhaustive,ids,better} from "./core.mjs";
import {analyze} from "../unified/bounds.mjs";
import {stepFloor} from "./boards.mjs";
import {beam,oracle} from "./beam.mjs";
import {instrument} from "./search.mjs";
import {compress} from "./compress.mjs";
import {forks,correlations} from "./branch.mjs";
import {profile,poolProfile} from "./profile.mjs";
import {searchV64} from "../v64/search.mjs";
import {searchV10} from "../v10/search.mjs";

export async function execute(job,boards,p,m,reference,branches){
  const {index,stage,arm,cap,seed,ms,nodes}=job;
  if(job.concurrency)return poolProfile(job.concurrency,boards.slice(0,16).map(x=>x.o));
  const fixture=boards[index];
  if(fixture.set==="sealed"||fixture.o.id!==job.id)throw Error("Invalid board");
  const o={...fixture.o,maxSteps:cap},c=context(o),value=p.value;
  if(stage===1||stage===2){
    const limits=stage===1?{bounds:analyze(c.plan),minSteps:stepFloor(c.plan)}:{};
    if(job.exact)return {...limits,...exhaustive(o)};
    if(job.witness){
      const best=c.pack(c.check(ids(fixture)));
      if(!best?.success||best.combos!==10)throw Error("Broken witness");
      return {...limits,best};
    }
    const q={board:o.board,options:o,maxNodes:50000,seed,priority:"combo"};
    const model=["v10","learn"].includes(arm)?m:arm==="firstK"?{...m,trust:1,firstK:true}:null;
    const cfg={arm,ms,nodes,valueModel:value,model,domains:arm==="v10",structure:false};
    // Production snapshots for the timed baseline pair. Work-limited trials use
    // the same instrumented controller for every arm, with no wall deadline.
    const solver=stage===2&&!nodes&&arm==="r132"?searchV64:
      stage===2&&!nodes&&arm==="v10"?searchV10:instrument;
    const start=performance.now();
    const r=await solver(q,p.session,cfg);
    const wall=performance.now()-start;
    const candidates=r.candidates.map(c.pack);
    return {...limits,best:candidates[0]??null,candidates:stage===1?candidates:undefined,
      timeline:stage===1?r.timeline:undefined,wall,used:r.used,stats:r.stats};
  }
  if(stage===8)return profile(c,p);
  if(job.exact){
    const baseline=beam(c,{nodes:100000,width:1024,value});
    const guided=beam(c,{nodes:100000,width:1024,value,level:7,when:"first10",reference});
    if(better(baseline.best,reference)||better(guided.best,reference))throw Error("Exact search contradicted");
    return {baseline,guided,reference};
  }
  if(stage===5)return beam(c,{reference,value,level:job.level,when:job.when});
  if(!reference)return {skipped:"No verified path in the reference panel"};
  if(stage===3)return oracle(c,reference,value);
  if(stage===4)return compress(c,reference,value);
  if(stage===6)return forks(c,reference,value);
  if(stage===7)return correlations(branches());
  throw Error("Invalid stage");
}
