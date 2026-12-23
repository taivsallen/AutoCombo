import {inventory,demands} from "../unified/bounds.mjs";
import {allConditions} from "../unified/plan.mjs";
import {pop,clearMask} from "../v4/bits.mjs";

const left=0x1041041, right=left<<5, all=0x3fffffff;
const border=m=>((((m&~right)<<1)|((m&~left)>>>1)|(m<<6)|(m>>>6))&all)&~m;
const cache=new Map();
// All connected k-subsets on this grid, not just horizontal/vertical runs.
function shapes(k){
  if(!cache.has(k)){
    const result=new Set();
    if(k===1)for(let i=0;i<30;i++)result.add(1<<i);
    else for(const s of shapes(k-1))for(let free=border(s);free;free&=free-1)result.add(s|(free&-free));
    cache.set(k,result);
  }
  return cache.get(k);
}
function placements(w){
  if(w.mask!=null)return [w.mask].flat();
  if(w.pattern!=null||w.width*w.height===w.size){
    const rect=((1<<w.width)-1);
    const patterns=w.pattern??[Array.from({length:w.height},(_,i)=>rect<<(6*i)).reduce((a,b)=>a|b,0)];
    const list=[];
    for(const m of [patterns].flat()){
      const cols=(m|(m>>>6)|(m>>>12)|(m>>>18)|(m>>>24))&63;
      const width=32-Math.clz32(cols),height=1+Math.floor((31-Math.clz32(m))/6);
      for(let r=0;r<=5-height;r++)for(let c=0;c<=6-width;c++)list.push(m<<(6*r+c));
    }
    return list;
  }
  return shapes(w.size);
}
function compatible(a,b){
  if(a.orb!==b.orb)return !(a.mask&b.mask);
  return a.mask===b.mask||!(a.mask&(b.mask|b.edge));
}

export function compileDomains(plan,arc=true){
  const stocks=inventory(plan,true);
  const slots=[];
  for(const {where:w,min} of demands(allConditions(plan.conditions)).values()){
    if(min<1||w.wave!==0||!(w.size>=1)||(!w.pattern&&!w.mask&&w.size>5&&w.width*w.height!==w.size))continue;
    // Across colors but inside one row-zero inventory. Overlapping predicates may reuse groups.
    const allowed=Array.from({length:6},(_,i)=>i).filter(i=>w.orb==null||[w.orb].flat().includes(i));
    const eligible=stocks.filter(counts=>allowed.reduce((n,i)=>n+Math.floor(counts[i]/w.size),0)>=min);
    const list=[];
    for(let orb=0;orb<6;orb++){
      if(w.orb!=null&&![w.orb].flat().includes(orb))continue;
      if(!eligible.some(counts=>counts[orb]>=w.size))continue;
      for(const mask of placements(w)){
        if(clearMask(mask,plan.limits.rules[orb])!==mask)continue;
        list.push({mask,orb,edge:border(mask)});
      }
    }
    slots.push({list,min});
  }
  // Arc consistency across mandatory slots. Equal masks may supply both a
  // shape and a count. Distinct groups of one color cannot touch.
  let changed=true;
  while(arc&&changed){
    changed=false;
    for(const s of slots){
      const filtered=s.list.filter(x=>slots.every(other=>{
        if(other===s&&s.min===1)return true;
        let count=0;
        for(const y of other.list)if(compatible(x,y)&&++count>=other.min)return true;
        return false;
      }));
      if(filtered.length!==s.list.length){changed=true;s.list=filtered;}
    }
  }
  for(const slot of slots){
    slot.colors=Array.from({length:6},(_,orb)=>({
      masks:slot.list.filter(p=>p.orb===orb).map(p=>p.mask),orb,cache:new Map()
    })).filter(c=>c.masks.length);
  }
  // Distance layers yield the sum of nearest-source distances, relaxing
  // source uniqueness. Each swap moves at most one bead of this color
  // (a swap of equal eligible colors has no effect). One row-0 copy could
  // bypass the most expensive source, so discount it in every layer.
  function transport(c,have,k){
    const layers=[];
    let reach=have;
    for(let i=0;i<9&&reach!==all;i++){
      layers.push(reach);
      const sides=((reach&~right)<<1)|((reach&~left)>>>1);
      reach|=border(reach);
      if(plan.limits.percent)reach|=((sides<<6)|(sides>>>6))&all;
    }
    let best=Infinity;
    const costs=k>1?[]:null;
    for(const m of c.masks){
      let sum=0;
      for(const cover of layers){
        const missing=m&~cover;
        if(!missing)break;
        sum+=pop(missing)-Number(plan.limits.useRow0);
        if(!costs&&sum>=best)break;
      }
      if(plan.limits.useRow0)sum=Math.max(sum,pop(m&~have));
      if(costs)costs.push(sum);
      else if(sum<best){best=sum;if(!sum)break;}
    }
    // Distinct groups must use different masks. Ignore overlaps here
    // to relax the assignment, which can only decrease the minimum.
    if(costs)return costs.sort((a,b)=>a-b).slice(0,k).reduce((a,b)=>a+b,0);
    return best;
  }
  function lower(bits){
    let result=0;
    for(const slot of slots){
      let cost=Infinity;
      for(const c of slot.colors){
        const have=bits[c.orb];
        let n=c.cache.get(have);
        if(n===undefined){
          n=transport(c,have,slot.colors.length===1?slot.min:1);
          if(c.cache.size>=8192)c.cache.clear();
          c.cache.set(have,n);
        }
        cost=Math.min(cost,n);
      }
      result=Math.max(result,cost);
    }
    return result;
  }
  return {slots,lower};
}
