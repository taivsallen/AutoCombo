import {solve} from "./solve.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {makePlan} from "../unified/plan.mjs";
import {space,distance,point} from "../unified/routes/moves.mjs";
import {compareBySteps,solveUnified} from "../../src/solver/unifiedSearch.js";

export function createBudget(start,budget,now=()=>performance.now(),progress){
  const end=start+budget,stop=Symbol("deadline"),pool=new Map();
  let last=start,latest=0,visits=0;
  function check(){
    const t=now();
    if(t>=end)throw stop;
    if(progress&&t-last>=80){last=t;progress({current:Math.floor(t-start),max:budget});}
    return t;
  }
  return {end,stop,pool,check,now,
    get latest(){return latest;},get visits(){return visits;},
    watch(graph){
      const step=graph.step;
      graph.step=(s,to)=>{
        if((++visits&127)===0)check();
        return step(s,to);
      };
    },
    offer(y){
      const t=check();
      if(!y.legal)return;
      const prev=pool.get(y.signature);
      if(!prev||compare(y,prev)<0){
        pool.set(y.signature,y);
        latest=t-start;
      }
    }
  };
}

// Retain each complete legal candidate. Probe shortcuts and alternative
// connectors even when another route already wins this combo group.
export function refine(q,control,list,until){
  const plan=makePlan(q.board,q.options),g=space(plan),ev=evaluator(plan);
  const ids=list.map(y=>y.path.map(p=>p.r*6+p.c));
  const seen=new Set(),diag=plan.limits.percent>0;
  let attempts=0;
  function trial(path){
    if(path.length<2||path.length-1>plan.limits.maxSteps)return;
    const key=String.fromCharCode(...path);
    if(seen.has(key))return;
    seen.add(key);attempts++;
    q.tick?.();
    const y=ev.verify(path.map(point));
    if(y.legal)control.offer(y);
  }
  for(let span=Math.max(...ids.map(x=>x.length))-1;span>=2;span--){
    for(const path of ids){
      for(let i=0;i+span<path.length;i++){
        const j=i+span,a=path[i],b=path[j];
        if(control.now()>=until)return attempts;
        if(i===0&&!plan.limits.starts.length)trial(path.slice(j));
        if(j===path.length-1&&g.end===undefined)trial(path.slice(0,i+1));
        if(distance(a,b,diag)>3)continue;
        if(g.neighbors[a].includes(b))trial([...path.slice(0,i+1),...path.slice(j)]);
        for(const k of g.neighbors[a]){
          if(k<6)continue;
          if(g.neighbors[k].includes(b))trial([...path.slice(0,i+1),k,...path.slice(j)]);
          if(span<4)continue;
          for(const l of g.neighbors[k]){
            if(l>=6&&l!==a&&g.neighbors[l].includes(b))
              trial([...path.slice(0,i+1),k,l,...path.slice(j)]);
          }
          if(control.now()>=until)return attempts;
        }
      }
    }
  }
  return attempts;
}

export function timedSearch(q,name,hint,control){
  const order=q.priority==="steps"?(a,b)=>compareBySteps(a,b,q.options.initTargetCombo):compare;
  const top=()=>[...control.pool.values()].sort(order).slice(0,10);
  let passes=0,repairs=0,first=null,outcome="unknown";
  const v4=name==="v4";
  try{
    while(true){
      const prev=control.now();
      control.check();
      // First pass reproduces the node benchmark. Alternate wide, short
      // and full-depth searches, sharing all previously witnessed solutions.
      const phase=passes%4;
      const cap=q.options.maxSteps;
      const maxSteps=phase===2?Math.min(30,cap):phase===3?Math.min(18,cap):cap;
      const req={...q,control,prove:false,options:{...q.options,maxSteps},
        seed:passes?(q.seed+Math.imul(0x9e3779b1,passes))>>>0:q.seed,
        maxNodes:phase===1?q.maxNodes*2:q.maxNodes};
      const result=v4?solve(req,passes%2?undefined:hint):solveUnified(req,null,hint);
      if(!passes)first=top()[0]??null;
      if(maxSteps===cap&&result.outcome==="impossible")outcome="impossible";
      passes++;
      if(!q.noRepair&&v4&&control.pool.size){
        repairs+=refine(q,control,top(),Math.min(control.end,control.now()+180));
      }
      if(q.tick&&prev===control.now()||!result.nodes||!control.pool.size&&passes>=2)break;
    }
  }catch(e){if(e!==control.stop)throw e;}
  const candidates=top();
  return {candidates,first,passes,repairs,visits:control.visits,latest:control.latest,
    outcome:candidates.some(c=>c.success)?"witness":outcome};
}
