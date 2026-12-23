import {features} from "../v51/features.mjs";
import {score} from "./models.mjs";
import {boardKey} from "../unified/routes/moves.mjs";
import {masks} from "../v4/bits.mjs";

export const encode=path=>String.fromCharCode(...path.map(p=>Array.isArray(p)?6*p[0]+p[1]:6*p.r+p.c));
function vector(plan,t,cache,cut){
  const {ev,affinity}=cache.lookup(t,t.key),a=t.at,b=t.path.charCodeAt(t.depth-1);
  const x=features(plan,t,ev,affinity);
  x.push(t.depth/80,plan.limits.maxSteps/80,(t.score-cut)/80,+t.top,t.diag/30,
    (a%6-b%6),Math.floor(a/6)-Math.floor(b/6),t.cells[a]%10/5);
  for(const i of [a-6,a+6,a%6?a-1:-1,a%6<5?a+1:-1])
    x.push(+(i>=6&&t.cells[i]%10===t.cells[a]%10));
  return Int8Array.from(x,v=>Math.max(-127,Math.min(127,Math.round(v*32))));
}
export function selector({plan,g,cache,model,teacher,observe,stats,rescues}){
  const target=teacher&&encode(teacher.path);
  let parent=teacher&&g.roots.find(t=>t.at===target.charCodeAt(0));
  return (layer,next,d,enabled)=>{
    const wanted=target&&d<target.length-1?target.slice(0,d+1):null;
    const selected=new Set(layer),pool=next.filter(t=>!selected.has(t));
    const k=Math.min(10,Math.floor(layer.length/10),pool.length);
    const at=wanted?pool.findIndex(t=>t.path===wanted):-1;
    const cut=layer.at(-1)?.score??0;
    if(k&&(enabled||at>=0)){
      const vectors=model?.firstK&&!teacher?null:pool.map(t=>vector(plan,t,cache,cut));
      if(at>=0&&pool.length>k){
        teacher.rows.push({board:teacher.board,valid:teacher.valid,d,k,at,n:pool.length,
          data:Buffer.concat(vectors.map(x=>Buffer.from(x.buffer))).toString("base64")});
      }
      if(enabled){
        const order=vectors?.map((x,i)=>({i,z:score(model,x)})).sort((a,b)=>b.z-a.z);
        if(order)stats.ranked+=pool.length;
        for(let i=0;i<k;i++){
          const t=pool[order?order[i].i:i];
          layer[layer.length-1-i]=t;rescues.add(t.path);stats.rescued++;
        }
      }
    }
    if(observe)observe(d,layer,pool,rescues);
    if(!wanted)return;
    let t=layer.find(t=>t.path===wanted);
    if(!t){
      t=next.find(t=>t.path===wanted);
      if(!t){
        // Duplicate/dominated moves are not examples of a ranking error.
        stats.merged++;
        t=g.step(parent,target.charCodeAt(d));
        if(!t||t.stop)throw Error("Invalid teacher prefix");
        t.key=boardKey(t.cells);t.bits=masks(t.cells);
      }
      layer[Math.max(0,layer.length-1)]=t;
    }
    parent=t;
  };
}
