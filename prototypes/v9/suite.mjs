import {schedule as previous} from "../v8/suite.mjs";
import {report as summarize} from "../v62/suite.mjs";

import {compare as rank} from "../unified/solver.mjs";
const compare=(a,b)=>a?.rank?rank(a,b):1;
import {verified} from "../unified/routes/fixtures.mjs";
import {searchV64} from "../v64/search.mjs";

import {added} from "./boards.mjs";
import {searchV7} from "../v7/search.mjs";
import {searchV8} from "../v8/search.mjs";
import {searchV9} from "./search.mjs";
import {active} from "./models.mjs";
export const names=["r132","r52","r159","r20","raw","cal","pareto","cursor","shared","learn","v9"];
const title=["A Web R132","B V7 R52","C V7 R159","D V8 R20","E R20 原值啟用","F R20 校正","G 加 Pareto","H 加游標下界","I 跨步限共享","J V9 學習","K 加分支保留"];
export function schedule(smoke=false,reps=1){
  const old=previous(false).filter(j=>j.name==="r132"&&j.options.maxSteps===30);
  old.push(...added.map(options=>({options,group:"new9"})));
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
export const fixturesForReport=jobs=>jobs.filter(j=>j.rep===1&&j.name===names[0]).map(j=>j.options);
export function settings(name,players){
  if(!names.includes(name))throw Error("Unknown V9 group");
  const p=players.v51,config={valueModel:p.value};
  if(name==="r132")return {model:p.session,engine:"v64",config:{...config,structure:false}};
  if(["r52","r159"].includes(name))return {model:p.session,engine:"v7",config:{...config,residual:players[name]}};
  if(["r20","raw","cal"].includes(name))return {model:p.session,engine:"v8",
    config:{...config,model:name==="r20"?players.r20:active(players.r20,name==="cal")}};
  return {model:p.session,engine:"v9",config:{...config,pareto:true,cursor:name!=="pareto",
    share:["shared","learn","v9"].includes(name),keep:name==="v9",
    model:["learn","v9"].includes(name)?players.v9:active(players.r20)}};
}
export async function trial(players,{name,options:o,seed},ms){
  const {model,engine,config}=settings(name,players);
  const q={board:o.board,options:o,priority:o.priority,seed,maxNodes:50000};
  const start=performance.now();
  const r=await (engine==="v64"?searchV64:engine==="v7"?searchV7:engine==="v8"?searchV8:searchV9)(q,model,{...config,ms});
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true),y=all[0];
  return {combos:y?.combos??null,steps:y?.steps??null,success:y?.success??false,
    elapsed,verified:all.length,...r.stats,initial:y?.initialCombos,skyfall:y?.skyfallCombos,
    rank:y?.rank,path:y?.path};
}
export function report(run){
  const spec={names,title,version:"V9",description:"十一組消融比較",
    extra:[["raw","r20"],["cal","raw"],["cal","r20"],["pareto","cal"],["cursor","pareto"],["shared","cursor"],["learn","shared"],["shared","r132"]],
    note:"每組 "+run.reps+" 次，並行數 "+run.workers+"。J、K 共用完成篩選的候選。K 對 J 隔離分支保留。"};
  const all=summarize({...run,results:run.results.map(r=>({...r,group:"all"}))},{...spec,groups:{all:"合計"}});
  const prior=summarize({...run,results:run.results.filter(r=>r.group!=="new9").map(r=>({...r,group:"prior"}))},
    {...spec,groups:{prior:"既有盤合計"}});
  const separate=summarize(run,{...spec,groups:{original:"原盤",fresh:"V6.2 新增盤",unseen:"V6.3 新增盤",new7:"V7 新盤",new8:"V8 新盤",new9:"V9 新盤"}});
  const timing=["","## 搜尋診斷","","|上限|版本|最長 ms|超時逾 5%|引導展開|盤面命中|刪除迴圈|重接成功|結構評估|額外排名狀態|前段評分|排除目標次數|查詢可行／不可行／未知|游標額外排除|MST 計算|前沿名額|重接前綴|救回分支|",
    "|---|---|"+"---:|".repeat(16)];
  for(const cap of [30,80])for(const [i,name] of names.entries()){
    const rows=run.results.filter(r=>r.cap===cap&&r.name===name);
    const sum=fn=>rows.reduce((n,r)=>n+(fn(r)??0),0);
    const fields=[cap,title[i],Math.max(...rows.map(r=>r.elapsed)),sum(r=>+(r.elapsed>run.ms*1.05))];
    fields.push(sum(r=>r.expanded),sum(r=>r.cache?.hits),sum(r=>r.paths?.loops),
      sum(r=>r.paths?.replayed),sum(r=>r.layouts),sum(r=>r.ranked),sum(r=>r.front),sum(r=>r.bounds?.skipped));
    fields.push(i<3?"—":["SAT","UNSAT","UNKNOWN"].map(status=>sum(r=>r.queries?.filter(q=>q.status===status).length)).join("/"));
    fields.push(sum(r=>r.bounds?.cursor),sum(r=>r.bounds?.mst),sum(r=>r.pareto),sum(r=>r.reused),sum(r=>r.rescued));
    timing.push("|"+fields.join("|")+"|");
  }
  timing.push("","各計數涵蓋整個搜尋過程，可能包含未成為最終答案的候選。J、K 組各任務權重為 "+JSON.stringify(run.trust)+"。");
  timing.push("分支保留權重 "+run.keepTrust+"。權重為零時 K 和 J 相同，差異來自計時波動。");
  for(const [i,name] of names.entries()){
    const old=run.results.filter(r=>r.name===name&&r.cap===30&&r.success);
    const regressions=old.filter(r=>compare(run.results.find(s=>s.id===r.id&&s.rep===r.rep&&s.name===name&&s.cap===80),r)>0);
    timing.push("",title[i]+" 80 步輸給同盤 30 步共 "+regressions.length+" 次，30 步達成 "+old.length+" 次。");
  }
  return all.replace("關閉首消目標","依各盤設定首消目標")+prior.slice(prior.indexOf("## "))+separate.slice(separate.indexOf("## "))+timing.join("\n")+"\n";
}
