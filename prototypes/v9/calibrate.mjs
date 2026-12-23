import {r20,active,read,base} from "./models.mjs";
import {infer} from "../v8/reach.mjs";
import {mkdirSync,writeFileSync} from "node:fs";
import {diagnostics} from "../v8/boards.mjs";
import {searchV8} from "../v8/search.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
const original=r20(),raw=active(original,false),corrected=active(original);
const dir="reports/performance/v9";
mkdirSync(dir,{recursive:true});
function assess(rows){
  const avg=fn=>rows.reduce((s,r)=>s+fn(r),0)/rows.length;
  const rate=avg(r=>r[44]),variance=rate*(1-rate);
  function metrics(m){
    const only={...m,trust:[0,1,0,0,0]};
    const p=r=>infer(only,r.slice(1,41),r[41],r[42])/24;
    const mse=avg(r=>(p(r)-r[44])**2);
    return {mean:avg(p),mse,skill:1-mse/variance};
  }
  return {count:rows.length,rate,raw:metrics(raw),corrected:metrics(corrected)};
}
const data=[];
for(let i=16;i<=20;i++){
  const b=read("training_runs/v8/batch-"+i%6+".json");
  if(b.round!==i)throw Error("V8 validation batches have rotated");
  data.push(...b.rows.filter(r=>r[0]));
}
const metrics=assess(data);
console.log(metrics);
const rows=[],valueModel=base().value;
for(const {o} of diagnostics){
  const row={id:o.id};
  for(const [key,model] of Object.entries({original,raw,corrected})){
    const result=await searchV8({options:o,priority:o.priority,board:o.board,seed:17},true,
      {valueModel,probeNodes:12000,dynamic:false,model});
    const y=verified(o,result.candidates,true)[0];
    row[key]={expanded:result.stats.expanded,combos:y.combos,steps:y.steps,path:y.path};
  }
  rows.push(row);
  console.log(row.id,...[row.original,row.raw,row.corrected].map(y=>[y.combos,y.steps]));
}
writeFileSync(dir+"/calibration.json",JSON.stringify({metrics,rows},null,2));
