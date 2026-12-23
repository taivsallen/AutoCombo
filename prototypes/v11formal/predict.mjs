import {makePlan} from "../unified/plan.mjs";
import {space} from "../unified/routes/moves.mjs";
import {context,action} from "../unified/learning/features.mjs";
import {writeState} from "./fast.mjs";
// One inference batch per puzzle, independent of the teacher's route.
// Predict each possible drag origin and every nonterminal one-step prefix.
export async function predict(o,infer){
  if(!infer)return undefined;
  const plan=makePlan(o.board,o),graph=space(plan),ctx=context(plan,o);
  const states=graph.roots.slice();
  if(!states.length)return undefined;
  for(const s of graph.roots)for(const to of graph.neighbors[s.at]){
    const child=graph.step(s,to);
    if(child&&!child.stop)states.push(child);
  }
  const index=new Map(),x=new Float32Array(states.length*882);
  states.forEach((s,i)=>{index.set(s.path,i);writeState(x,i*882,ctx,s,plan);});
  const out=await infer(x,states.length);
  const policy=out.policy_logits.data,values=out.value_vector.data;
  const goal=out.target_board_logits.data, clear=out.target_clear_logits.data;
  const clamp=x=>Math.max(-4,Math.min(4,x));
  return (s,t)=>{
    const i=index.get(s.path);
    let bonus=0;
    if(i!==undefined){
      bonus=2*clamp(policy[i*8+action(s.at,t.at)])+clamp(values[i*4+2]*3+values[i*4]*6);
    }
    const root=index.get(t.path[0]);
    // Local change in compatibility with the predicted terminal colors.
    for(const j of [s.at,t.at]){
      if(j<6 || s.cells[j]===t.cells[j])continue;
      const pos=root*30+j-6;
      bonus+=0.55*clamp(goal[6*pos+t.cells[j]%10]-goal[6*pos+s.cells[j]%10])*
        (1+0.12*clamp(clear[pos]));
    }
    if(!Number.isFinite(bonus))throw Error("Invalid neural prediction");
    return bonus;
  };
}
