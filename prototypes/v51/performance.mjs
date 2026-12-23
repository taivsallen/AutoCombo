import {mkdirSync,existsSync,readFileSync,writeFileSync,renameSync} from "node:fs";
import {createServer} from "node:net";
import {once} from "node:events";
import {join} from "node:path";
import {tmpdir} from "node:os";
import * as ort from "onnxruntime-web/wasm";
import {hash} from "../unified/routes/fixtures.mjs";
import {decodePair} from "../../src/solver/modelPair.js";
import {weights} from "./weights.mjs";
import {names as legacy,schedule,runTrial,ablations,repeated} from "./trial.mjs";
import {report} from "./performance-report.mjs";

const args=process.argv.slice(2);
const smoke=args.includes("--smoke"),ms=smoke?250:3000;
const v61=args.includes("--v61"),v6=v61||args.includes("--v6"),names=v61?ablations:v6?["v51","v6"]:legacy;
const root="reports/performance"+(v61?"/v61":v6?"/v6":"")+(smoke?"/smoke":"");
const current=join(root,"latest.json");
const json=file=>JSON.parse(readFileSync(file,"utf8"));
function save(file,data){
  writeFileSync(file+".tmp",typeof data==="string"?data:JSON.stringify(data,null,2));
  renameSync(file+".tmp",file);
}
function champion(){
  const dir="training_runs/unified_v3/";
  if(existsSync(dir+"v51.json"))return json(dir+"v51.json");
  const raw=readFileSync(dir+"best.onnx");
  return {version:1,round:json(dir+"best.json").round,value:weights,
    sha256:hash(raw),onnx:raw.toString("base64")};
}
function show(run,msg){
  const n=run.results.length,total=run.total,p=n/total,bars=Math.floor(26*p);
  const line=`[${"#".repeat(bars)}${"-".repeat(26-bars)}] ${n}/${total} ${(100*p).toFixed(1)}%  ${msg}`;
  process.stdout.write(process.stdout.isTTY?"\r"+line.padEnd(86):line+"\n");
}
function launch(jobs){
  const signature=hash(JSON.stringify({ms,jobs,seed:20261217,format:1}));
  if(existsSync(current)&&!args.includes("--new")){
    const last=json(current);
    const run=json(join(last.dir,"results.json"));
    if(!run.finished){
      if(run.signature!==signature)throw Error("Settings changed. Use test.cmd --new to keep the old run separate.");
      console.log("Resuming",last.dir);
      return run;
    }
  }
  const trained="training_runs/v6/tested.json";
  if(v6&&!existsSync(trained))throw Error("No evaluated V6 yet. Finish train.cmd --once before testing.");
  const candidate=v6?json(trained):null;
  if(v61&&!existsSync("training_runs/v61/tested.json"))throw Error("Complete train.cmd --once for V6.1 first.");
  const next=v61?json("training_runs/v61/tested.json"):null;
  if(v61&&(next.engine!=="V6.1"||!next.table||!next.horizon))throw Error("Invalid V6.1 snapshot");
  const bundle=v6?json("training_runs/v6/baseline.json"):champion();
  if(v61&&hash(JSON.stringify(bundle))!==hash(JSON.stringify(json("training_runs/v61/baseline.json"))))
    throw Error("V6 and V6.1 baselines differ. Comparison cancelled.");
  const dir=join(root,new Date().toISOString().replace(/[:.]/g,"-"));
  const run={dir,started:new Date().toISOString(),smoke,ms,seed:20261217,total:jobs.length,
    signature,round:bundle.round,onnx:bundle.sha256,value:hash(JSON.stringify(bundle.value)),
    node:process.version,boards:jobs.filter(j=>j.name===names[0]&&(!j.rep||j.rep===1)).map(j=>j.options),results:[]};
  if(v6){
    if(candidate.engine!=="V6"||!candidate.table)throw Error("Invalid V6 bundle");
    run.v6={round:candidate.round,promoted:candidate.promoted,champion:candidate.champion,digest:hash(JSON.stringify(candidate))};
  }
  mkdirSync(dir,{recursive:true});
  if(v61){
    run.v61={round:next.round,promoted:next.promoted,champion:next.champion,digest:hash(JSON.stringify(next))};
    run.repeats=smoke?1:3;
    save(join(dir,"v61.json"),next);
  }
  save(join(dir,"model.json"),bundle);
  if(v6)save(join(dir,"v6.json"),candidate);
  save(join(dir,"results.json"),run);
  save(current,{dir});
  return run;
}
async function runAll(){
  const jobs=v61?repeated(smoke):schedule(smoke,names),run=launch(jobs);
  const bundle=json(join(run.dir,"model.json"));
  const {bytes,valueModel,round}=decodePair(bundle);
  if(hash(bytes)!==run.onnx||hash(JSON.stringify(valueModel))!==run.value||round!==run.round)
    throw Error("Model snapshot does not match checkpoint");
  console.log(`R${round} ${v6?"vs V6 R"+run.v6.round:""} | ${ms} ms each | ${run.total} trials | ${run.dir}`);
  ort.env.wasm.numThreads=1;
  ort.env.logLevel="error";
  const model=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  let challenger,next;
  const trial=(name,o,budget,seed=run.seed)=>{
    const p=name==="v61"?next:["v6","noTree","fixed","swap"].includes(name)?challenger:null;
    return runTrial(name,o,budget,p?.model??model,{seed,valueModel,...p?.settings});
  };
  try{
    if(v6){
      const b=json(join(run.dir,"v6.json"));
      const decoded=decodePair(b);
      if(hash(JSON.stringify(b))!==run.v6.digest||hash(decoded.bytes)!==b.sha256)throw Error("V6 snapshot mismatch");
      challenger={model:await ort.InferenceSession.create(decoded.bytes,{executionProviders:["wasm"]}),
        settings:{valueModel:decoded.valueModel,table:b.table}};
    }
    if(v61){
      console.log("V6.1 R"+run.v61.round,"repeats",run.repeats);
      const b=json(join(run.dir,"v61.json")),decoded=decodePair(b);
      if(hash(JSON.stringify(b))!==run.v61.digest||hash(decoded.bytes)!==b.sha256)throw Error("V6.1 snapshot mismatch");
      next={model:await ort.InferenceSession.create(decoded.bytes,{executionProviders:["wasm"]}),
        settings:{valueModel:decoded.valueModel,table:b.table,horizon:b.horizon}};
    }
    for(const name of names){
      show(run,"Warm-up "+name);
      await trial(name,jobs[0].options,smoke?100:600);
    }
    for(const {name,options:o,rep,seed} of jobs.slice(run.results.length)){
      show(run,`${rep?"Run "+rep+"/"+run.repeats+" | ":""}${o.id} | ${o.maxSteps} moves | ${name}`);
      const result=await trial(name,o,ms,seed);
      run.results.push({id:o.id,cap:o.maxSteps,name,rep,seed,...result});
      save(join(run.dir,"results.json"),run);
    }
    show(run,"Done");
    run.finished=new Date().toISOString();
    save(join(run.dir,"report.md"),report(run));
    save(join(run.dir,"results.json"),run);
    console.log("\nSaved",join(run.dir,"report.md"));
  }finally{await next?.model.release();await challenger?.model.release();await model.release();}
}

async function main(){
  if(args.some(a=>!["--new","--status","--smoke","--v6","--v61"].includes(a)))throw Error("Usage: test.cmd [--status | --new] [--smoke]");
  if(args.includes("--status")){
    if(!existsSync(current))return console.log("No run saved yet.");
    const run=json(join(json(current).dir,"results.json"));
    show(run,run.finished?"Complete":"Paused or running");
    return console.log("\nR"+run.round,run.v6?"vs V6 R"+run.v6.round:"",run.v61?"vs V6.1 R"+run.v61.round:"",run.dir);
  }
  // OS releases the named pipe on cancellation, including a closed CMD window.
  const key="combo-perf-"+hash(process.cwd()).slice(0,16);
  const lock=createServer();
  lock.listen(process.platform==="win32"?"\\\\.\\pipe\\"+key:join(tmpdir(),key+".sock"));
  await once(lock,"listening");
  try{await runAll();}finally{lock.close();}
}
main().catch(err=>{
  console.error(err.code==="EADDRINUSE"?"Another test is running. Use test.cmd --status.":err);
  process.exitCode=1;
});
