"""Canonical form, digest, and compact storage encoding of a run's input log.

A client may split one run of identical inputs into several pairs; the ticks are the same. The
canonical form merges them, so the digest that decides idempotency depends only on what was played.

Storage packs each pair as one byte of input bits and an unsigned LEB128 count, then compresses it.
A capped run whose input changes every tick is about 140 KB packed, inside DynamoDB's 400 KB item
limit even before compression (ADR 0005). Real runs compress to a few kilobytes.
"""

from __future__ import annotations

import hashlib
import zlib
from collections.abc import Iterable, Sequence

FORMAT_VERSION = 1


def canonical(pairs: Iterable[Sequence[int]]) -> list[list[int]]:
    out: list[list[int]] = []
    for bits, count in pairs:
        if out and out[-1][0] == bits:
            out[-1][1] += count
        else:
            out.append([bits, count])
    return out


def pack_raw(pairs: Iterable[Sequence[int]]) -> bytes:
    """Uncompressed packed form. Hashing uses this, because compressed bytes are not a stable contract."""
    buf = bytearray([FORMAT_VERSION])
    for bits, count in pairs:
        buf.append(bits & 0x1F)
        n = count
        while True:
            byte = n & 0x7F
            n >>= 7
            if n:
                buf.append(byte | 0x80)
            else:
                buf.append(byte)
                break
    return bytes(buf)


def pack(pairs: Iterable[Sequence[int]]) -> bytes:
    return zlib.compress(pack_raw(pairs), 9)


def unpack(blob: bytes) -> list[list[int]]:
    data = zlib.decompress(blob)
    if not data or data[0] != FORMAT_VERSION:
        raise ValueError("unknown input encoding")
    out: list[list[int]] = []
    i = 1
    while i < len(data):
        bits = data[i]
        i += 1
        count = 0
        shift = 0
        while True:
            byte = data[i]
            i += 1
            count |= (byte & 0x7F) << shift
            shift += 7
            if not byte & 0x80:
                break
        out.append([bits, count])
    return out


def digest(seed: int, pairs: Sequence[Sequence[int]]) -> str:
    """SHA-256 over the seed and the canonical pairs. Pass canonical pairs."""
    h = hashlib.sha256()
    h.update(seed.to_bytes(4, "little"))
    h.update(pack_raw(pairs))
    return h.hexdigest()
