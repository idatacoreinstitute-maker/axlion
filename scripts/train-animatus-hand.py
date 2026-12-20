#!/usr/bin/env python3
"""Train the Animatus digital-hand dynamics prototype.

HONEST SCOPE: v0.1 trains on SYNTHETIC human-motor demonstrations
generated from established motor-control laws, not on real human
recordings:
  * minimum-jerk-ish speed envelope (slow touchdown / lift-off,
    fast middle of the stroke),
  * the 1/3 power law (hand slows down in tight curves),
  * pressure that presses in, peaks through curves, releases at
    lift-off, and lightens as speed rises.
A tiny MLP (8 -> 24 -> 24 -> 2) learns to predict
[log speedFactor, pressure] from stroke context. The learned weights
are exported to src/animatusHandWeights.ts for in-browser inference.
Next data step: Afraz's own pointer strokes (pressure + timing are
recorded by the paint studio) replace/augment the synthetic demos.
"""
import json
import math
import os
import time

import numpy as np

rng = np.random.default_rng(20261219)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def features(phase, curvature, turn, length, width, prev_pressure, prev_speed):
    return np.array([
        phase,
        math.sin(math.pi * phase),
        min(1.5, math.log1p(curvature * 100.0) / 3.0),
        min(1.0, abs(turn) / math.pi),
        max(-1.5, min(1.5, math.log(max(length, 1.0) / 300.0))),
        min(1.5, width / 30.0),
        prev_pressure,
        prev_speed,
    ], dtype=np.float64)


def ground_truth(phase, curvature, length, width):
    envelope = 0.22 + 0.95 * (math.sin(math.pi * phase) ** 0.65)
    radius = 1.0 / max(curvature, 1e-6)
    curve_factor = (radius / (radius + 40.0)) ** (1.0 / 3.0)  # 1/3 power law
    length_factor = 0.75 + 0.45 * math.tanh(length / 500.0)
    speed = envelope * curve_factor * length_factor
    curve_norm = min(1.0, math.log1p(curvature * 100.0) / 3.0)
    pressure = (
        0.16
        + 0.52 * (math.sin(math.pi * phase) ** 0.8)
        + 0.26 * curve_norm
        - 0.16 * (speed - 0.6)
        + 0.08 * min(1.0, width / 30.0)
    )
    return speed, min(1.0, max(0.03, pressure))


def make_stroke_points(kind):
    n = int(rng.integers(24, 140))
    t = np.linspace(0, 1, n)
    if kind == 0:  # bezier-ish sweep
        p = rng.uniform(0, 1280, (4, 2)); p[:, 1] = rng.uniform(0, 720, 4)
        pts = ((1 - t) ** 3)[:, None] * p[0] + 3 * ((1 - t) ** 2 * t)[:, None] * p[1] \
            + 3 * ((1 - t) * t ** 2)[:, None] * p[2] + (t ** 3)[:, None] * p[3]
    elif kind == 1:  # spiral (Starry Night swirls)
        cx, cy = rng.uniform(150, 1130), rng.uniform(120, 600)
        turns, max_r = rng.uniform(0.8, 2.4), rng.uniform(50, 300)
        a = t * turns * 2 * math.pi + rng.uniform(0, 6.28)
        r = 6 + t * max_r
        pts = np.stack([cx + np.cos(a) * r, cy + np.sin(a) * r * 0.62], axis=1)
    elif kind == 2:  # zigzag / grass flicks
        x = np.linspace(rng.uniform(0, 400), rng.uniform(700, 1280), n)
        y = rng.uniform(200, 600) + np.sin(t * rng.uniform(6, 26)) * rng.uniform(15, 90)
        pts = np.stack([x, y], axis=1)
    else:  # ellipse loop (stars / moon / hills)
        cx, cy = rng.uniform(150, 1130), rng.uniform(120, 600)
        rx, ry = rng.uniform(20, 320), rng.uniform(15, 220)
        a = t * rng.uniform(1.0, 2.2) * 2 * math.pi
        pts = np.stack([cx + np.cos(a) * rx, cy + np.sin(a) * ry], axis=1)
    return pts


def build_dataset(strokes=900):
    X, Y = [], []
    for s in range(strokes):
        pts = make_stroke_points(s % 4)
        width = float(rng.uniform(2, 42))
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        length = float(seg.sum())
        angles = np.arctan2(np.diff(pts[:, 1]), np.diff(pts[:, 0]))
        prev_p, prev_s = 0.0, 0.2
        for i in range(len(pts)):
            phase = i / max(1, len(pts) - 1)
            j = min(i, len(angles) - 1)
            turn = 0.0
            if 0 < j < len(angles):
                turn = float(np.angle(np.exp(1j * (angles[j] - angles[j - 1]))))
            ds = float(seg[j]) if len(seg) else 6.0
            curvature = abs(turn) / max(ds, 1.0)
            speed, pressure = ground_truth(phase, curvature, length, width)
            speed *= float(np.exp(rng.normal(0, 0.05)))
            pressure = min(1.0, max(0.02, pressure + float(rng.normal(0, 0.025))))
            X.append(features(phase, curvature, turn, length, width, prev_p, prev_s))
            Y.append([math.log(speed), pressure])
            prev_p, prev_s = pressure, speed
    return np.array(X), np.array(Y)


def main():
    t0 = time.time()
    X, Y = build_dataset()
    # Real-hand rows from free video tracking (Osmo Pocket 3 tripod /
    # camera): export from Animatus local storage to this file as
    # {"features": [[8 floats]...], "targets": [[logSpeed, pressure]...]}.
    # Weighted x6 so the hand learns the real person, not just laws.
    real_path = os.path.expanduser("~/workspace/animatus-hand/real-samples.json")
    if os.path.exists(real_path):
        with open(real_path) as f:
            real = json.load(f)
        Xr = np.array(real["features"], dtype=np.float64)
        Yr = np.array(real["targets"], dtype=np.float64)
        if len(Xr):
            X = np.concatenate([X] + [Xr] * 6)
            Y = np.concatenate([Y] + [Yr] * 6)
            print(f"merged {len(Xr)} real hand-tracking samples (x6 weight)")
    idx = rng.permutation(len(X))
    X, Y = X[idx], Y[idx]
    split = int(len(X) * 0.85)
    Xtr, Ytr, Xte, Yte = X[:split], Y[:split], X[split:], Y[split:]
    x_mean, x_std = Xtr.mean(0), Xtr.std(0) + 1e-9
    y_mean, y_std = Ytr.mean(0), Ytr.std(0) + 1e-9
    Xn = (Xtr - x_mean) / x_std
    Yn = (Ytr - y_mean) / y_std

    dims = [8, 24, 24, 2]
    W = [rng.normal(0, math.sqrt(2 / dims[i]), (dims[i], dims[i + 1])) for i in range(3)]
    B = [np.zeros(dims[i + 1]) for i in range(3)]
    mW = [np.zeros_like(w) for w in W]; vW = [np.zeros_like(w) for w in W]
    mB = [np.zeros_like(b) for b in B]; vB = [np.zeros_like(b) for b in B]
    epochs, bs, lr = 260, 512, 0.004
    step = 0
    for epoch in range(epochs):
        order = rng.permutation(len(Xn))
        for start in range(0, len(Xn), bs):
            batch = order[start:start + bs]
            xb, yb = Xn[batch], Yn[batch]
            h1 = np.tanh(xb @ W[0] + B[0])
            h2 = np.tanh(h1 @ W[1] + B[1])
            out = h2 @ W[2] + B[2]
            err = out - yb
            grad = 2 * err / len(batch)
            gW2, gB2 = h2.T @ grad, grad.sum(0)
            dh2 = (grad @ W[2].T) * (1 - h2 ** 2)
            gW1, gB1 = h1.T @ dh2, dh2.sum(0)
            dh1 = (dh2 @ W[1].T) * (1 - h1 ** 2)
            gW0, gB0 = xb.T @ dh1, dh1.sum(0)
            step += 1
            for params, grads, ms, vs in [
                (W, [gW0, gW1, gW2], mW, vW), (B, [gB0, gB1, gB2], mB, vB)]:
                for i in range(3):
                    ms[i] = 0.9 * ms[i] + 0.1 * grads[i]
                    vs[i] = 0.999 * vs[i] + 0.001 * grads[i] ** 2
                    m_hat = ms[i] / (1 - 0.9 ** step)
                    v_hat = vs[i] / (1 - 0.999 ** step)
                    params[i] -= lr * m_hat / (np.sqrt(v_hat) + 1e-8)
        if epoch % 65 == 0 or epoch == epochs - 1:
            pred = np.tanh(np.tanh(Xn @ W[0] + B[0]) @ W[1] + B[1]) @ W[2] + B[2]
            print(f"epoch {epoch} train MSE(norm) {np.mean((pred - Yn) ** 2):.5f}")

    def predict(Xraw):
        xn = (Xraw - x_mean) / x_std
        out = np.tanh(np.tanh(xn @ W[0] + B[0]) @ W[1] + B[1]) @ W[2] + B[2]
        return out * y_std + y_mean

    pred = predict(Xte)
    names = ["logSpeedFactor", "pressure"]
    metrics = {}
    for k, name in enumerate(names):
        ss_res = float(np.sum((Yte[:, k] - pred[:, k]) ** 2))
        ss_tot = float(np.sum((Yte[:, k] - Yte[:, k].mean()) ** 2))
        metrics[name] = {
            "r2": round(1 - ss_res / ss_tot, 4),
            "mae": round(float(np.mean(np.abs(Yte[:, k] - pred[:, k]))), 4),
        }
    print("held-out:", json.dumps(metrics), f"samples={len(X)} train_s={time.time()-t0:.1f}")

    def arr(a):
        return json.dumps(np.round(a, 6).tolist())

    ts = f"""// GENERATED by scripts/train-animatus-hand.py — do not hand-edit.
// Animatus Hand Model 0.1: tiny MLP (8->24->24->2) trained on synthetic
// human-motor demonstrations (minimum-jerk envelope + 1/3 power law +
// pressure press-in/release). Predicts [log speedFactor, pressure].
export const HAND_WEIGHTS = {{
  xMean: {arr(x_mean)},
  xStd: {arr(x_std)},
  yMean: {arr(y_mean)},
  yStd: {arr(y_std)},
  w0: {arr(W[0])},
  b0: {arr(B[0])},
  w1: {arr(W[1])},
  b1: {arr(B[1])},
  w2: {arr(W[2])},
  b2: {arr(B[2])},
  heldOut: {json.dumps(metrics)},
  trainSamples: {len(X)},
}} as const;
"""
    out_path = os.path.join(ROOT, "src", "animatusHandWeights.ts")
    with open(out_path, "w") as f:
        f.write(ts)
    report = {
        "model": "Animatus Hand Model 0.1",
        "architecture": "MLP 8->24->24->2 tanh, Adam, 260 epochs",
        "data": "synthetic human-motor demonstrations (900 strokes): "
                "minimum-jerk speed envelope, 1/3 power-law curvature "
                "slowing, pressure press-in/peak/release. NOT real human "
                "recordings yet.",
        "samples": int(len(X)),
        "heldOut": metrics,
        "trainSeconds": round(time.time() - t0, 1),
        "weightsFile": "src/animatusHandWeights.ts",
    }
    report_dir = os.path.expanduser("~/workspace/animatus-hand")
    os.makedirs(report_dir, exist_ok=True)
    with open(os.path.join(report_dir, "TRAINING-REPORT.json"), "w") as f:
        json.dump(report, f, indent=2)
    print("wrote", out_path)


if __name__ == "__main__":
    main()
