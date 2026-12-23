import {pop,clearMask} from "../v4/bits.mjs";
import {compileDomains} from "../v4/domains.mjs";
import {projection} from "../unified/routes/targets.mjs";
import {analyze} from "../unified/bounds.mjs";

const left=0x1041041,right=left<<5;
export const rim=m=>(((m&~right)<<1)|((m&~left)>>>1)|(m<<6)|(m>>>6))&0x3fffffff&~m;
export function compatible(a,b){
  if(a.wave!==b.wave)return true; // coordinates are local to each wave
  return !(a.mask&b.mask)&&(a.orb!==b.orb||!(a.edge&b.mask));
}
const templates=new Map();
function shapes(n){
  if(templates.has(n))return templates.get(n);
  const masks=new Set();
  if(n===1)for(let i=0;i<30;i++)masks.add(1<<i);
  else for(const m of shapes(n-1))for(let free=rim(m);free;free&=free-1)masks.add(m|(free&-free));
  templates.set(n,masks);
  return masks;
}

// Relaxed allocation of first-wave groups. Mandatory mask domains are
// compiled from the same expressions as verification. Fill the rest with
// minimum-size groups. Any omitted geometries still go through exact scoring.
export function structures(plan){
  const {rules,skyfall}=plan.limits,upper=analyze(plan).goalTotalUpper;
  const goals=projection(plan);
  const deferred=Array(6).fill(0);
  if(skyfall)for(const v of plan.board.slice(1).flat())if(v>=2000)deferred[v%10]++;
  const slots=compileDomains(plan).slots;
  const colors=rules.map(({min,mode},orb)=>{
    const groups=new Map(),memo=new Map();
    function add(mask,slot){
      let p=groups.get(mask);
      if(!p){
        const cols=(mask|(mask>>>6)|(mask>>>12)|(mask>>>18)|(mask>>>24))&63;
        const x=31-Math.clz32(cols&-cols),y=Math.floor((31-Math.clz32(mask&-mask))/6);
        p={orb,mode,wave:0,cascade:0,mask,edge:rim(mask),size:pop(mask),slots:[],
          width:32-Math.clz32(cols)-x,height:1+Math.floor((31-Math.clz32(mask))/6)-y,
          pattern:mask>>>(6*y+x)};
        groups.set(mask,p);
      }
      if(slot!==undefined)p.slots.push(slot);
    }
    for(const m of shapes(min))if(clearMask(m,rules[orb])===m)add(m);
    slots.forEach(({list},i)=>{for(const p of list)if(p.orb===orb)add(p.mask,i);});
    const all=[...groups.values()];
    function nearest(have){
      let best=memo.get(have);
      if(best)return best;
      const byCost=[];
      const n=pop(have);
      for(const p of all){
        if(p.size>n)continue;
        const missing=pop(p.mask&~have);
        if(!p.slots.length&&missing>1)continue;
        const extra=have&p.edge;
        const merge=extra?pop(extra&clearMask(have|p.mask,rules[orb])):0;
        const cost=missing+merge;
        (byCost[cost]??=[]).push({p,cost});
      }
      best=byCost.flat();
      if(memo.size>=2048)memo.clear();
      memo.set(have,best);
      return best;
    }
    return {nearest};
  });
  function layout(bits){
    const picked=[],free=bits.map(pop),needs=slots.map(s=>s.min);
    const lists=colors.map((c,i)=>c.nearest(bits[i]));
    let cost=0,hit=0,occupied=0;
    function available(p){
      return !(p.mask&occupied)&&free[p.orb]>=p.size&&picked.every(q=>compatible(p,q));
    }
    function take({p,cost:gap}){
      occupied|=p.mask;free[p.orb]-=p.size;picked.push(p);cost+=gap;
      for(const id of p.slots)if(needs[id]>0){needs[id]--;hit++;}
    }
    for(let i=0;i<needs.length;i++)while(needs[i]>0){
      let best;
      for(const list of lists)for(const a of list){
        if(best&&a.cost>=best.cost)break;
        if(a.p.slots.includes(i)&&available(a.p)){best=a;break;}
      }
      if(!best)break;
      take(best);
    }
    for(let gap=0;gap<=1;gap++)for(const list of lists)for(const a of list){
      if(a.cost>gap)break;
      if(a.cost===gap&&available(a.p))take(a);
    }
    // Conditional stock relaxation after reserving these groups, allowing
    // N2 only in subsequent waves. No bound here is used to reject a route.
    const remaining=free.reduce((n,v,i)=>n+Math.floor((v+deferred[i])/rules[i].min),0);
    const potential=Math.min(upper,picked.length+remaining);
    // Project the provisional groups through the same count, equality,
    // ordered requirement and shape expressions as the matching engine.
    const projected=goals.evaluate(picked);
    const bonus=4*picked.length+5*hit-2*cost+2*potential+
      5*Number(projected.success)-Math.min(12,projected.error);
    return {picked,cost,remaining,potential,hit,bonus,projected};
  }
  return {layout,upper,slots};
}
