import {readFileSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {createInterface} from "node:readline";
import {scenario} from "./scenarios.mjs";
import {samples} from "./samples.mjs";
import {guidance,loadModel} from "./guide.mjs";
import {solve as solveV4} from "../../v4/solve.mjs";
import {searchV51} from "../../v51/search.mjs";
import {fixtures,verified} from "../routes/fixtures.mjs";
import {order,explore,reverseCase} from "./explore.mjs";
import {trees} from "../../v6/tree.mjs";
import {arms,category,learn,searchV6} from "../../v6/search.mjs";
import {hardCases} from "../../v6/curriculum.mjs";

import {labels} from "../../v61/horizon.mjs";
import {searchV61} from "../../v61/search.mjs";
import {makePlan} from "../plan.mjs";
import {fresh} from "../../v62/boards.mjs";
import {collect} from "../../v62/objective.mjs";
import {openSpatial} from "../../v62/spatial.mjs";
import {reserved} from "../../v63/boards.mjs";
import {relabel} from "../../v63/continuations.mjs";
import {searchV64} from "../../v64/search.mjs";
import {relabel as learn64} from "../../v64/continuations.mjs";
const v64=process.env.COMBO_ENGINE==="v64";
const v63=v64||process.env.COMBO_ENGINE==="v63";
const v62=v63||process.env.COMBO_ENGINE==="v62";
const v61=v62||process.env.COMBO_ENGINE==="v61";
const v6=v61||process.env.COMBO_ENGINE==="v6";
const dir=v64?"training_runs/v64/":v63?"training_runs/v63/":v62?"training_runs/v62/":v61?"training_runs/v61/":v6?"training_runs/v6/":"training_runs/unified_v3/",src="training_runs/unified_v2/";
const [mode,num,model,opponent]=process.argv.slice(2),generation=Number(num);
const rows=[0,1,2].flatMap(i=>JSON.parse(readFileSync(src+"part"+i+".json")));
const identity=b=>b.flat().map(v=>v%10).join(",");
const seen=new Set([...rows,...fixtures].map(r=>identity(r.options.board)));
if(v63)for(const o of reserved)seen.add(identity(o.board));
if(v62)for(const o of fresh)seen.add(identity(o.board));
const prior=model==="none"?null:await loadModel(model);
const nodes=Number(process.env.COMBO_NODES);
const step=(i,n)=>console.log("STEP",i,n);
async function solve(o,seed,session,budget=nodes){
  const req={board:o.board,options:o,seed,priority:o.priority,maxNodes:budget};
  const best=solveV4(req,await guidance(o,session)).candidates[0];
  return best?verified(o,[best],true)[0]:null;
}
function save(name,data){
  const path=dir+name;
  writeFileSync(path+".tmp",data);
  renameSync(path+".tmp",path);
}
function tally(){
  return {wins:0,ties:0,losses:0,baseline:0,candidate:0};
}
function record(score,o,a,b){
  const d=order(o,a,b);
  score[d>0?"wins":d<0?"losses":"ties"]++;
  score.baseline+=Number(a.success);
  score.candidate+=Number(b.success);
}
async function gate(){
  const challenger=await loadModel(opponent);
  const scores={};
  // Two different validation boards per family, paired at both caps.
  const trials=rows.filter(r=>r.split==="valid"&&Math.floor(+r.options.id.slice(4)/20)<20);
  let i=0;
  for(const cap of [30,80]){
    const bucket=scores[cap]={pure:tally(),champion:tally(),meanCombo:0,meanSteps:0};
    for(const r of trials){
      // One fixed-target and one unconstrained case per family.
      const enabled=Number(r.options.id.slice(4))<200;
      const o={...r.options,maxSteps:cap,priority:enabled?"steps":"combo",
        initTargetCombo:enabled?r.options.initTargetCombo:null};
      const a=await solve(o,r.seed,null);
      const b=prior?await solve(o,r.seed,prior):a;
      const c=await solve(o,r.seed,challenger);
      if(!a||!b||!c)throw Error("Incomplete validation "+o.id);
      record(bucket.pure,o,a,c);
      record(bucket.champion,o,b,c);
      bucket.meanCombo+=c.combos/trials.length;
      bucket.meanSteps+=c.steps/trials.length;
      step(++i,trials.length*2);
    }
  }
  return scores;
}
async function teach(){
  const memoryPath=dir+"memory.json";
  const old=existsSync(memoryPath)?JSON.parse(readFileSync(memoryPath)):{entries:[],level:1,total:0};
  if(old.generation===generation)return old.summary;
  const pairFile=dir+(v6?"champion.json":"v51.json");
  const pair=prior&&existsSync(pairFile)?JSON.parse(readFileSync(pairFile)):null;
  const valueModel=pair?.value;
  const spatial=v64?(pair?.trust>0?await openSpatial(pair.spatial):null):v63&&pair?.student?await openSpatial(pair.student):v62&&pair?.spatial?await openSpatial(pair.spatial):null;
  const table=structuredClone(old.summary?.table??pair?.table??{});
  const probes=new Map();
  const memory=new Map(old.entries.map(r=>[r.options.id,r]));
  const hard=old.entries.filter(r=>!r.best.success).slice(-120);
  const level=old.level;
  const score={...tally(),level,solved:0,newRecords:0,explorationWins:0,reverseSolved:0,revisited:0};
  const batch=[],replay=[],pairs=[];
  for(let i=0;i<(v63?60:120);i++){
    let r=scenario((v6?90000000:10000000)+generation*120+i);
    if(r.family==="free"||(generation+Math.floor(i/20)+i)%3===0)r.options.initTargetCombo=null;
    r.options.priority=r.options.initTargetCombo==null?"combo":"steps";
    if(seen.has(identity(r.options.board)))continue;
    seen.add(identity(r.options.board));
    batch.push(r);
  }
  if(v6){
    score.focus={};
    const history=old.entries.length?old.entries:JSON.parse(readFileSync(dir+"seed-memory.json")).entries;
    for(const r of hardCases(history,generation,v63?12:24)){
      const key=identity(r.options.board);
      if(seen.has(key))continue;
      seen.add(key);batch.push(r);
      score.focus[r.family]=(score.focus[r.family]??0)+1;
    }
  }
  for(let i=0;i<12;i++){
    const r=reverseCase(scenario(300000000+20*(generation*12+i)),level);
    r.options.priority="steps";
    if(!seen.has(identity(r.options.board)))batch.push(r);
  }
  // A free board is "solved" at any Combo. Also revisit long successful
  // witnesses so the learner can discover better paths on those boards.
  const long=v64?old.entries.filter(r=>r.best.success&&r.best.steps>4&&r.attempts<4)
    .sort((a,b)=>b.best.steps-a.best.steps).slice(0,4):[];
  const revisits=[...hard.slice(0,8-long.length),...long];
  for(const r of revisits)batch.push({...r,history:r.best,seed:(r.seed+generation)>>>0});
  score.revisited=revisits.length;
  const ready=[];
  score.pairedWins=0;
  let count=0;
  for(const r of batch){
    const o=r.options;
    const a=await solve(o,r.seed,null),b=await solve(o,r.seed,prior);
    if(a&&b){
      record(score,o,a,b);
      const deep=r.history?await solve(o,r.seed^12345,prior,nodes*3):null;
      // Add the reigning pair's route to the teacher pool, never to the gate.
      let paired;
      if(valueModel){
        const request={board:o.board,options:o,seed:r.seed,priority:o.priority,maxNodes:nodes};
        const probe=v61&&!v63&&!probes.has(category(o));
        if(probe){
          console.log("PROBE",category(o),"online");
          probes.set(category(o),1);
        }
        const result=v64?await searchV64(request,prior,{ms:110,valueModel,spatial,trust:pair.trust}):v61?await searchV61(probe?{...request,maxNodes:50000}:request,prior,
          {v62,v63,trust:v63?(pair.trust??0):1,spatial,ms:v63?110:probe?3000:180,valueModel,table,horizon:pair.horizon,learn:true}):v6?await searchV6(request,prior,{ms:180,valueModel,table:pair.table}):
          await searchV51(request,prior,{ms:180,valueModel});
        if(result.candidates.length){
          paired=verified(o,[result.candidates[0]],true)[0];
          if(order(o,paired,a)<0&&order(o,paired,b)<0)score.pairedWins++;
        }
        if(v6 && !v61 && !probes.has(category(o))){
          // Compare all arms on this same training board, rotating their start order.
          const outcomes=[];
          for(let j=0;j<arms.length;j++){
            const arm=(generation+count+j)%arms.length;
            console.log("PROBE",category(o),arms[arm].name);
            const trial=await searchV6({...request,maxNodes:50000},prior,{valueModel,arm,ms:3000});
            outcomes[arm]=trial.candidates.length?verified(o,[trial.candidates[0]],true)[0]:null;
          }
          learn(table,o,outcomes);
          probes.set(category(o),(probes.get(category(o))??0)+1);
        }
      }
      ready.push({...r,baseline:a,guided:b,deep,paired});
    }
    step(++count,batch.length+8);
  }
  await spatial?.release();
  const input=createInterface({input:process.stdin})[Symbol.asyncIterator]();
  async function infer(xs){
    const bytes=Buffer.concat(xs.map(x=>Buffer.from(x.buffer)));
    console.log("GPU",bytes.toString("base64"));
    const {value,done}=await input.next();
    if(done)throw Error("GPU disconnected");
    const buf=Buffer.from(value,"base64");
    const v=new Float32Array(buf.buffer,buf.byteOffset,buf.length/4);
    if(v.length!==xs.length*12||!v.every(Number.isFinite))throw Error("Invalid GPU results");
    return v;
  }
  const policies=[],branches=[],longRows=[],spatialRows=[],legacyRows=[];
  const found=v6?(await trees(ready,infer,{policies,branches})).map((y,i)=>
    y?verified(ready[i].options,[y],true)[0]:null):await explore(ready,infer,64,policies);
  if(v6){
    if(!branches.length||!policies.length)throw Error("Empty tree replay");
    score.table=table;
    score.probes=Object.fromEntries(probes);
    score.branches=branches.length;
    save("branches-"+generation%6+".json",JSON.stringify(branches));
  }
  await input.return();
  process.stdin.pause();
  step(batch.length+7,batch.length+8);
  for(const [i,r] of ready.entries()){
    const {options:o,seed,family,baseline:a,guided:b,history,witness,deep}=r;
    const better=(x,y)=>order(o,x,y)<0;
    const pool=[a,b,r.paired,found[i],deep,history,witness].filter(Boolean).sort((x,y)=>order(o,x,y));
    let y=pool[0];
    if(v61){
      const routes=[a,...pool.filter(x=>x!==a)];
      const split=o.board.flat().reduce((n,v)=>(Math.imul(n,31)+v%10)>>>0,17)%(v63?5:10);
      if(v64){
        const data=learn64(o,routes,split,seed,32,r.witnesses);
        r.evidence=data.evidence;
        r.witnesses=data.witnesses;
        score.labels??={};
        for(const [key,n] of Object.entries(data.stats))score.labels[key]=(score.labels[key]??0)+n;
        if(data.winner&&better(data.winner,y)){
          y=verified(o,[data.winner],true)[0];
          pool.unshift(y);
          score.rolloutWins=(score.rolloutWins??0)+1;
        }
        for(const pair of data.fresh){
          if(pair.length!==1786||!pair.every(Number.isFinite))throw Error("Invalid V6.4 label");
          spatialRows.push(Buffer.from(Float32Array.from(pair).buffer));
        }
      }else if(v63){
        const data=relabel(o,routes,split,seed);
        if(data.winner&&better(data.winner,y)){
          y=verified(o,[data.winner],true)[0];
          pool.unshift(y);
          score.rolloutWins=(score.rolloutWins??0)+1;
        }
        score.attempts=(score.attempts??0)+data.attempts;
        score.upgraded=(score.upgraded??0)+data.improved;
        for(const row of data.horizons)longRows.push([split,...row]);
        for(const [list,rows] of [[legacyRows,data.old],[spatialRows,data.fresh]]){
          for(const pair of rows){
            if(pair.length!==1786||!pair.every(Number.isFinite))throw Error("Invalid V6.3 label");
            list.push(Buffer.from(Float32Array.from(pair).buffer));
          }
        }
      }else{
      const pairs62=v62?collect(o,makePlan(o.board,o),a,split):null;
      for(const row of labels(o,routes,pairs62?.observe))longRows.push([split,...row]);
      if(pairs62)for(const pair of pairs62.finish()){
        if(pair.length!==1786||!pair.every(Number.isFinite))throw Error("Invalid spatial row");
        spatialRows.push(Buffer.from(Float32Array.from(pair).buffer));
      }
      }
    }
    if(witness&&pool.some(x=>x!==witness&&x.success&&x.steps<=witness.steps))score.reverseSolved++;
    if(found[i]&&better(found[i],a)&&better(found[i],b))score.explorationWins++;
    if(!history||better(y,history))score.newRecords++;
    score.solved+=Number(y.success);
    const record={options:o,seed,family,best:y,breakthrough:better(b,a)||!!r.breakthrough,
      rare:o.specials.length>=2||family==="shape-count",attempts:(r.attempts??0)+1};
    if(v64)Object.assign(record,{evidence:r.evidence,witnesses:r.witnesses});
    const loser=pool.find(x=>better(y,x));
    if(loser){
      record.failure=loser;
      const win=samples(o,y),lose=samples(o,loser);
      // Paired actions at the first divergent move. Different starting cells
      // have distinct feature vectors and are scored by their state-action logits.
      let d=0;
      while(d+1<Math.min(y.steps,loser.steps)&&y.path[d].join()===loser.path[d].join()
            &&y.path[d+1].join()===loser.path[d+1].join())d++;
      if(y.path[d].join()!==loser.path[d].join()||y.path[d+1].join()!==loser.path[d+1].join()){
        const row=947*4;
        pairs.push(win.subarray(d*row,(d+1)*row),lose.subarray(d*row,(d+1)*row));
      }
    }
    memory.delete(o.id);memory.set(o.id,record);
    replay.push(samples(o,y));
  }
  if(!replay.length)throw Error("No legal examples");
  const all=[...memory.values()];
  const buckets={best:all.filter(r=>r.best.success),hard:all.filter(r=>!r.best.success),
    breakthrough:all.filter(r=>r.breakthrough),rare:all.filter(r=>r.rare),failures:all.filter(r=>r.failure)};
  const keep=new Set();
  for(const [name,list] of Object.entries(buckets)){
    const selected=list.slice(-400);
    score[name]=selected.length;
    selected.forEach(r=>keep.add(r));
    for(const r of selected.slice(-12))replay.push(samples(r.options,r.best));
  }
  score.pairs=pairs.length/2;
  score.policies=policies.length;
  score.total=old.total+ready.length-score.revisited;
  score.nextLevel=score.reverseSolved>=8?Math.min(6,level+1):level;
  if(v61){
    if(v62){
      if(v63&&!v64)save("legacy-"+generation%6+".bin",Buffer.concat(legacyRows));
      score.spatialPairs=spatialRows.length;
      save("spatial-"+generation%6+".bin",Buffer.concat(spatialRows));
    }
    if(!v64){
      score.horizonRows=longRows.length;
      save("horizon-"+generation%6+".json",JSON.stringify(longRows));
    }
  }
  save("replay-"+generation%6+".bin",Buffer.concat(replay));
  save("pairs.bin",Buffer.concat(pairs));
  save("policies.bin",Buffer.concat(policies.map(x=>Buffer.from(x.buffer))));
  save("memory.json",JSON.stringify({generation,entries:all.filter(r=>keep.has(r)),
    total:score.total,level:score.nextLevel,summary:score}));
  step(batch.length+8,batch.length+8);
  return score;
}
console.log(JSON.stringify(mode==="gate"?await gate():await teach()));
