import {pop} from "../v4/bits.mjs";

// Cheap enough to evaluate on every retained branch, including between ONNX batches.
export function features(plan,s,ev,affinity){
  const l=plan.limits, at=s.at, x=at%6,y=Math.floor(at/6);
  let pairs=0,gaps=0,loose=0,stock=0;
  const horizontal=0x1f7df7df, two=horizontal & (horizontal>>>1);
  for(let i=0;i<6;i++){
    const b=s.bits[i],n=pop(b);
    pairs+=pop(b&(b>>>1)&horizontal)+pop(b&(b>>>6));
    gaps+=pop(b&~(b>>>1)&(b>>>2)&two)+pop(b&~(b>>>6)&(b>>>12));
    stock+=Math.floor(n/l.rules[i].min);
    loose+=n%l.rules[i].min;
  }
  const unmet=ev.rank.slice(1,-4).filter(v=>!v).length;
  return [ev.combos/10,ev.first/10,ev.error/15,+ev.success,ev.rank.at(-3),
    ev.rank.at(-4)/7,unmet/5,stock/10,loose/10,pairs/12,gaps/8,affinity/30,
    Math.min(x,5-x)/2,Math.min(y-1,5-y)/2,+l.skyfall,l.percent/100,
    Math.min(6,l.maxSteps-s.depth)/6,Math.max(0,s.diag-s.depth*l.percent/100)/6,
    +!!l.ends.length,+plan.conditions.shields.some(Boolean)];
}
