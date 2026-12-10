"""32-bit FNV-1a over the state, a port of web/src/sim/hash.ts.

Each value is taken as a 32-bit two's complement integer (``v >>> 0`` in TypeScript, ``v & M32``
here) and fed as 4 bytes, least significant first, in the order fixtures/replays/README.md lists.
"""

from __future__ import annotations

import struct

from .state import State

FNV_OFFSET = 0x811C9DC5
FNV_PRIME = 0x01000193
M32 = 0xFFFFFFFF


def hash_fields(s: State) -> list[int]:
    """The integers hashed for a state, in contract order."""
    out = [s.seed, s.tick, s.phase, s.rng, s.score, s.lives, s.wave, s.wave_timer, s.next_life]
    out.extend(s.ship.fields())
    out.append(len(s.bullets))
    for b in s.bullets:
        out.extend((b.x, b.y, b.vx, b.vy, b.life))
    out.append(len(s.debris))
    for d in s.debris:
        out.extend((d.x, d.y, d.vx, d.vy, d.angle, d.spin, d.size, d.shape))
    return out


def hash_state(s: State) -> int:
    fields = hash_fields(s)
    # Little-endian unsigned 32-bit words give exactly the low-byte-first order of mix() in TypeScript.
    data = struct.pack(f"<{len(fields)}I", *(v & M32 for v in fields))
    h = FNV_OFFSET
    for byte in data:
        h = ((h ^ byte) * FNV_PRIME) & M32
    return h


def hash_hex(h: int) -> str:
    return f"{h & M32:08x}"
