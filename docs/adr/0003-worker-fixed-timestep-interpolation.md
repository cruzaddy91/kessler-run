# ADR 0003: Simulation in a Web Worker, fixed timestep, interpolated rendering

- Status: Accepted
- Date: 2026-12-10

## Context

ADR 0001 makes the simulation a pure function of a seed and one input bitmask per tick, at 60 ticks
per second. The browser still has to drive it from a real clock and draw it on screens that refresh
at 60, 90, 120, or 144 Hz. Three problems follow.

- `requestAnimationFrame` runs at the display rate and stops in background tabs, so stepping the game
  from it would tie game speed to the monitor.
- Garbage collection, layout, or a busy main thread can stall a frame. The simulation must not skip
  or stretch a tick when that happens, or a recorded run would no longer replay.
- Drawing only at tick boundaries looks stuttery on displays faster than 60 Hz.

## Decision

- The simulation runs in a module Web Worker (`web/src/game/sim.worker.ts`). The main thread never
  calls `step`. It sends input bits and receives snapshots.
- A `Runner` class owns the fixed-timestep accumulator. Elapsed wall time is added to the accumulator
  and spent in whole 1/60 s ticks. Leftover time waits for the next wake. At most 8 ticks run per wake,
  and older backlog is dropped, so a long stall never causes a burst of catch-up ticks.
- Input is a held mask plus a one-tick pulse. A key or pad press shorter than one tick still reaches
  the simulation once.
- Every played tick's input is recorded with run-length encoding. At game over the worker posts the
  seed, the input runs, the score, and the final state hash, which is exactly what a server needs to
  verify the run in Phase 2.
- After each batch of ticks the worker posts the newest state. The main thread draws it at the display
  rate and interpolates within the current tick. Motion inside a tick is linear, so each object is
  drawn at its position minus the unelapsed fraction of its own velocity. That needs no object
  identity across ticks, which matters because debris splits and bullets expire. The ship's rotation
  is interpolated from the previous tick's angle.
- Pausing stops the worker's timer, and resuming resets its clock, so paused time is never owed to the
  simulation. A hidden tab pauses the game.

## Consequences

- Game speed is the same on every display and every machine, and the recorded input matches the
  ticks that actually ran. An end-to-end test proves it by playing the `idle-drift` golden replay's
  seed in a real browser and comparing the final hash.
- The main thread stays free for input, sound, and drawing, and a slow frame cannot slow the game.
- Rendering lags the simulation by up to one tick (about 17 ms). That is invisible in play and is the
  standard cost of interpolation.
- The `Runner` has no timers or messaging, so the accumulator logic is unit tested directly. The
  worker file is a thin wrapper.
- Each snapshot is a structured clone of the state. With a few dozen entities that is negligible; if
  later phases grow the state, a transferable typed-array layout is the next step.
