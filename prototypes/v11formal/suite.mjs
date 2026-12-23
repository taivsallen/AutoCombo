import {testBoards,boards} from "./data.mjs";
import {searchV11} from "./search.mjs";
import {trial as legacy} from "../v9/suite.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {compare} from "../unified/solver.mjs";
export const standard=["r132","fixed","fast","short","shape","dynamic","v11"];
export const extended=[...standard,"l3","forced","v10"];
export function schedule(smoke=false,reps=1,quick=false,names=standard,known=false){
  const jobs=[];
  const list=known?boards.filter(b=>b.set==="known"):testBoards;
  for(let rep=1;rep<=reps;rep++)for(const [i,b] of list.entries()){
    if(smoke&&i!==0&&i!==80||quick&&i%8!==Math.floor(i/8)%8)continue;
    for(const maxSteps of known?[b.o.maxSteps]:[30,80]){
      const options={...b.o,priority:"combo",maxSteps};
      for(let k=0;k<names.length;k++){
        const name=names[(k+i+3*(rep-1)+Number(maxSteps===80)*2)%names.length];
        jobs.push({name,options,rep,seed:12000+boards.indexOf(b)+(rep-1)*1000,group:b.set});
      }
    }
  }
  return jobs;
}
export const fixturesForReport=jobs=>jobs.filter(j=>j.rep===1&&j.name==="r132").map(j=>j.options);
export async function trial(players,job,ms){
  const {name,options:o,seed}=job;
  if(name==="r132")return legacy(players,job,ms);
  if(name==="v10"){
    const {trial}=await import("../v10/suite.mjs");
    return trial(players,job,ms);
  }
  if(!extended.includes(name))throw Error("Unknown arm "+name);
  const p=players.v51,m=players.v11;
  const dynamic=["dynamic","v11","forced"].includes(name);
  const config={ms,valueModel:p.value,fast:name!=="fixed",shrink:!["fixed","fast"].includes(name),l5:name!=="l3",
    structure:dynamic||name==="shape",dynamic,
    model:name==="forced"?{...m,trust:1}:name==="v11"?m:null};
  const start=performance.now();
  const r=await searchV11({board:o.board,options:o,priority:"combo",seed,maxNodes:50000},p.session,config);
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true),y=all[0];
  return {combos:y?.combos??null,steps:y?.steps??null,success:y?.success??false,elapsed,
    verified:all.length,...r.stats,initial:y?.initialCombos,skyfall:y?.skyfallCombos,rank:y?.rank,path:y?.path};
}
export function report(run){
  const lines=["# V11 R"+run.round+" 同盤比較","",
    "每次 "+run.ms+" ms，每盤 "+run.reps+" 次，並行 "+run.workers+"。候選信任值 "+run.trust+"，冠軍 R"+run.champion+"。",
    "信任值為零時 v11 關閉模型。ΔC 限共同達標，省步限共同達標且同總 Combo。正值較好。","",
    "|盤組|步限|實驗|對照|勝/平/負|達標差|共同達標|ΔC|同 C|平均省步|",
    "|---|---|---|---|---|---|---|---|---|---|"];
  const ratio=(a,b)=>b?(a/b).toFixed(3):"—";
  const pairs=run.names.slice(1).map(n=>[n,"r132"]);
  for(const [i,n] of standard.entries())if(i>1)pairs.push([n,standard[i-1]]);
  if(run.names.includes("forced"))pairs.push(["l3","fast"],["short","l3"],["forced","dynamic"],["v11","v10"]);
  for(const group of ["all",...new Set(run.results.map(r=>r.group))])for(const cap of [30,80]){
    const rows=run.results.filter(r=>r.cap===cap&&(group==="all"||r.group===group));
    const table=new Map(rows.map(r=>[[r.name,r.id,r.rep].join("/"),r]));
    for(const [a,b] of pairs){
      let w=0,l=0,n=0,h=0,c=0,s=0,u=0,v=0;
      for(const x of rows.filter(r=>r.name===a)){
        const y=table.get([b,x.id,x.rep].join("/"));
        const z=x.verified&&y.verified?compare(x,y):Number(!!y.verified)-Number(!!x.verified);
        w+=+(z<0);l+=+(z>0);n++;h+=x.success-y.success;
        if(x.success&&y.success){
          u++;c+=x.combos-y.combos;
          if(x.combos===y.combos){v++;s+=y.steps-x.steps;}
        }
      }
      if(n)lines.push("|"+[group,cap,a,b,[w,n-w-l,l].join("/"),h,u,ratio(c,u),v,ratio(s,v)].join("|")+"|");
    }
  }
  lines.push("","|步限|版本|達標/盤|平均 ms|超時 >5%|展開/ms|推論 ms|結構評分數|續搜數|模型評分數|替換數|L3省步|L5省步|",
    "|"+"---|".repeat(13));
  for(const cap of [30,80])for(const name of run.names){
    const rows=run.results.filter(r=>r.cap===cap&&r.name===name);
    const sum=f=>rows.reduce((n,r)=>n+Number(f(r)??0),0);
    const ms=sum(r=>r.elapsed);
    lines.push("|"+[cap,name,sum(r=>r.success)+"/"+rows.length,ratio(ms,rows.length),sum(r=>r.elapsed>run.ms*1.05),
      ratio(sum(r=>r.expanded),ms),...["inferenceMs","structures","lookahead","predictions","promoted"].map(k=>Math.round(sum(r=>r[k]))),
      ...[3,5].map(l=>sum(r=>r.rewrite?.find(t=>t.level===l)?.saved))].join("|")+"|");
  }
  lines.push("","省步診斷為各縮路階段的局部收益，最終成績請看配對表。");
  if(run.results.some(r=>r.group==="known")){
    lines.push("","## 已知十組消除見證");
    for(const n of run.names)for(const cap of [30,80]){
      const rows=run.results.filter(r=>r.name===n&&r.cap===cap);
      lines.push("",n+" 在 "+cap+" 步內取得十組消除 "+rows.filter(r=>r.success&&r.combos===10).length+" / "+rows.length);
    }
  }
  return lines.join("\n")+"\n";
}
