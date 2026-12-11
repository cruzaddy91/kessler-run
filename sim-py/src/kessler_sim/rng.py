"""mulberry32, a port of web/src/rng.ts.

The TypeScript version mixes signed results of ``Math.imul`` with unsigned shifts (``>>>``). Every
step is equivalent modulo 2**32, so this port keeps all values as unsigned 32-bit integers and masks
after each operation that can leave that range. ``t >>> n`` is then a plain ``>>`` on the unsigned
value, and XOR of two values reduced modulo 2**32 has the same bits as the ToInt32 XOR in JavaScript.
"""

from __future__ import annotations

M32 = 0xFFFFFFFF
WEYL = 0x6D2B79F5


def mulberry32(state: int) -> tuple[int, int]:
    """One step. Returns (next state, output), both unsigned 32-bit."""
    nxt = (state + WEYL) & M32
    t = nxt
    t = ((t ^ (t >> 15)) * (t | 1)) & M32
    t = (t ^ ((t + (((t ^ (t >> 7)) * (t | 61)) & M32)) & M32)) & M32
    return nxt, (t ^ (t >> 14)) & M32
