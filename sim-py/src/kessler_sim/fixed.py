"""Q16.16 fixed-point helpers, a port of web/src/sim/fixed.ts (ADR 0001).

Python integers never overflow, so every place where the TypeScript code relies on 32-bit behavior
is made explicit here.

- ``i32`` mirrors ``| 0`` (ToInt32). ``u32`` mirrors ``>>> 0`` (ToUint32).
- ``sar`` mirrors the TypeScript ``>>`` operator, which converts its left operand with ToInt32 before
  an arithmetic (flooring) shift. Python's ``>>`` already floors, so only the conversion is added.
- Python ``//`` floors and JavaScript ``| 0`` truncates. No division in the simulation goes through
  ``//`` on a value that can be negative; ``trunc_shift`` spells out truncation instead.
"""

from __future__ import annotations

M32 = 0xFFFFFFFF
_SIGN = 0x80000000
_TWO32 = 0x100000000

FRAC_BITS = 16
ONE = 1 << FRAC_BITS


def i32(v: int) -> int:
    """ToInt32, the ``v | 0`` of TypeScript. Wraps any integer into [-2**31, 2**31)."""
    v &= M32
    return v - _TWO32 if v & _SIGN else v


def u32(v: int) -> int:
    """ToUint32, the ``v >>> 0`` of TypeScript."""
    return v & M32


def sar(v: int, shift: int) -> int:
    """The TypeScript ``v >> shift``. ToInt32 first, then an arithmetic shift."""
    return i32(v) >> shift


def imul(a: int, b: int) -> int:
    """``Math.imul`` as an unsigned 32-bit result. Callers that need the signed form wrap it in i32."""
    return (a * b) & M32


def fx(units: int) -> int:
    """Whole units to Q16.16. Only for integer inputs."""
    return i32(units * ONE)


def fx_mul(a: int, b: int) -> int:
    """Q16.16 multiply. ``Math.floor((a * b) / 65536) | 0`` is a flooring shift, then ToInt32."""
    return i32((a * b) >> FRAC_BITS)


def trunc_shift(v: int, shift: int) -> int:
    """Shift right rounding toward zero. Mirrors ``v < 0 ? -(-v >> shift) | 0 : v >> shift``."""
    if v < 0:
        return i32(-sar(-v, shift))
    return sar(v, shift)


def damp(v: int, shift: int) -> int:
    """Drag removes 1 / 2**shift of the value, symmetric around zero."""
    return v - trunc_shift(v, shift)


# --- The field ------------------------------------------------------------------------------------
FIELD_UNITS = 1024
FIELD = FIELD_UNITS << FRAC_BITS
FIELD_MASK = FIELD - 1
HALF_FIELD = FIELD >> 1


def wrap(v: int) -> int:
    """Wrap a position into [0, FIELD). Python's ``&`` on a negative int matches ToInt32 then mask."""
    return v & FIELD_MASK


def wrap_delta(d: int) -> int:
    """Shortest signed difference on the torus, in [-FIELD / 2, FIELD / 2)."""
    return ((d + HALF_FIELD) & FIELD_MASK) - HALF_FIELD


def within(ax: int, ay: int, bx: int, by: int, r: int) -> bool:
    """True when two points on the torus are closer than r. Exact integer comparison."""
    dx = ((ax - bx + HALF_FIELD) & FIELD_MASK) - HALF_FIELD
    dy = ((ay - by + HALF_FIELD) & FIELD_MASK) - HALF_FIELD
    return dx * dx + dy * dy < r * r
