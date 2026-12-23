// Answer paths stay outside search. This compares selection under equal node
// ceilings, without reverse search, ONNX batches, clock jitter or repair.
import {mkdirSync,writeFileSync} from "node:fs";
import {base,read,validate} from "./models.mjs";
import {diagnostics} from "./boards.mjs";
import {searchV8} from "./search.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
const m=validate(read("training_runs/v8/tested.json")),valueModel=base().value;
const dir="reports/performance/v8/known";
mkdirSync(dir,{recursive:true});
const rows=[],probeNodes=12000;
for(const [i,{o,path}] of diagnostics.entries()){
  for(const use of [false,true]){
    const result=await searchV8({options:o,priority:o.priority,board:o.board,seed:17},true,
      {valueModel,probeNodes,dynamic:false,model:use?m:null});
    const best=verified(o,result.candidates,true)[0];
    rows.push({id:o.id,reference:path.length-1,use,expanded:result.stats.expanded,
      combos:best?.combos,steps:best?.steps,path:best?.path});
  }
  console.log(i+1,"/",diagnostics.length,o.id,rows.slice(-2).map(r=>[r.combos,r.steps]));
}
const file=dir+"/R"+m.round+"-"+Date.now()+".json";
writeFileSync(file,JSON.stringify({round:m.round,trust:m.trust,probeNodes,rows}));
console.log(file);
