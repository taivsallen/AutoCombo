import {existsSync,renameSync,writeFileSync} from "node:fs";
import {sources,load,boards,examples,reserved,validation} from "./data.mjs";
import {identity} from "../v62/boards.mjs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {context} from "../v11/core.mjs";
import {forks} from "../v11/branch.mjs";
import {base,open,read,validate} from "./models.mjs";
import {searchV11} from "./search.mjs";
import {fixtures} from "../v11/boards.mjs";
const [round,nodes]=process.argv.slice(2).map(Number),root="training_runs/v11formal/";
const p=await open(base()),model=validate(read(root+"learner.json"));
if(model.round!==round-1)throw Error("Wrong learner");
function save(file,data){
  writeFileSync(file+".tmp",JSON.stringify(data));renameSync(file+".tmp",file);
}
if(!existsSync(root+"research.json")){
  const rows=[];
  for(const [i,j] of sources.entries()){
    const o={...boards[j.index].o,maxSteps:j.cap};
    rows.push(...examples(o,load(j),validation(o)));
    console.log("STEP",i+1,sources.length,"Research");
  }
  save(root+"research.json",rows);
}
const avoid=new Set([...reserved,...fixtures().map(b=>identity(b.o))]);
const rows=[],counts={boards:0,groups:0};
for(let i=0;i<20;i++){
  const o=scenario(2450000000+round*40+i).options;
  if(avoid.has(identity(o)))continue;
  o.priority="combo";o.maxSteps=(i+round)%2?30:80;
  if((i+Math.floor(round/2))%3)o.initTargetCombo=null;
  const q={board:o.board,options:o,priority:"combo",seed:round*991+i,maxNodes:nodes};
  const r=await searchV11(q,p.session,{ms:400,valueModel:p.value,model});
  const c=context(o),best=c.pack(r.candidates[0]);
  if(best){
    const data=forks(c,best,p.value,Math.min(4096,nodes));
    rows.push(...examples(o,data,false));counts.boards++;
  }
  console.log("STEP",i+1,20,"SelfPlay");
}
counts.groups=rows.length;
save(root+"batch-"+round%6+".json",{round,rows,counts});
