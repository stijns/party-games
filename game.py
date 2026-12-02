"""Room and round logic for Papercut Party.

The server is authoritative for things players could fight over: who is in a
room, where coins are, who picked them up, scores and the round timer.
Movement is simulated on each client and relayed, which keeps the game
responsive on a home connection. Bots are the exception: they live on the
server (see bots.py) and are moved by `Room.update()`.

A room plays one of several party games (`MODES`); the host picks which.
"""

from __future__ import annotations

import math
import random
import string
import time
from dataclasses import dataclass, field

from bots import BOT_NAMES, JUMP_V, PH, PW, RUN, Bot

WIDTH, HEIGHT = 960, 540
ROUND_SECONDS = 90
MAX_PLAYERS = 8
MAX_COINS = 6
FRENZY_COINS = 10     # Button Snatch: the board fills up in the last seconds
FRENZY_SECONDS = 15
GOLD_CHANCE = 0.15    # chance a new button is a golden one (worth GOLD_VALUE)
GOLD_VALUE = 3
KNOCKBACK = 520       # sideways shove when someone lands on your head
KNOCK_UP = 420
PICKUP_RADIUS = 48  # generous: positions are up to ~100 ms stale
STOMP_RADIUS = 70
BONK_COOLDOWN = 1.5
STUN_SECONDS = 0.9

# Hot Potato
PASS_RADIUS = 46
PASS_COOLDOWN = 0.75
FUSE_RANGE = (12.0, 22.0)
SIZZLE_SECONDS = 3.0  # the bomb starts sizzling this long before it pops
# Crown Hill
HILL_SECONDS = 12.0
HILL_WARNING = 3.0    # the next crowned platform is shown this long before the move
KING_RATE = 2.0       # alone on the hill: points per second (shared hill: 1)
# Pencil Rain
LIVES = 3
HIT_GRACE = 1.5
SURVIVOR_BONUS = 3
WAVE_FIRST = 20.0     # first pencil wave (a wall of pencils with one gap)
WAVE_EVERY = 15.0
WAVE_GAP = 150
WAVE_SPEED = 250
# Party standings: points for 1st/2nd/3rd place in each round, kept across rounds.
PARTY_POINTS = (3, 2, 1)

MODES = {
    "buttons": {"name": "Button Snatch", "icon": "\U0001f518", "seconds": ROUND_SECONDS,
                "blurb": "Grab the most sewing buttons. Golden ones are worth 3, heads are for "
                         "stomping (and stealing), and the last 15 seconds are a frenzy."},
    "potato": {"name": "Hot Potato", "icon": "\U0001f4a3", "seconds": 150,
               "blurb": "Touch someone to pass the paper bomb. It sizzles just before it pops; "
                        "holding it then? You're out."},
    "crown": {"name": "Crown Hill", "icon": "\U0001f451", "seconds": 75,
              "blurb": "Stand on the crowned platform to score; alone up there you're King and "
                       "score double. Stomp rivals off it!"},
    "rain": {"name": "Pencil Rain", "icon": "\u270f\ufe0f", "seconds": 90,
             "blurb": "Dodge the falling pencils and find the gap in each pencil wave. Three hits "
                      "and you're out; last one standing wins."},
}

# Art themes. The host picks one for the room; every client draws the level in it.
# The drawing itself lives in public/main.js (THEMES); this is just the menu.
THEMES = {
    "retro": {"name": "Pixel Riot", "icon": "\U0001f579\ufe0f",
              "blurb": "16-bit neon night: a burning skyline, skulls on chains, spiked "
                       "girders, falling daggers and CRT glitches."},
    "paper": {"name": "Cut Paper", "icon": "\u2702\ufe0f",
              "blurb": "Kraft paper, cardboard platforms and clouds on strings."},
    "winter": {"name": "Gingerbread Night", "icon": "\u2744\ufe0f",
               "blurb": "Snowfall, a paper moon and iced gingerbread platforms."},
}
DEFAULT_THEME = "retro"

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
    bot: bool = False
    out: bool = False      # knocked out of an elimination game
    lives: int = LIVES
    safe_until: float = 0.0
    hill_time: float = 0.0
    party: int = 0         # party standings, kept across rounds
    knock: int = 1         # direction of the last shove this player got
    stolen: bool = False   # did the last stomp on this player steal a point?

    def public(self) -> dict:
        return {"id": self.id, "name": self.name, "color": self.color,
                "x": self.x, "y": self.y, "score": self.score,
                "bot": self.bot, "out": self.out, "lives": self.lives,
                "party": self.party}


@dataclass
class Room:
    code: str
    rng: random.Random = field(default_factory=random.Random)
    players: dict[str, Player] = field(default_factory=dict)
    coins: dict[str, tuple[float, float]] = field(default_factory=dict)
    golden: set[str] = field(default_factory=set)
    frenzy: bool = False
    state: str = "lobby"  # lobby | playing | results
    mode: str = "buttons"
    theme: str = DEFAULT_THEME
    round_ends: float = 0.0
    host: str | None = None
    bots: dict[str, Bot] = field(default_factory=dict)
    # Hot Potato
    bomb: str | None = None
    fuse_ends: float = 0.0
    last_pass: float = 0.0
    sizzling: bool = False
    # Crown Hill
    hill: int | None = None
    hill_ends: float = 0.0
    hill_next: int | None = None
    king: str | None = None       # alone on the hill
    on_hill_count: int = 0
    # Pencil Rain
    drops: dict[str, list[float]] = field(default_factory=dict)  # id -> [x, tip_y, speed]
    next_drop: float = 0.0
    next_wave: float = 0.0
    wave_gap: tuple[float, float] | None = None  # (x, until) of the current wave's gap
    round_started: float = 0.0
    started_with: int = 0
    _coin_seq: int = 0
    _drop_seq: int = 0
    _last_update: float | None = None
    _survive_clock: float = 0.0

    # -- membership -------------------------------------------------------
    def add_player(self, name: str, bot: bool = False) -> Player:
        if len(self.players) >= MAX_PLAYERS:
            raise ValueError("room is full")
        used = {p.color for p in self.players.values()}
        color = next((c for c in COLORS if c not in used), COLORS[0])
        pid = "".join(self.rng.choice(string.ascii_lowercase + string.digits)
                      for _ in range(8))
        idx = len(self.players) % len(SPAWNS)
        x, y = SPAWNS[idx]
        player = Player(id=pid, name=clean_name(name), color=color, x=x, y=y, bot=bot)
        # Joining mid-way through an elimination game: watch as a ghost.
        player.out = self.state == "playing" and self.mode in ("potato", "rain")
        self.players[pid] = player
        if self.host is None and not bot:
            self.host = pid
        return player

    def add_bot(self) -> Player:
        taken = {p.name for p in self.players.values()}
        names = [n for n in BOT_NAMES if n not in taken] or ["Bot"]
        player = self.add_player(self.rng.choice(names), bot=True)
        body = Bot(LEVEL, random.Random(self.rng.random()))
        body.place(player.x, player.y)
        self.bots[player.id] = body
        return player

    def remove_bot(self, pid: str | None = None) -> str | None:
        """Remove the given bot (or the newest one). Returns its id."""
        if pid is None:
            pid = next(reversed(self.bots), None)
        if pid not in self.bots:
            return None
        self.remove_player(pid)
        return pid

    def humans(self) -> list[Player]:
        return [p for p in self.players.values() if not p.bot]

    def remove_player(self, pid: str) -> None:
        self.players.pop(pid, None)
        self.bots.pop(pid, None)
        if self.host == pid:
            self.host = next((p.id for p in self.humans()), None)

    def set_mode(self, mode: str) -> bool:
        if mode not in MODES or self.state == "playing":
            return False
        self.mode = mode
        return True

    def set_theme(self, theme: str) -> bool:
        """Change the art theme. Purely cosmetic, so it's allowed mid-round."""
        if theme not in THEMES:
            return False
        self.theme = theme
        return True

    def active(self) -> list[Player]:
        return [p for p in self.players.values() if not p.out]

    # -- round flow -------------------------------------------------------
    def start_round(self, now: float | None = None) -> None:
        now = time.monotonic() if now is None else now
        self.state = "playing"
        self.round_started = now
        self.round_ends = now + MODES[self.mode]["seconds"]
        self.coins.clear()
        self.golden.clear()
        self.frenzy = False
        self.drops.clear()
        self.bomb, self.hill, self.hill_next = None, None, None
        self.king, self.on_hill_count = None, 0
        self.wave_gap = None
        self._survive_clock = 0.0
        spawns = SPAWNS[:]
        self.rng.shuffle(spawns)
        for i, p in enumerate(self.players.values()):
            p.score, p.out, p.lives = 0, False, LIVES
            p.safe_until, p.hill_time = 0.0, 0.0
            if p.id in self.bots:
                x, y = spawns[i % len(spawns)]
                self.bots[p.id].place(x, y)
                p.x, p.y = x, y
        self.started_with = len(self.players)
        if self.mode == "buttons":
            self.fill_coins()
        elif self.mode == "potato":
            self._new_bomb(now)
        elif self.mode == "crown":
            self._move_hill(now)
        elif self.mode == "rain":
            self.next_drop = now + 1.5
            self.next_wave = now + WAVE_FIRST

    def _end_round(self) -> None:
        self.state = "results"
        self.coins.clear()
        self.golden.clear()
        self.drops.clear()
        self.bomb, self.hill, self.hill_next = None, None, None
        self.king, self.wave_gap = None, None
        self._award_party_points()

    def _award_party_points(self) -> None:
        """1st/2nd/3rd place in the round earn party points (ties share a place)."""
        ranked = sorted((p for p in self.players.values() if p.score > 0),
                        key=lambda p: -p.score)
        place = 0
        for i, p in enumerate(ranked):
            if i and p.score < ranked[i - 1].score:
                place = i
            if place < len(PARTY_POINTS):
                p.party += PARTY_POINTS[place]

    def tick(self, now: float | None = None) -> bool:
        """Advance the round clock. Returns True when the round just ended."""
        now = time.monotonic() if now is None else now
        if self.state == "playing" and now >= self.round_ends:
            self._end_round()
            return True
        return False

    def time_left(self, now: float | None = None) -> float:
        now = time.monotonic() if now is None else now
        if self.state != "playing":
            return 0.0
        return max(0.0, self.round_ends - now)

    def fill_coins(self) -> list[dict]:
        """Top the board up; returns the coins that were added."""
        added = []
        taken = set(self.coins.values())
        # Never drop a fresh button right next to someone; update() tops the
        # board up again once they've moved on.
        free = [s for s in COIN_SPOTS if s not in taken and all(
            (p.x - s[0]) ** 2 + (p.y - s[1]) ** 2 >= 90 ** 2 for p in self.active())]
        self.rng.shuffle(free)
        limit = FRENZY_COINS if self.frenzy else MAX_COINS
        while len(self.coins) < limit and free:
            spot = free.pop()
            self._coin_seq += 1
            cid = f"c{self._coin_seq}"
            self.coins[cid] = spot
            gold = not self.golden and self.rng.random() < GOLD_CHANCE
            if gold:
                self.golden.add(cid)
            added.append({"id": cid, "x": spot[0], "y": spot[1], "gold": gold})
        return added

    def coin_list(self) -> list[dict]:
        return [{"id": k, "x": v[0], "y": v[1], "gold": k in self.golden}
                for k, v in self.coins.items()]

    # -- gameplay ---------------------------------------------------------
    def move(self, pid: str, x: float, y: float) -> None:
        p = self.players.get(pid)
        if p is None or p.bot:
            return
        x, y = float(x), float(y)
        if not (math.isfinite(x) and math.isfinite(y)):
            return
        p.x = min(max(x, -50.0), WIDTH + 50.0)
        p.y = min(max(y, -200.0), HEIGHT + 200.0)

    def grab(self, pid: str, cid: str) -> bool:
        p = self.players.get(pid)
        if self.state != "playing" or p is None or cid not in self.coins:
            return False
        cx, cy = self.coins[cid]
        if (p.x - cx) ** 2 + (p.y - cy) ** 2 > PICKUP_RADIUS ** 2:
            return False
        del self.coins[cid]
        p.score += GOLD_VALUE if cid in self.golden else 1
        self.golden.discard(cid)
        return True

    def stomp(self, pid: str, target: str, now: float | None = None) -> bool:
        """Player `pid` landed on `target`: stun the target (and steal a point
        in the modes where points can be stolen)."""
        now = time.monotonic() if now is None else now
        a, b = self.players.get(pid), self.players.get(target)
        if self.state != "playing" or a is None or b is None or a is b:
            return False
        if a.out or b.out:
            return False
        if now - b.last_bonked < BONK_COOLDOWN:
            return False
        if (a.x - b.x) ** 2 + (a.y - b.y) ** 2 > STOMP_RADIUS ** 2:
            return False
        if a.y > b.y:  # stomper must be above
            return False
        b.last_bonked = now
        b.stolen = False
        if b.score > 0 and self.mode in ("buttons", "crown"):
            b.score -= 1
            a.score += 1
            b.stolen = True
        # Shove the victim away from the stomper (humans do this on their own client).
        b.knock = (1 if b.x > a.x else -1) if abs(b.x - a.x) > 1 else self.rng.choice((-1, 1))
        body = self.bots.get(b.id)
        if body is not None:
            body.knock(b.knock * KNOCKBACK, -KNOCK_UP)
        return True

    def bonk_event(self, pid: str, target: str) -> dict:
        """The message to broadcast after a successful stomp."""
        b = self.players[target]
        return {"t": "bonk", "by": pid, "target": target, "dir": b.knock,
                "stole": b.stolen, "scores": self.scores()}

    def scores(self) -> dict[str, int]:
        return {p.id: p.score for p in self.players.values()}

    # -- per-mode rules -----------------------------------------------------
    def _new_bomb(self, now: float) -> None:
        alive = self.active()
        self.bomb = self.rng.choice(alive).id if alive else None
        self.fuse_ends = now + self.rng.uniform(*FUSE_RANGE)
        self.last_pass = now
        self.sizzling = False

    def _update_potato(self, now: float, events: list) -> None:
        holder = self.players.get(self.bomb or "")
        if holder is None or holder.out:
            self._new_bomb(now)
            events.append({"t": "bomb", "holder": self.bomb, "from": None})
            return
        if not self.sizzling and now >= self.fuse_ends - SIZZLE_SECONDS:
            self.sizzling = True
            events.append({"t": "sizzle", "holder": holder.id})
        if now >= self.fuse_ends:
            holder.out = True
            for p in self.active():
                p.score += 1
            events.append({"t": "boom", "id": holder.id, "x": holder.x, "y": holder.y,
                           "scores": self.scores()})
            if len(self.active()) <= (1 if self.started_with > 1 else 0):
                self._end_round()
                events.append({"t": "state", "room": self.snapshot(now)})
                return
            self._new_bomb(now)
            events.append({"t": "bomb", "holder": self.bomb, "from": None})
            return
        if now - self.last_pass < PASS_COOLDOWN:
            return
        near = [(p.x - holder.x) ** 2 + (p.y - holder.y) ** 2 for p in self.active()]
        best = min(((d, p) for d, p in zip(near, self.active()) if p is not holder),
                   default=None, key=lambda dp: dp[0])
        if best and best[0] <= PASS_RADIUS ** 2:
            self.bomb, self.last_pass = best[1].id, now
            events.append({"t": "bomb", "holder": self.bomb, "from": holder.id})

    def _pick_hill(self) -> int:
        choices = [i for i in range(2, len(PLATFORMS)) if i != self.hill]
        return self.rng.choice(choices)

    def _move_hill(self, now: float) -> None:
        self.hill = self.hill_next if self.hill_next is not None else self._pick_hill()
        self.hill_next = None
        self.hill_ends = now + HILL_SECONDS

    def on_hill(self, p: Player) -> bool:
        if self.hill is None or p.out:
            return False
        px, py, pw, _ = PLATFORMS[self.hill]
        return px - 6 <= p.x <= px + pw + 6 and abs(p.y + PH / 2 - py) <= 6

    def _update_crown(self, now: float, dt: float, events: list) -> None:
        if self.hill_next is None and now >= self.hill_ends - HILL_WARNING:
            self.hill_next = self._pick_hill()
            events.append({"t": "hill_soon", "index": self.hill_next,
                           "in": round(max(0.0, self.hill_ends - now), 1)})
        if now >= self.hill_ends:
            self._move_hill(now)
            events.append({"t": "hill", "index": self.hill})
        on = [p for p in self.players.values() if self.on_hill(p)]
        king = on[0].id if len(on) == 1 else None
        if king != self.king or len(on) != self.on_hill_count:
            self.king, self.on_hill_count = king, len(on)
            events.append({"t": "king", "id": king, "count": len(on)})
        changed = False
        for p in on:
            p.hill_time += dt * (KING_RATE if king else 1.0)
            while p.hill_time >= 1.0:
                p.hill_time -= 1.0
                p.score += 1
                changed = True
        if changed:
            events.append({"t": "scores", "scores": self.scores()})

    def _update_rain(self, now: float, dt: float, events: list) -> None:
        progress = min(1.0, (now - self.round_started) / MODES["rain"]["seconds"])
        if now >= self.next_drop:
            self.next_drop = now + 1.0 - 0.7 * progress
            for _ in range(1 + (self.rng.random() < progress * 0.6)):
                alive = self.active()
                if alive and self.rng.random() < 0.35:
                    x = self.rng.choice(alive).x + self.rng.uniform(-40, 40)
                else:
                    x = self.rng.uniform(20, WIDTH - 20)
                x = min(max(x, 12.0), WIDTH - 12.0)
                speed = self.rng.uniform(240, 330) + 160 * progress
                self._drop_seq += 1
                did = f"d{self._drop_seq}"
                self.drops[did] = [x, -20.0, speed]
                events.append({"t": "drop", "id": did, "x": round(x, 1), "y": -20,
                               "speed": round(speed, 1)})
        if now >= self.next_wave:
            self.next_wave = now + WAVE_EVERY
            self._pencil_wave(now, events)
        if self.wave_gap and now > self.wave_gap[1]:
            self.wave_gap = None
        for did, d in list(self.drops.items()):
            d[1] += d[2] * dt
            if d[1] > HEIGHT + 80:
                del self.drops[did]
                continue
            for p in self.active():
                if now < p.safe_until:
                    continue
                if abs(d[0] - p.x) < PW / 2 + 6 and p.y - PH / 2 - 30 < d[1] < p.y + PH / 2:
                    del self.drops[did]
                    p.lives -= 1
                    p.safe_until = now + HIT_GRACE
                    p.out = p.lives <= 0
                    events.append({"t": "hit", "id": p.id, "drop": did,
                                   "lives": p.lives, "out": p.out})
                    break
        self._survive_clock += dt
        if self._survive_clock >= 1.0:
            self._survive_clock -= 1.0
            for p in self.active():
                p.score += 1
            events.append({"t": "scores", "scores": self.scores()})
        alive = self.active()
        if self.started_with > 1 and len(alive) <= 1:
            for p in alive:
                p.score += SURVIVOR_BONUS
            self._end_round()
            events.append({"t": "state", "room": self.snapshot(now)})

    def _pencil_wave(self, now: float, events: list) -> None:
        """A wall of pencils with a single gap to run to."""
        gap = self.rng.uniform(WAVE_GAP, WIDTH - WAVE_GAP)
        self.wave_gap = (gap, now + (HEIGHT + 200) / WAVE_SPEED)
        events.append({"t": "wave", "gap": round(gap, 1), "width": WAVE_GAP})
        x = 16.0
        while x < WIDTH:
            if abs(x - gap) > WAVE_GAP / 2:
                self._drop_seq += 1
                did = f"d{self._drop_seq}"
                self.drops[did] = [x, -160.0, float(WAVE_SPEED)]
                events.append({"t": "drop", "id": did, "x": round(x, 1), "y": -160,
                               "speed": WAVE_SPEED})
            x += 38.0

    # -- bots -----------------------------------------------------------------
    def _bot_goal(self, p: Player, bot: Bot, now: float) -> None:
        if self.state == "playing" and self.mode == "rain" and not p.out:
            if self.wave_gap and bot.skill > 0.6:
                bot.goal = (self.wave_gap[0] + bot.offset * 30, bot.y)
                bot.next_think = now + 0.1
                return
            safe_x = bot.dodge(self.drops.values())
            if safe_x is not None:
                bot.goal = (safe_x, bot.y)
                bot.next_think = now + 0.1
                return
        if now < bot.next_think and bot.goal is not None:
            return
        bot.next_think = now + 0.15 + (1 - bot.skill) * 0.5
        others = [q for q in self.active() if q is not p]

        def wander():
            if (bot.goal is None or abs(bot.goal[0] - bot.x) < 20
                    or self.rng.random() < 0.03):
                sx, sy = self.rng.choice(SPAWNS)
                bot.goal = (sx + self.rng.uniform(-40, 40), sy)

        def nearest(cands):
            return min(cands, key=lambda q: (q.x - p.x) ** 2 + (q.y - p.y) ** 2, default=None)

        if self.state != "playing" or p.out:
            wander()
        elif self.mode == "buttons":
            rich = [q for q in others if q.score > 0
                    and abs(q.x - p.x) < 160 and q.y >= p.y - 20]
            if rich and (bot.target in {q.id for q in rich} or self.rng.random() < 0.2):
                q = next((q for q in rich if q.id == bot.target), rich[0])
                bot.target = q.id
                bot.goal = (q.x, q.y - 60)
            elif self.coins:
                if bot.target not in self.coins:
                    bot.target = min(self.coins, key=lambda c: (
                        ((self.coins[c][0] - p.x) ** 2 + 2 * (self.coins[c][1] - p.y) ** 2)
                        * (0.3 if c in self.golden else 1.0)
                        + self.rng.uniform(0, 20000)))
                bot.goal = self.coins[bot.target]
            else:
                wander()
        elif self.mode == "crown" and self.hill is not None:
            px, py, pw, _ = PLATFORMS[self.hill]
            bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
            target = nearest([q for q in others if self.on_hill(q)])
            if target and self.on_hill(p) and self.rng.random() < 0.3 * bot.skill:
                bot.goal = (target.x, target.y - 60)
        elif self.mode == "potato" and self.bomb:
            holder = self.players.get(self.bomb)
            if holder is p:
                target = nearest(others)
                if target:
                    bot.goal = (target.x, target.y)
            elif holder and (holder.x - p.x) ** 2 + (holder.y - p.y) ** 2 < 320 ** 2:
                bot.goal = max(SPAWNS, key=lambda s: (s[0] - holder.x) ** 2
                               + (s[1] - holder.y) ** 2 + self.rng.uniform(0, 30000))
            else:
                wander()
        else:
            wander()

    def _update_bots(self, now: float, dt: float, events: list) -> None:
        playing = self.state == "playing"
        for pid, bot in list(self.bots.items()):
            p = self.players[pid]
            stunned = now - p.last_bonked < STUN_SECONDS
            self._bot_goal(p, bot, now)
            bot.navigate(now)
            run = RUN * (1.15 if self.bomb == pid else 1.0)
            if bot.physics(dt, run, stunned):
                bot.place(*self.rng.choice(SPAWNS))
            p.x, p.y = bot.x, bot.y
            if playing and self.mode == "buttons":
                for cid, (cx, cy) in list(self.coins.items()):
                    if abs(cx - p.x) < PW / 2 + 14 and abs(cy - p.y) < PH / 2 + 14:
                        if self.grab(pid, cid):
                            # A little victory pause, so people can keep up.
                            bot.goal = (bot.x, bot.y)
                            bot.next_think = now + 0.9 - 0.5 * bot.skill
                            events.append({"t": "coin", "taken": cid, "by": pid,
                                           "score": p.score, "added": self.fill_coins()})
                            break
            if bot.vy > 0 and not p.out:
                feet = p.y + PH / 2
                for q in self.active():
                    head = q.y - PH / 2
                    if q is p or abs(q.x - p.x) >= PW * 0.8 or not head - 4 < feet < head + 18:
                        continue
                    bot.vy = -JUMP_V * 0.7
                    if playing and self.stomp(pid, q.id, now):
                        events.append(self.bonk_event(pid, q.id))
                    break
            events.append({"t": "pos", "id": pid, "x": round(p.x), "y": round(p.y),
                           "vx": round(bot.vx), "vy": round(bot.vy), "f": bot.f,
                           "s": bot.pose(stunned)})

    def update(self, now: float | None = None) -> list[dict]:
        """Run one server tick: mode rules, bots and the round clock.

        Returns the messages to broadcast to everyone in the room.
        """
        now = time.monotonic() if now is None else now
        dt = 0.05 if self._last_update is None else min(0.1, max(0.0, now - self._last_update))
        self._last_update = now
        events: list[dict] = []
        if self.state == "playing":
            if self.mode == "buttons":
                if not self.frenzy and self.round_ends - now <= FRENZY_SECONDS:
                    self.frenzy = True
                    events.append({"t": "frenzy", "added": self.fill_coins()})
                elif len(self.coins) < (FRENZY_COINS if self.frenzy else MAX_COINS):
                    added = self.fill_coins()
                    if added:
                        events.append({"t": "coin", "taken": None, "by": None,
                                       "added": added})
            elif self.mode == "potato":
                self._update_potato(now, events)
            elif self.mode == "crown":
                self._update_crown(now, dt, events)
            elif self.mode == "rain":
                self._update_rain(now, dt, events)
        self._update_bots(now, dt, events)
        if self.tick(now):
            events.append({"t": "state", "room": self.snapshot(now)})
        return events

    def snapshot(self, now: float | None = None) -> dict:
        return {
            "code": self.code,
            "state": self.state,
            "mode": self.mode,
            "theme": self.theme,
            "host": self.host,
            "timeLeft": round(self.time_left(now), 1),
            "players": [p.public() for p in self.players.values()],
            "coins": self.coin_list(),
            "frenzy": self.frenzy,
            "bomb": self.bomb,
            "sizzling": self.sizzling,
            "hill": self.hill,
            "hillNext": self.hill_next,
            "king": self.king,
            "drops": [{"id": k, "x": round(d[0], 1), "y": round(d[1], 1),
                       "speed": round(d[2], 1)} for k, d in self.drops.items()],
        }
