import {PerformanceObserver} from "node:perf_hooks";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {Worker} from "node:worker_threads";
import {once} from "node:events";
import * as ort from "onnxruntime-web/wasm";
import {boardKey} from "../unified/routes/moves.mjs";
import {context,encode} from "../unified/learning/features.mjs";
import {engine} from "../v4/bits.mjs";
import {shortlist} from "../v5/search.mjs";
import {beam} from "./beam.mjs";
const sample=async()=>{
  try{
    const {stdout}=await promisify(execFile)("nvidia-smi",["--query-gpu=name,utilization.gpu,memory.used","--format=csv,noheader"],{windowsHide:true,timeout:4000});
    return stdout.trim();
  }catch{return null;}
};
export async function profile(c,p){
  const gpuBefore=await sample(),gc=[];
  const obs=new PerformanceObserver(list=>gc.push(...list.getEntries().map(e=>e.duration)));
  obs.observe({entryTypes:["gc"]});
  const cpu=process.cpuUsage(),mem=process.memoryUsage(),start=performance.now();
  try{
    const {plan,o,g}=c,ctx=context(plan,o),records=[];
    for(const s of g.roots)for(const to of g.neighbors[s.at]){
      const t=g.step(s,to);if(t)records.push({s,to,t});
    }
    if(!records.length)throw Error("Empty profiling fixture");
    const pool=Array.from({length:128},(_,i)=>records[i%records.length]);
    const fields={};
    let sink=0;
    function measure(name,n,fn){
      const t0=performance.now();
      for(let i=0;i<n;i++)sink+=fn(pool[i%128],i);
      fields[name]={n,ms:performance.now()-t0};
    }
    measure("swap",50000,({s,to})=>g.step(s,to).at);
    measure("copy",50000,({t})=>t.cells.slice()[7]);
    const seen=new Set();
    measure("hashAndDedup",50000,({t})=>seen.add(boardKey(t.cells)).size);
    for(const skyfall of [false,true]){
      const sim=engine({...plan,limits:{...plan.limits,skyfall}});
      measure(skyfall?"settleAll":"firstWave",20000,({t})=>sim.settle(t.cells).groups.length);
    }
    const picks=pool.map(({t},i)=>({...t,score:(i*97)%127,signature:i%10}));
    measure("shortlist128",2000,()=>shortlist(picks.slice(),64).length);
    measure("encode",2000,({t})=>encode(ctx,t,plan).length);
    for(const n of [1,32,128]){
      const x=new Float32Array(n*882);
      for(let i=0;i<n;i++)x.set(encode(ctx,pool[i].t,plan),882*i);
      const input={state_features:new ort.Tensor("float32",x,[n,882])};
      await p.session.run(input);
      const t0=performance.now();
      for(let i=0;i<20;i++)await p.session.run(input);
      fields["onnx"+n]={n:20,ms:performance.now()-t0};
    }
    const gpuMid=sample();
    const b=beam(c,{nodes:30000,value:p.value});
    const wall=performance.now()-start,usage=process.cpuUsage(cpu),after=process.memoryUsage();
    await new Promise(r=>setImmediate(()=>setImmediate(r)));
    return {fields,usage,wall,mem,after,gc,expandedPerSecond:b.expanded*1000/b.ms,
      sink,gpuBefore,gpuMid:await gpuMid,backend:"onnxruntime-web/wasm"};
  }finally{obs.disconnect();}
}
export async function poolProfile(concurrency,boards){
  const workers=[],cpu=process.cpuUsage();
  try{
    await Promise.all(Array.from({length:concurrency},async()=>{
      const w=new Worker(new URL("./pool.mjs",import.meta.url));
      workers.push(w);await once(w,"message");
    }));
    const start=performance.now();
    const values=await Promise.all(workers.map(async(w,i)=>{
      const out=once(w,"message");
      w.postMessage(boards.filter((_,j)=>j%concurrency===i));
      return (await out)[0];
    }));
    return {concurrency,wall:performance.now()-start,cpu:process.cpuUsage(cpu),values};
  }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
