"""Continuation training and an atomic model bundle for the browser."""
import base64
import hashlib
import json
import subprocess
import torch
from torch import nn


def initial_value():
    return json.loads(subprocess.check_output([
        "node", "--input-type=module", "-e",
        "import {weights} from './prototypes/v51/weights.mjs';console.log(JSON.stringify(weights))"
    ]))


def bundle(path, model):
    raw = path.read_bytes()
    return dict(version=1, round=model["round"], value=model["value"],
                **({k:model[k] for k in ("engine","spatial","trust")} if model.get("engine")=="V6.4" else
                   {k:model[k] for k in ("table","engine","horizon","spatial","legacy","student","trust")} if model.get("engine")=="V6.3" else
                   {"table":model["table"],"engine":"V6.2","horizon":model["horizon"],"spatial":model["spatial"]} if "spatial" in model else
                   {"table":model["table"],"engine":"V6.1","horizon":model["horizon"]} if "horizon" in model else
                   {"table":model["table"],"engine":"V6"} if "table" in model else {}),
                sha256=hashlib.sha256(raw).hexdigest(), onnx=base64.b64encode(raw).decode())


def fit_value(folder, state, best, progress):
    generation = state["round"]
    dataset = folder / "continuations.json"
    with subprocess.Popen(["node", "prototypes/v51/data.mjs", str(dataset), str(generation)],
                          stdout=subprocess.PIPE, text=True) as p:
        try:
            for line in p.stdout:
                _, n, count = line.split()
                progress("Continuation labels", int(n), int(count))
        except BaseException:
            p.terminate()
            raise
        if p.wait():
            raise RuntimeError("Continuation verification failed")
    data = torch.tensor(json.loads(dataset.read_text()), device="cuda")
    train, valid = data[data[:, 0] < 160], data[data[:, 0] >= 160]
    if not len(train) or not len(valid) or data.size(1) != 24 or not torch.isfinite(data).all():
        raise ValueError("Invalid continuation data")
    if folder.name in ("v6","v61","v62","v63","v64"):
        buffer=[row for file in sorted(folder.glob("branches-*.json"))
                for row in json.loads(file.read_text())]
        samples=torch.tensor(buffer,device="cuda")
        if samples.ndim!=2 or samples.shape[1]!=23 or not torch.isfinite(samples).all():
            raise ValueError("Invalid tree branch data")
        # Keep the independent continuation validation split untouched.
        selected=samples[torch.randperm(len(samples),device="cuda")[:len(train)]]
        train=torch.cat([train,torch.cat([selected.new_zeros(len(selected),1),selected],dim=1)])
        print("Tree continuation targets",len(selected))
    torch.manual_seed(51+generation)
    net = nn.Sequential(nn.Linear(20, 24), nn.ReLU(), nn.Linear(24, 3)).cuda()
    weights = state.get("value") or (best and best.get("value")) or initial_value()
    with torch.no_grad():
        for p, w in zip(net.parameters(), weights):
            p.copy_(torch.tensor(w, device="cuda"))
    opt = torch.optim.AdamW(net.parameters(), lr=0.001)
    if state.get("value_optimizer"):
        opt.load_state_dict(state["value_optimizer"])
    for epoch in range(12):
        for ids in torch.randperm(len(train), device="cuda").split(256):
            batch = train[ids]
            opt.zero_grad(set_to_none=True)
            loss = nn.functional.mse_loss(net(batch[:, 1:21]), batch[:, 21:])
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.0, error_if_nonfinite=True)
            opt.step()
        progress("GPU value", epoch+1, 12)
    with torch.no_grad():
        pred = net(valid[:, 1:21]).clamp_min(0)
        pred[:, 1:].clamp_max_(1)
        mae = (pred-valid[:, 21:]).abs().mean(0)
        if not torch.isfinite(mae).all():
            raise ValueError("Invalid continuation predictions")
        state["value_metrics"] = dict(train=len(train), valid=len(valid),
            combo_mae=mae[0].item()*10, success_mae=mae[1].item(), steps_mae=mae[2].item()*6)
    state["value"] = [p.detach().cpu().tolist() for p in net.parameters()]
    state["value_optimizer"] = opt.state_dict()
    if folder.name in ("v61","v62","v63"):
        fit_horizons(folder,state,progress)
    if folder.name in ("v62","v63","v64"):
        from spatial import fit_spatial
        fit_spatial(folder,state,progress)
    state["value_ready"] = True
    print("Continuation validation", state["value_metrics"])


def fit_horizons(folder, state, progress):
    rows = [row for f in sorted(folder.glob("horizon-*.json"))
            for row in json.loads(f.read_text())]
    data = torch.tensor(rows, device="cuda", dtype=torch.float32)
    if data.ndim != 2 or data.size(1) != 57 or not torch.isfinite(data).all():
        raise ValueError("Invalid multi-horizon data")
    train, valid = data[data[:, 0] != 0], data[data[:, 0] == 0]
    if not len(train) or not len(valid):
        raise ValueError("Empty board split for horizon model")
    net = nn.Sequential(nn.Linear(26, 32), nn.ReLU(), nn.Linear(32, 30)).cuda()
    if state.get("horizon"):
        with torch.no_grad():
            for p, w in zip(net.parameters(), state["horizon"]):
                p.copy_(torch.tensor(w, device="cuda"))
    opt = torch.optim.AdamW(net.parameters(), lr=0.002)
    for epoch in range(12):
        for ids in torch.randperm(len(train), device="cuda").split(256):
            batch = train[ids]
            target = batch[:, 27:]
            error = net(batch[:, 1:27]) - target
            loss = error[target >= 0].square().mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.0, error_if_nonfinite=True)
            opt.step()
        progress("GPU 4/8/16/32/full", epoch+1, 12)
    with torch.no_grad():
        truth = valid[:, 27:].reshape(-1, 5, 6)
        pred = net(valid[:, 1:27]).reshape_as(truth)
        if not torch.isfinite(pred).all():
            raise ValueError("Invalid horizon predictions")
        metrics = {}
        for i, label in enumerate(("4","8","16","32","full")):
            mask = truth[:, i, 0] >= 0
            if mask.any():
                err = (pred[mask, i] - truth[mask, i]).abs().mean(0)
                metrics[label] = dict(n=int(mask.sum()), combo_mae=float(err[2])*10,
                                      moves_mae=float(err[3])*80, improvement_mae=float(err[4]))
        state["value_metrics"]["horizons"] = metrics
    state["horizon"] = [p.detach().cpu().tolist() for p in net.parameters()]
