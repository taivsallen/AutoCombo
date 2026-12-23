import {schedule as previous,report as summarize} from "../v62/suite.mjs";
import {runTrial} from "../v51/trial.mjs";
import {holdout} from "./boards.mjs";

export const names=["v51","r13","v62","cache","backup","legacy","updated","v63"];
const title=["V5.1 R132","V6.1 R13","V6.2 R14","共用表","共用表＋回傳","舊標籤","新標籤","V6.3 完整"];
export function schedule(smoke=false,reps=1){
  const boards=previous(false).filter(j=>j.name==="v51"&&j.rep===1&&j.options.maxSteps===30).map(j=>j.options);
  const jobs=[];
  for(let rep=1;rep<=reps;rep++)for(const [i,raw] of [...boards,...holdout].entries()){
    if(smoke&&i%8)continue;
    for(const maxSteps of [30,80]){
      const options={...raw,maxSteps,priority:"combo",initTargetCombo:null};
      for(let k=0;k<8;k++){
        const name=names[(k+i+3*(rep-1)+Number(maxSteps===80)*5)%8];
        jobs.push({name,options,rep,seed:20261216+rep,group:["original","fresh","unseen"][Math.floor(i/8)]});
      }
    }
  }
  return jobs;
}
export function settings(name,players){
  const v63=names.indexOf(name)>=3;
  const p=players[["cache","backup"].includes(name)?"v62":v63?"v63":name];
  const spatial={v62:p.cnn,cache:p.cnn,backup:p.cnn,legacy:p.old,updated:p.cnn,v63:p.student}[name];
  return {model:p.session,engine:name==="v51"?"v51":"v61",config:{
    v62:v63||name==="v62",v63,feedback:name!=="cache",valueModel:p.value,
    horizon:p.horizon,table:p.table,spatial,trust:name==="v63"?p.trust:1}};
}
export function trial(players,j,ms){
  const {model,engine,config}=settings(j.name,players);
  return runTrial(engine,j.options,ms,model,{...config,seed:j.seed});
}
export function report(run){
  return summarize(run,{names,title,version:"V6.3",description:"八組消融比較",
    groups:{original:"原盤",fresh:"V6.2 新增盤",unseen:"V6.3 全新盤"},
    extra:[["cache","v62"],["backup","cache"],["legacy","backup"],["updated","legacy"]],
    note:"每組 "+run.reps+" 次，並行數 "+run.workers+"。共用表與回傳組沿用 R14 權重。舊新標籤組使用各自的 CNN，完整版依驗證表現調節學生網路，後三組共用 V6.3 調度表和其餘網路。"});
}
