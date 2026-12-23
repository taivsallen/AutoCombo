import assert from "node:assert/strict";
import {context,encode,action} from "./features.mjs";
import {makePlan} from "../plan.mjs";
import {simulator} from "../events.mjs";
import {space} from "../routes/moves.mjs";
import {verified} from "../routes/fixtures.mjs";

export function samples(o,y){
    const vectors=[];
    verified(o,[y],true);
    const plan=makePlan(o.board,o),sim=simulator(plan),graph=space(plan),ctx=context(plan,o);
    const end=sim.move(y.path).cells;
    const mask=Array(30).fill(0);
    for(const g of sim.settle(end))if(!g.wave)for(const [r,c] of g.cells)mask[(r-1)*6+c]=1;
    const ids=y.path.map(([r,c])=>6*r+c);
    let state=graph.roots.find(s=>s.at===ids[0]);
    for(let i=0;i<ids.length-1;i++){
      const x=encode(ctx,state,plan),dir=action(ids[i],ids[i+1]);
      assert.ok(dir>=0 && x.every(Number.isFinite));
      const dim=x.length;assert.equal(dim,882);
      // Partial trajectories carry value supervision, with reduced imitation weight.
      const label=[dir,y.combos/30,y.initialCombos/30,+y.success,(y.steps-i)/80,
        ...end.slice(6).map(v=>v%10),...mask];
      vectors.push(Buffer.from(Float32Array.from([...x,...label]).buffer));
      state=graph.step(state,ids[i+1]);assert.ok(state);
    }
    assert.ok(graph.releasable(state));assert.deepEqual(state.cells,end);
    return Buffer.concat(vectors);
}
