import {mkdirSync,writeFileSync} from "node:fs";
import {base,read,validate,r20,active} from "./models.mjs";
import {diagnostics} from "./boards.mjs";
import {searchV8} from "../v8/search.mjs";
import {searchV9} from "./search.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
const m=validate(read("training_runs/v9/tested.json")),valueModel=base().value,old=r20();
const dir="reports/performance/v9/known",stamp=Date.now();
mkdirSync(dir,{recursive:true});
const rows=[],probeNodes=12000;
const arms={plain:null,r20:old,raw:active(old,false),cal:active(old),cursor:active(old),learn:m,v9:m};
for(const [i,{o,path}] of diagnostics.entries()){
  for(const [name,model] of Object.entries(arms)){
    const engine=["cursor","learn","v9"].includes(name)?searchV9:searchV8;
    const result=await engine({options:o,priority:o.priority,board:o.board,seed:17},true,
      {valueModel,probeNodes,dynamic:false,share:false,keep:name==="v9",model});
    const best=verified(o,result.candidates,true)[0];
    rows.push({id:o.id,group:i<10?"old":"new",reference:path.length-1,name,expanded:result.stats.expanded,
      combos:best?.combos,steps:best?.steps,path:best?.path,rescued:result.stats.rescued});
  }
  const bar="#".repeat(i+1)+"-".repeat(diagnostics.length-i-1);
  console.log("["+bar+"]",i+1,"/",diagnostics.length,o.id,rows.slice(-7).map(r=>r.combos+"/"+r.steps).join(" "));
}
const file=dir+"/R"+m.round+"-"+stamp+".json";
writeFileSync(file,JSON.stringify({round:m.round,trust:m.trust,keepTrust:m.keepTrust,probeNodes,rows}));
console.log(file);
