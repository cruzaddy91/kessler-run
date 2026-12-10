"""Integer sine and cosine from a lookup table, a port of web/src/sim/trig.ts (ADR 0001).

The table is rebuilt here with the same exact integer arithmetic the TypeScript code uses with
BigInt (a Taylor series over a 45-digit pi). Python integers are arbitrary precision, so the only
care needed is division. BigInt division truncates toward zero and Python ``//`` floors, so the
series uses ``_tdiv``, a truncating division. A test checks the result against
fixtures/trig/sin_q16_1024.json, the table the TypeScript build wrote.
"""

from __future__ import annotations

ANGLE_BITS = 16
FULL_TURN = 1 << ANGLE_BITS
ANGLE_MASK = FULL_TURN - 1
TABLE_BITS = 10
TABLE_SIZE = 1 << TABLE_BITS
QUARTER = TABLE_SIZE >> 2
INDEX_SHIFT = ANGLE_BITS - TABLE_BITS

_SCALE = 10**45
_PI_SCALED = 3141592653589793238462643383279502884197169399


def _tdiv(a: int, b: int) -> int:
    """Integer division rounding toward zero, the BigInt ``/``."""
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b >= 0) else -q


def _quarter_sine(i: int) -> int:
    theta = _tdiv(_PI_SCALED * i * 2, TABLE_SIZE)
    theta2 = _tdiv(theta * theta, _SCALE)
    term = theta
    total = theta
    k = 1
    while term != 0:
        # JavaScript: term = -((term * theta2) / SCALE) / (2k (2k + 1)), each "/" truncating.
        term = _tdiv(-_tdiv(term * theta2, _SCALE), 2 * k * (2 * k + 1))
        total += term
        k += 1
    return _tdiv(total * 65536 * 2 + _SCALE, 2 * _SCALE)


def _build_table() -> tuple[int, ...]:
    quarter = [_quarter_sine(i) for i in range(QUARTER + 1)]
    table = []
    for i in range(TABLE_SIZE):
        q = i >> 8
        r = i & (QUARTER - 1)
        if q == 0:
            v = quarter[r]
        elif q == 1:
            v = quarter[QUARTER - r]
        elif q == 2:
            v = -quarter[r]
        else:
            v = -quarter[QUARTER - r]
        table.append(v)
    return tuple(table)


SIN_TABLE: tuple[int, ...] = _build_table()
_TMASK = TABLE_SIZE - 1


def sin(angle: int) -> int:
    """Sine of a binary angle, Q16.16."""
    return SIN_TABLE[(angle >> INDEX_SHIFT) & _TMASK]


def cos(angle: int) -> int:
    """Cosine of a binary angle, Q16.16. The entry a quarter table ahead of the sine."""
    return SIN_TABLE[((angle >> INDEX_SHIFT) + QUARTER) & _TMASK]


def norm_angle(angle: int) -> int:
    return angle & ANGLE_MASK
