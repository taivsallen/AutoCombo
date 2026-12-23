import {mkdirSync,writeFileSync} from "node:fs";
import {base,read,validate,open,score} from "./models.mjs";
import {diagnostics} from "./boards.mjs";
import {searchV10} from "./search.mjs";
import {encode} from "./rescue.mjs";
import {verified} from "../unified/routes/fixtures.mjs";

const m=validate(read("training_runs/v10/tested.json")),p=await open(base());
const dir="reports/performance/v10/known",stamp=Date.now();
mkdirSync(dir,{recursive:true});
const rows=[],lists=[],probeNodes=12000;
const arms={plain:null,firstK:{...m,trust:1,firstK:true},forced:{...m,trust:1},v10:m};
for(const [i,{o,path}] of diagnostics.entries()){
  const q={options:o,priority:o.priority,board:o.board,seed:17},target=encode(path);
  for(const [name,model] of Object.entries(arms)){
    // Passive trace. The search never reads the reference here.
    const trace=[];
    function observe(d,layer,pool,rescues){
      if(d>=path.length-1)return;
      const prefix=target.slice(0,d+1);
      trace.push(layer.some(t=>t.path===prefix)?rescues.has(prefix)?"rescue":"kept":
        pool.some(t=>t.path===prefix)?"drop":"absent");
    }
    const result=await searchV10(q,p.session,{valueModel:p.value,probeNodes,model,observe});
    const best=verified(o,result.candidates,true)[0];
    let survived=trace.findIndex(x=>x==="drop"||x==="absent");
    if(survived<0)survived=trace.length;
    const rescuedAt=trace.flatMap((x,j)=>x==="rescue"?[j+1]:[]);
    rows.push({id:o.id,cap:o.maxSteps,group:i<20?"old":"new",reference:path.length-1,name,
      expanded:result.stats.expanded,combos:best?.combos,steps:best?.steps,path:best?.path,
      trace,survived,rescuedAt,after3:rescuedAt.filter(d=>d+3<=survived),
      observable3:rescuedAt.filter(d=>d+3<=trace.length),rescued:result.stats.rescued});
  }
  // Separate forced replay to measure latent ranking ability at every loss.
  const teacher={path,board:o.id,valid:true,rows:[]};
  await searchV10(q,p.session,{valueModel:p.value,probeNodes:100000,teacher});
  for(const {data,d,at,n,k} of teacher.rows){
    const x=new Int8Array(Buffer.from(data,"base64"));
    const z=Array.from({length:n},(_,j)=>score(m,x.subarray(j*32,j*32+32)));
    const rank=1+z.filter((s,j)=>s>z[at]||s===z[at]&&j<at).length;
    lists.push({id:o.id,cap:o.maxSteps,d,n,k,rank,original:at+1});
  }
  const bar="#".repeat(i+1)+"-".repeat(diagnostics.length-i-1);
  console.log("["+bar+"]",i+1,"/",diagnostics.length,o.id,rows.slice(-4).map(r=>r.combos+"/"+r.steps).join(" "));
}
const file=dir+"/R"+m.round+"-"+stamp+".json";
const recall=Object.fromEntries([5,10,18,"actual"].map(k=>[k,lists.filter(r=>r.rank<=(k==="actual"?r.k:k)).length/Math.max(1,lists.length)]));
writeFileSync(file,JSON.stringify({round:m.round,trust:m.trust,probeNodes,rows,lists,recall,model:m}));
console.log(file,recall);
