"""Pairwise spatial value and policy model. The row layout is defined in v62/objective.mjs."""
import base64
import hashlib
import io
import numpy as np
import onnxruntime as ort
import torch
from torch import nn
from torch.nn import functional as F


class Spatial(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv = nn.Sequential(nn.Conv2d(13, 12, 3, padding=1), nn.ReLU(),
                                  nn.Conv2d(12, 8, 3, padding=1), nn.ReLU())
        self.head = nn.Sequential(nn.Linear(8*36 + 427 + 63, 48), nn.ReLU(), nn.Linear(48, 14))

    def forward(self, x):
        # First row is row0. Planes include six colors, X1/X2, N1/N2, START, END, cursor.
        board = x[:, 427:787].reshape(-1, 36, 10).transpose(1, 2)
        marks = x[:, 19:91].reshape(-1, 2, 36)
        cursor = x[:, 787:823].unsqueeze(1)
        planes = torch.cat([board, marks, cursor], 1).reshape(-1, 13, 6, 6)
        return self.head(torch.cat([self.conv(planes).flatten(1), x[:, :427], x[:, 823:]], 1))


def objective(out, targets, weights):
    # Ordering comes directly from the solver, including objectives above Combo.
    diff = out[::2, 0] - out[1::2, 0]
    rank = (F.softplus(-diff) * weights).sum() / weights.sum().clamp_min(1)
    binary = F.binary_cross_entropy_with_logits(out[:, 1:4], targets[:, :3])
    values = F.smooth_l1_loss(out[:, 4:6], targets[:, 3:5])
    policy = F.cross_entropy(out[:, 6:], targets[:, 5].long())
    return rank + binary + values + .15*policy


def fit_spatial(folder, state, progress):
    dual = folder.name == "v63"
    for key in (["legacy","spatial"] if dual else ["spatial"]):
        if dual:
            torch.manual_seed(63000 + state["round"])
        fit_pairs(folder, state, progress, key, dual)


def fit_pairs(folder, state, progress, key, dual):
    files = sorted(folder.glob(key+"-*.bin"))
    data = np.concatenate([np.fromfile(f, dtype="<f4").reshape(-1, 1786) for f in files])
    if not np.isfinite(data).all():
        raise ValueError("Invalid spatial pairs")
    train = torch.from_numpy(data[data[:, 0] != 0])
    valid = torch.from_numpy(data[data[:, 0] == 0])
    if not len(train) or not len(valid):
        raise ValueError("Empty spatial split")
    direct = folder.name == "v64"
    net = (nn.Sequential(nn.Linear(886, 24), nn.ReLU(), nn.Linear(24, 14)) if direct else Spatial()).cuda()
    if state.get(key+"_weights"):
        net.load_state_dict(state[key+"_weights"])
    opt = torch.optim.AdamW(net.parameters(), lr=.001)
    epochs = 5 if dual or direct else 8
    for epoch in range(epochs):
        for ids in torch.randperm(len(train)).split(128):
            batch = train[ids].cuda()
            rows = batch[:, 2:].reshape(-1, 892)
            opt.zero_grad(set_to_none=True)
            loss = objective(net(rows[:, :886]), rows[:, 886:], batch[:, 1])
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1., error_if_nonfinite=True)
            opt.step()
        progress("GPU "+key+" rank", epoch+1, epochs)
    net.cpu().eval()
    x = valid[:, 2:].reshape(-1, 892)
    with torch.no_grad():
        out = net(x[:, :886])
        mask = valid[:, 1] > 0
        accuracy = (out[::2, 0] > out[1::2, 0])[mask]
        state["value_metrics"][key] = dict(train=len(train), valid=len(valid),
            ranked=int(mask.sum()), accuracy=float(accuracy.float().mean()) if len(accuracy) else None,
            gain_brier=float((out[:, 1].sigmoid()-x[:, 886]).square().mean()))
        if direct:
            metrics = state["value_metrics"][key]
            rate = train[:, 2:].reshape(-1, 892)[:, 886].mean()
            baseline = float((rate-x[:, 886]).square().mean())
            trust = confidence(metrics["accuracy"] or 0., metrics["ranked"], metrics["gain_brier"], baseline)
            state["trust"] = trust
            metrics.update(trust=trust, baseline_brier=baseline)
    state[key+"_weights"] = net.state_dict()
    state[key] = encode_model(net, x, out)
    if dual and key == "spatial":
        distill(net, train, valid, state, progress)


def encode_model(net, x, out):
    buf = io.BytesIO()
    torch.onnx.export(net, torch.zeros(1, 886), buf, opset_version=17,
                      input_names=["features"], output_names=["scores"],
                      dynamic_axes={"features": {0:"batch"}, "scores": {0:"batch"}})
    raw = buf.getvalue()
    session = ort.InferenceSession(raw, providers=["CPUExecutionProvider"])
    actual = session.run(None, {"features": x[:8, :886].contiguous().numpy()})[0]
    np.testing.assert_allclose(actual, out[:8].numpy(), atol=1e-4, rtol=1e-4)
    return dict(onnx=base64.b64encode(raw).decode(), sha256=hashlib.sha256(raw).hexdigest())


def confidence(accuracy, count, brier, baseline):
    if count < 32 or accuracy <= .5 or baseline <= 0:
        return 0.
    return min(1., (accuracy-.5)*6) * min(1., baseline/max(brier, 1e-6))


def distill(teacher, train, valid, state, progress):
    teacher.cuda().eval()
    student = nn.Sequential(nn.Linear(886, 24), nn.ReLU(), nn.Linear(24, 14)).cuda()
    opt = torch.optim.AdamW(student.parameters(), lr=.002)
    for epoch in range(4):
        for ids in torch.randperm(len(train)).split(256):
            batch = train[ids].cuda()
            rows = batch[:, 2:].reshape(-1, 892)
            with torch.no_grad():
                soft = teacher(rows[:, :886])
            pred = student(rows[:, :886])
            loss = objective(pred, rows[:, 886:], batch[:, 1]) + .35*F.smooth_l1_loss(pred, soft)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(student.parameters(), 1., error_if_nonfinite=True)
            opt.step()
        progress("GPU student", epoch+1, 4)
    x = valid[:, 2:].reshape(-1, 892)
    with torch.no_grad():
        out = student.cpu().eval()(x[:, :886])
        mask = valid[:, 1] > 0
        acc = float((out[::2, 0] > out[1::2, 0])[mask].float().mean()) if mask.any() else 0.
        brier = float((out[:, 1].sigmoid()-x[:, 886]).square().mean())
        rate = train[:, 2:].reshape(-1, 892)[:, 886].mean()
        baseline = float((rate-x[:, 886]).square().mean())
    state["trust"] = confidence(acc, int(mask.sum()), brier, baseline)
    state["value_metrics"]["student"] = dict(accuracy=acc, ranked=int(mask.sum()),
        gain_brier=brier, baseline_brier=baseline, trust=state["trust"])
    state["student"] = encode_model(student, x, out)

