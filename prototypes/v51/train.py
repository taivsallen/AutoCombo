"""Fit a small continuation value function. Keep the champion ONNX untouched."""
from pathlib import Path
import json
import sys
import torch
from torch import nn

torch.manual_seed(51)
device = "cuda" if torch.cuda.is_available() else "cpu"
data = torch.tensor(json.loads(Path(sys.argv[1]).read_text()), device=device)
assert data.shape[1] == 24 and torch.isfinite(data).all()
train, valid = data[data[:, 0] < 680], data[data[:, 0] >= 680]
net = nn.Sequential(nn.Linear(20, 24), nn.ReLU(), nn.Linear(24, 3)).to(device)
opt = torch.optim.AdamW(net.parameters(), lr=0.005)
for epoch in range(60):
    for idx in torch.randperm(len(train), device=device).split(512):
        batch = train[idx]
        loss = nn.functional.mse_loss(net(batch[:, 1:21]), batch[:, 21:])
        opt.zero_grad()
        loss.backward()
        opt.step()
with torch.no_grad():
    y = valid[:, 21:]
    pred = net(valid[:, 1:21]).clamp_min(0)
    metrics = dict(train=len(train), valid=len(valid), train_boards=len(train[:,0].unique()),
                   valid_boards=len(valid[:,0].unique()),
                   mean_baseline=(y-train[:,21:].mean(0)).abs().mean(0).tolist(),
                   mae=(y-pred).abs().mean(0).tolist())
    print(device, metrics)
    values = [p.detach().cpu().tolist() for p in net.parameters()]
    Path(__file__).with_name("weights.mjs").write_text(
        "export const metrics="+json.dumps(metrics)+";\nexport const weights="+json.dumps(values)+";\n")
