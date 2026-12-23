"""Forward-only compatibility test. No optimizer, checkpoint or training."""
import json
import subprocess
import torch
from train import export, predict, errors

torch.manual_seed(42)
net = torch.nn.Sequential(torch.nn.Linear(40,24),torch.nn.ReLU(),torch.nn.Linear(24,9))
model = export(net,1,[1]*5)
script = """
import {validate} from './prototypes/v8/models.mjs';
import {infer} from './prototypes/v8/reach.mjs';
import {samples} from './prototypes/v8/samples.mjs';
import {reverseBoard} from './prototypes/v8/boards.mjs';
import {makePlan} from './prototypes/unified/plan.mjs';
import {evaluator} from './prototypes/unified/solver.mjs';
import {verified} from './prototypes/unified/routes/fixtures.mjs';
import {readFileSync} from 'node:fs';
const m=validate(JSON.parse(readFileSync(0)));
const {o,path}=reverseBoard(195,20);
const y=evaluator(makePlan(o.board,o)).verify(path.map(([r,c])=>({r,c})));
const rows=samples(o,verified(o,[y],true),71,false);
console.log(JSON.stringify([rows,rows.map(r=>infer(m,r.slice(1,41),r[41],r[42]))]));
"""
rows, expected = json.loads(subprocess.check_output(["node","--input-type=module","-e",script],
                                                   input=json.dumps(model).encode()))
with torch.no_grad():
    data = torch.tensor(rows,dtype=torch.float32)
    p,r,h,d,l = predict(torch,net,data).T
    score = 28*p+24*r+35*h.clamp(0,3)-18*d.clamp(0,1)+12*l
    assert torch.isfinite(errors(torch,net,data)).all()
    error = (score-torch.tensor(expected)).abs().max().item()
    assert error<.0001,error
    print("Verified",len(rows),"rows, max error",error,"CUDA",torch.cuda.is_available())
