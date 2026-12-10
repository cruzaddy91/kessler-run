"""Game state and tuning constants, a port of web/src/sim/state.ts.

Every constant is the same integer literal as in TypeScript. The state classes use ``__slots__``
because the verifier steps tens of thousands of ticks per request and attribute access on slotted
objects is the fastest plain-Python option.
"""

from __future__ import annotations

from .fixed import HALF_FIELD, fx

TICK_HZ = 60

# --- Input bits -----------------------------------------------------------------------------------
LEFT = 1
RIGHT = 2
THRUST_BIT = 4
FIRE = 8
SHIELD = 16
INPUT_MASK = 31

# --- Ship -----------------------------------------------------------------------------------------
SHIP_RADIUS = fx(11)
SHIP_NOSE = fx(14)
TURN_RATE = 1024
THRUST = 6554
DRAG_SHIFT = 6
START_ANGLE = 49152
START_LIVES = 3
MAX_LIVES = 5
EXTRA_LIFE_EVERY = 10000
RESPAWN_TICKS = 90
INVULN_TICKS = 150
SHIELD_TICKS = 90
SHIELD_RECHARGE_TICKS = 420

# --- Bullets --------------------------------------------------------------------------------------
BULLET_SPEED = fx(9)
BULLET_LIFE = 50
MAX_BULLETS = 5
FIRE_COOLDOWN = 9
BULLET_HIT_PAD = fx(2)

# --- Debris ---------------------------------------------------------------------------------------
DEBRIS_RADIUS = (fx(12), fx(24), fx(44))
DEBRIS_SCORE = (100, 50, 25)
DEBRIS_SPEED_MUL = (544, 400, 256)
MAX_DEBRIS = 64
WAVE_BASE_COUNT = 3
WAVE_MAX_COUNT = 11
WAVE_BASE_SPEED = 58982
WAVE_SPEED_STEP = 6554
WAVE_MAX_SPEED = 131072
WAVE_DELAY_TICKS = 120
SPAWN_SAFE_RADIUS = fx(260)
MAX_SPIN = 320

# --- Phases ---------------------------------------------------------------------------------------
PLAYING = 0
GAME_OVER = 1


class Ship:
    __slots__ = (
        "alive",
        "angle",
        "cooldown",
        "invuln",
        "respawn",
        "shield",
        "shield_cooldown",
        "thrusting",
        "vx",
        "vy",
        "x",
        "y",
    )

    def __init__(self, invuln: int) -> None:
        self.x = HALF_FIELD
        self.y = HALF_FIELD
        self.vx = 0
        self.vy = 0
        self.angle = START_ANGLE
        self.alive = 1
        self.respawn = 0
        self.invuln = invuln
        self.cooldown = 0
        self.shield = 0
        self.shield_cooldown = 0
        self.thrusting = 0

    def copy(self) -> Ship:
        c = Ship.__new__(Ship)
        for name in Ship.__slots__:
            setattr(c, name, getattr(self, name))
        return c

    def fields(self) -> tuple[int, ...]:
        """Hash order, the contract in fixtures/replays/README.md."""
        return (
            self.x,
            self.y,
            self.vx,
            self.vy,
            self.angle,
            self.alive,
            self.respawn,
            self.invuln,
            self.cooldown,
            self.shield,
            self.shield_cooldown,
            self.thrusting,
        )


class Bullet:
    __slots__ = ("life", "vx", "vy", "x", "y")

    def __init__(self, x: int, y: int, vx: int, vy: int, life: int) -> None:
        self.x = x
        self.y = y
        self.vx = vx
        self.vy = vy
        self.life = life


class Debris:
    __slots__ = ("angle", "shape", "size", "spin", "vx", "vy", "x", "y")

    def __init__(self, x: int, y: int, vx: int, vy: int, angle: int, spin: int, size: int, shape: int) -> None:
        self.x = x
        self.y = y
        self.vx = vx
        self.vy = vy
        self.angle = angle
        self.spin = spin
        self.size = size
        self.shape = shape


class State:
    __slots__ = (
        "bullets",
        "debris",
        "lives",
        "next_life",
        "phase",
        "rng",
        "score",
        "seed",
        "ship",
        "tick",
        "wave",
        "wave_timer",
    )

    seed: int
    tick: int
    phase: int
    rng: int
    score: int
    lives: int
    wave: int
    wave_timer: int
    next_life: int
    ship: Ship
    bullets: list[Bullet]
    debris: list[Debris]

    def copy(self) -> State:
        c = State.__new__(State)
        c.seed = self.seed
        c.tick = self.tick
        c.phase = self.phase
        c.rng = self.rng
        c.score = self.score
        c.lives = self.lives
        c.wave = self.wave
        c.wave_timer = self.wave_timer
        c.next_life = self.next_life
        c.ship = self.ship.copy()
        c.bullets = [Bullet(b.x, b.y, b.vx, b.vy, b.life) for b in self.bullets]
        c.debris = [Debris(d.x, d.y, d.vx, d.vy, d.angle, d.spin, d.size, d.shape) for d in self.debris]
        return c
