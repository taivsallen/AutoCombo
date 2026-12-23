import {readFileSync,writeFileSync,existsSync,renameSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createServer} from "node:net";
import {once} from "node:events";
import {Worker} from "node:worker_threads";
import {hash} from "../unified/routes/fixtures.mjs";
import {base,validate} from "./models.mjs";
import {standard,extended,schedule,report,fixturesForReport} from "./suite.mjs";
const args=new Set(process.argv.slice(2)),smoke=args.has("--smoke"),full=args.has("--full"),quick=args.has("--quick");
const known=args.has("--known"),names=full?extended:standard,reps=quick||smoke||known?1:2,workers=args.has("--serial")?1:2,ms=smoke?250:quick?1000:3000;
const root=join("reports/performance/v11formal",known?"known":smoke?"smoke":quick?"quick":full?"full":"");
const latest=join(root,"latest.json");
const read=f=>JSON.parse(readFileSync(f,"utf8"));
const digest=o=>hash(JSON.stringify(o));
function save(f,obj){
  writeFileSync(f+".tmp",typeof obj==="string"?obj:JSON.stringify(obj));
  renameSync(f+".tmp",f);
}
function start(jobs){
  const signature=digest({jobs,ms,workers,version:1});
  if(existsSync(latest)&&!args.has("--new")){
    const run=read(join(read(latest).dir,"progress.json"));
    if(!run.finished){
      if(run.signature!==signature)throw Error("Resume with the same options or use --new");
      return run;
    }
  }
  const load=f=>read("training_runs/"+f+".json");
  if(!existsSync("training_runs/v11formal/tested.json"))throw Error("Finish train.cmd --once before testing V11");
  const models={v51:base(),v11:validate(load("v11formal/tested"))};
  if(full){
    const v10=read("reports/performance/v11/2026-12-20T02-41-10-756Z/r15.json");
    if(digest(v10)!=="2f8135ebac5ab8b9cd38aaf88a599368f586cbc5120de47f4028e570d9908e11")throw Error("R15 mismatch");
    models.v10=v10;
  }
  if(!models.v11.trust)console.warn("Rescue inactive. Use --full to include forced activation.");
  const dir=join(root,new Date().toISOString().replace(/[:.]/g,"-"));
  mkdirSync(join(dir,"parts"),{recursive:true});
  const run={dir,signature,ms,workers,reps,smoke,total:jobs.length,round:models.v11.round,
    promoted:models.v11.promoted,gate:models.v11.gate_phase,trust:models.v11.trust,names,champion:models.v11.champion,started:new Date().toISOString(),
    node:process.version,models:{},done:0};
  for(const [key,m] of Object.entries(models)){
    save(join(dir,key+".json"),m);run.models[key]={round:m.round,digest:digest(m)};
  }
  save(join(dir,"progress.json"),run);save(latest,{dir});
  return run;
}
function show(run,note){
  const n=run.done,total=run.total,k=Math.floor(26*n/total);
  const line="["+"#".repeat(k)+"-".repeat(26-k)+"] "+n+"/"+total+" "+(100*n/total).toFixed(1)+"% "+note;
  process.stdout.write(process.stdout.isTTY?"\r"+line.padEnd(100):line+"\n");
}
async function receive(w,job){
  const reply=once(w,"message");
  if(job)w.postMessage(job);
  const [r]=await reply;
  if(r.error)throw Error(r.error);
  return r;
}
async function execute(){
  const jobs=schedule(smoke,reps,quick,names,known),run=start(jobs),pool=[];
  const file=i=>join(run.dir,"parts",i+".json"),progress=join(run.dir,"progress.json");
  console.log("V11 R"+run.round,ms,"ms x",workers,"workers",run.dir);
  const pending=[];
  for(const [i,j] of jobs.entries()){
    if(!existsSync(file(i)))pending.push({i,j});
    else if(read(file(i)).job!==digest(j))throw Error("Invalid checkpoint "+i);
  }
  run.done=jobs.length-pending.length;
  try{
    show(run,"Warm-up");
    await Promise.all(Array.from({length:workers},async()=>{
      const w=new Worker(new URL("./worker.mjs",import.meta.url),{workerData:{...run,warm:jobs[0]}});
      pool.push(w);await receive(w);
    }));
    for(let i=0;i<pending.length;i+=workers){
      const batch=pending.slice(i,i+workers);
      show(run,batch.map(({j})=>j.name).join("+")+" "+batch[0].j.options.id+" "+batch[0].j.options.maxSteps);
      await Promise.all(batch.map(async({i,j},k)=>{
        const result=await receive(pool[k],j);
        const {name,group,rep,seed,options:{id,maxSteps:cap}}=j;
        save(file(i),{job:digest(j),name,group,id,cap,rep,seed,...result});
        run.done++;save(progress,run);
      }));
    }
    const results=jobs.map((_,i)=>read(file(i)));
    run.finished=new Date().toISOString();
    const completed={...run,boards:fixturesForReport(jobs),results};
    save(join(run.dir,"report.md"),report(completed));
    save(join(run.dir,"results.json"),completed);save(progress,run);
    show(run,"Done");console.log("\nSaved",join(run.dir,"report.md"));
  }finally{await Promise.all(pool.map(w=>w.terminate()));}
}
async function main(){
  if([...args].some(a=>!["--known","--status","--new","--smoke","--full","--quick","--serial"].includes(a))||
     +known+Number(full)+Number(smoke)+Number(quick)>1)throw Error("Usage: test.cmd [--status | --new] [--known | --full | --quick | --smoke] [--serial]");
  if(args.has("--status")){
    if(!existsSync(latest))return console.log("No V11 run saved for this mode.");
    const run=read(join(read(latest).dir,"progress.json"));
    show(run,run.finished?"Finished":"Paused or running");
    return console.log("\nR"+run.round,run.dir);
  }
  const key="combo-perf-"+hash(process.cwd()).slice(0,16),lock=createServer();
  lock.listen(process.platform==="win32"?"\\\\.\\pipe\\"+key:join(tmpdir(),key+".sock"));
  await once(lock,"listening");
  try{await execute();}finally{lock.close();}
}
main().catch(err=>{console.error(err.code==="EADDRINUSE"?"Another test is running":err);process.exitCode=1;});
