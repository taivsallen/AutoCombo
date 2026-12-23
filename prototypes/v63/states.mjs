import {point,pathOf} from "../unified/routes/moves.mjs";
import {order} from "../unified/learning/explore.mjs";

// One table per puzzle. Never reuse legality or continuations across step caps.
export function archive(o,graph,verify,feedback,limit=32000){
  const entries=new Map(),roots=new Map(graph.roots.map(s=>[s.at,s]));
  const stats={hits:0,evaluations:0,links:0,backups:0,replays:0};
  const key=s=>graph.key(s)+String.fromCharCode(s.depth,s.diag);
  function entry(s){
    const k=key(s);
    let e=entries.get(k);
    if(!e){
      if(entries.size>=limit){
        for(const id of entries.keys()){
          entries.delete(id);
          if(entries.size<=limit*.7)break;
        }
      }
      entries.set(k,e={});
    }
    return e;
  }
  function attach(g){
    const step=g.step;
    g.step=(s,to)=>{
      const e=entry(s);
      const edges=e.edges??=new Map();
      if(edges.has(to)){
        stats.hits++;
        const t=edges.get(to);
        return t?{...t,path:s.path+String.fromCharCode(to)}:null;
      }
      const t=step(s,to);
      if(!t||stats.links<limit*3){edges.set(to,t?{...t}:null);stats.links++;}
      return t;
    };
  }
  function evaluate(s,compute){
    const e=entry(s);
    if(!e.result){stats.evaluations++;e.result=compute();}
    else stats.hits++;
    // Search writes the path length into rank.
    return {...e.result,ev:{...e.result.ev,rank:e.result.ev.rank.slice()}};
  }
  function backup(y){
    if(!feedback||!y.legal)return;
    const ids=y.path.map(p=>6*p.r+p.c);
    let s=roots.get(ids[0]);
    for(let i=0;s&&i<ids.length-1;i++){
      const e=entry(s);
      if(!e.best||order(o,y,e.best)<0){
        e.best=y;e.tail=ids.slice(i+1);stats.backups++;
      }
      s=graph.step(s,ids[i+1]);
    }
  }
  function value(s,offer){
    if(!feedback)return 0;
    const e=entries.get(key(s));
    if(!e?.best)return 0;
    if(offer&&e.tried!==e.best){
      e.tried=e.best;
      const path=pathOf(s).concat(e.tail.map(point));
      const y=verify(path);
      if(y.legal){stats.replays++;offer(y);}
    }
    return 10+12*Number(e.best.success)+2*e.best.combos-.25*e.tail.length;
  }
  return {attach,evaluate,backup,value,stats,key};
}
