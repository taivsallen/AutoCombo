import {existsSync,readFileSync,writeFileSync,renameSync} from "node:fs";
import * as ort from "onnxruntime-web/wasm";
import {fixtures,verified,hash} from "../unified/routes/fixtures.mjs";
import {order} from "../unified/learning/explore.mjs";
import {timedSearch,createBudget} from "../v4/timed.mjs";
import {searchV51} from "./search.mjs";
import {openSpatial} from "../v62/spatial.mjs";
import {gateSelection} from "../v64/gate.mjs";
import {searchV64} from "../v64/search.mjs";
import {searchV61} from "../v61/search.mjs";
import {searchV6} from "../v6/search.mjs";

ort.env.wasm.numThreads=1;
ort.env.logLevel="error";
const [mode,previous,next,file,baseline]=process.argv.slice(2);
if(!["gate","compare"].includes(mode))throw Error("Expected gate or compare");
const v64=process.env.COMBO_ENGINE==="v64";
const v63=v64||process.env.COMBO_ENGINE==="v63";
const screen=v63&&file.includes("screen-"),repeat=v63&&file.includes("repeat-");
const ms=screen?550:3000,seed=20261217+Number(repeat);
const compareIds=["ordinary-1","ordinary-2","no_diagonal-1","no_skyfall-1","row0_start-1","start_end_markers-1","ordered_requirements-1","shape_shields-1"];
const gateIds=["row0_start-2","no_diagonal-2","row0_collision-2","no_skyfall-2","mixed_clear_rules-2","start_end_markers-2","ordered_requirements-2","shape_shields-2"];
let ids=mode==="gate"?gateIds:compareIds;
let boards=ids.map(id=>fixtures.find(f=>f.options.id===id)?.options);
if(boards.some(o=>!o))throw Error("Unknown benchmark fixture");
const comparisonKeys=new Set(fixtures.filter(f=>compareIds.includes(f.options.id)).map(f=>f.digest));
if(fixtures.some(f=>gateIds.includes(f.options.id)&&comparisonKeys.has(f.digest)))throw Error("Evaluation leakage");
if(v63){
  const {gateBoards}=await import("../v63/boards.mjs");
  const round=JSON.parse(readFileSync(next)).round;
  const selection=gateBoards(round,boards);
  const offset=round%2*2;
  boards=v64?gateSelection(round,boards,screen,repeat):
    screen?selection:selection.filter((_,i)=>[offset,offset+1,4,5].includes(i));
  ids=boards.map(o=>o.id);
}
async function load(path){
  const b=JSON.parse(readFileSync(path)),bytes=Buffer.from(b.onnx,"base64");
  if(b.version!==1||hash(bytes)!==b.sha256)throw Error("Invalid model bundle");
  const session=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  const modern=b.engine==="V6.3";
  return {session,v63:modern,trust:b.trust,v62:modern||b.engine==="V6.2",spatial:b.engine==="V6.4"&&b.trust>0?await openSpatial(b.spatial):modern?await openSpatial(b.student):b.engine==="V6.2"?await openSpatial(b.spatial):null,valueModel:b.value,round:b.round,digest:hash(JSON.stringify(b)),engine:b.engine,table:b.table,horizon:b.horizon};
}
const players={champion:await load(previous),candidate:await load(next)};
if(baseline)players.v51=await load(baseline);
const names=mode==="gate"?[baseline?"v51":"pure","champion","candidate"]:["champion","candidate"];
const meta={mode,ms,ids,seed,models:Object.fromEntries(Object.entries(players).map(([k,{round,digest}])=>[k,{round,digest}]))};
const saved=existsSync(file)?JSON.parse(readFileSync(file)):null;
const rows=JSON.stringify(saved?.meta)===JSON.stringify(meta)?saved.rows:[];
async function play(o,name,budget){
  const q={options:o,board:o.board,priority:o.priority,seed,maxNodes:50000};
  const start=performance.now(),p=players[name];
  const result=v64&&name!=="v51"?await searchV64(q,p.session,{...p,ms:budget}):
    (p?.v62||p?.engine==="V6.1")?await searchV61(q,p.session,{...p,ms:budget}):
    p?.engine==="V6"?await searchV6(q,p.session,{ms:budget,valueModel:p.valueModel,table:p.table}):
    p?await searchV51(q,p.session,{ms:budget,valueModel:p.valueModel}):
    timedSearch(q,"v4",undefined,createBudget(start,budget));
  const elapsed=Math.round(performance.now()-start);
  if(budget!==ms)return;
  const list=verified(o,result.candidates,true);
  const y=list[0];
  if(!y)throw Error("Missing legal result "+o.id);
  return {combos:y.combos,initialCombos:y.initialCombos,target:y.target,steps:y.steps,
    rank:y.rank,success:y.success,elapsed,verified:list.length,path:y.path};
}
for(const name of names)await play({...boards[0],priority:"combo",initTargetCombo:null,maxSteps:30},name,screen?150:600);
const scores={};
for(const cap of [30,80]){
  const bucket=scores[cap]={meanCombo:0,meanSteps:0};
  for(const name of names.slice(0,-1))bucket[name]={wins:0,ties:0,losses:0,baseline:0,candidate:0,comboDelta:0,saved:0};
  for(const [i,base] of boards.entries()){
    const fixed=mode==="gate"&&i%2===1;
    const o={...base,maxSteps:cap,priority:fixed?"steps":"combo",initTargetCombo:fixed?base.initTargetCombo:null};
    const pos=i+(cap===80?boards.length:0);
    let row=rows[pos];
    if(!row){
      row={id:o.id,cap,target:o.initTargetCombo};
      for(let j=0;j<names.length;j++){
        const name=names[(j+i+Number(cap===80)+Number(repeat))%names.length];
        const sameSeed=!v64&&baseline&&!players.champion.engine;
        const other=name==="v51"?"champion":"v51";
        row[name]=sameSeed&&name!=="candidate"&&row[other]?row[other]:await play(o,name,ms);
      }
      rows.push(row);
      writeFileSync(file+".tmp",JSON.stringify({meta,rows},null,2));
      renameSync(file+".tmp",file);
    }
    const b=row.candidate;
    for(const name of names.slice(0,-1)){
      const a=row[name],d=order(o,a,b),s=bucket[name];
      s[d>0?"wins":d<0?"losses":"ties"]++;
      s.baseline+=Number(a.success);s.candidate+=Number(b.success);
      if(!fixed&&a.success&&b.success)s.comboDelta+=b.combos-a.combos;
      if(a.success&&b.success&&a.combos===b.combos)s.saved+=a.steps-b.steps;
    }
    bucket.meanCombo+=b.combos/boards.length;
    bucket.meanSteps+=b.steps/boards.length;
    console.log("STEP",pos+1,boards.length*2);
  }
}
for(const p of Object.values(players)){await p.spatial?.release();await p.session.release();}
console.log(JSON.stringify(scores));
