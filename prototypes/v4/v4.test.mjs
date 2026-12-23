import test from 'node:test';
import assert from 'node:assert/strict';
import {makePlan} from '../unified/plan.mjs';
import {simulator} from '../unified/events.mjs';
import {evaluator} from '../unified/solver.mjs';
import {space,pathOf} from '../unified/routes/moves.mjs';
import {scenario} from '../unified/learning/scenarios.mjs';
import {fixtures,verified} from '../unified/routes/fixtures.mjs';
import {engine,masks,update,clearMask} from './bits.mjs';
import {compileDomains} from './domains.mjs';
import {solve} from './solve.mjs';

function normalize(groups){
  return groups.map(({cells,...g})=>g).sort((a,b)=>a.wave-b.wave||a.mask-b.mask);
}
test('No row wrap, full lines, overlap and connected-only L',()=>{
  const rule={mode:"line",min:3};
  assert.equal(clearMask(7<<5,rule),0);
  assert.equal(clearMask(63<<24,rule),63<<24);
  assert.equal(clearMask(7|(1<<7)|(1<<13),rule),7|(1<<7)|(1<<13));
  const l=3|(1<<6);
  assert.equal(clearMask(l,rule),0);
  assert.equal(clearMask(l,{mode:"connected",min:3}),l);
});
test('Differential replay across 20 families including diagonal, N1, N2 and row 0',t=>{
  let state=42;
  const pick=n=>((state=(Math.imul(state,1664525)+1013904223)>>>0)%n);
  let checked=0;
  for(let i=0;i<500;i++){
    const o=scenario(50000+i).options,plan=makePlan(o.board,o);
    const ref=simulator(plan),bits=engine(plan),graph=space(plan);
    let s=graph.roots[pick(graph.roots.length)],b=masks(s.cells);
    for(let j=0;j<16;j++){
      assert.deepEqual(b,masks(s.cells));
      assert.deepEqual(normalize(bits.settle(s.cells,b).groups),normalize(ref.settle(s.cells)),o.id);
      checked++;
      const paths=graph.neighbors[s.at].map(v=>graph.step(s,v)).filter(Boolean);
      if(!paths.length)break;
      const t=paths[pick(paths.length)];
      b=update(b,s,t);s=t;
    }
  }
  assert.ok(checked>4500);
  t.diagnostic(checked+" intermediate board comparisons");
});
test('Full-goal bound can cut work without suppressing partial results',()=>{
  const o={...fixtures.find(f=>f.options.id==="triple-23-6").options,maxSteps:3};
  const result=solve({board:o.board,options:o,maxNodes:5000,seed:20261217});
  assert.ok(result.details.boundCuts>0);
  assert.ok(verified(o,result.candidates,true).some(x=>!x.success));
});
test('A valid completion cannot be pruned by the symbolic lower bound',()=>{
  let paths=0;
  for(const {options:o} of fixtures.filter(f=>f.options.maxSteps===30)){
    const plan=makePlan(o.board,o),g=space(plan),ev=evaluator(plan);
    const dom=compileDomains(plan);
    if(!dom.slots.length)continue;
    const walk=(s,ancestors)=>{
      if(g.releasable(s)&&ev.verify(pathOf(s)).success){
        for(const p of ancestors)assert.ok(dom.lower(masks(p.cells))<=s.depth-p.depth,o.id);
        assert.equal(dom.lower(masks(s.cells)),0);
        paths++;
      }
      if(s.depth===2)return;
      for(const to of g.neighbors[s.at]){
        const child=g.step(s,to);
        if(child)walk(child,[...ancestors,s]);
      }
    };
    for(const s of g.roots)walk(s,[]);
  }
  assert.ok(paths>0);
});
test('Budget, group uniqueness, step caps, ranking, replay and deterministic search',()=>{
  for(const {options:o} of fixtures){
    const q={board:o.board,options:o,maxNodes:1200,seed:20261217};
    const r=solve(q);
    assert.ok(r.nodes<=q.maxNodes&&r.candidates.length<=10);
    assert.equal(new Set(r.candidates.map(y=>y.signature)).size,r.candidates.length);
    assert.ok(verified(o,r.candidates,true).every(y=>y.steps<=o.maxSteps));
    if(o.id==="ordinary-1")assert.deepEqual(solve(q),r);
  }
});
