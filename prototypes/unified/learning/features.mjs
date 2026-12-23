import {row,col} from "../routes/moves.mjs";
export const dirs=[[0,1],[0,-1],[1,0],[-1,0],[1,1],[1,-1],[-1,1],[-1,-1]];
export const action=(i,j)=>dirs.findIndex(([r,c])=>row(j)-row(i)===r&&col(j)-col(i)===c);
const one=(n,id)=>Array.from({length:n},(_,i)=>Number(i===id));

// Use the same normalized comparison trees during training and inference.
// Ordered exact and at-least requirements, followed by the three shield slots.
export function context(plan,options){
  const {limits:l,conditions:c}=plan;
  const f=[+l.skyfall,+l.useRow0,l.percent/100,l.maxSteps/80,+(options.priority==="steps"),
    (options.level??1)/5,typeof c.target==="boolean"?-1:c.target[2]/10];
  for(const rule of l.rules)f.push(rule.min/5,+(rule.mode==="connected"));
  for(const id of [l.starts[0],l.ends[0]])f.push(...one(36,id));
  if(c.requirements.length>30) throw Error("Expected Web requirement list");
  for(let j=0;j<30;j++){
    const e=c.requirements[j],w=e?.[1]?.[2];
    f.push(...one(6,w?.orb),(w?.size??0)/5,(e?.[2]??0)/10,+(e?.[0]===">="));
  }
  for(let j=0;j<3;j++){
    const e=c.shields[j], w=e?.[1]?.[2];
    const equal=e?.[0]==="and",sum=e?.[1]?.[0]==="sum";
    const orbs=new Set();
    if(equal)for(const term of e.slice(1))for(const ref of term.slice(1)){
      if(ref?.[0]==="count")orbs.add(ref[2].orb);
    }
    if(Number.isInteger(w?.orb))orbs.add(w.orb);
    f.push(+!!e,+equal,+sum,...one(6,-1).map((_,i)=>+orbs.has(i)),
      (w?.height??0)/5,(w?.width??0)/6,(w?.size??0)/30,
      typeof e?.[2]==="number"?e[2]/(sum?30:3):0);
    const mask=w?.pattern?.[0]??0;
    for(let r=0;r<3;r++)for(let x=0;x<3;x++)f.push((mask>>(r*6+x))&1);
  }
  return f;
}
export function encode(ctx,s,plan){
  const a=s.at, f=ctx.slice(), l=plan.limits;
  for(const v of s.cells)f.push(...one(6,v%10),...one(2,Math.floor(v/10)%10-1),
    ...one(2,Math.floor(v/1000)-1));
  f.push(...one(36,a),...one(6,s.cells[a]%10),+s.top,s.depth/80,(l.maxSteps-s.depth)/80,
    s.diag/80,(s.depth*l.percent/100-s.diag)/80);
  const prev=s.depth?s.path.charCodeAt(s.depth-1):-1;
  for(const [dr,dc] of dirs){
    const r=row(a)+dr,c=col(a)+dc,i=6*r+c;
    const valid=r>=0&&r<6&&c>=0&&c<6&&(r>0||(l.useRow0&&!s.top))&&(!dr||!dc||l.percent>0);
    const v=valid?s.cells[i]:-1;
    f.push(+valid,+(i===prev),+(i===l.ends[0]),+(v>=0&&v%10===s.cells[a]%10),
      +(Math.floor(v/10)%10===1),+(Math.floor(v/10)%10===2));
  }
  return Float32Array.from(f);
}
