import {existsSync,mkdirSync,writeFileSync,readFileSync,renameSync} from "node:fs";
import {join,resolve,dirname,relative} from "node:path";
import {pathToFileURL} from "node:url";
import {Worker} from "node:worker_threads";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {once} from "node:events";
import {base,validate,read} from "../v10/models.mjs";
import {digest,baseDigest} from "../v7/models.mjs";
import {hash} from "../unified/routes/fixtures.mjs";
import {fixtures} from "./boards.mjs";
import {schedule,labels} from "./schedule.mjs";
import {summary} from "./summary.mjs";
const root="reports/performance/v11";
const pin="2f8135ebac5ab8b9cd38aaf88a599368f586cbc5120de47f4028e570d9908e11";
const file=(dir,j)=>join(dir,"stage-"+j.stage,j.key+".json");
const stamp=()=>new Date().toISOString();
export function save(path,data){
  writeFileSync(path+".tmp",JSON.stringify(data,(_,v)=>{
    if(typeof v==="number"&&!Number.isFinite(v))throw Error("Invalid metric in "+path);
    return v;
  }));
  renameSync(path+".tmp",path);
}
function source(){
  const files=new Map();
  function visit(f){
    f=resolve(f);
    if(files.has(f))return;
    const s=readFileSync(f,"utf8");
    files.set(f,hash(s));
    for(const [,path] of s.matchAll(/(?:from\s*|import\s*|new URL\()\s*["'](\.[^"']+\.(?:js|mjs|json))["']/g))visit(join(dirname(f),path));
  }
  visit("prototypes/v11/run.mjs");
  return digest([...files].map(([f,h])=>[relative(".",f),h]));
}
function learner(){
  for(const f of ["training_runs/v10/tested.json","reports/performance/v10/2026-12-20T01-55-33-169Z/v10.json"]){
    if(existsSync(f)&&digest(read(f))===pin)return validate(read(f));
  }
  throw Error("Missing V10 R15 snapshot");
}
function current(folder=root){
  const latest=join(folder,"latest.json");
  return existsSync(latest)?read(join(read(latest).dir,"progress.json")):null;
}
function plan(){
  const all=fixtures(),boards=all.filter(b=>b.set!=="sealed"),sealed=all.filter(b=>b.set==="sealed");
  const jobs=schedule(all),models={r132:base(),r15:learner()};
  if(jobs.some(j=>!j.concurrency&&boards[j.index]?.o.id!==j.id))throw Error("Holdout scheduling error");
  const signature=digest({jobs,boards,seal:digest(sealed),code:source(),node:process.version,models:[baseDigest,pin]});
  const stages=labels.slice(1).map((name,i)=>{
    const group=jobs.filter(j=>j.stage===i+1);
    return {name,jobs:group.length,seconds:group.reduce((n,j)=>n+(j.ms??0),0)/1000};
  });
  return {jobs,boards,seal:digest(sealed),signature,models,stages};
}
function start(p,fresh,folder){
  const latest=join(folder,"latest.json"),old=current(folder);
  if(old&&!fresh){
    if(old.finished)return old;
    if(old.signature!==p.signature)throw Error("Source, environment or schedule changed. Restore it or use --new.");
    return old;
  }
  const dir=join(folder,stamp().replace(/[:.]/g,"-"));
  mkdirSync(folder,{recursive:true});mkdirSync(dir);
  for(let i=1;i<=8;i++)mkdirSync(join(dir,"stage-"+i));
  for(const [key,m] of Object.entries(p.models))save(join(dir,key+".json"),m);
  save(join(dir,"boards.json"),p.boards);
  save(join(dir,"jobs.json"),p.jobs);
  const run={dir,signature:p.signature,seal:p.seal,started:stamp(),node:process.version,
    total:p.jobs.length,done:0,stages:p.stages,models:{r15:pin,r132:baseDigest}};
  save(join(dir,"progress.json"),run);save(latest,{dir});
  return run;
}
function checkpoint(path,job,signature){
  const {bodyHash,...body}=read(path);
  if(body.signature!==signature||digest(body.job)!==digest(job)||bodyHash!==digest(body))throw Error("Invalid checkpoint "+path);
  return body;
}
export const restore=(path,job,signature)=>checkpoint(path,job,signature).result;
function show(run,note=""){
  const n=Math.floor(30*run.done/run.total);
  const msg="["+"#".repeat(n)+"-".repeat(30-n)+"] "+run.done+"/"+run.total+" "+(100*run.done/run.total).toFixed(2)+"% "+note;
  process.stdout.write(process.stdout.isTTY?"\r"+msg.padEnd(118):msg+"\n");
}
export async function runAll(p,fresh,folder=root){
  const run=start(p,fresh,folder),dir=run.dir,progress=join(dir,"progress.json");
  if(run.finished)return console.log("Already finished.",dir,"Use --new for an independent run.");
  for(const [name,h] of Object.entries(run.models))if(digest(read(join(dir,name+".json")))!==h)throw Error("Snapshot mismatch");
  for(const name of ["boards","jobs"])if(digest(read(join(dir,name+".json")))!==digest(p[name]))throw Error("Invalid "+name);
  console.log("Research",dir,"| fixed R132 + R15 | checking checkpoints");
  const totals=summary(),branches=new Map();
  run.done=0;
  const worker=new Worker(new URL("./worker.mjs",import.meta.url),{workerData:{boards:p.boards,dir,warmup:folder===root}});
  let failure;
  worker.on("error",e=>{failure=e;});
  async function receive(message){
    if(failure)throw failure;
    const reply=once(worker,"message");
    if(message)worker.postMessage(message);
    const [r]=await reply;
    if(r.error)throw Error(r.error);
    return r.result;
  }
  let timer,stageN=0,stageMillis=0;
  let remaining=p.stages.reduce((n,s)=>n+s.seconds,0);
  try{
    await receive();
    for(const [i,j] of p.jobs.entries()){
      const path=file(dir,j),k=j.id+"@"+j.cap;
      let result;
      if(existsSync(path)){
        const body=checkpoint(path,j,run.signature);
        result=body.result;stageMillis+=body.elapsed;
      }
      else{
        const t=Date.now();
        const note=j.stage+"/8 "+labels[j.stage]+" "+(j.id??"pool")+" "+(j.cap??"")+" "+(j.arm??j.when??"");
        const update=()=>{
          const elapsed=(Date.now()-t)/1000;
          const eta=remaining>0?" timed left ~"+(Math.max(0,remaining-elapsed)/3600).toFixed(2)+"h":
            stageN?" stage ETA ~"+Math.round(stageMillis/stageN*(run.stages[j.stage-1].jobs-stageN)/60000)+"m":"";
          show(run,note+" "+Math.floor(elapsed)+"s"+(j.ms?"/"+j.ms/1000+"s":"")+eta);
        };
        update();timer=setInterval(update,5000);
        run.active=j.key;save(progress,run);
        result=await receive({job:j,reference:totals.refs.get(k)?.best,branchFile:branches.get(k)});
        clearInterval(timer);
        const body={signature:run.signature,job:j,result,finished:stamp(),elapsed:Date.now()-t};
        stageMillis+=body.elapsed;
        save(path,{...body,bodyHash:digest(body)});
      }
      if(j.stage===6)branches.set(k,path);
      totals.accept(j,result);
      run.done++;delete run.active;stageN++;
      remaining=Math.max(0,remaining-(j.ms??0)/1000);
      if(j.stage>=2&&p.jobs[i+1]?.stage>2)remaining=0;
      if(p.jobs[i+1]?.stage!==j.stage){
        stageN=0;stageMillis=0;
        save(join(dir,"summary.json"),totals.snapshot());
        show(run,labels[j.stage]+" complete");console.log();
      }
      if(!p.jobs[i+1]||!existsSync(file(dir,p.jobs[i+1])))save(progress,run);
    }
    run.finished=stamp();save(progress,run);
    console.log("Saved",join(dir,"summary.json"));
  }finally{clearInterval(timer);await worker.terminate();}
}
async function main(){
  const args=process.argv.slice(2);
  if(args.length>1||args.some(x=>!["--status","--plan","--new"].includes(x)))throw Error("research.cmd [--status | --plan | --new]");
  if(args.includes("--status")){
    const run=current();
    if(!run)return console.log("No research run saved.");
    show(run,run.finished?"Finished":"Last checkpoint "+(run.active??""));
    return console.log("\n"+run.dir);
  }
  const p=plan();
  console.table(p.stages);
  console.log("480 research boards + 100 sealed. Timed jobs alone:",(p.stages.reduce((n,s)=>n+s.seconds,0)/3600).toFixed(2),"hours.");
  if(args.includes("--plan"))return;
  const key="v11-"+hash(process.cwd()).slice(0,16),lock=createServer();
  lock.listen(process.platform==="win32"?"\\\\.\\pipe\\"+key:join(tmpdir(),key+".sock"));
  await once(lock,"listening");
  try{await runAll(p,args.includes("--new"));}finally{lock.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{
  console.error(e.code==="EADDRINUSE"?"Research already running":e);process.exitCode=1;
});
