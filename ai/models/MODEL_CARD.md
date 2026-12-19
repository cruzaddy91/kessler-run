# Model card: Kessler Run pilot v1

`pilot-v1.onnx`, SHA-256 `5ed74c8df627dc8a423a4af0e9557793306b60c0d311b60917c19e3dc5bc30fd`,
49,434 bytes. Decision record: [ADR 0009](../../docs/adr/0009-ppo-training-mlflow-onnx.md).

## What it is

A policy that plays Kessler Run from the 87-value observation of
[ADR 0008](../../docs/adr/0008-ai-pilot-environment.md). It decides every 4 ticks (15 times a
second) and outputs 9 logits: turn (none, left, right), thrust, fire, and shield. The action is the
argmax of each head. It is the actor half of a Proximal Policy Optimization (PPO) agent, a 64 by 64
tanh MLP, exported to ONNX at opset 18.

## Training

| Setting | Value |
| :-- | :-- |
| Algorithm | PPO, Stable-Baselines3 2.9.2, PyTorch 2.15.0 on CPU |
| Steps | 3,000,000 decisions (12 million ticks) on 8 environments, seed 7 |
| Time | 317 seconds on an Apple M3 Pro |
| Reward | Score gained / 100, minus 3.0 per tug lost, no survival bonus |
| Simulation | `kessler_sim` at commit a47e5f7 (rules unchanged since Phase 2) |
| Config | [`pilot-v1.config.yaml`](pilot-v1.config.yaml); full numbers in [`pilot-v1.json`](pilot-v1.json) |
| Tracking | MLflow run `ppo-v1` in the local `ai/mlruns/` store (not committed) |

## Evaluation

All three pilots play the same 100 fixed game seeds (10,000 to 10,099) to the 72,000-tick API cap.
The scripted pilot is `web/src/sim/pilot.ts` at skill 6, deciding every tick. Random and PPO decide
every 4 ticks.

| Pilot | Mean score | Median | p10 | Best | Mean survival (ticks) | Mean wave | Games over |
| :-- | --: | --: | --: | --: | --: | --: | --: |
| Random | 5,863 | 5,238 | 2,900 | 13,325 | 11,800 | 2.8 | 100% |
| Scripted | 33,561 | 37,175 | 7,475 | 68,650 | 70,931 | 8.3 | 9% |
| PPO v1 | 47,395 | 48,825 | 26,588 | 86,800 | 17,566 | 11.2 | 100% |

ONNX Runtime 1.32.0 matches PyTorch on 2,000 observations from real play: largest logit difference
2.4e-6, and 100% of chosen actions identical.

## Behavior and limits

- **It scores fast and dies young.** It clears waves faster than the scripted pilot (wave 11 against
  8) and has a far better worst case (p10 26,588 against 7,475), but every game ends, at about 4.9
  minutes on average. The reward pays for points and charges 3.0 per death, and points win that
  trade. A survival bonus or a larger death penalty is the lever if a longer-lived pilot is wanted.
- **It only knows this simulation.** Any rule change can make it play worse, and retraining is cheap.
- **It is not a human.** Phase 4c labels its runs as AI and keeps them off the ranked leaderboard.

## Reproduce

```bash
cd ai
uv sync --locked --group train
uv run --group train python -m kessler_ai.train --config models/pilot-v1.config.yaml
```

The same lockfile and config on the same machine retrain the same policy. On another CPU, thread
scheduling and floating point order can make it differ slightly, so the scores above are this file's
scores, not a promise for every retrain.
