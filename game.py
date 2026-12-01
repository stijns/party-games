"""Room and round logic for Papercut Party.

The server is authoritative for things players could fight over: who is in a
room, where coins are, who picked them up, scores and the round timer.
Movement is simulated on each client and relayed, which keeps the game
responsive on a home connection.
"""

from __future__ import annotations

import random
import string
import time
from dataclasses import dataclass, field

WIDTH, HEIGHT = 960, 540
ROUND_SECONDS = 90
MAX_PLAYERS = 8
MAX_COINS = 6
PICKUP_RADIUS = 48  # generous: positions are up to ~100 ms stale
STOMP_RADIUS = 70
BONK_COOLDOWN = 1.5

# Platforms are (x, y, w, h) in logical pixels. The floor is split in two to
# leave a pit in the middle; falling in respawns you at the top.
PLATFORMS = [
    (0, 500, 400, 40),
    (560, 500, 400, 40),
    (120, 390, 180, 22),
    (660, 390, 180, 22),
    (380, 300, 200, 22),
    (60, 220, 160, 22),
    (740, 220, 160, 22),
    (400, 150, 160, 22),
]

COIN_SPOTS = [
    (60, 460), (340, 460), (620, 460), (900, 460),
    (210, 350), (750, 350), (480, 260), (140, 180),
    (820, 180), (480, 110), (480, 420), (40, 300), (920, 300),
]

SPAWNS = [(80, 440), (880, 440), (200, 330), (760, 330), (480, 240),
          (140, 160), (820, 160), (480, 110)]

COLORS = ["#ff6b5b", "#3fb8af", "#ffc94a", "#7d6bff",
          "#ff8fc7", "#5fcf6b", "#ff9f40", "#4aa3ff"]

LEVEL = {
    "width": WIDTH,
    "height": HEIGHT,
    "platforms": PLATFORMS,
    "spawns": SPAWNS,
}


def new_room_code(existing: set[str], rng: random.Random | None = None) -> str:
    rng = rng or random.Random()
    letters = "ABCDEFGHJKLMNPQRSTUVWXYZ"  # no I/O to avoid confusion
    while True:
        code = "".join(rng.choice(letters) for _ in range(4))
        if code not in existing:
            return code


def clean_name(name: object) -> str:
    text = str(name or "").strip()
    text = "".join(ch for ch in text if ch.isprintable())[:16]
    return text or "Player"


@dataclass
class Player:
    id: str
    name: str
    color: str
    x: float = 0.0
    y: float = 0.0
    score: int = 0
    last_bonked: float = -100.0

    def public(self) -> dict:
        return {"id": self.id, "name": self.name, "color": self.color,
                "x": self.x, "y": self.y, "score": self.score}


@dataclass
class Room:
    code: str
    rng: random.Random = field(default_factory=random.Random)
    players: dict[str, Player] = field(default_factory=dict)
    coins: dict[str, tuple[float, float]] = field(default_factory=dict)
    state: str = "lobby"  # lobby | playing | results
    round_ends: float = 0.0
    host: str | None = None
    _coin_seq: int = 0

    # -- membership -------------------------------------------------------
    def add_player(self, name: str) -> Player:
        if len(self.players) >= MAX_PLAYERS:
            raise ValueError("room is full")
        used = {p.color for p in self.players.values()}
        color = next((c for c in COLORS if c not in used), COLORS[0])
        pid = "".join(self.rng.choice(string.ascii_lowercase + string.digits)
                      for _ in range(8))
        idx = len(self.players) % len(SPAWNS)
        x, y = SPAWNS[idx]
        player = Player(id=pid, name=clean_name(name), color=color, x=x, y=y)
        self.players[pid] = player
        if self.host is None:
            self.host = pid
        return player

    def remove_player(self, pid: str) -> None:
        self.players.pop(pid, None)
        if self.host == pid:
            self.host = next(iter(self.players), None)

    # -- round flow -------------------------------------------------------
    def start_round(self, now: float | None = None) -> None:
        now = time.monotonic() if now is None else now
        self.state = "playing"
        self.round_ends = now + ROUND_SECONDS
        self.coins.clear()
        for p in self.players.values():
            p.score = 0
        self.fill_coins()

    def tick(self, now: float | None = None) -> bool:
        """Advance the round clock. Returns True when the round just ended."""
        now = time.monotonic() if now is None else now
        if self.state == "playing" and now >= self.round_ends:
            self.state = "results"
            self.coins.clear()
            return True
        return False

    def time_left(self, now: float | None = None) -> float:
        now = time.monotonic() if now is None else now
        if self.state != "playing":
            return 0.0
        return max(0.0, self.round_ends - now)

    def fill_coins(self) -> list[dict]:
        """Top the board up to MAX_COINS; returns the coins that were added."""
        added = []
        taken = set(self.coins.values())
        free = [s for s in COIN_SPOTS if s not in taken]
        self.rng.shuffle(free)
        while len(self.coins) < MAX_COINS and free:
            spot = free.pop()
            self._coin_seq += 1
            cid = f"c{self._coin_seq}"
            self.coins[cid] = spot
            added.append({"id": cid, "x": spot[0], "y": spot[1]})
        return added

    # -- gameplay ---------------------------------------------------------
    def move(self, pid: str, x: float, y: float) -> None:
        p = self.players.get(pid)
        if p is None:
            return
        p.x = min(max(float(x), -50.0), WIDTH + 50.0)
        p.y = min(max(float(y), -200.0), HEIGHT + 200.0)

    def grab(self, pid: str, cid: str) -> bool:
        p = self.players.get(pid)
        if self.state != "playing" or p is None or cid not in self.coins:
            return False
        cx, cy = self.coins[cid]
        if (p.x - cx) ** 2 + (p.y - cy) ** 2 > PICKUP_RADIUS ** 2:
            return False
        del self.coins[cid]
        p.score += 1
        return True

    def stomp(self, pid: str, target: str, now: float | None = None) -> bool:
        """Player `pid` landed on `target`: steal one coin, stun the target."""
        now = time.monotonic() if now is None else now
        a, b = self.players.get(pid), self.players.get(target)
        if self.state != "playing" or a is None or b is None or a is b:
            return False
        if now - b.last_bonked < BONK_COOLDOWN:
            return False
        if (a.x - b.x) ** 2 + (a.y - b.y) ** 2 > STOMP_RADIUS ** 2:
            return False
        if a.y > b.y:  # stomper must be above
            return False
        b.last_bonked = now
        if b.score > 0:
            b.score -= 1
            a.score += 1
        return True

    def snapshot(self, now: float | None = None) -> dict:
        return {
            "code": self.code,
            "state": self.state,
            "host": self.host,
            "timeLeft": round(self.time_left(now), 1),
            "players": [p.public() for p in self.players.values()],
            "coins": [{"id": k, "x": v[0], "y": v[1]}
                      for k, v in self.coins.items()],
        }
