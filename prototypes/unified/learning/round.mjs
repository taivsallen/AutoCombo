import {readFileSync,writeFileSync,renameSync} from "node:fs";
import {scenario} from "./scenarios.mjs";
import {samples} from "./samples.mjs";
import {guidance,loadModel} from "./guide.mjs";
import {makePlan} from "../plan.mjs";
import {simulator} from "../events.mjs";
import {solveUnified,compareBySteps} from "../../../src/solver/unifiedSearch.js";
import {compare} from "../solver.mjs";
import {fixtures,verified} from "../routes/fixtures.mjs";
const dir="training_runs/unified_v2/";
const [mode,num,model,opponent]=process.argv.slice(2);
const rows=[0,1,2].flatMap(i=>JSON.parse(readFileSync(dir+"part"+i+".json")));
const identity=b=>b.flat().map(v=>v%10).join(",");
const seen=new Set([...rows,...fixtures].map(r=>identity(r.options.board)));
const prior=model==="none"?null:await loadModel(model);
const challenger=opponent&&await loadModel(opponent);
const gate=mode==="gate";
const replay=[];
const score={wins:0,ties:0,losses:0,baseline:0,candidate:0,teacherSuccess:0};
if(!gate)score.fullByFamily={};
const trials=gate?rows.filter(r=>r.split==="valid"&&Math.floor(+r.options.id.slice(4)/20)<20):null;
const n=gate?trials.length:120;
const trial=async(o,seed,session)=>{
  const req={board:o.board,options:o,seed,priority:o.priority,maxNodes:gate?3200:3600};
  const best=solveUnified(req,null,await guidance(o,session)).candidates[0];
  if(!best)return null;
  return verified(o,[best],true)[0];
};
for(let i=0;i<n;i++){
  const r=gate?trials[i]:scenario(2000+(+num-1)*n+i);
  const o=r.options;
  if(!gate){
    const id=identity(o.board);
    if(seen.has(id))continue;
    seen.add(id);
    // Keep unconstrained combo maximization in the continual curriculum.
    if(r.family==="free")o.initTargetCombo=null;
    // Include attainable mixed shields alongside arbitrary and conflicting requests.
    if(["mixed","double","equal","count"].includes(r.family)){
      const groups=simulator(makePlan(o.board,o)).settle(o.board.flat()).filter(g=>!g.wave);
      const counts=Array.from({length:6},(_,orb)=>groups.filter(g=>g.orb===orb).length);
      const equal=counts.find(v=>v>0&&counts.filter(x=>x===v).length>=2);
      if(groups.length){
        o.initTargetCombo=groups.length;
        o.specials=[{type:"clearCount",clearCount:groups.reduce((s,g)=>s+g.size,0)}];
        if(equal)o.specials.push({type:"equalFirst",equalOrbs:counts.flatMap((x,i)=>x===equal?[i]:[])});
      }
    }
  }
  const a=await trial(o,r.seed,gate?prior:null);
  const b=await trial(o,r.seed,gate?challenger:prior);
  if(!a||!b){
    if(gate)throw Error("Missing validation route for "+o.id);
    score.skipped=(score.skipped??0)+1;
    continue;
  }
  const order=o.priority==="steps"?compareBySteps(a,b,o.initTargetCombo):compare(a,b);
  score[order>0?"wins":order<0?"losses":"ties"]++;
  score.baseline+=+a.success;score.candidate+=+b.success;
  if(!gate){
    const y=order>0?b:a;
    score.teacherSuccess+=+y.success;
    score.fullByFamily[r.family]=(score.fullByFamily[r.family]??0)+Number(y.success);
    replay.push(samples(o,y));
  }
  if(i%5===4||i===n-1)console.log("STEP",i+1,n);
}
if(!gate){
  if(!replay.length)throw Error("No valid routes for replay");
  const file=dir+"replay-"+(+num%6)+".bin";
  writeFileSync(file+".tmp",Buffer.concat(replay));renameSync(file+".tmp",file);
}
console.log(JSON.stringify(score));
