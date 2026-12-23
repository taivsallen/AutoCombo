import {component,clearMask} from "../v4/bits.mjs";
import {ids,masks,pop,compare} from "./core.mjs";
import {beam} from "./beam.mjs";
import {pathOf} from "../unified/routes/moves.mjs";

function spatial(c,s,parent){
  const bits=masks(s.cells),old=masks(parent.cells);
  const groups=c.groups(s),prior=c.groups(parent);
  let clusters=0,largest=0,spread=0,gaps=0,excess=0,far=0,neighbors=0,ready=0,stable=0;
  for(let i=0;i<6;i++){
    const b=bits[i],rule=c.plan.limits.rules[i];
    for(let m=b;m;){
      const part=component(m),n=pop(part);
      m^=part;clusters++;largest=Math.max(largest,n);excess+=Math.max(0,n-rule.min);
    }
    const present=clearMask(b,rule);
    stable+=pop(present&clearMask(old[i],rule));
    for(let j=6;j<36;j++){
      const u=1<<(j-6),dist=k=>Math.abs(k%6-j%6)+Math.abs(Math.floor(k/6)-Math.floor(j/6));
      if(b&u){
        if(dist(s.at)===1&&s.cells[s.at]%10===i)neighbors++;
        for(let k=j+1;k<36;k++)if(b&(1<<(k-6)))spread+=dist(k);
      }else if(clearMask(b|u,rule)&u){
        gaps++;
        if(dist(s.at)>3)far++;else ready++;
      }
    }
  }
  const changed=groups.filter(g=>!prior.some(p=>g.mask===p.mask&&g.orb===p.orb&&g.wave===p.wave)).length;
  const clear=groups.filter(g=>!g.wave).reduce((n,g)=>n+g.size,0);
  return {clusters,largest,spread,gaps,excess,far,neighbors,ready,stable,changed,
    loose:30-clear,cascade:groups.filter(g=>g.wave).length,instant:groups.length,
    breaks:Math.max(0,prior.length-groups.length)};
}
export function forks(c,ref,value,nodes=4096){
  const route=c.trace(ids(ref)),points=[];
  const {firstLoss}=beam(c,{reference:ref,value,nodes:24000});
  const add=(s,kind)=>{
    const choices=[];
    for(const to of c.g.neighbors[s.at]){
      const t=c.g.step(s,to);
      if(!t)continue;
      const run=beam(c,{prefix:t,value,nodes,width:32});
      choices.push({to,selected:route[s.depth+1]?.path===t.path,features:spatial(c,t,s),
        cells:t.cells,expanded:run.expanded,best:run.best});
    }
    if(choices.length>1)points.push({kind,depth:s.depth,path:pathOf(s),diag:s.diag,
      firstLossParent:kind==="reference"&&s.depth+1===firstLoss?.d,choices});
  };
  const depths=new Set([0,1,2,4,Math.floor(ref.steps*.35),Math.floor(ref.steps*.7),ref.steps-2]);
  if(firstLoss)depths.add(firstLoss.d-1);
  for(const d of depths){
    if(d<0||d>=ref.steps)continue;
    add(route[d],"reference");
    if(d>0&&d<=4){
      const s=route[d-1];
      const alt=c.g.neighbors[s.at].map(i=>c.g.step(s,i)).find(t=>t&&!t.stop&&t.path!==route[d].path);
      if(alt)add(alt,"alternative");
    }
  }
  // Also compare legal starts at a common budget.
  const starts=c.g.roots.map(t=>{
    const run=beam(c,{prefix:t,value,nodes,width:32});
    return {at:t.at,selected:t.at===route[0].at,best:run.best,expanded:run.expanded};
  });
  return {points,starts,nodes,firstLoss};
}
export function correlations(data){
  const summary={};
  let pairs=0;
  for(const p of data.points){
    const a=p.choices.filter(x=>x.best);
    for(let i=0;i<a.length;i++)for(const b of a.slice(i+1)){
      const x=a[i],order=Math.sign(compare(b.best,x.best));
      if(!order)continue;
      pairs++;
      const depth=p.depth<5?"early":"late";
      for(const [key,v] of Object.entries(x.features)){
        const h=summary[depth+"."+key]??={higherWins:0,lowerWins:0,tie:0};
        const z=(v-b.features[key])*order;
        h[z>0?"higherWins":z<0?"lowerWins":"tie"]++;
      }
    }
  }
  return {summary,pairs};
}
