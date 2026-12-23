import {makePlan} from "../unified/plan.mjs";
import {space,pathOf,distance} from "../unified/routes/moves.mjs";
import {evaluator} from "../unified/solver.mjs";
import {order,random} from "../unified/learning/explore.mjs";
import {collect} from "../v62/objective.mjs";
import {labels} from "../v61/horizon.mjs";
import {archive} from "./states.mjs";

// Sample same-depth branches. Every competing state gets the same number of
// child attempts and rollout depth, independent of its original winning route.
export function relabel(o,routes,split,seed,quota=32){
  const plan=makePlan(o.board,o),g=space(plan),check=evaluator(plan);
  const tt=archive(o,g,check.verify,true);tt.attach(g);
  const old=collect(o,plan,routes[0],split),fresh=collect(o,plan,routes[0],split);
  const levels=new Map(),higher=(a,b)=>order(o,a,b)<0;
  const horizons=labels(o,routes,(s,y)=>{
    if(!levels.has(s.depth))levels.set(s.depth,[]);
    levels.get(s.depth).push({s,y});
  });
  const selected=[...levels.values()].filter(list=>list.length>=2);
  // Disagreements and widely separated outcomes get priority.
  for(const list of selected)list.sort((a,b)=>order(o,a.y,b.y));
  const spread=a=>+(higher(a[0].y,a.at(-1).y));
  selected.sort((a,b)=>spread(b)-spread(a)||b.length-a.length);
  const backup=new Map(),examples=[];
  let attempts=0,improved=0,winner=null;
  for(const list of selected.slice(0,8)){
    for(const item of [list[0],list.at(-1)]){
      const {s,y}=item;

      const rand=random((seed+s.depth*997)>>>0);
      let best=null,t=s;
      const dist=id=>distance(id,g.end,plan.limits.percent>0);
      for(let i=0;i<quota;i++){
        const ns=g.neighbors[t.at];
        const closer=g.end===undefined?[]:ns.filter(id=>id>=6&&dist(id)<dist(t.at));
        const moves=closer.length&&rand(4)!==0?closer:ns;
        const u=g.step(t,moves[rand(moves.length)]);
        attempts++;
        if(!u){t=s;continue;}
        if(g.releasable(u)){
          const z=check.verify(pathOf(u));
          if(z.legal&&(!best||higher(z,best)))best=z;
        }
        t=u.stop||u.depth-s.depth>=12||u.depth===o.maxSteps?s:u;
      }
      examples.push(item);
      if(!best)continue;
      if(!winner||higher(best,winner))winner=best;
      tt.backup(best);
      const ids=best.path.map(p=>6*p.r+p.c);
      let prefix=g.roots.find(r=>r.at===ids[0]);
      for(let i=0;i<ids.length-1;i++){
        const key=tt.key(prefix),prev=backup.get(key);
        if(!prev||higher(best,prev.y))backup.set(key,{y:best,tail:best.path.slice(i+1)});
        prefix=g.step(prefix,ids[i+1]);
      }
    }
  }
  for(let i=0;i<examples.length;i+=2){
    const pair=examples.slice(i,i+2).map(({s,y})=>{
      const tail=backup.get(tt.key(s))?.tail;
      return {s,y,z:tail&&check.verify(pathOf(s).concat(tail))};
    });
    // Never substitute a teacher result when one rollout had no legal release.
    if(pair.some(e=>!e.z?.legal))continue;
    for(const {s,y,z} of pair){
      if(higher(z,y))improved++;
      old.observe(s,y);
      fresh.observe(s,z);
    }
  }
  return {horizons,old:old.finish(),fresh:fresh.finish(),attempts,improved,winner};
}
