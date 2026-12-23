"""Evaluate the frozen comparison model on held-out trajectories."""
from pathlib import Path
import hashlib
import json
import sys
import numpy as np
import onnxruntime as ort

report = Path("reports/unified-learning-v3" if "--v3" in sys.argv else "reports/unified-learning")
model = (report / "bench.onnx").read_bytes()
session = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
rows = np.fromfile("training_runs/unified_v2/test.bin", dtype="<f4").reshape(-1,947)
action,value,goal,_ = session.run(None,{"state_features":rows[:,:882]})
y = rows[:,882:]
result = dict(sha256=hashlib.sha256(model).hexdigest(), states=len(y),
              top1=float(np.mean(action.argmax(1)==y[:,0])),
              top3=float(np.mean((action.argsort(1)[:,-3:]==y[:,0,None]).any(1))),
              goal_accuracy=float(np.mean(goal.argmax(2)==y[:,5:35])),
              value_mae=float(np.abs(value-y[:,1:5]).mean()))
print(result)
(report/"holdout.json").write_text(json.dumps(result,indent=2))
