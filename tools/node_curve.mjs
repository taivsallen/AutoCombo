import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from "node:fs";
import {join,resolve} from "node:path";
import {cpus,hostname} from "node:os";
import * as ort from "onnxruntime-web/wasm";
import {decodePair} from "../src/solver/modelPair.js";
import {testBoards} from "../prototypes/v11formal/data.mjs";
import {searchV11} from "../prototypes/v11formal/search.mjs";
import {hash,verified} from "../prototypes/unified/routes/fixtures.mjs";
import {report} from "./node_plot.mjs";

const args=process.argv.slice(2);
const pilot=args.includes("--pilot"),full=args.includes("--full");
if(pilot&&full || args.some(x=>!["--pilot","--full","--new","--plot"].includes(x)))
  throw Error("node-test.cmd [--pilot | --full] [--new | --plot]");
const kind=pilot?"pilot":full?"full":"quick";
const indices=pilot?[1,13,105,125]:full?testBoards.map((_,i)=>i):
  [1,6,13,17,24,30,36,45,56,64,76,84,88,105,112,125];
const nodes=pilot?[2000,10000,50000,200000]:[1000,2500,5000,10000,25000,50000,90000,145000,240000,400000,800000];
const times=pilot?[75,150,300,600]:[100,200,400,750,1000,1500,2000,3000,5000,8000,13000,20000];
const fixedMs=pilot?300:3000,fixedNodes=50000;
const grid=[...nodes.map(n=>[n,fixedMs]),...times.filter(t=>t!==fixedMs).map(t=>[fixedNodes,t])];
const cases=indices.map(i=>testBoards[i]),reps=full?2:1;
const model=JSON.parse(readFileSync("src/solver/v64-r132.json"));
const {bytes,valueModel,round}=decodePair(model);
if(round!==132||hash(bytes)!==model.sha256)throw Error("Expected R132");
const root=join("reports","node-curve",kind),latest=join(root,"latest.txt");
const previous=existsSync(latest)&&!args.includes("--new");
if(args.includes("--plot")&&!previous)throw Error("No matching run");
const dir=previous?readFileSync(latest,"utf8"):join(root,new Date().toISOString().replace(/[:.]/g,"-"));
mkdirSync(dir,{recursive:true});
function save(name,data){
  const file=join(dir,name);
  writeFileSync(file+".tmp",data);
  renameSync(file+".tmp",file);
}
const source=["prototypes/v11formal/search.mjs","prototypes/v11formal/timed.mjs","prototypes/v11formal/solve.mjs",
  "src/solver/unifiedSearch.js","tools/node_curve.mjs"].map(p=>hash(readFileSync(p)));
const config={kind,indices,nodes,times,fixedMs,fixedNodes,reps,level:1,beamWidth:350,round,
  cpu:cpus()[0].model,host:hostname(),node:process.version,model:hash(JSON.stringify(model)),source,boards:hash(JSON.stringify(cases))};
const meta=JSON.stringify(config,null,2);
if(previous&&!args.includes("--plot")&&readFileSync(join(dir,"config.json"),"utf8")!==meta)
  throw Error("Inputs changed. Use --new to keep the old run and start a new one.");
if(!previous){save("config.json",meta);save("boards.json",JSON.stringify(cases));writeFileSync(latest,dir);}
const jobs=[];
for(let rep=0;rep<reps;rep++)for(const [j,{o,set}] of cases.entries()){
  const i=indices[j],seed=12000+i+rep*1000;
  for(const cap of [30,80])for(const mode of ["steps","combo"]){
    // Rotate the starting budget across boards. Reverse the order on the second repetition.
    for(let k=0;k<grid.length;k++){
      const [n,ms]=grid[(j*5+(cap===80?3:0)+(mode==="steps"?7:0)+(rep?grid.length-1-k:k))%grid.length];
      const constrained=o.specials?.some(s=>s.type!=="none")||!!o.ruleProfile?.requirements?.length||o.initTargetCombo!=null&&o.initTargetCombo>=0;
      jobs.push({i,id:o.id,set,seed,rep,cap,mode,constrained:!!constrained,n,ms});
    }
  }
}
const rows=[];
for(let i=0;i<jobs.length&&existsSync(join(dir,i+".json"));i++)rows.push(JSON.parse(readFileSync(join(dir,i+".json"))));
const plot=()=>report(rows,JSON.parse(readFileSync(join(dir,"config.json"))),save);
const path=resolve(dir,"plot.html");
console.log("V11 Dynamic / R132 | "+kind+" | "+cases.length+" boards | 30/80 | steps + combo");
console.log("Plot: "+path);
const duration=ms=>Math.floor(ms/3600000)+"h "+Math.floor(ms/60000)%60+"m "+Math.ceil(ms/1000)%60+"s";
if(rows.length===jobs.length||args.includes("--plot")){
  plot();console.log(rows.length+"/"+jobs.length+" saved. Use --new for a fresh run.");
}else{
  ort.env.wasm.numThreads=1;
  const session=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  async function trial(job){
    const {i,cap,mode,n,ms,seed}=job;
    const o={...testBoards[i].o,maxSteps:cap,priority:mode,level:config.level,beamWidth:config.beamWidth};
    const start=performance.now();
    const raw=await searchV11({board:o.board,options:o,priority:mode,seed,maxNodes:n},session,{ms,valueModel});
    const elapsed=performance.now()-start;
    const y=verified(o,raw.candidates.slice(0,1),true)[0];
    const {passes,expanded,batches,inferenceMs}=raw.stats;
    return {...job,elapsed,passes,expanded,batches,inferenceMs,legal:!!y,success:!!y?.success,
      conditions:!!y&&y.requirements.every(Boolean)&&!y.shields.includes(false),
      target:o.initTargetCombo,initialCombos:y?.initialCombos,combos:y?.combos,steps:y?.steps,rank:y?.rank,path:y?.path};
  }
  let remaining=jobs.slice(rows.length).reduce((n,j)=>n+j.ms,0);
  console.log("Remaining search budget ~"+duration(remaining)+". Ctrl+C to pause. Repeat command to resume.");
  let stop=false;
  process.on("SIGINT",()=>{stop=true;});
  try{
    await trial({...jobs[0],ms:250});
    for(let i=rows.length;i<jobs.length&&!stop;i++){
      const j=jobs[i],p=i/jobs.length;
      const msg="["+"#".repeat(Math.floor(24*p))+"-".repeat(24-Math.floor(24*p))+"] "+
        i+"/"+jobs.length+" "+(p*100).toFixed(1)+"% "+j.id+" "+j.mode+"/"+j.cap+
        " n="+j.n+" "+j.ms+"ms ~"+duration(remaining);
      if(process.stdout.isTTY)process.stdout.write("\r"+msg.padEnd(116));
      else if(i%grid.length===0)console.log(msg);
      const row=await trial(j);
      save(i+".json",JSON.stringify(row));
      rows.push(row);remaining-=j.ms;
      if(rows.length%(4*grid.length)===0)plot();
    }
    plot();
    console.log("\n"+rows.length+"/"+jobs.length+" saved. "+path);
  }finally{await session.release();}
}
