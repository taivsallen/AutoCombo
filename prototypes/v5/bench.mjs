import {fixtures,verified,hash} from "../unified/routes/fixtures.mjs";
import {loadModel,guidance} from "../unified/learning/guide.mjs";
import {createBudget,timedSearch} from "../v4/timed.mjs";
import {searchV5} from "./search.mjs";
import {readFileSync} from "node:fs";

const file="training_runs/unified_v3/best.onnx";
const ms=Number(process.argv[2]??3000),interval=Number(process.argv[3]??4);
const ids=["ordinary-1","ordinary-2","no_diagonal-1","no_skyfall-1","row0_start-1","start_end_markers-1","ordered_requirements-1","shape_shields-1"];
const model=await loadModel(file);
console.log(JSON.stringify({model:hash(readFileSync(file)),ms,interval}));
async function run(name,o,budget){
  const q={board:o.board,options:o,priority:o.priority,seed:20261217,maxNodes:50000};
  const start=performance.now();
  let r;
  if(name==="v5")r=await searchV5(q,model,{ms:budget,interval});
  else {
    const clock=createBudget(start,budget);
    const hint=name==="v4"?await guidance(o,model):undefined;
    r=timedSearch(q,"v4",hint,clock);
  }
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true);
  const y=all[0];
  return {combos:y?.combos,steps:y?.steps,success:y?.success,elapsed,verified:all.length,...r.stats};
}
const names=["plain","v4","v5"];
for(const name of names)await run(name,{...fixtures[0].options,priority:"combo",initTargetCombo:null},600);
for(const [i,id] of ids.entries())for(const maxSteps of [30,80]){
  const o={...fixtures.find(f=>f.options.id===id).options,maxSteps,priority:"combo",initTargetCombo:null};
  const row={id,maxSteps};
  for(let j=0;j<3;j++){
    const name=names[(i*2+Number(maxSteps===80)+j)%3];
    row[name]=await run(name,o,ms);
  }
  console.log(JSON.stringify(row));
}
await model.release();
