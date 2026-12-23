import {guide,vector} from "../v7/goals.mjs";
import {analyze} from "../unified/bounds.mjs";
import {pop,masks} from "../v4/bits.mjs";
import {action} from "../unified/learning/features.mjs";
import {distance} from "../unified/routes/moves.mjs";

// A witness is a lower bound on attainable Combo, never proof of optimality.
export function query(plan,C,K,solutions=[],bounds=analyze(plan)){
  if(!Number.isInteger(C)||C<0||!Number.isInteger(K)||K<0||K>plan.limits.maxSteps)throw Error("Bad query");
  const y=solutions.find(y=>y.legal&&y.success&&y.steps<=K&&y.combos>=C);
  if(y)return {status:"SAT",witness:y};
  if(!K||bounds.impossible||C>bounds.totalUpper)return {status:"UNSAT"};
  return {status:"UNKNOWN"};
}
export function challenge(upper,cap,y,shrink=false){
  if(!y?.success)return {C:1,K:cap};
  if(y.combos>=upper||shrink)return {C:y.combos,K:Math.max(0,y.steps-1)};
  return {C:y.combos+1,K:cap};
}
// Each swap changes at most two cells. Without copying, each swap also
// crosses at most one cut per axis, moving at most two units of color flow.
const cuts=[...Array.from({length:5},(_,i)=>((2<<i)-1)*0x1041041),
  ...Array.from({length:4},(_,i)=>(1<<(6*(i+1)))-1)];
export function lower(a,b,copy,diag){
  let different=0,h=0,v=0;
  for(let j=0;j<6;j++){
    different|=a[j]^b[j];
    if(copy)continue;
    if(pop(a[j])!==pop(b[j]))return Infinity;
    for(let i=0;i<cuts.length;i++){
      const d=Math.abs(pop(a[j]&cuts[i])-pop(b[j]&cuts[i]));
      if(i<5)h+=d;else v+=d;
    }
  }
  return Math.ceil(Math.max(pop(different),diag?Math.max(h,v):h+v)/2);
}
export function compile(plan,seed,bounded=true){
  const g=guide(plan,seed,bounded),l=plan.limits,initial=masks(plan.board.flat());
  const layouts=g.targets.filter(t=>lower(initial,t.bits,l.useRow0,l.percent)<=l.maxSteps);
  const stats={cut:g.targets.length-layouts.length,skipped:0,considered:0};
  function near(bits,k){
    let best=Infinity;
    for(const t of layouts){
      let diff=0;
      for(let j=0;j<6;j++)diff|=bits[j]^t.bits[j];
      const d=pop(diff);
      stats.considered++;
      if(d>2*k){stats.skipped++;continue;}
      best=Math.min(best,d+Math.max(0,g.upper-t.combos));
    }
    return best;
  }
  return {...g,bounds:analyze(plan),targets:layouts,near,stats,gap:bounded?g.gap:()=>0};
}

export function encode(plan,g,t,info,near,gap){
  const {ev,affinity}=info;
  const x=vector(plan,t,ev,affinity,gap,Number.isFinite(near)?near:30,0,false);
  const a=action(t.path.charCodeAt(t.path.length-2),t.at);
  for(let j=0;j<8;j++)x.push(+(a===j));
  const end=plan.limits.ends[0];
  x.push(g.upper/10,end==null?0:distance(t.at,end,plan.limits.percent>0)/10);
  return x;
}
const sigmoid=x=>1/(1+Math.exp(-x));
// Same parameterization as train.py. K,C are query inputs, not part of
// the state embedding. Nonnegative slopes enforce monotone responses.
export function curve(z,K,C){
  return [sigmoid(z[0]),sigmoid(z[1]+Math.abs(z[2])*K/20-Math.abs(z[3])*C/5),
    Math.max(0,z[4]+Math.abs(z[5])*K/80),Math.max(0,z[6]+Math.abs(z[7])*C/10),sigmoid(z[8])];
}
export function infer(model,x,K,C){
  const [w,b,v,c]=model.weights,z=c.slice();
  for(let i=0;i<24;i++){
    let h=b[i];
    for(let j=0;j<40;j++)h+=x[j]*w[i][j];
    if(h>0)for(let j=0;j<9;j++)z[j]+=h*v[j][i];
  }
  const [p,r,h,d,l]=curve(z,K,C),u=model.trust;
  return 28*u[0]*p+24*u[1]*r+35*u[2]*Math.min(3,h)-18*u[3]*Math.min(1,d)+12*u[4]*l;
}
