import {schedule as previous} from "../v64/suite.mjs";
import {report as summarize} from "../v62/suite.mjs";
import {runTrial} from "../v51/trial.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {searchV64} from "../v64/search.mjs";

import {added} from "./boards.mjs";
import {searchV7} from "./search.mjs";
export const names=["v51","r132","r32","infer","target","dynamic","v7"];
const title=["A V5.1 R132","B V6.4 R132","C V6.4 R32","D V7 推導","E 加目標","F 加動態分配","G 加自主學習"];
export function schedule(smoke=false,reps=1){
  const old=previous(false).filter(j=>j.name==="v51"&&j.options.maxSteps===30);
  old.push(...added.map(options=>({options,group:"new7"})));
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
  if(!names.includes(name))throw Error("Unknown V7 group");
  const p=name==="r32"?players.r32:players.v51;
  const config={valueModel:p.value};
  if(name==="v51")return {model:p.session,engine:"v51",config};
  if(name==="r132"||name==="r32")return {model:p.session,engine:"v64",
    config:{...config,structure:name==="r32",spatial:p.cnn,trust:p.trust}};
  return {model:p.session,engine:"v7",config:{...config,layouts:name!=="infer",
    dynamic:["dynamic","v7"].includes(name),residual:name==="v7"?players.v7:null}};
}
export async function trial(players,{name,options:o,seed},ms){
  const {model,engine,config}=settings(name,players);
  if(engine==="v51")return runTrial(engine,o,ms,model,{...config,seed});
  const q={board:o.board,options:o,priority:o.priority,seed,maxNodes:50000};
  const start=performance.now();
  const r=await (engine==="v64"?searchV64:searchV7)(q,model,{...config,ms});
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true),y=all[0];
  return {combos:y?.combos??null,steps:y?.steps??null,success:y?.success??false,
    elapsed,verified:all.length,...r.stats,initial:y?.initialCombos,skyfall:y?.skyfallCombos,
    rank:y?.rank,path:y?.path};
}
export function report(run){
  const spec={names,title,version:"V7",description:"七組消融比較",
    extra:[["r132","v51"],["r32","r132"],["infer","r132"],["target","infer"],["dynamic","target"],["dynamic","r132"]],
    note:"每組 "+run.reps+" 次，並行數 "+run.workers+"。G 使用最近完成篩選的候選。G 對 F 隔離殘差模型效果。"};
  const all=summarize({...run,results:run.results.map(r=>({...r,group:"all"}))},{...spec,groups:{all:"合計"}});
  const prior=summarize({...run,results:run.results.filter(r=>r.group!=="new7").map(r=>({...r,group:"prior"}))},
    {...spec,groups:{prior:"既有盤合計"}});
  const separate=summarize(run,{...spec,groups:{original:"原盤",fresh:"V6.2 新增盤",unseen:"V6.3 新增盤",new7:"V7 新盤"}});
  const timing=["","## 搜尋診斷","","|上限|版本|最長 ms|超時逾 5%|引導展開|盤面命中|刪除迴圈|重接成功|結構評估|額外排名狀態|",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"];
  for(const cap of [30,80])for(const [i,name] of names.entries()){
    const rows=run.results.filter(r=>r.cap===cap&&r.name===name);
    const sum=fn=>rows.reduce((n,r)=>n+(fn(r)??0),0);
    const fields=[cap,title[i],Math.max(...rows.map(r=>r.elapsed)),sum(r=>+(r.elapsed>run.ms*1.05))];
    if(i>=1)fields.push(sum(r=>r.expanded),sum(r=>r.cache?.hits),sum(r=>r.paths?.loops),
      sum(r=>r.paths?.replayed),sum(r=>r.layouts),sum(r=>r.ranked));
    else fields.push(...Array(6).fill("—"));
    timing.push("|"+fields.join("|")+"|");
  }
  timing.push("","各計數涵蓋整個搜尋過程，可能包含未成為最終答案的候選。G 組各任務權重為 "+JSON.stringify(run.trust)+"。");
  if(!run.trust?.combo?.some(x=>x>0))timing.push("注意，Combo 模式的殘差未啟用，G 和 F 的差異不能歸因於模型。");
  return all+prior.slice(prior.indexOf("## "))+separate.slice(separate.indexOf("## "))+timing.join("\n")+"\n";
}
