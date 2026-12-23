import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {resolve,join} from "node:path";
import {cpus,hostname} from "node:os";
import assert from "node:assert/strict";
import * as ort from "onnxruntime-web/wasm";
import {decodePair} from "../src/solver/modelPair.js";
import {testBoards} from "../prototypes/v11formal/data.mjs";
import {searchV11} from "../prototypes/v11formal/search.mjs";
import {verified} from "../prototypes/unified/routes/fixtures.mjs";
import {plan,widths,times,digest,save,checkpoint,restore} from "./beam_plan.mjs";
import {curves,html} from "./beam_plot.mjs";

const args=process.argv.slice(2),plotOnly=args.includes("--plot"),fresh=args.includes("--new");
if(args.some(a=>!["--full","--new","--plot","--info"].includes(a))||fresh&&plotOnly)
  throw Error("beam-test.cmd [--full] [--new | --plot | --info]");
const read=p=>readFileSync(p,"utf8");
const boards=JSON.stringify(testBoards);
assert.equal(digest(boards),"098f4cc987e70f8d6429bf65dbbc40370397cc71d8be30a1f710adb035e722b1","Expected node-test full boards");
const model=JSON.parse(read("src/solver/v64-r132.json"));
const {bytes,valueModel,round}=decodePair(model);
assert(round===132&&digest(bytes)===model.sha256);
const blocks=plan(testBoards),total=blocks.length*widths.length;
const files=["tools/beam_curve.mjs","tools/beam_plan.mjs","tools/beam_plot.mjs","tools/node_plot.mjs",
  "src/solver/unifiedSearch.js","src/solver/modelPair.js","tools/solver_reference.mjs",
  "prototypes/unified/routes/fixtures.mjs","prototypes/unified/routes/policy.mjs","prototypes/unified/routes/moves.mjs",
  "prototypes/unified/plan.mjs","prototypes/unified/solver.mjs","prototypes/v51/search.mjs",
  ...["search","timed","solve","fast","structure","compress","rewrite","predict"].map(s=>"prototypes/v11formal/"+s+".mjs")];
const config={widths,times,maxNodes:50000,level:1,reps:2,round,model:digest(JSON.stringify(model)),
  boards:digest(boards),jobs:digest(JSON.stringify(blocks)),total,node:process.version,ort:ort.env.versions,
  cpu:cpus()[0].model,host:hostname(),source:Object.fromEntries(files.map(p=>[p,digest(readFileSync(p))]))};
const meta=JSON.stringify(config,null,2),signature=digest(meta);
const duration=ms=>{
  const s=Math.ceil(ms/1000);
  return Math.floor(s/3600)+"h "+Math.floor(s/60)%60+"m "+s%60+"s";
};
const budget=blocks.flat().reduce((s,j)=>s+j.ms,0);
console.log("V11 Dynamic / R132 | 50000 Nodes | 130 boards x 2 seeds | steps + combo | 30/80");
console.log("Widths: "+widths.join(", ")+" | 3/8/20 s | "+total+" trials | "+duration(budget));
if(args.includes("--info"))process.exit(0);
const root=resolve("reports/beam-curve"),latest=join(root,"latest.txt");
mkdirSync(root,{recursive:true});
const lock=join(root,"running.pid");
function acquire(){
  if(existsSync(lock)){
    const pid=Number(read(lock));
    assert(Number.isSafeInteger(pid)&&pid>0,"Invalid lock "+lock);
    try{process.kill(pid,0);throw Error("Beam test already running, PID "+pid);}
    catch(e){if(e.code!=="ESRCH")throw e;}
    unlinkSync(lock);
  }
  writeFileSync(lock,String(process.pid),{flag:"wx"});
}
if(!plotOnly)acquire();
try{await run();}finally{if(!plotOnly&&read(lock)===String(process.pid))unlinkSync(lock);}
async function run(){
  const resume=!fresh&&existsSync(latest);
  if(plotOnly&&!resume)throw Error("No saved beam run");
  const id=resume?read(latest).trim():new Date().toISOString().replace(/[:.]/g,"-");
  assert(/^[0-9TZ-]+$/.test(id));
  const dir=join(root,id);
  const put=(name,data)=>save(join(dir,name),data);
  if(resume){
    assert.equal(digest(read(join(dir,"config.json"))),signature,"Inputs changed. Use --new to preserve the previous run.");
    assert.equal(digest(read(join(dir,"boards.json"))),config.boards,"Board snapshot mismatch");
  }else{
    mkdirSync(dir);
    put("config.json",meta);put("boards.json",boards);save(latest,id);
  }
  const rows=restore(dir,blocks,signature);
  let count=rows.reduce((n,r)=>n+r.length,0);
  let left=budget-rows.flat().reduce((s,r)=>s+r.ms,0);
  const report=()=>{
    const data={id,signature,count,total,groups:curves(rows)};
    put("summary.json",JSON.stringify(data));
    put("plot.html",html(data));
  };
  console.log("Plot: "+join(dir,"plot.html"));
  console.log("Saved "+count+"/"+total+" | remaining search budget "+duration(left));
  report();
  if(plotOnly||count===total)return;
  console.log("Ctrl+C to pause. Repeat beam-test.cmd to resume.");
  let stop=false;
  process.on("SIGINT",()=>{stop=true;});
  ort.env.wasm.numThreads=1;
  const session=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  async function trial(job){
    const {i,cap,mode,beamWidth,level,seed,maxNodes,ms}=job;
    const o={...testBoards[i].o,maxSteps:cap,priority:mode,level,beamWidth};
    const start=performance.now();
    const raw=await searchV11({board:o.board,options:o,priority:mode,seed,maxNodes},session,{ms,valueModel});
    const elapsed=performance.now()-start;
    const y=verified(o,raw.candidates.slice(0,1),true)[0];
    const {passes,expanded,batches,inferenceMs,stages}=raw.stats;
    return {...job,elapsed,passes,expanded,batches,inferenceMs,stageMs:Object.fromEntries(stages.map(s=>[s.arm,s.ms])),
      legal:!!y,conditions:!!y&&y.requirements.every(Boolean)&&!y.shields.includes(false),
      requirements:y?.requirements,shields:y?.shields,success:!!y?.success,outcome:raw.outcome,
      target:o.initTargetCombo,initialCombos:y?.initialCombos,combos:y?.combos,steps:y?.steps,rank:y?.rank,path:y?.path};
  }
  function progress(j){
    const fraction=count/total;
    const msg="["+"#".repeat(Math.floor(20*fraction)).padEnd(20,"-")+"] "+count+"/"+total+
      " "+(fraction*100).toFixed(2)+"% "+(j?j.id+" "+j.mode+"/"+j.cap+" W="+j.beamWidth+" "+j.ms/1000+"s":"")+
      " ~"+duration(left);
    if(process.stdout.isTTY)process.stdout.write("\r"+msg.padEnd(112));
    else console.log(msg);
  }
  try{
    await trial({...blocks[0][0],ms:250});
    for(const [i,jobs] of blocks.entries()){
      if(stop)break;
      const saved=rows[i];
      if(saved.length===jobs.length)continue;
      for(const job of jobs.slice(saved.length)){
        if(stop)break;
        progress(job);
        const row=await trial(job);
        saved.push(row);
        checkpoint(dir,i,saved,signature);
        count++;left-=job.ms;
      }
      if(i<12||i%12===11)report();
    }
    progress();report();
    console.log("\n"+(count===total?"Complete":"Paused")+" | "+join(dir,"plot.html"));
  }finally{await session.release();}
}
