# ADR 0009: The pilot trains with PPO, is tracked in MLflow, and ships as a small ONNX file

- Status: Accepted
- Date: 2026-12-19

## Context

Phase 4b turns the environment from ADR 0008 into a trained pilot. The result has to be
reproducible (same config, same model), comparable (a fixed yardstick, not a reward curve), and
small enough to run in the browser every 4 ticks in Phase 4c. The repository's supply chain rules
still hold: exact pins, a committed lockfile, and nothing newer than the `exclude-newer` date.

## Decision

```mermaid
flowchart LR
  C[configs/ppo.yaml] --> T[PPO, 8 envs]
  T -->|SB3 logger| M[(MLflow, SQLite)]
  T --> X[Actor only to ONNX, opset 18]
  X --> P{Parity: PyTorch vs ONNX Runtime}
  P -->|logits within 1e-4, same actions| E[100 fixed seeds]
  E -->|vs random and scripted pilot| M
  X -->|SHA-256, model card| R[ai/models/]
```

**Algorithm.** Proximal Policy Optimization (PPO) from Stable-Baselines3 on PyTorch, CPU only. The
action is four small discrete heads and the observation is 87 floats, which PPO handles without
tuning tricks, and Stable-Baselines3 is a well-tested reference implementation rather than code to
maintain. The policy is a 64 by 64 tanh MLP. Every seed is in one YAML file.

**Tracking.** MLflow with a local SQLite store in `ai/mlruns/` (gitignored). MLflow 3.18 refuses the
old plain-file store, and SQLite needs no server. Each run logs the whole config as params, every
Stable-Baselines3 log line as metrics per iteration (reward, game score, losses), the parity report,
the evaluation table, and the model files. `mlflow ui --backend-store-uri sqlite:///mlruns/mlflow.db`
shows the curves.

**Export.** Only the actor ships: observation in, 9 logits out, argmax per head. It is exported with
the torch.export-based exporter at opset 18 (the old TorchScript exporter is deprecated), then run
through ONNX Runtime on observations from real play. The logits must agree within 1e-4 and every
chosen action must match Stable-Baselines3's own deterministic action, or the run fails.

**Yardstick.** 100 fixed game seeds (10,000 to 10,099) to the 72,000-tick API cap, scored against
random play and the scripted pilot from `web/src/sim/pilot.ts`. The scripted pilot is ported to
Python and proven identical by regenerating the two golden pilot replays bit for bit.

**CI.** A 2,048-step smoke run exercises training, export, parity, evaluation, and MLflow on every
push. Full training is never run in CI. Linux pulls PyTorch from the PyTorch CPU index, since the
default Linux wheel drags in gigabytes of CUDA libraries.

## Alternatives

- **A hand-written PPO.** Rejected: more code to get subtly wrong, for no gain on a problem this size.
- **TensorBoard only.** Rejected: it shows curves but does not keep params, artifacts, and evaluation
  together per run, which is what makes a run comparable later.
- **Shipping the PyTorch weights.** Rejected: the browser cannot load them, and ONNX gives a runtime
  independent file whose parity can be checked.

## Consequences

- The training group adds about 1.3 GB to the local virtual environment and a few minutes to CI. The
  environment tests do not install it.
- The scripted pilot is now a contract in two languages, guarded by the golden replays.
- The ONNX graph's input is the ADR 0008 observation, so changing the observation means retraining.
