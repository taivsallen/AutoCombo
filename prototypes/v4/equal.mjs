import {writeFileSync,readFileSync,appendFileSync,existsSync,mkdirSync} from "node:fs";
import {performance} from "node:perf_hooks";
import assert from "node:assert/strict";
import {loadWebSolver} from "../../tools/load_web_solver.mjs";
import {config,fixtures,verified,best,hash} from "../unified/routes/fixtures.mjs";
import {makeUnifiedRequest,renderCandidates} from "../../src/solver/unifiedClient.js";
import {compare} from "../unified/solver.mjs";
import {guidance,loadModel} from "../unified/learning/guide.mjs";
import {timedSearch,createBudget} from "./timed.mjs";

const shard=Number(process.argv[2]??0),budget=3000;
assert.ok([0,1].includes(shard));
const file=name=>new URL("./equal/"+name,import.meta.url);
mkdirSync(file("."),{recursive:true});
const onnx=new URL("./results/champion.onnx",import.meta.url);
const original=JSON.parse(readFileSync(new URL("./results/meta.json",import.meta.url)));
assert.equal(hash(readFileSync(onnx)),original.model);
assert.equal(hash(JSON.stringify(fixtures)),original.fixtures);
const model=await loadModel(onnx);
const web=await loadWebSolver();
const names=["pure","classic","v3","v4"];
const log=file("run-"+shard+".jsonl");
const done=new Set(existsSync(log)?readFileSync(log,"utf8").trim().split("\n").filter(Boolean).map(l=>JSON.parse(l).id):[]);
async function run(f,name,ms=budget){
  const {options:o}=f;
  const cfg={...config,maxSteps:o.maxSteps,hardStepLimit:o.maxSteps,searchSeed:o.searchSeed??20261217};
  const q=makeUnifiedRequest(o.board,cfg,{...o,priority:"combo"});
  const start=performance.now(),clock=createBudget(start,ms);
  let raw,latest=0,passes=0,repairs=0;
  const archive=[];
  if(name==="classic"){
    const expired=()=>performance.now()>=clock.end;
    while(!expired()){
      const phase=passes%4;
      const cap=phase===2?Math.min(30,o.maxSteps):phase===3?Math.min(18,o.maxSteps):o.maxSteps;
      const result=await web.beamSolve(structuredClone(o.board),{...cfg,expired,maxSteps:cap,hardStepLimit:cap,
        maxNodes:phase===1?cfg.maxNodes*2:cfg.maxNodes,
        searchSeed:(cfg.searchSeed+Math.imul(0x9e3779b1,passes))>>>0},
        f.webSearchHint,"free","combo",o.skyfall,o.diagonal,structuredClone(o.specials),
        o.initTargetCombo,o.useRow0,structuredClone(o.ruleProfile));
      archive.push(...result.topCombos);
      if(!expired())passes++;
      if(!result.nodesExpanded)break;
    }
  }else{
    const hint=name==="pure"?undefined:await guidance({...q.options,board:o.board},model);
    raw=timedSearch(q,name,hint,clock);
    ({passes,latest,repairs}=raw);
  }
  const wall=performance.now()-start;
  const replay=raw?verified(o,renderCandidates(q,raw,web.evaluateBoard),true):verified(o,archive);
  const pool=new Map();
  for(const y of replay){
    if(!y.legal)continue;
    assert.ok(y.steps<=o.maxSteps);
    const prev=pool.get(y.signature);
    if(!prev||compare(y,prev)<0)pool.set(y.signature,y);
  }
  const list=[...pool.values()].sort(compare).slice(0,10);
  const top=best(list);
  assert.ok(latest<=ms);
  return {id:f.key+"/"+name,key:f.key,name,limit:o.maxSteps,digest:f.digest,ms,wall:+wall.toFixed(2),
    passes,repairs,latest:raw?+latest.toFixed(2):null,invalid:replay.filter(y=>!y.legal).length,
    first:raw?.first?verified(o,[raw.first],true)[0]:null,top,list};
}
if(!done.size)writeFileSync(file("meta-"+shard+".json"),JSON.stringify({
  node:process.version,budget,model:original.model,fixtures:original.fixtures,web:web.sourceMetadata.sha256,config
},null,2));
for(const n of names)await run(fixtures[0],n,850);
for(const [i,f] of fixtures.entries()){
  if(Math.floor(i/2)%2!==shard)continue;
  for(let j=0;j<4;j++){
    const name=names[(Math.floor(i/4)+i%2*2+shard+j)%4];
    if(done.has(f.key+"/"+name))continue;
    const row=await run(f,name);
    appendFileSync(log,JSON.stringify(row)+"\n");
    console.log(row.id,row.wall,row.passes,row.top?.signature,row.top?.steps);
  }
}
