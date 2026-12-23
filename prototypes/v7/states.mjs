import {boardKey,pathOf} from "../unified/routes/moves.mjs";
import {engine} from "../v4/bits.mjs";
import {projection} from "../unified/routes/targets.mjs";
import {order} from "../../src/solver/unifiedSearch.js";

// Never cache moves. A transition costs a swap and depends on the remaining
// resources, whereas resolving all waves depends only on this plan and board.
export function evaluations(plan,limit=16384){
  const map=new Map(),fast=engine(plan),project=projection(plan);
  const stats={hits:0,misses:0,evictions:0};
  function lookup(s,key=boardKey(s.cells)){
    let value=map.get(key);
    if(value){stats.hits++;return value;}
    stats.misses++;
    const {groups,affinity}=fast.settle(s.cells,s.bits);
    const ev=project.evaluate(groups);
    Object.freeze(ev.rank);
    value={ev,affinity,groups};
    if(map.size>=limit){
      for(const k of map.keys()){
        map.delete(k);stats.evictions++;
        if(map.size<=limit*.75)break;
      }
    }
    map.set(key,value);
    return value;
  }
  return {lookup,stats};
}

const position=(s,key)=>key+String.fromCharCode(s.at,+s.top+2*Number(s.stop));
export function dominance(graph,percent){
  const seen=new Map();
  const slack=s=>percent===0||percent===100?0:percent*s.depth-100*s.diag;
  // Call only for retained states. Dropped beam candidates never block
  // later arrivals. Roots are not valid non-empty releases.
  function remember(s,key){
    if(graph.history||!s.depth)return;
    const k=position(s,key),v=slack(s);
    const list=(seen.get(k)??[]).filter(([d,a])=>d<s.depth||a>v);
    list.push([s.depth,v]);
    seen.set(k,list);
  }
  function dominated(s,key){
    if(graph.history||!s.depth)return false;
    const list=seen.get(position(s,key));
    return !!list&&list.some(([d,a])=>d<=s.depth&&a>=slack(s));
  }
  return {remember,dominated};
}

export function reuse(o,g,verify){
  const roots=new Map(g.roots.map(s=>[s.at,s])),tails=new Map();
  const stats={loops:0,loopSaved:0,replayed:0,replaySaved:0};
  function trace(y){
    let s=roots.get(y.path[0].r*6+y.path[0].c);
    return y.path.map(({r,c},i)=>{
      if(i)s=g.step(s,r*6+c);
      return position(s,boardKey(s.cells));
    });
  }
  function compact(y,check=()=>{}){
    if(g.history||!y.legal)return y;
    for(;;){
      const keys=trace(y);
      let improved=false;
      outer:for(let span=y.steps-1;span>=2;span--)for(let i=0;i+span<=y.steps;i++){
        if(keys[i]!==keys[i+span])continue;
        check();
        const z=verify(y.path.slice(0,i+1).concat(y.path.slice(i+span+1)));
        if(z.legal&&z.signature===y.signature&&order(o,z,y)<0){
          y=z;stats.loops++;stats.loopSaved+=span;improved=true;break outer;
        }
      }
      if(!improved)return y;
    }
  }
  function index(list){
    tails.clear();
    if(g.history)return;
    for(const y of list)trace(y).forEach((key,d)=>{
      // Prefer the highest-ranked route. Within that route retain the
      // last occurrence, which leaves the shortest available suffix.
      const previous=tails.get(key);
      if(d&&d<y.steps&&(!previous||previous.y===y))tails.set(key,{y,d});
    });
  }
  function tryTail(s,key,offer){
    if(!tails.size||s.stop)return;
    const old=tails.get(position(s,key));
    if(!old||old.d<=s.depth)return;
    const z=verify(pathOf(s).concat(old.y.path.slice(old.d+1)));
    if(z.legal&&order(o,z,old.y)<0){
      stats.replayed++;stats.replaySaved+=old.d-s.depth;
      offer(z);tails.delete(position(s,key));
    }
  }
  return {compact,index,tryTail,stats};
}
