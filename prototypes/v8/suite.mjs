import {schedule as previous} from "../v7/suite.mjs";
import {report as summarize} from "../v62/suite.mjs";
import {runTrial} from "../v51/trial.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {searchV64} from "../v64/search.mjs";

import {added} from "./boards.mjs";
import {searchV7} from "../v7/search.mjs";
import {searchV8} from "./search.mjs";
export const names=["v51","r132","r52","r159","pure","bound","guided","reach","v8"];
const title=["A V5.1 R132","B V6.4 R132","C V7 R52","D V7 R159","E V8 純演算","F 加下界與推導","G 加 R132","H 加可達性","I 完整 V8"];
export function schedule(smoke=false,reps=1){
  const old=previous(false).filter(j=>j.name==="v51"&&j.options.maxSteps===30);
  old.push(...added.map(options=>({options,group:"new8"})));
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
  if(!names.includes(name))throw Error("Unknown V8 group");
  const p=players.v51,config={valueModel:p.value};
  if(name==="v51")return {model:p.session,engine:"v51",config};
  if(name==="r132")return {model:p.session,engine:"v64",config:{...config,structure:false}};
  if(["r52","r159"].includes(name))return {model:p.session,engine:"v7",config:{...config,residual:players[name]}};
  const guided=!["pure","bound"].includes(name),learn=["reach","v8"].includes(name);
  return {model:guided?p.session:null,engine:"v8",config:{valueModel:guided?p.value:null,
    bounded:name!=="pure",dynamic:name==="v8",model:learn?players.v8:null}};
}
export async function trial(players,{name,options:o,seed},ms){
  const {model,engine,config}=settings(name,players);
  if(engine==="v51")return runTrial(engine,o,ms,model,{...config,seed});
  const q={board:o.board,options:o,priority:o.priority,seed,maxNodes:50000};
  const start=performance.now();
  const r=await (engine==="v64"?searchV64:engine==="v7"?searchV7:searchV8)(q,model,{...config,ms});
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true),y=all[0];
  return {combos:y?.combos??null,steps:y?.steps??null,success:y?.success??false,
    elapsed,verified:all.length,...r.stats,initial:y?.initialCombos,skyfall:y?.skyfallCombos,
    rank:y?.rank,path:y?.path};
}
export function report(run){
  const spec={names,title,version:"V8",description:"九組消融比較",
    extra:[["r132","v51"],["r159","r52"],["bound","pure"],["guided","bound"],["reach","guided"],["guided","r132"]],
    note:"每組 "+run.reps+" 次，並行數 "+run.workers+"。H、I 使用同一候選。H 對 G 量測學習，I 對 H 量測動態分配。"};
  const all=summarize({...run,results:run.results.map(r=>({...r,group:"all"}))},{...spec,groups:{all:"合計"}});
  const prior=summarize({...run,results:run.results.filter(r=>r.group!=="new8").map(r=>({...r,group:"prior"}))},
    {...spec,groups:{prior:"既有盤合計"}});
  const separate=summarize(run,{...spec,groups:{original:"原盤",fresh:"V6.2 新增盤",unseen:"V6.3 新增盤",new7:"V7 新盤",new8:"V8 新盤"}});
  const timing=["","## 搜尋診斷","","|上限|版本|最長 ms|超時逾 5%|引導展開|盤面命中|刪除迴圈|重接成功|結構評估|額外排名狀態|前段評分|排除目標次數|查詢可行／不可行／未知|",
    "|---|---|"+"---:|".repeat(11)];
  for(const cap of [30,80])for(const [i,name] of names.entries()){
    const rows=run.results.filter(r=>r.cap===cap&&r.name===name);
    const sum=fn=>rows.reduce((n,r)=>n+(fn(r)??0),0);
    const fields=[cap,title[i],Math.max(...rows.map(r=>r.elapsed)),sum(r=>+(r.elapsed>run.ms*1.05))];
    if(i>=1)fields.push(sum(r=>r.expanded),sum(r=>r.cache?.hits),sum(r=>r.paths?.loops),
      sum(r=>r.paths?.replayed),sum(r=>r.layouts),sum(r=>r.ranked),sum(r=>r.front),sum(r=>r.bounds?.skipped));
    else fields.push(...Array(8).fill("—"));
    fields.push(i<4?"—":["SAT","UNSAT","UNKNOWN"].map(status=>sum(r=>r.queries?.filter(q=>q.status===status).length)).join("/"));
    timing.push("|"+fields.join("|")+"|");
  }
  timing.push("","各計數涵蓋整個搜尋過程，可能包含未成為最終答案的候選。H、I 組各任務權重為 "+JSON.stringify(run.trust)+"。");
  if(!run.trust?.some(x=>x>0))timing.push("可達性權重全為零，H 與 G 差異不能歸因於模型。");
  return all.replace("關閉首消目標","依各盤設定首消目標")+prior.slice(prior.indexOf("## "))+separate.slice(separate.indexOf("## "))+timing.join("\n")+"\n";
}
