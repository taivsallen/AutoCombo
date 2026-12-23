import {fresh} from "./boards.mjs";
import {ids,runTrial} from "../v51/trial.mjs";
import {fixtures} from "../unified/routes/fixtures.mjs";
import {compare} from "../unified/solver.mjs";

export const names=["v51","r3","r13","noHorizon","noReverse","base62","v62"];
const title=["V5.1 R132","V6.1 R3","V6.1 R13","R13 關閉多尺度","R13 關閉重新反推","V6.2 沿用 R132","V6.2 完整"];

export function schedule(smoke){
  const old=ids.map(id=>fixtures.find(f=>f.options.id===id).options);
  const jobs=[];
  for(let rep=1;rep<=(smoke?1:3);rep++){
    for(const [i,raw] of [...old,...fresh].entries()){
      if(smoke&&i%8)continue;
      for(const maxSteps of [30,80]){
        const options={...raw,maxSteps,priority:"combo",initTargetCombo:null};
        for(let j=0;j<7;j++){
          const name=names[(j+i+2*(rep-1)+Number(maxSteps===80)*3)%7];
          jobs.push({name,options,rep,seed:20261216+rep,group:i<8?"original":"fresh"});
        }
      }
    }
  }
  return jobs;
}

export function settings(name,players){
  const key=["noHorizon","noReverse"].includes(name)?"r13":name==="base62"?"v51":name;
  const p=players[key],v62=["base62","v62"].includes(name);
  return {engine:name==="v51"?"v51":"v61",model:p.session,
    config:{v62,valueModel:p.value,horizon:name==="noHorizon"?undefined:p.horizon,
      table:v62?players.v62.table:p.table,spatial:p.cnn,noReverse:name==="noReverse"}};
}
export function trial(players,job,ms){
  const {engine,model,config}=settings(job.name,players);
  return runTrial(engine,job.options,ms,model,{...config,seed:job.seed});
}
const sum=a=>a.reduce((s,x)=>s+x,0);
const avg=a=>a.length?(sum(a)/a.length).toFixed(3):"—";
const tally=a=>[1,0,-1].map(s=>a.filter(x=>Math.sign(x)===s).length).join("/");
export function report(run,spec){
  return summarize(run,spec??{names,title,version:"V6.2",description:"七組消融比較",
    groups:{original:"原盤",fresh:"新盤"},note:"原盤和新盤分開統計。兩組 V6.2 共用調度表，沿用 R132 組關閉新權重。",
    extra:[["r13","r3"],["r13","noHorizon"],["r13","noReverse"],["base62","v51"]]});
}
function summarize(run,{names,title,version,description,groups,note,extra}){
  const label=k=>title[names.indexOf(k)],subject=names.at(-1);
  const text=["# "+version+" "+description+(run.smoke?"（短測）":""),
    "每次 "+run.ms+" ms，關閉首消目標，保留符石與盾。"+version+" R"+run.round+
    (run.promoted?" 已":" 未")+"晉升。各組輪換順序，同盤同次共用種子。平均只計合法解，Combo 淨增只計雙方全達成，省步只計雙方全達成且同 Combo。重複測量不代表獨立盤面。",
    note+"總計重播 "+sum(run.results.map(x=>x.verified))+" 條路徑。"];
  for(const group of Object.keys(groups))for(const cap of [30,80]){
    const rows=run.results.filter(r=>r.group===group&&r.cap===cap);
    const cases=new Map();
    for(const r of rows){
      const key=r.id+" #"+r.rep;
      if(!cases.has(key))cases.set(key,{});
      const c=cases.get(key);
      if(c[r.name]||c.seed!=null&&r.seed!==c.seed)throw Error("Pairing mismatch");
      c.seed=r.seed;c[r.name]=r;
    }
    const pairs=[...cases.values()];
    if(!pairs.length||pairs.some(c=>names.some(k=>!c[k])))throw Error("Incomplete group");
    text.push("","## "+groups[group]+" "+cap+" 步","",
      "|版本|全達成|無解|平均 Combo|平均步數|平均 ms|","|---|---:|---:|---:|---:|---:|");
    for(const key of names){
      const list=pairs.map(c=>c[key]),valid=list.filter(r=>r.verified);
      text.push("|"+[label(key),valid.filter(r=>r.success).length+"/"+list.length,list.length-valid.length,
        avg(valid.map(r=>r.combos)),avg(valid.map(r=>r.steps)),avg(list.map(r=>r.elapsed))].join("|")+"|");
    }
    text.push("","|左方對右方|勝平負|Combo 增同減|淨增|同 C 短同長|省步|","|---|---:|---:|---:|---:|---:|");
    for(const [a,b] of [...names.slice(0,-1).map(n=>[subject,n]),...extra]){
      const both=pairs.filter(c=>c[a].success&&c[b].success);
      const gain=both.map(c=>c[a].combos-c[b].combos);
      const saved=both.filter(c=>c[a].combos===c[b].combos).map(c=>c[b].steps-c[a].steps);
      const wins=pairs.map(c=>c[a].verified&&c[b].verified?compare(c[b],c[a]):+!!c[a].verified-Number(!!c[b].verified));
      text.push("|"+[label(a)+" 對 "+label(b),tally(wins),tally(gain),gain.length?sum(gain):"—",tally(saved),saved.length?sum(saved):"—"].join("|")+"|");
    }
    text.push("","|盤面及次數|"+title.join("|")+"|","|---|"+"---:|".repeat(names.length));
    for(const [id,c] of cases)text.push("|"+id+"|"+names.map(k=>c[k].verified?c[k].combos+"/"+c[k].steps+(c[k].success?"":"*"):"無解").join("|")+"|");
    text.push("","每格為 Combo／步數，星號表示部分達成。","",
      "|"+version+" 階段|次數|改善|增加 Combo 次數|縮步次數|總 ms|平均重複比例|","|---|---:|---:|---:|---:|---:|---:|");
    const stages=pairs.flatMap(c=>c[subject].stages??[]);
    for(const arm of new Set(stages.map(s=>s.arm))){
      const t=stages.filter(s=>s.arm===arm);
      text.push("|"+[arm,t.length,t.filter(s=>s.improved).length,t.filter(s=>s.delta.kind==="combo").length,
        t.filter(s=>s.delta.kind==="steps").length,Math.round(sum(t.map(s=>s.ms))),avg(t.filter(s=>s.samples).map(s=>s.overlap))].join("|")+"|");
    }
  }
  return text.join("\n")+"\n";
}
