import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { decodePair } from "../src/solver/modelPair.js";
import * as ort from "onnxruntime-web/wasm";
import { searchV11 } from "../prototypes/v11formal/search.mjs";
import { finishV4 } from "../prototypes/v4/finish.mjs";
import { makeUnifiedRequest, renderCandidates, runUnifiedWorker } from "../src/solver/unifiedClient.js";
import { solveUnified, compareBySteps, order } from "../src/solver/unifiedSearch.js";
import { compare } from "../prototypes/unified/solver.mjs";
import { loadWebSolver } from "./load_web_solver.mjs";
import { verifySolution } from "./solver_reference.mjs";
import { editorCapacity } from "../prototypes/unified/bounds.mjs";
import { searchPolicy } from "../prototypes/unified/routes/policy.mjs";
import { replaySolverPath } from "../src/solver/pathReplay.js";
import { makePlan } from "../prototypes/unified/plan.mjs";
import { projection } from "../prototypes/unified/routes/targets.mjs";

const {evaluateBoard,makePoolRank} = await loadWebSolver();
test("Web V11 uses the fixed R132 policy and value snapshot",()=>{
  const raw=readFileSync(new URL("../src/solver/v64-r132.json",import.meta.url));
  const pair=JSON.parse(raw);
  const {bytes,round}=decodePair(pair);
  assert.equal(round,132);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),pair.sha256);
  assert.equal(createHash("sha256").update(JSON.stringify(pair)).digest("hex"),
    "7d7318f443e20b36c096af9a296580a816cb77630a866d9bdab7f971f177d8f4");
});
const example = JSON.parse(readFileSync(new URL("../prototypes/unified/example.json",import.meta.url)));
const config = {maxSteps:240, hardStepLimitEnabled:true, hardStepLimit:30, maxNodes:5000};
const request = (overrides={}, settings={}) => makeUnifiedRequest(example.board,
  {...config,...settings}, {...example,priority:"combo",...overrides});

test("V11 Dynamic accepts Web requests and returns ranked replayable routes",async()=>{
  const {bytes,valueModel}=decodePair(JSON.parse(readFileSync(new URL("../src/solver/v64-r132.json",import.meta.url))));
  ort.env.wasm.numThreads=1;
  const session=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  try {
    for(const [hardStepLimit,priority,target] of [[30,"combo",example.initTargetCombo],[80,"steps",null]]){
      const specials=example.specials;
      const q=request({priority,initTargetCombo:target,specials},{hardStepLimit,proveShortest:hardStepLimit===30});
      assert.equal(q.options.board,undefined);
      let time=0;
      const raw=await searchV11(q,session,{ms:3000,now:()=>time+=.1,valueModel});
      const list=renderCandidates(q,finishV4(q,raw,raw.control),evaluateBoard);
      assert.ok(list.length>0&&list.length<=10);
      assert.equal(new Set(list.map(c=>c.signature)).size,list.length);
      for(const [i,c] of list.entries()){
        assert.ok(c.steps<=hardStepLimit&&verifySolution(q.board,c,q.options).legal);
        assert.equal(c.shields.length,3);

        if(i)assert.ok(order(q.options,list[i-1],c)<=0);
      }
    }
  } finally {await session.release();}
});

test("Web UI sends numeric shield counts, user caps, seed and all orb rules",()=>{
  const q = request({specials:[{type:"clearCount",clearCount:"23"}]});
  assert.equal(q.options.specials[0].clearCount,23);
  assert.equal(q.options.maxSteps,30);
  assert.equal(q.seed,20261217);
  assert.deepEqual(q.options.ruleProfile,example.ruleProfile);
  assert.equal(request({},{hardStepLimitEnabled:false}).options.maxSteps,240);
  assert.equal(request({},{maxSteps:80,hardStepLimit:120}).options.maxSteps,120);
});

for (const [priority,hardStepLimit] of [["combo",30],["steps",80]]) {
  test("worker results replay through both Web and reference verifiers at " + hardStepLimit + " steps",()=>{
    const q = request({priority},{hardStepLimit,proveShortest:true});
    const progress = [];
    const result = solveUnified(q,p=>progress.push(p.current));
    const list = renderCandidates(q,result,evaluateBoard);
    assert.equal(result.outcome,"witness");
    assert.ok(result.nodes<=q.maxNodes);
    assert.ok(progress.length && progress.every((n,i)=>n<=(q.maxNodes) && (!i || n>=progress[i-1])));
    assert.ok(list.length && list.length<=10);
    assert.equal(new Set(list.map(c=>c.signature)).size,list.length);
    assert.equal(list[0].signature,"7|1");
    assert.equal(list[0].steps,1);
    assert.ok(list[0].shortestProven);
    assert.deepEqual(list[0].shields,[true,true,true]);
    for (const [i,c] of list.entries()) {
      const checked = verifySolution(q.board,c,q.options);
      assert.ok(checked.legal);
      assert.equal(checked.evaluation.success,c.success);
      assert.equal(c.combos,c.initialCombos+c.skyfallCombos);
      assert.ok(c.steps<=hardStepLimit);
      if (i) assert.ok(order(q.options,list[i-1],c)<=0);
    }
  });
}

test("both modes check requirements, shields and exact target before their two tie breakers",()=>{
  const a = {rank:[1,1,0,0,2,-1],target:false,initialCombos:1,steps:1};
  const b = {rank:[1,1,0,0,7,-14],target:false,initialCombos:7,steps:14};
  assert.ok(compareBySteps(a,b)<0 && compare(a,b)>0);
  for(const priority of ["steps","combo"]){
    const opts={priority,initTargetCombo:9};
    assert.ok(order(opts,a,b)>0);
    assert.ok(order(opts,{...a,initialCombos:8,rank:[1,1,0,0,8,-1]},
      {...b,initialCombos:11,rank:[1,1,0,0,11,-14]})<0);
    assert.ok(order(opts,a,{...b,rank:[1,0,1,1,7,-14]})<0);
  }
  for(const cmp of [compareBySteps,compare]){
    assert.ok(cmp(a,{...b,rank:[1,0,1,1,7,-14]})<0);
    assert.ok(cmp(a,{...b,rank:[1,1,1,0,7,-14]})>0);
    assert.ok(cmp(a,{...b,rank:[1,1,0,1,7,-14]})>0);
    assert.ok(cmp(a,{...b,rank:[1,1,0,0,7,-1],steps:1})>0);
    assert.ok(cmp(a,{...b,rank:[1,1,0,0,2,-14]})<0);
  }
});

test("classic pools use the selected mode even with the target off or missed",()=>{
  for(const target of [-1,9]){
    for(const mode of ["steps","combo"]){
      const rank=(initialCombos,combos,steps)=>makePoolRank(
        {initialCombos,combos,path:Array(steps+1)},mode,[],target);
      const a=rank(1,2,1),b=rank(1,7,14);
      const first=a.findIndex((n,i)=>n!==b[i]);
      assert.equal(a[first]>b[first],mode==="steps");
      assert.deepEqual(a.slice(-3,-1),mode==="steps"?[-1,2]:[2,-1]);
      if(target===9)assert.ok(rank(7,7,14).at(-4)>a.at(-4));
    }
  }
});

test("classic ranking respects both last shield positions and their reordered priority",()=>{
  const count=n=>({type:"clearCount",clearCount:n});
  const slots=[{type:"none"},count(6),count(9)];
  const score=n=>makePoolRank({initialClearedCount:n,path:[0,1]},"steps",slots,-1)[1];
  assert.ok(score(6)>score(9) && score(9)>score(3));
  [slots[1],slots[2]]=[slots[2],slots[1]];
  assert.ok(score(9)>score(6) && score(6)>score(3));
});

test("Web result colors ignore missed targets but respect required orbs and shields",()=>{
  const q=request();
  const c=solveUnified(q).candidates[0];
  const status=overrides=>renderCandidates(q,{candidates:[{...c,success:false,target:false,...overrides}]},evaluateBoard)[0].conditionsMet;
  assert.equal(status({}),true);
  assert.equal(status({requirements:[false]}),false);
  assert.equal(status({shields:[false,null,null]}),false);
});

test("unreachable and corrupt routes do not turn into playable Web results",()=>{
  const q = request();
  const invalid = {path:[{r:1,c:1},{r:3,c:3}],steps:1};
  assert.throws(()=>renderCandidates(q,{candidates:[invalid]},evaluateBoard),/Invalid route/);
  const blocked = {...q,board:q.board.map(row=>row.map(v=>v+10))};
  assert.deepEqual(solveUnified(blocked).candidates,[]);
  const result = solveUnified(q);
  result.candidates[0].combos = 99;
  assert.throws(()=>renderCandidates(q,result,evaluateBoard),/mismatch/);
});

test("a cancelled request does not launch a worker",async()=>{
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runUnifiedWorker(request(),controller.signal,()=>{}),{name:"AbortError"});
});

test("only one row-0 copy can fund first-wave requirements, never N1 or N2",()=>{
  const board=Array.from({length:6},()=>Array(6).fill(2));
  board[0]=[0,1,13,13,13,13];
  board[1]=[0,0,1,1,1000,2001];
  const zero=Array(6).fill(0);
  assert.deepEqual(editorCapacity(board,false,zero),[2,2,24,0,0,0]);
  assert.deepEqual(editorCapacity(board,true,zero),[3,3,24,0,0,0]);
  assert.equal(editorCapacity(board,true,[3,0,0,0,0,0])[1],2);
  assert.equal(editorCapacity(board,true,[2,2,24,0,0,0])[0],2);
});

test("both objectives and all performance levels alter work before ranking",()=>{
  for(const priority of ["steps","combo"]) {
    let previous;
    for(const [i,beamWidth] of [350,550,800,1200,2000].entries()) {
      const q=request({priority},{performanceLevel:i+1,beamWidth});
      const p=searchPolicy(q.options);
      assert.equal(p.short,priority==="steps");
      assert.equal(p.width,beamWidth);
      if(previous) for(const k of ["proposals","route","near","high","repair","depthNodes"])
        assert.ok(previous[k]<p[k]);
      previous=p;
    }
  }
  assert.ok(searchPolicy({priority:"steps"}).breadth>searchPolicy().breadth);
});

test("equal-count shield propagates the two water triples to the fire layout",()=>{
  const p=projection(makePlan(example.board,example));
  assert.ok(p.wants.some(w=>w.where.orb===1 && !w.where.size && w.count===2));
});

test("percentage checks run at release, including a diagonal first step",()=>{
  const path=[[1,0],[2,1],[2,2],[2,3],[2,4],[2,5]].map(([r,c])=>({r,c}));
  assert.equal(replaySolverPath(example.board,path.slice(0,5),{diagonalPercent:20}),null);
  assert.ok(replaySolverPath(example.board,path,{diagonalPercent:20}));
  for(const diagonalPercent of [0,10,20,25,30,50,60,100]) {
    const q=request({initTargetCombo:2,specials:[],ruleProfile:{requirements:[]}},
      {diagonalPercent,maxNodes:1200});
    const list=renderCandidates(q,solveUnified(q),evaluateBoard);
    assert.ok(list.length);
    for(const s of list) {
      const n=s.path.slice(1).filter(({r,c},i)=>s.path[i].r!==r && s.path[i].c!==c).length;
      assert.ok(n*100<=diagonalPercent*s.steps);
    }
  }
});
