import {fixtures,hash} from "../unified/routes/fixtures.mjs";
import {loadModel} from "../unified/learning/guide.mjs";
import {names,runTrial,schedule} from "./trial.mjs";
import {readFileSync} from "node:fs";

const file="training_runs/unified_v3/best.onnx";
const ms=Number(process.argv[2]??3000),interval=Number(process.argv[3]??4);
const model=await loadModel(file);
console.log(JSON.stringify({model:hash(readFileSync(file)),value:hash(readFileSync("prototypes/v51/weights.mjs")),ms,interval}));
async function run(name,o,budget){
  const result=await runTrial(name,o,budget,model,{interval});
  if(!result.verified)throw Error(name+" missing result "+o.id);
  return result;
}
for(const name of names)await run(name,{...fixtures[0].options,priority:"combo",initTargetCombo:null},600);
const jobs=schedule();
for(let i=0;i<jobs.length;i+=names.length){
  const {id,maxSteps}=jobs[i].options,row={id,maxSteps};
  for(const {name,options} of jobs.slice(i,i+names.length))row[name]=await run(name,options,ms);
  console.log(JSON.stringify(row));
}
await model.release();
