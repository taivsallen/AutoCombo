import {scenario,types} from "../unified/learning/scenarios.mjs";

// Give the most frequent verified failures and costly solutions extra fresh boards.
export function hardCases(entries,round,n=24){
  const stats=new Map(types.map(f=>[f,{cost:0,count:0}]));
  for(const {family,best,options} of entries){
    const s=stats.get(family);
    if(!s)continue;
    s.count++;
    s.cost+=best.success?best.steps/options.maxSteps:2;
  }
  const priority=f=>{
    const s=stats.get(f);
    return (s.cost+1)/(s.count+2);
  };
  const focus=types.slice().sort((a,b)=>priority(b)-priority(a)).slice(0,4);
  return Array.from({length:n},(_,i)=>{
    const family=focus[i%focus.length];
    const r=scenario(60000000+(round*32+i)*20+types.indexOf(family));
    if(Math.floor(i/4)%2===0)r.options.initTargetCombo=null;
    r.options.priority=r.options.initTargetCombo==null?"combo":"steps";
    return r;
  });
}
