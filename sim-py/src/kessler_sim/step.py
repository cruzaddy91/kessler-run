"""The deterministic tick, a port of web/src/sim/step.ts.

The phase order inside a tick, and the order of every random draw, is the contract with the
TypeScript simulation and the golden replays. Comments below name the matching TypeScript lines
where the integer semantics differ between the languages.

The TypeScript ``step`` is pure. Here ``step`` is pure too (it copies), and ``advance`` mutates in
place, which the verifier uses because it never needs the previous state. Events (sound and effects
in the browser) are not hashed and are not ported.
"""

from __future__ import annotations

from .fixed import FIELD, FIELD_MASK, HALF_FIELD, damp, fx_mul, sar, within, wrap
from .rng import mulberry32
from .state import (
    BULLET_HIT_PAD,
    BULLET_LIFE,
    BULLET_SPEED,
    DEBRIS_RADIUS,
    DEBRIS_SCORE,
    DEBRIS_SPEED_MUL,
    DRAG_SHIFT,
    EXTRA_LIFE_EVERY,
    FIRE,
    FIRE_COOLDOWN,
    GAME_OVER,
    INVULN_TICKS,
    LEFT,
    MAX_BULLETS,
    MAX_DEBRIS,
    MAX_LIVES,
    MAX_SPIN,
    PLAYING,
    RESPAWN_TICKS,
    RIGHT,
    SHIELD,
    SHIELD_RECHARGE_TICKS,
    SHIELD_TICKS,
    SHIP_NOSE,
    SHIP_RADIUS,
    SPAWN_SAFE_RADIUS,
    START_LIVES,
    THRUST,
    THRUST_BIT,
    TURN_RATE,
    WAVE_BASE_COUNT,
    WAVE_BASE_SPEED,
    WAVE_DELAY_TICKS,
    WAVE_MAX_COUNT,
    WAVE_MAX_SPEED,
    WAVE_SPEED_STEP,
    Bullet,
    Debris,
    Ship,
    State,
)
from .trig import ANGLE_MASK, FULL_TURN, cos, sin

# Squared collision radii with the pads already added, indexed by size class. within() compares
# squared distance with r * r, so precomputing r * r changes nothing about the result.
_BULLET_HIT_R2 = tuple((r + BULLET_HIT_PAD) ** 2 for r in DEBRIS_RADIUS)
_SHIP_HIT_R2 = tuple((r + SHIP_RADIUS) ** 2 for r in DEBRIS_RADIUS)


def _draw(s: State) -> int:
    s.rng, value = mulberry32(s.rng)
    return value


def _draw_int(s: State, bound: int) -> int:
    # The draw is unsigned and the bound positive, so Python % equals JavaScript %.
    return _draw(s) % bound


def wave_speed(wave: int) -> int:
    return min(WAVE_BASE_SPEED + WAVE_SPEED_STEP * (wave - 1), WAVE_MAX_SPEED)


def wave_count(wave: int) -> int:
    return min(WAVE_BASE_COUNT + wave, WAVE_MAX_COUNT)


def _make_debris(s: State, x: int, y: int, size: int) -> Debris:
    # Draw order: direction, speed jitter, spin, shape.
    direction = _draw_int(s, FULL_TURN)
    size_speed = sar(wave_speed(s.wave) * DEBRIS_SPEED_MUL[size], 8)
    speed = sar(size_speed * (192 + _draw_int(s, 128)), 8)
    spin = _draw_int(s, MAX_SPIN * 2 + 1) - MAX_SPIN
    shape = _draw(s)
    return Debris(x, y, fx_mul(cos(direction), speed), fx_mul(sin(direction), speed), 0, spin, size, shape)


def _spawn_wave(s: State) -> None:
    count = wave_count(s.wave)
    for _ in range(count):
        x = 0
        y = 0
        placed = False
        attempt = 0
        while attempt < 8 and not placed:
            x = _draw_int(s, FIELD)
            y = _draw_int(s, FIELD)
            placed = not within(x, y, s.ship.x, s.ship.y, SPAWN_SAFE_RADIUS)
            attempt += 1
        if not placed:
            x = wrap(s.ship.x + (FIELD >> 1))
            y = wrap(s.ship.y + (FIELD >> 1))
        s.debris.append(_make_debris(s, x, y, 2))


def create_initial_state(seed: int) -> State:
    """The state at tick 0 for a seed, with wave 1 already spawned."""
    s = State.__new__(State)
    s.seed = seed & 0xFFFFFFFF
    s.tick = 0
    s.phase = PLAYING
    s.rng = seed & 0xFFFFFFFF
    s.score = 0
    s.lives = START_LIVES
    s.wave = 1
    s.wave_timer = 0
    s.next_life = EXTRA_LIFE_EVERY
    s.ship = Ship(INVULN_TICKS)
    s.bullets = []
    s.debris = []
    _spawn_wave(s)
    return s


def _move_debris(s: State) -> None:
    for d in s.debris:
        d.x = (d.x + d.vx) & FIELD_MASK
        d.y = (d.y + d.vy) & FIELD_MASK
        d.angle = (d.angle + d.spin) & ANGLE_MASK


def step(prev: State, raw_input: int) -> State:
    """Pure step. Returns a new state and leaves ``prev`` untouched."""
    s = prev.copy()
    advance(s, raw_input)
    return s


def advance(s: State, raw_input: int) -> None:
    """Advance ``s`` by one tick in place."""
    s.tick += 1

    if s.phase == GAME_OVER:
        _move_debris(s)
        return

    inp = raw_input & 0xFFFFFFFF  # `rawInput | 0`; only the low 5 bits are ever tested
    ship = s.ship

    # 1. Ship controls and motion.
    ship.thrusting = 0
    if ship.alive:
        if inp & LEFT:
            ship.angle = (ship.angle - TURN_RATE) & ANGLE_MASK
        if inp & RIGHT:
            ship.angle = (ship.angle + TURN_RATE) & ANGLE_MASK
        if inp & THRUST_BIT:
            ship.vx += fx_mul(cos(ship.angle), THRUST)
            ship.vy += fx_mul(sin(ship.angle), THRUST)
            ship.thrusting = 1
        if inp & SHIELD and ship.shield == 0 and ship.shield_cooldown == 0:
            ship.shield = SHIELD_TICKS
            ship.shield_cooldown = SHIELD_TICKS + SHIELD_RECHARGE_TICKS
        ship.vx = damp(ship.vx, DRAG_SHIFT)
        ship.vy = damp(ship.vy, DRAG_SHIFT)
        ship.x = wrap(ship.x + ship.vx)
        ship.y = wrap(ship.y + ship.vy)

    # 2. Bullets move and expire; then the ship may fire.
    live = []
    for b in s.bullets:
        b.x = (b.x + b.vx) & FIELD_MASK
        b.y = (b.y + b.vy) & FIELD_MASK
        b.life -= 1
        if b.life > 0:
            live.append(b)
    s.bullets = live
    if ship.alive and inp & FIRE and ship.cooldown == 0 and len(s.bullets) < MAX_BULLETS:
        c = cos(ship.angle)
        n = sin(ship.angle)
        s.bullets.append(
            Bullet(
                wrap(ship.x + fx_mul(c, SHIP_NOSE)),
                wrap(ship.y + fx_mul(n, SHIP_NOSE)),
                ship.vx + fx_mul(c, BULLET_SPEED),
                ship.vy + fx_mul(n, BULLET_SPEED),
                BULLET_LIFE,
            )
        )
        ship.cooldown = FIRE_COOLDOWN

    # 3. Debris drifts.
    _move_debris(s)

    # 4. Collisions. Each piece can be hit once per tick; the first bullet in order wins.
    debris = s.debris
    n_debris = len(debris)
    hit = [False] * n_debris
    hit_order: list[int] = []
    survivors = []
    # within() inlined over a per-tick snapshot of positions and squared radii. Collisions are the
    # verifier's hot path, and plain tuples avoid attribute lookups inside the nested loop.
    half = HALF_FIELD
    mask = FIELD_MASK
    if s.bullets:
        geo = [(d.x, d.y, _BULLET_HIT_R2[d.size]) for d in debris]
        for b in s.bullets:
            target = -1
            bx = b.x + half
            by = b.y + half
            for j, (x, y, r2) in enumerate(geo):
                if hit[j]:
                    continue
                dx = ((bx - x) & mask) - half
                dy = ((by - y) & mask) - half
                if dx * dx + dy * dy < r2:
                    target = j
                    break
            if target < 0:
                survivors.append(b)
                continue
            hit[target] = True
            hit_order.append(target)
            s.score += DEBRIS_SCORE[debris[target].size]
    s.bullets = survivors

    if ship.alive and (ship.shield > 0 or ship.invuln == 0):
        sx = ship.x + half
        sy = ship.y + half
        for j, d in enumerate(debris):
            if hit[j]:
                continue
            dx = ((sx - d.x) & mask) - half
            dy = ((sy - d.y) & mask) - half
            if dx * dx + dy * dy >= _SHIP_HIT_R2[d.size]:
                continue
            hit[j] = True
            hit_order.append(j)
            s.score += DEBRIS_SCORE[d.size]
            if ship.shield > 0:
                continue
            ship.alive = 0
            ship.respawn = RESPAWN_TICKS
            ship.vx = 0
            ship.vy = 0
            ship.shield = 0
            ship.thrusting = 0
            s.lives -= 1
            break

    # 5. Replace hit debris with its children (survivors first, then children in hit order).
    if hit_order:
        nxt = [debris[j] for j in range(n_debris) if not hit[j]]
        for j in hit_order:
            d = debris[j]
            if d.size == 0:
                continue
            k = 0
            while k < 2 and len(nxt) < MAX_DEBRIS:
                nxt.append(_make_debris(s, d.x, d.y, d.size - 1))
                k += 1
        s.debris = nxt

    # 6. Timers.
    if ship.cooldown > 0:
        ship.cooldown -= 1
    if ship.invuln > 0:
        ship.invuln -= 1
    if ship.shield > 0:
        ship.shield -= 1
    if ship.shield_cooldown > 0:
        ship.shield_cooldown -= 1
    if not ship.alive:
        ship.respawn -= 1
        if ship.respawn <= 0:
            if s.lives > 0:
                cooldown = ship.shield_cooldown
                s.ship = Ship(INVULN_TICKS)
                s.ship.shield_cooldown = cooldown
            else:
                s.phase = GAME_OVER
                s.bullets = []

    if s.phase == PLAYING:
        if not s.debris and s.wave_timer == 0:
            s.wave_timer = WAVE_DELAY_TICKS
        if s.wave_timer > 0:
            s.wave_timer -= 1
            if s.wave_timer == 0:
                s.wave += 1
                _spawn_wave(s)

    while s.score >= s.next_life:
        s.next_life += EXTRA_LIFE_EVERY
        if s.lives < MAX_LIVES and s.phase == PLAYING:
            s.lives += 1
