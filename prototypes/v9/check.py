"""Forward-only compatibility test. No optimizer, checkpoint or training."""
import json
import subprocess
import torch
from train import export, predict, errors, initialize

torch.manual_seed(42)
net,keep,trust = initialize(torch,"cpu")
model = export(net,1,trust,keep,1.)
script = """
import {validate,retention,active,r20} from './prototypes/v9/models.mjs';
import {infer} from './prototypes/v8/reach.mjs';
import {samples} from './prototypes/v9/samples.mjs';
import {reverseBoard} from './prototypes/v9/boards.mjs';
import {makePlan} from './prototypes/unified/plan.mjs';
import {evaluator} from './prototypes/unified/solver.mjs';
import {verified} from './prototypes/unified/routes/fixtures.mjs';
import {readFileSync} from 'node:fs';
const m=validate(JSON.parse(readFileSync(0)));
const {o,path}=reverseBoard(195,20);
const y=evaluator(makePlan(o.board,o)).verify(path.map(([r,c])=>({r,c})));
const rows=samples(o,verified(o,[y],true),71,false);
const frozen=active(r20());
console.log(JSON.stringify([rows,rows.map(r=>infer(m,r.slice(1,41),r[41],r[42])),
  rows.map(r=>infer(frozen,r.slice(1,41),r[41],r[42])),rows.map(r=>retention(m,r.slice(1,41)))]));
"""
rows, expected, frozen, retention = json.loads(subprocess.check_output(["node","--input-type=module","-e",script],
                                                   input=json.dumps(model).encode()))
with torch.no_grad():
    data = torch.tensor(rows,dtype=torch.float32)
    p,r,h,d,l = predict(torch,net,data).T
    score = 28*p*trust[0]+24*r*trust[1]+35*h.clamp(0,3)*trust[2]-18*d.clamp(0,1)*trust[3]+12*l*trust[4]
    assert torch.isfinite(errors(torch,net,data)).all()
    error = (score-torch.tensor(expected)).abs().max().item()
    assert error<.0001,error
    assert (score-torch.tensor(frozen)).abs().max()<.0001
    assert (keep(data[:,1:41]).flatten()-torch.tensor(retention)).abs().max()<.0001
    print("Verified",len(rows),"rows, max error",error,"CUDA",torch.cuda.is_available())
