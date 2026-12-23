import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,existsSync,appendFileSync} from 'node:fs';
import {loadWebSolver} from '../../tools/load_web_solver.mjs';
import {fixtures,config,verified,best,hash} from '../unified/routes/fixtures.mjs';
import {makeUnifiedRequest,renderCandidates} from '../../src/solver/unifiedClient.js';
import {solveUnified} from '../../src/solver/unifiedSearch.js';
import {guidance,loadModel} from '../unified/learning/guide.mjs';

const dir=new URL('./results/',import.meta.url);
mkdirSync(dir,{recursive:true});
const file=name=>new URL(name,dir);
const engines=process.argv.slice(2);
const repeat=engines[0]==="--repeat";
if(repeat)engines.splice(0,engines.length,"pure","v4");
if(!engines.length)engines.push("pure","classic","v3","v4");
const web=await loadWebSolver();
const snapshot=file("champion.onnx");
if(!existsSync(snapshot)){
  const root="training_runs/unified_v3/";
  const bytes=readFileSync(root+"best.onnx");
  writeFileSync(snapshot,bytes);
  writeFileSync(file("champion.json"),readFileSync(root+"best.json"));
}
const model=await loadModel(snapshot);
const meta={node:process.version,config,model:hash(readFileSync(snapshot)),web:web.sourceMetadata.sha256,
  fixtures:hash(JSON.stringify(fixtures))};
if(existsSync(file("meta.json")))assert.deepEqual(JSON.parse(readFileSync(file("meta.json"))),meta);
else writeFileSync(file("meta.json"),JSON.stringify(meta,null,2));
const v4=engines.includes('v4')?(await import('./solve.mjs')).solve:null;
const rows=new Map();
for(const name of engines){
  const path=file(name+".jsonl");
  const prev=existsSync(path)?readFileSync(path,"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
  rows.set(name,new Set(prev.map(r=>r.key)));
}
async function trial(name,f){
  const {options:o,webSearchHint}=f;
  const cfg={...config,maxSteps:o.maxSteps,hardStepLimit:o.maxSteps,hardStepLimitEnabled:true,searchSeed:o.searchSeed??20261217};
  const q=makeUnifiedRequest(o.board,cfg,{...o,priority:"combo"});
  let list,nodes,details;
  const start=performance.now();
  if(name==="classic"){
    const raw=await web.beamSolve(structuredClone(o.board),cfg,webSearchHint,"free","combo",
      o.skyfall,o.diagonal,structuredClone(o.specials),o.initTargetCombo,o.useRow0,structuredClone(o.ruleProfile));
    const ms=performance.now()-start;
    list=verified(o,raw.topCombos);
    nodes=raw.nodesExpanded;
    return finish(ms);
  }
  assert.ok(["pure","v3","v4"].includes(name));
  const hint=name==="pure"?undefined:await guidance({...q.options,board:q.board},model);
  const raw=name==="v4"?v4(q,hint):solveUnified(q,null,hint);
  const ms=performance.now()-start;
  nodes=raw.nodes;
  details=raw.details;
  assert.ok(nodes<=config.maxNodes&&!raw.extraNodes);
  list=verified(o,renderCandidates(q,raw,web.evaluateBoard),true);
  assert.equal(new Set(list.map(x=>x.signature)).size,list.length);
  assert.deepEqual(best(list),list[0]);
  return finish(ms);
  function finish(elapsed){
    const top=best(list);
    assert.ok(top&&top.steps<=o.maxSteps);
    return {key:f.key,digest:f.digest,limit:o.maxSteps,ms:+elapsed.toFixed(2),nodes,top,list,details};
  }
}
for(const name of engines)await trial(name,fixtures[0]);
const repeated=[];
for(const [i,f] of fixtures.entries()){
  if(repeat&&!["ordinary-1","ordered_requirements-1","mixed_clear_rules-1","triple-23-6"].includes(f.options.id))continue;
  for(let j=0;j<engines.length;j++){
    const name=engines[(i+j)%engines.length];
    if(!repeat&&rows.get(name).has(f.key))continue;
    const result=await trial(name,f);
    if(repeat){
      const peer=JSON.parse(readFileSync(file(name+".jsonl"),"utf8").trim().split("\n")[i]);
      assert.equal(peer.key,f.key);
      assert.deepEqual(result.list,peer.list);
      repeated.push({engine:name,key:f.key,ms:result.ms,original:peer.ms});
    }else appendFileSync(file(name+".jsonl"),JSON.stringify(result)+"\n");
    console.log(i+1,name,f.key,result.ms,result.top.signature,result.top.steps);
  }
}
if(repeat)writeFileSync(file("repeat.json"),JSON.stringify(repeated,null,2));
