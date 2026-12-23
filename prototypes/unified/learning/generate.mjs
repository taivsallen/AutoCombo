import {workerData,Worker,isMainThread} from "node:worker_threads";
import {writeFileSync,readFileSync,mkdirSync} from "node:fs";
import assert from "node:assert/strict";
import {solve as solveV4} from "../../v4/solve.mjs";
import {fixtures,verified} from "../routes/fixtures.mjs";
import {types,scenario} from "./scenarios.mjs";
const dir="training_runs/unified_v2/";
const count=2000,workers=3;
if(isMainThread){
  mkdirSync(dir,{recursive:true});
  const keys=new Set(fixtures.map(f=>f.options.board.flat().map(x=>x%10).join("")));
  for(let i=0;i<count;i++){
    const key=scenario(i).options.board.flat().map(x=>x%10).join("");
    assert.ok(!keys.has(key)); keys.add(key);
  }
  await Promise.all(Array.from({length:workers},(_,id)=>new Promise((ok,fail)=>{
    const w=new Worker(new URL(import.meta.url),{workerData:id});
    w.on("error",fail); w.on("exit",code=>code?fail(Error("worker "+code)):ok());
  })));
  const rows=Array.from({length:workers},(_,i)=>JSON.parse(readFileSync(dir+"part"+i+".json"))).flat();
  assert.equal(rows.length,count);
  const coverage={};
  for(const family of types){
    const group=rows.filter(r=>r.family===family);
    coverage[family]={boards:group.length,full:group.filter(r=>r.solution.success).length,
      steps:group.reduce((n,r)=>n+r.solution.steps,0)};
  }
  console.table(coverage);
  writeFileSync(dir+"coverage.json",JSON.stringify(coverage,null,2));
}else{
  const rows=[];
  for(let i=workerData;i<count;i+=workers){
    const s=scenario(i),o=s.options;
    if(s.family==="free" || Math.floor(i/20)%2===1) o.initTargetCombo=null;
    o.priority=o.initTargetCombo==null?"combo":"steps";
    const result=solveV4({board:o.board,options:o,priority:o.priority,seed:s.seed,maxNodes:2600});
    const chosen=result.candidates[0];
    assert.ok(chosen,o.id);
    const [solution]=verified(o,[chosen],true);
    const diag=solution.path.slice(1).filter(([r,c],j)=>r!==solution.path[j][0]&&c!==solution.path[j][1]).length;
    assert.ok(100*diag<=o.diagonalPercent*solution.steps);
    rows.push({...s,solution,targets:result.details.targets});
    if(rows.length%100===0)console.log(workerData,rows.length);
  }
  writeFileSync(dir+"part"+workerData+".json",JSON.stringify(rows));
}
