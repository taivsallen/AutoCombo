import {compileDomains} from "../v4/domains.mjs";
import {pop} from "../v4/bits.mjs";
import {distance} from "../unified/routes/moves.mjs";
import {infer} from "../v7/goals.mjs";

// Relax obstacles, diagonal quota and bead assignment. Only guide selection.
// An exchange or a row-zero copy adds at most one eligible bead of a given color.
export function propagate(plan){
  const {derived}=infer(plan);
  const {slots}=compileDomains({...plan,conditions:{...plan.conditions,
    requirements:[...plan.conditions.requirements,...derived]}}),reach=new Map();
  if(!slots.length)return null;
  return (t,k,stats)=>{
    const id=t.at*100+k;
    if(!reach.has(id)){
      let mask=0;
      for(let i=6;i<36;i++)if(distance(t.at,i,plan.limits.percent>0)<=k)mask|=1<<(i-6);
      reach.set(id,mask);
    }
    const near=reach.get(id);
    stats.checked++;
    const live=[];
    for(const {list,min} of slots){
      const choices=list.filter(({mask,orb})=>{
        const need=mask&~t.bits[orb];
        return !(need&~near)&&pop(need)<=k;
      });
      stats.removed+=list.length-choices.length;
      if(choices.length<min)return false;
      live.push({choices,min});
    }
    let changed=true;
    while(changed){
      changed=false;
      for(const a of live){
        const kept=a.choices.filter(x=>live.every(b=>{
          if(a===b&&a.min===1)return true;
          let n=0;
          for(const y of b.choices){
            if(x.orb===y.orb?x.mask!==y.mask&&(x.mask&(y.mask|y.edge)):x.mask&y.mask)continue;
            if(++n>=b.min)return true;
          }
          return false;
        }));
        if(kept.length<a.choices.length){
          stats.removed+=a.choices.length-kept.length;
          if(kept.length<a.min)return false;
          a.choices=kept;changed=true;
        }
      }
    }
    return true;
  };
}
