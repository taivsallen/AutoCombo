import {compare,better} from "./core.mjs";
import {arms} from "./schedule.mjs";
export function summary(){
  const refs=new Map(),pairs=new Map(),metrics={},bins={},clusters={},profiles=[];
  function metric(k){
    return metrics[k]??={n:0,verified:0,success:0,ms:0,steps:0,combos:0,expanded:0};
  }
  function add(k,y,ms,expanded){
    const a=metric(k);
    a.n++;a.ms+=ms??0;a.expanded+=expanded??0;
    if(y)a.verified++;
    if(y?.success){a.success++;a.steps+=y.steps;a.combos+=y.combos;}
    return a;
  }
  function paired(k,x,y){
    const a=bins[k]??={win:0,tie:0,loss:0,successDelta:0,both:0,deltaCombo:0,same:0,saved:0};
    a[better(x,y)?"win":better(y,x)?"loss":"tie"]++;
    a.successDelta+=Number(!!x?.success)-Number(!!y?.success);
    if(x?.success&&y?.success){
      a.both++;a.deltaCombo+=x.combos-y.combos;
      if(x.combos===y.combos){a.same++;a.saved+=y.steps-x.steps;}
    }
  }
  function accept(j,r){
    const {stage,id,cap,set,arm}=j,key=id+"@"+cap,tag=[stage,set,cap].join("/");
    if(r.skipped){metric(tag).skipped=(metric(tag).skipped??0)+1;return;}
    if(stage===1){
      const a=refs.get(key)??{id,cap,set,best:null,minSteps:r.minSteps,bounds:r.bounds,exact:!!r.exact};
      if(better(r.best,a.best)){a.best=r.best;a.source=j.key;}
      refs.set(key,a);
      add([tag,arm??"reference",j.ms??""].join("/"),r.best,r.wall,r.stats?.expanded);
    }
    if(stage===2){
      const name=[tag,j.mode,arm].join("/");
      const entry=add(name,r.best,r.wall,r.stats.expanded);
      entry.used=(entry.used??0)+(r.used??0);
      const k=[key,j.mode,j.rep].join("/");
      const group=pairs.get(k)??{};
      group[arm]=r.best;pairs.set(k,group);
      if(Object.keys(group).length===arms.length){
        for(const [n,y] of Object.entries(group))if(n!=="r132")paired([tag,j.mode,n,"r132"].join("/"),y,group.r132);
        for(const n of ["rotation","random","firstK"])paired([tag,j.mode,"learn",n].join("/"),group.learn,group[n]);
        paired([tag,j.mode,"v10","learn"].join("/"),group.v10,group.learn);
        pairs.delete(k);
      }
    }
    if(stage===3)for(const [n,t] of Object.entries(r)){
      const a=add(tag+"/"+n,t.best,t.ms,t.expanded);
      a.hit=(a.hit??0)+Number(t.hit);
      if(n!=="plain")paired(tag+"/"+n,t.best,r.plain.best);
    }
    if(stage===4){
      let prior=r.original;
      for(const t of r.result){
        const k=tag+"/L"+t.level;
        const a=add(k,t.best,t.ms,t.expanded);
        a.saved=(a.saved??0)+t.saved;
        paired(k,t.best,prior);prior=t.best;
      }
    }
    if(stage===5){
      if(j.exact){
        paired(tag+"/plain",r.baseline.best,r.reference);paired(tag+"/guide",r.guided.best,r.reference);
      }else{
        const k=[tag,j.level,j.when].join("/");
        const a=add(k,r.best,r.ms,r.expanded);
        for(const f of ["rejected","witnessRejected","witnessChecks","assessed","removed"])a[f]=(a[f]??0)+(r.guide?.[f]??0);
        if(!j.level)pairs.set("g"+key,r.best);
        else paired(k,r.best,pairs.get("g"+key));
      }
    }
    if(stage===6){
      const origin=r.starts.find(x=>x.selected);
      if(origin)paired(tag+"/origin",r.starts.map(x=>x.best).filter(Boolean).sort(compare)[0],origin.best);
    }
    if(stage===6)for(const p of r.points){
      const k=tag+"/"+p.kind+"/"+(p.depth<5?"early":"late");
      for(const t of p.choices)add(k,t.best,0,t.expanded);
      const y=p.choices.find(x=>x.selected);
      if(y){
        const best=p.choices.map(t=>t.best).filter(Boolean).sort(compare)[0];
        paired(k,best,y.best);
        if(p.firstLossParent)paired(tag+"/firstLoss",best,y.best);
      }
    }
    if(stage===7)for(const [name,x] of Object.entries(r.summary)){
      const a=clusters[tag+"/"+name]??={higherWins:0,lowerWins:0,tie:0};
      for(const f of Object.keys(a))a[f]+=x[f];
    }
    if(stage===8)profiles.push({key:j.key,...r});
  }
  const snapshot=()=>({references:[...refs.values()],metrics,paired:bins,clusters,profiles});
  return {accept,snapshot,refs};
}
