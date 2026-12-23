import {schedule as previous} from "../v63/suite.mjs";
import {report as summarize} from "../v62/suite.mjs";
import {runTrial} from "../v51/trial.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {searchV64} from "./search.mjs";

export const names=["v51","v63","pure","r132","structure","v64"];
const title=["A V5.1 R132","B V6.3 R20","C V6.4 純搜尋","D V6.4 R132","E D＋結構","F V6.4 自主學習"];
export function schedule(smoke=false,reps=1){
  const old=previous(false).filter(j=>j.name==="v51"&&j.options.maxSteps===30);
  const jobs=[];
  for(let rep=1;rep<=reps;rep++)for(const [i,{options:raw,group}] of old.entries()){
    if(smoke&&i%8)continue;
    for(const maxSteps of [30,80]){
      const options={...raw,maxSteps};
      for(let k=0;k<names.length;k++){
        const name=names[(k+i+2*(rep-1)+3*Number(maxSteps===80))%names.length];
        jobs.push({name,options,rep,seed:20261216+rep,group});
      }
    }
  }
  return jobs;
}
export function settings(name,players){
  if(!names.includes(name))throw Error("Unknown V6.4 group");
  const p=players[name==="v63"||name==="v64"?name:"v51"];
  if(name==="v63")return {model:p.session,engine:"v61",config:{
    v62:true,v63:true,feedback:true,valueModel:p.value,horizon:p.horizon,table:p.table,spatial:p.student,trust:p.trust}};
  if(name==="v51")return {model:p.session,engine:"v51",config:{valueModel:p.value}};
  const learned=name==="v64",pure=name==="pure";
  return {model:pure?null:p.session,engine:"v64",config:{
    valueModel:pure?undefined:p.value,structure:learned||name==="structure",
    spatial:learned?p.cnn:null,trust:learned?p.trust:0}};
}
export async function trial(players,{name,options:o,seed},ms){
  const {model,engine,config}=settings(name,players);
  if(engine!=="v64")return runTrial(engine,o,ms,model,{...config,seed});
  const q={board:o.board,options:o,priority:o.priority,seed,maxNodes:50000};
  const start=performance.now();
  const r=await searchV64(q,model,{...config,ms});
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true),y=all[0];
  return {combos:y?.combos??null,steps:y?.steps??null,success:y?.success??false,
    elapsed,verified:all.length,...r.stats,initial:y?.initialCombos,skyfall:y?.skyfallCombos,
    rank:y?.rank,path:y?.path};
}
export function report(run){
  const spec={names,title,version:"V6.4",description:"六組消融比較",
    extra:[["r132","v51"],["r132","pure"],["structure","r132"],["structure","v51"]],
    note:"每組 "+run.reps+" 次，並行數 "+run.workers+"。F 使用最近完成篩選的候選，晉升狀態見上方。D 對 A 檢查搜尋改動，D 對 C 檢查 R132，E 對 D 檢查結構，F 對 E 檢查整套學習效果。"};
  const all=summarize({...run,results:run.results.map(r=>({...r,group:"all"}))},{...spec,groups:{all:"合計"}});
  const separate=summarize(run,{...spec,groups:{original:"原盤",fresh:"V6.2 新增盤",unseen:"V6.3 新增盤"}});
  const timing=["","## 搜尋診斷","","|上限|版本|最長 ms|超時逾 5%|引導展開|盤面命中|刪除迴圈|重接成功|結構評估|額外排名狀態|",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"];
  for(const cap of [30,80])for(const [i,name] of names.entries()){
    const rows=run.results.filter(r=>r.cap===cap&&r.name===name);
    const sum=fn=>rows.reduce((n,r)=>n+(fn(r)??0),0);
    const fields=[cap,title[i],Math.max(...rows.map(r=>r.elapsed)),sum(r=>+(r.elapsed>run.ms*1.05))];
    if(i>=2)fields.push(sum(r=>r.expanded),sum(r=>r.cache?.hits),sum(r=>r.paths?.loops),
      sum(r=>r.paths?.replayed),sum(r=>r.layouts),sum(r=>r.ranked));
    else fields.push(...Array(6).fill("—"));
    timing.push("|"+fields.join("|")+"|");
  }
  timing.push("","各計數涵蓋整個搜尋過程，可能包含未成為最終答案的候選。F 組排名權重為 "+(run.trust??0)+"。");
  return all+separate.slice(separate.indexOf("## "))+timing.join("\n")+"\n";
}
