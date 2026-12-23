import {schedule as previous,trial as legacy} from "../v9/suite.mjs";
import {compare} from "../unified/solver.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {added} from "./boards.mjs";
import {searchV10} from "./search.mjs";
export const standard=["r132","domain","learn10","v10"];
export const extended=[...standard,"r52","r159","r20","v9","firstK","dense","forced"];
export function schedule(smoke=false,reps=1,quick=false,names=standard){
  const old=previous(false).filter(j=>j.name==="r132"&&j.options.maxSteps===30);
  old.push(...added.map(options=>({options,group:"new10"})));
  const jobs=[];
  for(let rep=1;rep<=reps;rep++)for(const [i,{options:raw,group}] of old.entries()){
    if(smoke&&i!==0&&i!==64)continue;
    if(quick&&!(i<64?i%16===0||i%16===5||i%16===10:i%4===0))continue;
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
export const fixturesForReport=jobs=>jobs.filter(j=>j.rep===1&&j.name==="r132").map(j=>j.options);
export async function trial(players,job,ms){
  const {name,options:o,seed}=job;
  if(["r132","r52","r159","r20","v9"].includes(name))return legacy(players,job,ms);
  if(!extended.includes(name))throw Error("Invalid arm");
  const p=players.v51,m=players.v10;
  const model=name==="domain"?null:["firstK","forced","dense"].includes(name)?
    {...m,trust:1,firstK:name==="firstK"}:m;
  const q={board:o.board,options:o,priority:o.priority,seed,maxNodes:50000};
  const start=performance.now();
  const r=await searchV10(q,p.session,{ms,model,valueModel:p.value,domains:name!=="learn10",adaptive:name!=="dense"});
  const elapsed=Math.round(performance.now()-start);
  const all=verified(o,r.candidates,true),y=all[0];
  return {combos:y?.combos??null,steps:y?.steps??null,success:y?.success??false,
    elapsed,verified:all.length,...r.stats,initial:y?.initialCombos,skyfall:y?.skyfallCombos,
    rank:y?.rank,path:y?.path};
}

export function report(run){
  const lines=["# V10 R"+run.round+" 與 R132 同盤比較","",
    "每次 "+run.ms+" ms，並行數 "+run.workers+"，候選信任值 "+run.trust+"，冠軍 R"+run.champion+"。",
    "勝負依統一排序。ΔC 為雙方達標時的平均總 Combo 差，省步為雙方達標且同 Combo 時的平均省步。正值較佳。",
    "信任值為零時 learn10 和 v10 關閉救援。forced 強制啟用，dense 每層嘗試，firstK 按原淘汰順序救回。","",
    "|盤組|上限|實驗|對照|勝/平/負|達標差|共同達標|ΔC|同 C 盤|省步|額外模組 ms/勝|",
    "|---|---|---|---|---|---|---|---|---|---|---|"];
  const ratio=(a,b)=>b?(a/b).toFixed(3):"—";
  for(const group of ["全","舊","新"])for(const cap of [30,80]){
    const rows=run.results.filter(r=>r.cap===cap&&(group==="全"||(group==="新")===(r.group==="new10")));
    const pairs=[...run.names.slice(1).map(n=>[n,"r132"]),...run.names.filter(n=>!["v10","r132"].includes(n)).map(n=>["v10",n])];
    if(run.names.includes("forced"))pairs.push(["forced","firstK"],["dense","forced"]);
    for(const [name,ref] of pairs){
      let w=0,l=0,n=0,h=0,c=0,s=0,a=0,b=0,cost=0;
      for(const x of rows.filter(r=>r.name===name)){
        const y=rows.find(r=>r.name===ref&&r.rep===x.rep&&r.id===x.id);
        const z=x.verified&&y.verified?compare(x,y):Number(!!y.verified)-Number(!!x.verified);
        w+=+(z<0);l+=+(z>0);n++;h+=x.success-y.success;
        cost+=(x.rescueMs??0)+(x.domainMs??0);
        if(x.success&&y.success){
          a++;c+=x.combos-y.combos;
          if(x.combos===y.combos){b++;s+=y.steps-x.steps;}
        }
      }
      lines.push("|"+[group,cap,name,ref,[w,n-w-l,l].join("/"),h,a,ratio(c,a),b,ratio(s,b),
        name==="v10"&&ref==="r132"?ratio(cost,w):"—"].join("|")+"|");
    }
  }
  lines.push("","額外模組成本除以勝場只描述總成本，不能歸因單一勝場。展開僅計引導搜尋，耗時含整體搜尋。","","|上限|版本|達標/盤|平均 ms|超時 >5%|展開/ms|推論 ms|限制 ms|排除位置|降權|救援 ms|介入層|評分|救回|最佳解含救回前綴盤數|",
    "|"+"---|".repeat(15));
  for(const cap of [30,80])for(const name of run.names){
    const rows=run.results.filter(r=>r.cap===cap&&r.name===name);
    const sum=f=>rows.reduce((n,r)=>n+Number(f(r)??0),0);
    const ms=sum(r=>r.elapsed);
    lines.push("|"+[cap,name,sum(r=>r.success)+"/"+rows.length,ratio(ms,rows.length),sum(r=>r.elapsed>run.ms*1.05),
      ratio(sum(r=>r.expanded),ms),...["inferenceMs","domainMs","removed","penalized","rescueMs","interventions","ranked","rescued"].map(k=>Math.round(sum(r=>r[k]))),
      sum(r=>r.onBest>0)].join("|")+"|");
  }
  return lines.join("\n")+"\n";
}
