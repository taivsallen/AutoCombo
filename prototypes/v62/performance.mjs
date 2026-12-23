import {readFileSync,writeFileSync,existsSync,renameSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createServer} from "node:net";
import {once} from "node:events";
import * as ort from "onnxruntime-web/wasm";
import {decodePair} from "../../src/solver/modelPair.js";
import {hash} from "../unified/routes/fixtures.mjs";
import {openSpatial} from "./spatial.mjs";
import {schedule,names,trial,report} from "./suite.mjs";

const args=process.argv.slice(2),smoke=args.includes("--smoke"),ms=smoke?250:3000;
const latest=join("reports/performance/v62",smoke?"smoke":"","latest.json");
const read=f=>JSON.parse(readFileSync(f,"utf8"));
const digest=o=>hash(JSON.stringify(o));
function save(f,obj){
  writeFileSync(f+".tmp",typeof obj==="string"?obj:JSON.stringify(obj));
  renameSync(f+".tmp",f);
}
function start(jobs){
  const signature=digest({jobs,ms,version:1});
  if(existsSync(latest)&&!args.includes("--new")){
    const run=read(join(read(latest).dir,"results.json"));
    if(!run.finished){
      if(signature!==run.signature)throw Error("Changed schedule. Use test.cmd --new");
      for(const [i,r] of run.results.entries()){
        const j=jobs[i];
        if(r.name!==j.name||r.seed!==j.seed||r.id!==j.options.id||r.cap!==j.options.maxSteps||r.rep!==j.rep||r.group!==j.group)
          throw Error("Checkpoint order mismatch");
      }
      return run;
    }
  }
  const load=f=>read("training_runs/"+f+".json");
  if(!existsSync("training_runs/v62/tested.json"))throw Error("Finish train.cmd --once before testing V6.2");
  const models={v51:load("v61/baseline"),r3:load("v61/champion"),r13:load("v61/tested"),v62:load("v62/tested")};
  if(models.v51.round!==132||models.r3.round!==3||models.r13.round!==13||
     models.v62.engine!=="V6.2"||digest(models.v51)!==digest(load("v62/baseline")))
    throw Error("Expected V5.1 R132, V6.1 R3/R13 and V6.2 with matching baseline");
  const dir=join("reports/performance/v62",smoke?"smoke":"",new Date().toISOString().replace(/[:.]/g,"-"));
  mkdirSync(dir,{recursive:true});
  const run={dir,signature,ms,smoke,total:jobs.length,round:models.v62.round,promoted:models.v62.promoted,
    started:new Date().toISOString(),node:process.version,models:{},
    boards:jobs.filter(j=>j.rep===1&&j.name==="v51").map(j=>j.options),results:[]};
  for(const [key,m] of Object.entries(models)){
    save(join(dir,key+".json"),m);
    run.models[key]={round:m.round,digest:digest(m)};
  }
  save(join(dir,"results.json"),run);save(latest,{dir});
  return run;
}
function show(run,note){
  const n=run.results.length,total=run.total,k=Math.floor(26*n/total);
  const line="["+"#".repeat(k)+"-".repeat(26-k)+"] "+n+"/"+total+" "+(100*n/total).toFixed(1)+"% "+note;
  process.stdout.write(process.stdout.isTTY?"\r"+line.padEnd(96):line+"\n");
}
async function execute(){
  const jobs=schedule(smoke),run=start(jobs),players={};
  console.log("V6.2 R"+run.round,run.ms,"ms",run.dir);
  ort.env.wasm.numThreads=1;ort.env.logLevel="error";
  try{
    for(const [key,m] of Object.entries(run.models)){
      const b=read(join(run.dir,key+".json")),{bytes}=decodePair(b);
      if(digest(b)!==m.digest||hash(bytes)!==b.sha256)throw Error("Model snapshot mismatch "+key);
      players[key]={...b,session:await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]})};
      if(key==="v62")players[key].cnn=await openSpatial(b.spatial);
    }
    for(const name of names){
      show(run,"Warm-up "+name);
      await trial(players,{...jobs[0],name},smoke?100:600);
    }
    for(const j of jobs.slice(run.results.length)){
      const {name,group,seed,rep,options:{id,maxSteps:cap}}=j;
      show(run,[group,id,cap,name,"run",rep].join(" "));
      const result=await trial(players,j,ms);
      run.results.push({name,group,id,cap,rep,seed,...result});
      save(join(run.dir,"results.json"),run);
    }
    run.finished=new Date().toISOString();
    save(join(run.dir,"report.md"),report(run));save(join(run.dir,"results.json"),run);
    show(run,"Done");console.log("\nSaved",join(run.dir,"report.md"));
  }finally{
    for(const p of Object.values(players)){await p.cnn?.release();await p.session.release();}
  }
}
async function main(){
  if(args.some(a=>!["--status","--new","--smoke"].includes(a)))throw Error("Usage: test.cmd [--status | --new] [--smoke]");
  if(args.includes("--status")){
    if(!existsSync(latest))return console.log("No V6.2 run saved yet.");
    const run=read(join(read(latest).dir,"results.json"));
    show(run,run.finished?"Finished":"Paused or running");
    return console.log("\nR"+run.round,run.dir);
  }
  const key="combo-perf-"+hash(process.cwd()).slice(0,16),lock=createServer();
  lock.listen(process.platform==="win32"?"\\\\.\\pipe\\"+key:join(tmpdir(),key+".sock"));
  await once(lock,"listening");
  try{await execute();}finally{lock.close();}
}
main().catch(err=>{console.error(err.code==="EADDRINUSE"?"Another test is running":err);process.exitCode=1;});
