import {makePlan} from "../plan.mjs";
import {simulator} from "../events.mjs";
import {evaluator} from "../solver.mjs";
import {space,pathOf,grid} from "../routes/moves.mjs";
import {order} from "../../../src/solver/unifiedSearch.js";
import {context,encode,action} from "./features.mjs";
import {verified} from "../routes/fixtures.mjs";

export {order};
export function random(seed){
  return n=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)*n);
}
const index=([r,c])=>6*r+c;
const check=(o,y)=>verified(o,[y],true)[0];

// Invert a legal sequence of adjacent swaps from a satisfied goal. Never
// invert row 0 copies or move fixed endpoint markers.
export function reverseCase(r,level){
  const o=structuredClone(r.options);
  const rand=random(r.seed), limits=[[3,5],[6,10],[11,20],[21,30],[31,50],[51,80]];
  const [lo,hi]=limits[level-1],length=lo+rand(hi-lo+1);
  o.maxSteps=length>30?80:30;
  o.useRow0=false;
  o.ruleProfile.requirements=[];
  o.specials=[];
  const a=rand(6),b=(a+1+rand(5))%6;
  o.board[1]=[a,a,a,b,b,b];
  const plan=makePlan(o.board,o);
  const goal=simulator(plan).settle(o.board.flat()).filter(g=>!g.wave);
  o.initTargetCombo=goal.length;
  o.specials.push({type:"clearCount",clearCount:goal.reduce((s,g)=>s+g.size,0)});
  const g=goal.find(x=>x.size<=5);
  if(g)o.ruleProfile.requirements.push({orb:g.orb,size:g.size,count:1,match:"atLeast"});
  const graph=space(plan),cells=o.board.flat(),ids=[6+rand(30)];
  for(let i=0;i<length;i++){
    const from=ids[i],choices=graph.neighbors[from].filter(v=>v!==ids[i-1]&&[1,6].includes(Math.abs(v-from)));
    const to=choices[rand(choices.length)];
    [cells[from],cells[to]]=[cells[to],cells[from]];
    ids.push(to);
  }
  o.board=grid(cells);
  const y=evaluator(makePlan(o.board,o)).verify(ids.reverse().map(i=>[Math.floor(i/6),i%6]));
  if(!y.success)throw Error("Invalid curriculum goal");
  return {...r,options:o,witness:check(o,y)};
}

function choices(graph,s){
  if(s.stop)return [];
  return graph.neighbors[s.at].filter(to=>to!==s.path.charCodeAt(s.depth-1))
    .map(to=>graph.step(s,to)).filter(Boolean);
}
function assess(tree,s){
  if(!tree.graph.releasable(s))return null;
  const y=tree.ev.verify(pathOf(s));
  if(!y.legal)return null;
  if(!tree.best||order(tree.o,y,tree.best)<0)tree.best=y;
  return y;
}
function node(s,p){
  return {s,p,n:0,w:0,children:null};
}
function select(parent){
  let best,score=-Infinity;
  for(const child of parent.children){
    const u=child.w/(child.n||1)+1.6*child.p*Math.sqrt(1+parent.n)/(1+child.n);
    if(u>score){best=child;score=u;}
  }
  return best;
}
// One PUCT simulation per puzzle per batch. Predicted values and noisy priors
// guide exploration only. Verified rankings decide which route is retained.
export async function explore(batch,infer,iterations=64,policies=[]){
  const trees=batch.map(({options:o,seed,baseline,history})=>{
    const plan=makePlan(o.board,o),graph=space(plan),rand=random(seed);
    const t={o,plan,graph,rand,ctx:context(plan,o),ev:evaluator(plan),baseline};
    const path=(history??baseline).path.map(index);
    const roots=graph.roots;
    t.root=node(null,1);
    t.root.children=roots.map(s=>node(s,0.5/roots.length+0.5*Number(path[0]===s.at)));
    // Mutate an archived route at random pivots and sample legal suffixes.
    for(let k=0;k<10;k++){
      const pivot=rand(path.length);
      let s=k<7?roots.find(x=>x.at===path[0]):roots[rand(roots.length)];
      if(k<7)for(let j=1;j<=pivot;j++)s=graph.step(s,path[j]);
      for(let j=0;j<12;j++){
        const moves=choices(graph,s);
        if(!moves.length)break;
        s=moves[rand(moves.length)];
        assess(t,s);
      }
    }
    return t;
  });
  for(let i=0;i<iterations;i++){
    const pending=[];
    for(const t of trees){
      let cur=t.root;
      const trace=[cur];
      while(cur.children?.length){cur=select(cur);trace.push(cur);}
      const s=cur.s;
      pending.push({cur,trace,t,x:encode(t.ctx,s,t.plan)});
    }
    const values=await infer(pending.map(p=>p.x));
    pending.forEach(({cur,trace,t},j)=>{
      const s=cur.s,v=values.subarray(j*12,j*12+12);
      const next=choices(t.graph,s);
      const weights=next.map(a=>Math.exp(Math.max(-4,Math.min(4,v[action(s.at,a.at)]))));
      const sum=weights.reduce((a,b)=>a+b,0);
      cur.children=next.map((a,k)=>node(a,0.8*weights[k]/sum+0.2/next.length));
      const y=assess(t,s);
      const heuristic=Math.max(0,Math.min(1,v[10]*0.6+v[8]-0.1*v[11]));
      const result=y?0.5-0.5*Math.sign(order(t.o,y,t.baseline)):0;
      const reward=cur.children.length?0.65*result+0.35*heuristic:result;
      for(const n of trace){n.n++;n.w+=reward;}
    });
  }
  // Policy improvement targets: visit distribution after reward backups.
  // Exclude the virtual origin, whose actions are cells rather than directions.
  for(const t of trees){
    const stack=t.root.children.slice();
    while(stack.length){
      const n=stack.pop();
      if(!n.children?.length||n.n<5)continue;
      const counts=new Float32Array(8);
      for(const c of n.children){
        counts[action(n.s.at,c.s.at)]=c.n;
        stack.push(c);
      }
      const total=counts.reduce((a,b)=>a+b,0);
      if(total)policies.push(Float32Array.from([...encode(t.ctx,n.s,t.plan),...counts.map(x=>x/total)]));
    }
  }
  return trees.map(t=>t.best?check(t.o,t.best):null);
}
