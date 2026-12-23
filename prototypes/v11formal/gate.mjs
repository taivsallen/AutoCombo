import {writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {rotating} from "../v63/boards.mjs";
import {compare} from "../unified/solver.mjs";
import {base,open,read,validate} from "./models.mjs";
import {trial} from "./suite.mjs";

export function decide(rows){
  const scores=[];
  for(const key of ["fixed","champion","plain"])for(const cap of [30,80]){
    let net=0,lost=0,combo=0,saved=0,n=0;
    for(const row of rows.filter(r=>r.cap===cap)){
      const a=row.candidate,b=row[key];
      n++;
      net+=a.verified&&b.verified?Math.sign(compare(b,a)):+!!a.verified-Number(!!b.verified);
      if(b.success&&!a.success)lost++;
      if(a.success&&b.success){
        combo+=a.combos-b.combos;
        if(a.combos===b.combos)saved+=b.steps-a.steps;
      }
    }
    scores.push({key,cap,n,net,lost,combo,saved});
  }
  const pass=scores.every(s=>s.n&&s.net>=0&&!s.lost&&s.combo>=0&&s.saved>=0)
    &&["fixed","champion","plain"].every(k=>scores.some(s=>s.key===k&&s.net>0));
  return {scores,pass};
}
async function main(){
  const dir="training_runs/v11formal/",v51=await open(base());

  const candidate=validate(read(dir+"learner.json")),champion=validate(read(dir+"champion.json"));
  const round=candidate.round,phases=[];
  const active=b=>b.round>0&&b.trust>0;
  async function phase(name,offset,ms){
    const rows=[],keys=active(champion)?["fixed","plain","champion","candidate"]:["fixed","plain","candidate"];
    for(let i=0;i<4;i++)for(const cap of [30,80]){
      const board=rotating[(round*13+offset+i)%rotating.length];
      const options={...board,priority:"combo",initTargetCombo:i%2?board.initTargetCombo:null,maxSteps:cap};
      const row={id:board.id,cap};
      for(let j=0;j<keys.length;j++){
        const key=keys[(j+rows.length+round)%keys.length];
        row[key]=await trial({v51,v11:key==="champion"?champion:candidate},
          {name:key==="fixed"?"r132":key==="plain"?"dynamic":"v11",options,seed:round+offset+17},ms);
        console.log("STEP",rows.length*keys.length+j+1,8*keys.length,name);
      }
      row.champion??=row.fixed;
      rows.push(row);
    }
    const result={name,ms,rows,...decide(rows)};
    phases.push(result);
    return result.pass;
  }
  let promoted=false;
  if(active(candidate)){
    await trial({v51},{name:"r132",options:{...rotating[(round*13+12)%64],priority:"combo",maxSteps:30},seed:1},300);
    await trial({v51,v11:candidate},{name:"v11",options:{...rotating[(round*13+12)%64],priority:"combo",maxSteps:30},seed:1},300);
    const ok=await phase("screen",0,500);
    if((ok||round%4===0)&&await phase("timed",4,3000))promoted=await phase("confirm",8,3000);
  }
  writeFileSync(dir+"gate.json",JSON.stringify({round,previous:champion.round,promoted,
    gate_phase:phases.at(-1)?.name??"inactive",phases}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
