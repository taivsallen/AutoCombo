import {pop} from "../v4/bits.mjs";
import {distance} from "../unified/routes/moves.mjs";
const metrics=[false,true].map(diag=>Array.from({length:36},(_,a)=>
  Array.from({length:36},(_,b)=>distance(a,b,diag))));

// Every changed position must be touched by the drag. Relax obstacles,
// direction, copy order and diagonal quotas. Any actual walk connects
// cursor, required cells and END, so its length bounds this MST from above.
export function cursorLower(diff,at,end,diagonal){
  const d=metrics[+!!diagonal],points=[at];
  if(end!=null&&end!==at)points.push(end);
  for(let b=diff;b;b&=b-1){
    const i=37-Math.clz32(b&-b);
    if(i!==at&&i!==end)points.push(i);
  }
  const costs=points.map(i=>d[at][i]);
  let mst=0,via=end==null?0:d[at][end];
  for(let i=1;i<points.length;i++){
    let next=i;
    for(let j=i+1;j<points.length;j++)if(costs[j]<costs[next])next=j;
    mst+=costs[next];
    [points[i],points[next]]=[points[next],points[i]];
    costs[next]=costs[i];
    const p=points[i];
    via=Math.max(via,d[at][p]+(end==null?0:d[p][end]));
    for(let j=i+1;j<points.length;j++)costs[j]=Math.min(costs[j],d[p][points[j]]);
  }
  return Math.max(mst,via);
}

// In a copy-free permutation every cycle either consumes a reciprocal pair
// or at least three misplaced cells. Include ineligible cells as color 6.
export function swapLower(a,b,copy){
  let diff=0;
  for(let i=0;i<6;i++)diff|=a[i]^b[i];
  const n=pop(diff);
  if(copy)return Math.ceil(n/2);
  const fill=bits=>[...bits,0x3fffffff^bits.reduce((x,y)=>x|y,0)];
  const x=fill(a),y=fill(b);
  let pairs=0;
  for(let i=0;i<7;i++){
    if(pop(x[i])!==pop(y[i]))return Infinity;
    for(let j=0;j<i;j++)pairs+=Math.min(pop(x[i]&y[j]),pop(x[j]&y[i]));
  }
  return n-pairs-Math.floor((n-2*pairs)/3);
}

export function cursorGuide(goals,plan){
  const {percent,ends,useRow0}=plan.limits,stats=goals.stats;
  stats.cursor=0;stats.mst=0;
  const cache=new Map();
  return (bits,k,at)=>{
    let best=Infinity;
    for(const t of goals.targets){
      let diff=0;
      for(let i=0;i<6;i++)diff|=bits[i]^t.bits[i];
      const count=pop(diff);
      stats.considered++;
      if(count>2*k){stats.skipped++;continue;}
      // Changed cells other than the starting position each need an arrival.
      let lower=count-Number(at>=6&&!!(diff&(1<<(at-6))));
      if(lower<=k&&count<=7&&k<=17){
        const key=diff*36+at;
        if(!cache.has(key)){
          if(cache.size>=8192)cache.clear();
          cache.set(key,cursorLower(diff,at,ends[0],percent));
          stats.mst++;
        }
        lower=Math.max(lower,cache.get(key));
        if(!useRow0&&!percent&&lower<=k)lower=Math.max(lower,swapLower(bits,t.bits,false));
      }
      if(lower>k){stats.skipped++;stats.cursor++;continue;}
      best=Math.min(best,count+Math.max(0,goals.upper-t.combos));
    }
    return best;
  };
}

// Sort by feasibility debt, then Combo, then distance. A previously seen
// point dominates if its Combo is no lower and its distance is no higher.
// Keep peers at identical objectives for different cursor positions.
export function frontier(list,n){
  const ordered=list.slice().sort((a,b)=>a.debt-b.debt||b.combo-a.combo||a.cost-b.cost||b.score-a.score);
  const mins=new Float64Array(31).fill(Infinity);
  const peers=new Set(),out=[];
  let tied=false;
  for(let i=0;i<ordered.length;i++){
    const t=ordered[i],prev=ordered[i-1];
    const same=prev&&prev.debt===t.debt&&prev.combo===t.combo&&prev.cost===t.cost;
    if(!same){
      tied=mins[t.combo]>t.cost;
      if(tied)for(let j=t.combo;j>=0&&mins[j]>t.cost;j--)mins[j]=t.cost;
    }
    const key=t.at+":"+t.combo+":"+t.debt;
    if(tied&&!peers.has(key)){out.push(t);peers.add(key);}
  }
  return out.sort((a,b)=>b.score-a.score).slice(0,n);
}

// Keep the best verified policy at each horizon, and reuse nonterminal
// prefixes inside this search only. Never read another trial's answer.
export function horizons(g,cap){
  const levels=[...new Set([Math.min(15,cap),Math.min(30,cap),cap])];
  const prefixes=new Map(),seen=new Set();
  function remember(y){
    if(!y?.legal||seen.has(y.path))return;
    seen.add(y.path);
    const id=p=>6*p.r+p.c;
    let s=g.roots.find(t=>t.at===id(y.path[0]));
    for(const p of y.path.slice(1)){
      s=g.step(s,id(p));
      if(!s||s.stop)break;
      if(!prefixes.has(s.depth))prefixes.set(s.depth,new Map());
      prefixes.get(s.depth).set(s.path,s);
    }
  }
  return {levels,remember,prefixes};
}
