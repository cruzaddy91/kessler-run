"""Integer semantics that differ between JavaScript and Python, pinned with known answers."""

from __future__ import annotations

from kessler_sim.fixed import FIELD, HALF_FIELD, ONE, damp, fx, fx_mul, i32, imul, sar, trunc_shift, u32, within, wrap
from kessler_sim.fixed import wrap_delta as wd
from kessler_sim.rng import mulberry32
from kessler_sim.trig import FULL_TURN, cos, sin


def test_to_int32_and_uint32() -> None:
    assert i32(0x7FFFFFFF) == 0x7FFFFFFF
    assert i32(0x80000000) == -0x80000000
    assert i32(0xFFFFFFFF) == -1
    assert i32(2**40 + 5) == 5
    assert u32(-1) == 0xFFFFFFFF
    assert u32(-0x80000000) == 0x80000000


def test_signed_shift_converts_first() -> None:
    # JavaScript: (2 ** 31) >> 1 is -1073741824 because ToInt32(2 ** 31) is negative.
    assert sar(2**31, 1) == -(2**30)
    assert sar(-7, 1) == -4  # arithmetic shift floors
    assert imul(0xFFFFFFFF, 0xFFFFFFFF) == 1


def test_fx_mul_floors() -> None:
    assert fx_mul(fx(3), fx(4)) == fx(12)
    assert fx_mul(1, ONE >> 1) == 0
    assert fx_mul(-1, ONE >> 1) == -1
    assert fx_mul(FIELD - 1, ONE) == FIELD - 1
    assert fx_mul(-(FIELD - 1), ONE) == -(FIELD - 1)


def test_trunc_shift_rounds_toward_zero() -> None:
    assert trunc_shift(100, 3) == 12
    assert trunc_shift(-100, 3) == -12
    assert trunc_shift(-1, 6) == 0
    # Python's floor division would give -2 here; truncation gives -1.
    assert trunc_shift(-127, 6) == -1
    assert damp(fx(64), 6) == fx(63)


def test_wrap_and_within() -> None:
    assert wrap(FIELD) == 0
    assert wrap(-1) == FIELD - 1
    assert wrap(-FIELD - 7) == FIELD - 7
    assert wd(FIELD - fx(10)) == -fx(10)
    assert wd(HALF_FIELD) == -HALF_FIELD
    assert within(fx(2), fx(500), FIELD - fx(2), fx(500), fx(5))
    assert not within(fx(10), fx(10), fx(13), fx(14), fx(5))
    assert within(fx(10), fx(10), fx(13), fx(14), fx(5) + 1)


def test_mulberry32_golden_sequence() -> None:
    # The same pinned values as web/src/rng.test.ts.
    state = 1
    out = []
    for _ in range(3):
        state, value = mulberry32(state)
        out.append(value)
    assert out == [2693262067, 11749833, 2265367787]


def test_trig_cardinal_points() -> None:
    assert sin(0) == 0
    assert cos(0) == ONE
    assert sin(FULL_TURN // 4) == ONE
    assert cos(FULL_TURN // 2) == -ONE
    assert sin(3 * FULL_TURN // 4) == -ONE
