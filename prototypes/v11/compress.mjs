import {compare,ids,distance,pop} from "./core.mjs";
import {beam} from "./beam.mjs";
import {boardKey} from "../unified/routes/moves.mjs";

const positions=t=>boardKey(t.cells)+":"+t.at+":"+t.top+":"+t.stop;
export function compress(c,ref,value,{attempts=30000,nodes=20000}={}){
  const {g,plan}=c;
  const initial=c.check(ids(ref));
  if(!initial||compare(initial,ref))throw Error("Compression reference mismatch");
  let y=initial;
  const result=[];
  for(let level=1;level<=6;level++){
    const start=performance.now(),before=y;
    let trials=0,expanded=0;
    function take(z){
      if(z&&z.steps<y.steps&&compare(z,y)<=0){y=z;return true;}
      return false;
    }
    function rewrite(){
      const path=ids(y),states=c.trace(path);
      for(let span=level===1?2:path.length-1;span>=2;span--){
        for(let i=0,j=span;j<path.length;i++,j++){
          if(trials+expanded>=attempts)return false;
          const a=states[i],b=states[j];
          const test=mid=>{trials++;return take(c.check([...path.slice(0,i+1),...mid,...path.slice(j+1)]));};
          if(level<=2){
            if(level===1&&path[i]!==path[j])continue;
            if(positions(a)===positions(b)&&test([]))return true;
            continue;
          }
          // Short connectors preserve the splice coordinate. L3 also
          // preserves state. L4 may rearrange beads if the suffix still works.
          if(level===3&&span>8)continue;
          const max=Math.min(level===3?4:5,span-1);
          const diag=plan.limits.percent>0;
          if(distance(a.at,b.at,diag)>max)continue;
          const mid=[];
          function walk(s){
            if(s.at===b.at&&(level===4||positions(s)===positions(b))&&test(mid))return true;
            if(s.stop||mid.length>=max)return false;
            for(const to of g.neighbors[s.at]){
              if(trials+expanded>=attempts)return false;
              if(distance(to,b.at,diag)>max-mid.length-1)continue;
              expanded++;
              const t=g.step(s,to);
              if(!t)continue;
              mid.push(to);
              if(walk(t))return true;
              mid.pop();
            }
            return false;
          }
          if(walk(a))return true;
        }
      }
      return false;
    }
    if(level<=4){
      while(y.steps>1&&trials+expanded<attempts&&rewrite()){}
    }else if(y.steps>1){
      const goal=c.groups(c.trace(ids(y)).at(-1));
      const key=gs=>gs.map(g=>[g.wave,g.orb,g.mask].join("/")).sort().join(",");
      const shape=key(goal);
      const strict=level===5;
      // Retain original limits during replay, in particular diagonal fractions.
      for(const width of [32,96,192]){
        if(y.steps<=1)break;
        const r=beam(c,{limit:y.steps-1,width,nodes,value,
          accept:(_,t)=>!strict||key(t.groups)===shape,
          objective:strict?t=>-12*goal.reduce((s,g)=>s+(g.wave?0:pop(g.mask&~t.bits[g.orb])),0):null});
        expanded+=r.expanded;
        if(r.best)take(c.check(ids(r.best)));
      }
    }
    result.push({level,trials,expanded,ms:performance.now()-start,saved:before.steps-y.steps,
      comboDelta:y.combos-before.combos,best:c.pack(y)});
  }
  return {original:c.pack(initial),result};
}
