import {makePlan} from "../unified/plan.mjs";
import {space,pathOf,distance,boardKey} from "../unified/routes/moves.mjs";
import {evaluator} from "../unified/solver.mjs";
import {order,random} from "../unified/learning/explore.mjs";
import {collect} from "../v62/objective.mjs";
import {labels} from "../v61/horizon.mjs";

// A label is a witnessed lower bound on attainable quality. This table is
// local to one board, goal order and cap. Equal depth alone is insufficient.
export function stateKey(g,s){
  return g.history?s.path:boardKey(s.cells)+String.fromCharCode(s.at,+s.top,+s.stop,s.depth,s.diag);
}
export function relabel(o,routes,split,seed,quota=32,previous=[]){
  const plan=makePlan(o.board,o),g=space(plan),check=evaluator(plan);
  const cmp=(a,b)=>order(o,a,b);
  const fresh=collect(o,plan,routes[0],split),levels=new Map(),best=new Map();
  const stats={attempts:0,invalid:0,releases:0,noRelease:0,weaker:0,improved:0,retained:0};
  const evidence=[],witnesses=[];
  let winner=null;
  function remember(s,y){
    const key=stateKey(g,s),old=best.get(key);
    if(!old||cmp(y,old)<0)best.set(key,y);
  }
  function recover(s){
    const known=best.get(stateKey(g,s));
    if(!known)return null;
    const z=check.verify(pathOf(s).concat(known.path.slice(s.depth+1)));
    if(!z.legal)throw Error("Incompatible training continuation");
    return z;
  }
  // Re-verify earlier witnesses under this plan before including them.
  const extra=previous.map(p=>check.verify(p)).filter(y=>y.legal)
    .map(y=>({...y,path:y.path.map(({r,c})=>[r,c])}));
  labels(o,[...routes,...extra],(s,y)=>{
    remember(s,y);
    if(!levels.has(s.depth))levels.set(s.depth,new Map());
    levels.get(s.depth).set(stateKey(g,s),s);
  });
  const pairs=[];
  for(const level of levels.values()){
    if(level.size<2)continue;
    const list=[...level.values()].map(s=>({s,y:recover(s)})).sort((a,b)=>cmp(a.y,b.y));
    // Prefer close decisions, including alternative ways to get the same Combo.
    const a=list[0],b=list.find(x=>cmp(a.y,x.y)<0)??list[1];
    const priority=Number(cmp(a.y,b.y)!==0)*4+Number(a.y.success===b.y.success)*2
      +Number(a.y.combos===b.y.combos);
    pairs.push({items:[a,b],priority});
  }
  pairs.sort((a,b)=>b.priority-a.priority);
  const selected=pairs.slice(0,8);
  for(const {items} of selected)for(const {s,y} of items){
    const rand=random((seed+s.depth*997)>>>0),dist=id=>distance(id,g.end,plan.limits.percent>0);
    let t=s,found=null,releases=0,invalid=0;
    for(let i=0;i<quota;i++){
      const ns=g.neighbors[t.at],closer=g.end===undefined?[]:ns.filter(id=>dist(id)<dist(t.at));
      const moves=closer.length&&rand(4)!==0?closer:ns;
      const u=g.step(t,moves[rand(moves.length)]);
      if(!u){invalid++;t=s;continue;}
      if(g.releasable(u)){
        const z=check.verify(pathOf(u));
        if(z.legal){
          releases++;
          if(!found||cmp(z,found)<0)found=z;
        }
      }
      t=u.stop||u.depth-s.depth>=12||u.depth===o.maxSteps?s:u;
    }
    stats.attempts+=quota;stats.invalid+=invalid;stats.releases+=releases;
    if(!found)stats.noRelease++;
    else{
      if(cmp(found,y)>0)stats.weaker++;
      if(!winner||cmp(found,winner)<0)winner=found;
      // Back up the same verified result to compatible prefixes only.
      let p=g.roots.find(r=>r.at===found.path[0].r*6+found.path[0].c);
      for(const {r,c} of found.path.slice(1)){
        remember(p,found);
        p=g.step(p,r*6+c);
      }
    }
    evidence.push({prefix:Array.from(s.path,x=>x.charCodeAt(0)),attempts:quota,invalid,releases,
      known:y.rank,explored:found?.rank??null});
  }
  for(const {items} of selected)for(const {s,y} of items){
    const z=recover(s);
    if(cmp(z,y)>0)throw Error("Regressed verified label");
    stats[cmp(z,y)<0?"improved":"retained"]++;
    evidence[witnesses.length].chosen=z.rank;
    witnesses.push(z.path.map(({r,c})=>[r,c]));
    fresh.observe(s,z);
  }
  return {fresh:fresh.finish(),stats,winner,evidence,witnesses};
}
