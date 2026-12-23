import {makePlan} from "../unified/plan.mjs";
import {evaluator} from "../unified/solver.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {projection} from "../unified/routes/targets.mjs";
import {context,encode,action} from "../unified/learning/features.mjs";
import {order,random} from "../unified/learning/explore.mjs";
import {engine,masks} from "../v4/bits.mjs";
import {features} from "../v51/features.mjs";

const node=(s,p)=>({s,p,n:0,sum:0,children:null,best:null});
function select(parent){
  let chosen,high=-Infinity;
  for(const c of parent.children){
    const score=c.sum/(c.n||1)+1.6*c.p*Math.sqrt(parent.n+1)/(1+c.n);
    if(score>high){high=score;chosen=c;}
  }
  return chosen;
}
function rootFor(tree,pivot){
  const {graph,rand,baseline}=tree;
  // Alternate free starts with a random prefix of a legal incumbent.
  if(!pivot||!baseline)return graph.roots[rand(graph.roots.length)];
  const ids=baseline.path.map(p=>Array.isArray(p)?6*p[0]+p[1]:6*p.r+p.c);
  let s=graph.roots.find(r=>r.at===ids[0]);
  const depth=rand(ids.length-1);
  for(let i=1;i<=depth;i++)s=graph.step(s,ids[i]);
  return s;
}
function expand(t,n,vector){
  const s=n.s,children=[];
  for(const to of t.graph.neighbors[s.at]){
    const next=t.graph.step(s,to);
    if(!next)continue;
    const prior=Math.exp(Math.max(-5,Math.min(5,vector[action(s.at,to)])));
    children.push(node(next,prior));
  }
  const total=children.reduce((v,c)=>v+c.p,0);
  const noise=children.map(()=>-Math.log((t.rand(100000)+1)/100001));
  const sum=noise.reduce((a,b)=>a+b,0)||1;
  children.forEach((c,i)=>{c.p=.78*c.p/total+.22*noise[i]/sum;});
  n.children=children;
}

function targets(t,policies,branches){
  const fast=engine(t.plan),project=projection(t.plan),stack=t.roots.slice();
  while(stack.length){
    const n=stack.pop();
    if(!n.children?.length)continue;
    const counts=new Float32Array(8);
    let total=0;
    for(const c of n.children)if(c.n){
      counts[action(n.s.at,c.s.at)]=c.n;
      total+=c.n;stack.push(c);
    }
    if(total>=2)policies.push(Float32Array.from([...encode(t.ctx,n.s,t.plan),...counts.map(v=>v/total)]));
    if(n.best){
      const s=n.s,bits=masks(s.cells);
      const {groups,affinity}=fast.settle(s.cells,bits);
      const x=features(t.plan,{...s,bits},project.evaluate(groups),affinity);
      branches.push([...x,n.best.combos/10,+n.best.success,(n.best.steps-s.depth)/6]);
    }
  }
}

// One independent tree per board or pivot. GPU training batches different boards,
// timed inference batches different prefixes. Only verified releases enter the archive.
export async function trees(batch,infer,{iterations=64,parallel=1,check=()=>{},offer,policies,branches}={}){
  const tasks=batch.map(({options:o,seed,baseline})=>{
    const plan=makePlan(o.board,o);
    return {o,plan,baseline,graph:space(plan),ctx:context(plan,o),ev:evaluator(plan),
      rand:random(seed),roots:[],best:null};
  });
  const workers=tasks.flatMap(t=>t.graph.roots.length?Array.from({length:parallel},(_,i)=>({t,i,root:null})):[]);
  for(let pass=0;pass<iterations&&workers.length;pass++){
    check();
    const pending=workers.map(w=>{
      const {t}=w;
      if(!w.root||pass%16===0){
        w.root=node(rootFor(t,(w.i+Math.floor(pass/16))%2===1),1);
        if(policies)t.roots.push(w.root);
      }
      let cur=w.root;
      const trace=[cur];
      while(cur.children?.length){cur=select(cur);trace.push(cur);}
      return {t,cur,trace,x:encode(t.ctx,cur.s,t.plan)};
    });
    const values=await infer(pending.map(x=>x.x));
    check();
    if(values.length!==pending.length*12||!values.every(Number.isFinite))throw Error("Invalid tree output");
    for(const [i,{t,cur,trace}] of pending.entries()){
      check();
      const v=values.subarray(i*12,i*12+12),s=cur.s;
      if(!cur.children)expand(t,cur,v);
      const y=t.graph.releasable(s)?t.ev.verify(pathOf(s)):null;
      if(y?.legal){
        offer?.(y);
        if(!t.best||order(t.o,y,t.best)<0)t.best=y;
      }
      const value=Math.max(0,Math.min(1,.55*v[10]+v[8]-.12*v[11]));
      const actual=y?.legal?(.45*Number(y.success)+.3*Math.min(1,y.combos/10)
        +.25*(.5-.5*Math.sign(order(t.o,y,t.baseline)))):0;
      const reward=cur.children.length ? .45*actual+.55*value : actual;
      for(const n of trace){
        n.sum+=reward;n.n++;
        // Six-step target has exactly the same scale as the continuation net.
        if(y?.legal&&y.steps>n.s.depth&&y.steps-n.s.depth<=6&&(!n.best||order(t.o,y,n.best)<0))n.best=y;
      }
    }
  }
  if(policies&&branches)for(const t of tasks)targets(t,policies,branches);
  return tasks.map(t=>t.best);
}
