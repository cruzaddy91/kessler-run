# ADR 0010: The AI pilot runs in the browser as a small TypeScript forward pass

- Status: Accepted
- Date: 2026-12-19

## Context

Phase 4c puts the trained pilot from ADR 0009 in the game: Watch the AI on the title screen, and
Race the AI, where the AI flies the same field as a ghost. The pilot must play exactly as it was
scored in Python, or the browser shows a different, possibly worse pilot. AI runs must never reach
the ranked leaderboard. The site runs under a strict Content Security Policy (CSP) with no inline
script and no WebAssembly evaluation.

## Decision

```mermaid
flowchart LR
  O[ai/models/pilot-v1.onnx] -->|export_web.py| W[web/src/ai/pilot-v1.weights.json]
  O -->|ONNX Runtime plays 3 fields| F[fixtures/ai/pilot-v1-contract.json]
  W --> M[model.ts: 3 dense layers, tanh]
  S[sim state] --> B[observe.ts: TS twin of observe.py] --> M
  M -->|argmax per head, every 4 ticks| P[createAiPilot]
  F -->|bit-exact observations, same input log| T[contract.test.ts]
  P --> K[Worker: watch mode, Race the AI ghost]
```

**Forward pass, not ONNX Runtime Web.** The model is a 64 by 64 tanh MLP, about 10,000
multiply-adds per decision. `web/src/ai/model.ts` runs it in plain TypeScript from weights that
`ai/scripts/export_web.py` reads straight out of the ONNX file. The exporter refuses any graph that
is not the Gemm and Tanh chain the TypeScript implements. The worker bundle grows by about 56 KB,
against 2 to 10 MB of WebAssembly, and the CSP does not change.

**Observation twin.** `web/src/ai/observe.ts` mirrors `kessler_ai.observe` term for term: integer
sine table, float64 arithmetic in the same order, clip, then float32. The Python side now uses
`math.sqrt` for distance, which is correctly rounded like `Math.sqrt` (`** 0.5` need not be).

**Contract.** The exporter also has ONNX Runtime fly three fixed fields for 2,400 ticks and records
the input log, final hash, score, and sampled observations, logits, and actions. The TypeScript tests
rebuild every observation bit for bit, match the logits within 1e-4 and the actions exactly, and,
flying on their own, reproduce the whole input log. A Python test checks the committed web files are
current with the ONNX file (`export_web.py --check`).

**Integrity.** The weights file records the ONNX file's SHA-256 and the SHA-256 of the decoded
weights; a unit test checks both. The weights ship inside the hashed worker bundle, so they are
served and cached exactly like code.

**Watch the AI.** A worker mode where the AI pilot drives the main game. Input is ignored, the touch
pads hide, the HUD shows "Pilot AI", the pause card offers a way back to the title, and the result
never touches the player's saved best.

**Race the AI.** The worker flies the AI's whole game up front (a few hundred milliseconds), then
races it as an ordinary recorded ghost. Its final score is known when the player's game ends, so the
result compares whole games.

**Never ranked.** AI games have no server session, so the client cannot submit them. The API also
accepts `pilot: "human" | "ai"` on a submission and refuses `"ai"` with 403 `ai_run_refused`.
Races against the AI are practice and are not submitted either.

## Alternatives

- **ONNX Runtime Web.** True ONNX execution, but 2 to 10 MB of WebAssembly and a CSP change
  (`'wasm-unsafe-eval'`) for a model this small. Rejected; revisit if the model outgrows a dense MLP.
- **Racing the AI live, step for step.** Simpler, but the AI is usually still flying when the
  player's game ends, so there is no final score to compare. Rejected.
- **Exporting weights from PyTorch.** Would skip the ONNX file that the model card hashes. Rejected:
  the shipped ONNX file stays the single source.

## Consequences

- A new model means rerunning `export_web.py` and committing both outputs; CI fails if they are stale.
- Changing the observation now means changing two builders and regenerating the contract fixture.
- An AI run that a modified client submits without the flag still verifies. Spotting those is
  Phase 4d's job.
