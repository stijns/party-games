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
from typing import Callable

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
# Color Panic (think Hexagon Heat): a colour is called, stand on a platform of that colour
COLOR_COUNT = 4
COLOR_FIRST = 2.5     # first call this long after the start
COLOR_REST = 1.8      # pause between the zap and the next call
# Block Party: headbutt ? blocks from below for a random prize
BLOCK_SPOTS = [(350, 380), (610, 380), (900, 380), (210, 270), (750, 270),
               (140, 100), (820, 100), (480, 190), (480, 30), (60, 380)]
BLOCKS_ON = 3
BLOCK_RESPAWN = 1.2
LUCKY_CHANCE = 0.12   # a golden block only holds big prizes
BLOCK_PRIZES = ((1, 35), (2, 25), (3, 15), (5, 7), (-2, 18))   # (points, weight); -2 is a dud bomb
LUCKY_PRIZES = ((5, 60), (8, 40))
BUMP_COOLDOWN = 0.35
# Star Chase: grab the star and hold it; stomp whoever has it to steal it
STAR_SLOW = 0.9       # the holder runs a bit slower so people can catch up
STAR_GRACE = 1.2      # a fresh holder can't be robbed straight away
STAR_RUSH = 20.0      # the last seconds score double
# Jump Rope: a rope sweeps across one level of the stage; jump it or lose a life
ROPE_LIVES = 2
ROPE_FIRST = 2.5
# (top, bottom) of each level a rope can sweep: floor, low, middle, high and top platforms
ROPE_BANDS = ((440, 500), (330, 390), (240, 300), (160, 220), (90, 150))
# Bumper Brawl: shoves are much harder; knock people into the pit
BUMPER_POWER = 1.7    # knockback multiplier
SHOVE_RADIUS = 40     # side bump: bodies this close sideways (and level) shove each other
SHOVE_SPEED = 560
SHOVE_COOLDOWN = 0.6
KO_POINTS = 2
KO_CREDIT = 4.0       # a fall counts as your knockout if you shoved them this recently
SUDDEN_DEATH = 20.0   # the last seconds: fall and you're out
FALL_Y = HEIGHT + 60  # below this you've fallen in the pit
# Crumble: platforms crack under your feet, fall, and come back later. Each platform
# holds this many seconds of standing on it (by anyone), then it falls.
CRUMBLE_START = 2.5   # nothing cracks before this (time to look around)
CRACK_SECONDS = 1.8
FLOOR_CRACK_SECONDS = 2.8
CRACK_HEAL = 0.07     # an empty cracked platform heals this fraction of itself per second
GONE_SECONDS = 4.0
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
    "color": {"name": "Color Panic", "icon": "\U0001f3a8", "seconds": 120,
              "blurb": "A colour gets called: get onto a platform of that colour before the "
                       "countdown ends, or you're zapped out. It gets faster every call."},
    "blocks": {"name": "Block Party", "icon": "\u2753", "seconds": 75,
               "blurb": "Jump into the ? blocks from below for 1-5 points (golden ones hold "
                        "more). Some hide a dud bomb that costs you 2."},
    "star": {"name": "Star Chase", "icon": "\u2b50", "seconds": 75,
             "blurb": "Grab the star and hold on: it scores every second, double in the last "
                      "20. Stomp whoever has it to steal it."},
    "rope": {"name": "Jump Rope", "icon": "\U0001faa2", "seconds": 90,
             "blurb": "A rope sweeps across the floor, then the platforms, faster and faster. "
                      "Jump it! Two hits and you're out."},
    "bumper": {"name": "Bumper Brawl", "icon": "\U0001f94a", "seconds": 90,
               "blurb": "Every bump is a big shove. Knock rivals into the pit for 2 points. "
                        "Last 20 seconds: Sudden Death, no coming back."},
    "crumble": {"name": "Crumble", "icon": "\U0001f9f1", "seconds": 90,
                "blurb": "Platforms crack under your feet and fall. Keep hopping; fall in the "
                         "pit and you're out. Last one standing wins."},
}

# Modes where you can be knocked out (latecomers watch as ghosts).
ELIMINATION = ("potato", "rain", "color", "rope", "crumble")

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
    key: str | None = None  # all-time scoreboard identity (humans only)
    falling: bool = False   # in the pit right now (Bumper Brawl / Crumble)
    hit_by: str | None = None  # who shoved this player last, and when
    hit_at: float = -100.0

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
    # Color Panic
    panels: list[int] = field(default_factory=list)  # colour index per platform
    call_color: int | None = None
    call_ends: float = 0.0
    call_next: float = 0.0
    calls: int = 0
    # Block Party
    blocks: dict[str, tuple[float, float, bool]] = field(default_factory=dict)  # id -> x, y, lucky
    next_block: float = 0.0
    last_bump: dict[str, float] = field(default_factory=dict)
    # Star Chase
    star: tuple[float, float] | None = None   # where the loose star sits
    star_holder: str | None = None
    star_grace: float = 0.0
    star_rush: bool = False
    _star_clock: float = 0.0
    # Jump Rope
    rope: dict | None = None      # {band, x, dir, speed, starts}
    rope_next: float = 0.0
    ropes: int = 0
    # Bumper Brawl
    sudden: bool = False
    last_shove: dict[tuple[str, str], float] = field(default_factory=dict)
    # Crumble
    cracks: dict[int, float] = field(default_factory=dict)  # platform -> standing time left
    crack_level: dict[int, int] = field(default_factory=dict)  # platform -> 1..4 (for drawing)
    gone: dict[int, float] = field(default_factory=dict)    # platform -> comes back at
    # called with (mode, results) when a round ends; results are humans with a scoreboard key
    on_round_end: Callable[[str, list[dict]], None] | None = None
    _block_seq: int = 0
    round_started: float = 0.0
    started_with: int = 0
    _coin_seq: int = 0
    _drop_seq: int = 0
    _last_update: float | None = None
    _survive_clock: float = 0.0

    # -- membership -------------------------------------------------------
    def add_player(self, name: str, bot: bool = False, key: str | None = None) -> Player:
        if len(self.players) >= MAX_PLAYERS:
            raise ValueError("room is full")
        used = {p.color for p in self.players.values()}
        color = next((c for c in COLORS if c not in used), COLORS[0])
        pid = "".join(self.rng.choice(string.ascii_lowercase + string.digits)
                      for _ in range(8))
        idx = len(self.players) % len(SPAWNS)
        x, y = SPAWNS[idx]
        player = Player(id=pid, name=clean_name(name), color=color, x=x, y=y, bot=bot,
                        key=None if bot else key)
        # Joining mid-way through an elimination game: watch as a ghost.
        player.out = self.state == "playing" and self.mode in ELIMINATION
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
        self._reset_extras()
        spawns = SPAWNS[:]
        self.rng.shuffle(spawns)
        for i, p in enumerate(self.players.values()):
            p.score, p.out, p.lives = 0, False, ROPE_LIVES if self.mode == "rope" else LIVES
            p.falling, p.hit_by = False, None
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
        elif self.mode == "color":
            self.panels = [self.rng.randrange(COLOR_COUNT) for _ in PLATFORMS]
            self.call_next = now + COLOR_FIRST
        elif self.mode == "blocks":
            while len(self.blocks) < BLOCKS_ON:
                self._new_block()
        elif self.mode == "star":
            self._drop_star()
        elif self.mode == "rope":
            self.rope_next = now + ROPE_FIRST

    def _reset_extras(self) -> None:
        self.panels, self.call_color, self.calls = [], None, 0
        self.blocks.clear()
        self.last_bump.clear()
        self.star, self.star_holder, self.star_rush = None, None, False
        self._star_clock = 0.0
        self.rope, self.ropes, self.sudden = None, 0, False
        self.last_shove.clear()
        self.cracks.clear()
        self.crack_level.clear()
        self.gone.clear()

    def _end_round(self) -> None:
        self.state = "results"
        self.coins.clear()
        self.golden.clear()
        self.drops.clear()
        self.bomb, self.hill, self.hill_next = None, None, None
        self.king, self.wave_gap = None, None
        self._reset_extras()
        self._award_party_points()

    def _award_party_points(self) -> None:
        """1st/2nd/3rd place in the round earn party points (ties share a place).

        Then hands the humans' results to `on_round_end` (the all-time
        scoreboard), unless they played alone.
        """
        ranked = sorted((p for p in self.players.values() if p.score > 0),
                        key=lambda p: -p.score)
        place = 0
        places: dict[str, tuple[int, int]] = {}
        for i, p in enumerate(ranked):
            if i and p.score < ranked[i - 1].score:
                place = i
            gain = PARTY_POINTS[place] if place < len(PARTY_POINTS) else 0
            p.party += gain
            places[p.id] = (place, gain)
        if self.on_round_end is None or self.started_with < 2:
            return
        results = [{"key": p.key, "name": p.name, "score": p.score,
                    "place": places.get(p.id, (None, 0))[0],
                    "party": places.get(p.id, (None, 0))[1]}
                   for p in self.humans() if p.key]
        if results:
            try:
                self.on_round_end(self.mode, results)
            except Exception:  # never let bookkeeping break the game
                import logging
                logging.getLogger("papercut").exception("recording the round failed")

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
        if self.mode == "star" and self.star_holder == b.id and now >= self.star_grace:
            self.star_holder, self.star_grace = a.id, now + STAR_GRACE
        if b.score > 0 and self.mode in ("buttons", "crown", "blocks"):
            b.score -= 1
            a.score += 1
            b.stolen = True
        # Shove the victim away from the stomper (humans do this on their own client).
        b.knock = (1 if b.x > a.x else -1) if abs(b.x - a.x) > 1 else self.rng.choice((-1, 1))
        b.hit_by, b.hit_at = a.id, now
        power = self.knock_power()
        body = self.bots.get(b.id)
        if body is not None:
            body.knock(b.knock * KNOCKBACK * power, -KNOCK_UP)
        return True

    def knock_power(self) -> float:
        return BUMPER_POWER if self.mode == "bumper" else 1.0

    def bonk_event(self, pid: str, target: str) -> dict:
        """The message to broadcast after a successful stomp."""
        b = self.players[target]
        msg = {"t": "bonk", "by": pid, "target": target, "dir": b.knock,
               "stole": b.stolen, "scores": self.scores()}
        if self.knock_power() != 1.0:
            msg["power"] = self.knock_power()
        if self.mode == "star":
            msg["star"] = self.star_holder
        return msg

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

    # Color Panic ------------------------------------------------------------
    def standing_on(self, p: Player) -> int | None:
        """The platform under the player's feet (or the one they're about to land on)."""
        feet = p.y + PH / 2
        under = [(py, i) for i, (px, py, pw, _) in enumerate(PLATFORMS)
                 if px - 8 <= p.x <= px + pw + 8 and py >= feet - 8]
        return min(under)[1] if under else None

    def call_seconds(self) -> float:
        return max(2.6, 5.0 - 0.25 * self.calls)

    def _new_call(self, now: float, events: list) -> None:
        color = self.rng.randrange(COLOR_COUNT)
        safe = 3 if self.calls < 3 else 2 if self.calls < 7 else 1
        chosen = set(self.rng.sample(range(len(PLATFORMS)), safe))
        others = [c for c in range(COLOR_COUNT) if c != color]
        self.panels = [color if i in chosen else self.rng.choice(others)
                       for i in range(len(PLATFORMS))]
        self.call_color = color
        self.call_ends = now + self.call_seconds()
        self.calls += 1
        events.append({"t": "call", "color": color, "panels": self.panels,
                       "in": round(self.call_ends - now, 2)})

    def _update_color(self, now: float, events: list) -> None:
        if self.call_color is None:
            if now >= self.call_next:
                self._new_call(now, events)
            return
        if now < self.call_ends:
            return
        color, self.call_color = self.call_color, None
        self.call_next = now + COLOR_REST
        alive = self.active()
        safe = [p for p in alive if (i := self.standing_on(p)) is not None
                and self.panels[i] == color]
        # Everybody missed? Then nobody is out (it'd end the game on a shrug).
        zapped = [p for p in alive if p not in safe] if safe else []
        for p in zapped:
            p.out = True
        for p in safe:
            p.score += 1
        events.append({"t": "zap", "color": color, "out": [p.id for p in zapped],
                       "safe": [p.id for p in safe], "scores": self.scores()})
        left = self.active()
        if self.started_with > 1 and len(left) <= 1:
            for p in left:
                p.score += SURVIVOR_BONUS
            self._end_round()
            events.append({"t": "state", "room": self.snapshot(now)})

    # Block Party --------------------------------------------------------------
    def _new_block(self) -> dict | None:
        taken = {(x, y) for x, y, _ in self.blocks.values()}
        free = [s for s in BLOCK_SPOTS if s not in taken]
        if not free:
            return None
        x, y = self.rng.choice(free)
        self._block_seq += 1
        bid = f"b{self._block_seq}"
        lucky = self.rng.random() < LUCKY_CHANCE
        self.blocks[bid] = (x, y, lucky)
        return {"id": bid, "x": x, "y": y, "lucky": lucky}

    def block_list(self) -> list[dict]:
        return [{"id": k, "x": x, "y": y, "lucky": lucky}
                for k, (x, y, lucky) in self.blocks.items()]

    def bump(self, pid: str, bid: str, now: float | None = None) -> dict | None:
        """Player `pid` headbutted block `bid`. Returns the event to broadcast."""
        now = time.monotonic() if now is None else now
        p = self.players.get(pid)
        if (self.state != "playing" or self.mode != "blocks" or p is None or p.out
                or bid not in self.blocks or now - self.last_bump.get(pid, -100.0) < BUMP_COOLDOWN):
            return None
        x, y, lucky = self.blocks[bid]
        # head just under the block (positions can be ~100 ms old, so be generous)
        if abs(p.x - x) > 50 or not -20 <= p.y - y <= 120:
            return None
        self.last_bump[pid] = now
        del self.blocks[bid]
        prizes = LUCKY_PRIZES if lucky else BLOCK_PRIZES
        gain = self.rng.choices([g for g, _ in prizes], [w for _, w in prizes])[0]
        before = p.score
        p.score = max(0, p.score + gain)
        if gain < 0:
            p.last_bonked = now  # the dud stuns you, like a stomp
        if len(self.blocks) < BLOCKS_ON:
            self.next_block = max(self.next_block, now + BLOCK_RESPAWN)
        return {"t": "block", "id": bid, "by": pid, "gain": gain, "lost": before - p.score,
                "lucky": lucky, "x": x, "y": y, "score": p.score}

    def _update_blocks(self, now: float, events: list) -> None:
        if len(self.blocks) < BLOCKS_ON and now >= self.next_block:
            added = self._new_block()
            self.next_block = now + 0.4
            if added:
                events.append({"t": "blocks", "added": [added]})

    # Star Chase -----------------------------------------------------------------
    def _drop_star(self) -> None:
        spots = [s for s in COIN_SPOTS if all(
            (p.x - s[0]) ** 2 + (p.y - s[1]) ** 2 >= 150 ** 2 for p in self.active())]
        self.star = self.rng.choice(spots or COIN_SPOTS)
        self.star_holder = None

    def _update_star(self, now: float, dt: float, events: list) -> None:
        if not self.star_rush and self.round_ends - now <= STAR_RUSH:
            self.star_rush = True
            events.append({"t": "rush"})
        holder = self.players.get(self.star_holder or "")
        if self.star_holder and (holder is None or holder.out or holder.y > HEIGHT + 60):
            self._drop_star()  # fell in the pit (or left): the star flies back out
            events.append({"t": "star", "holder": None, "x": self.star[0], "y": self.star[1],
                           "dropped": holder.id if holder else None})
            return
        if holder is None and self.star:
            sx, sy = self.star
            near = [((p.x - sx) ** 2 + (p.y - sy) ** 2, p.id) for p in self.active()]
            near = [n for n in near if n[0] <= PICKUP_RADIUS ** 2]
            if near:
                self.star_holder, self.star = min(near)[1], None
                self.star_grace = now + STAR_GRACE
                events.append({"t": "star", "holder": self.star_holder})
            return
        if holder is not None:
            self._star_clock += dt * (2.0 if self.star_rush else 1.0)
            if self._star_clock >= 1.0:
                self._star_clock -= 1.0
                holder.score += 1
                events.append({"t": "scores", "scores": self.scores()})

    # Shared by the elimination games -------------------------------------------
    def _last_standing(self, now: float, events: list) -> bool:
        """End the round (with a bonus for the survivor) once one player is left."""
        left = self.active()
        if self.started_with > 1 and len(left) <= 1:
            for p in left:
                p.score += SURVIVOR_BONUS
            self._end_round()
            events.append({"t": "state", "room": self.snapshot(now)})
            return True
        return False

    def _survive_points(self, dt: float, events: list) -> None:
        self._survive_clock += dt
        if self._survive_clock >= 1.0:
            self._survive_clock -= 1.0
            for p in self.active():
                p.score += 1
            events.append({"t": "scores", "scores": self.scores()})

    # Jump Rope ----------------------------------------------------------------
    def _new_rope(self, now: float, events: list) -> None:
        self.ropes += 1
        n = self.ropes
        # floor first, then higher levels join in, so nowhere stays safe for long
        band = self.rng.randrange(min(len(ROPE_BANDS), 1 + max(0, n - 1) // 2))
        d = self.rng.choice((-1, 1))
        speed = float(min(900, 360 + 40 * n))
        lead = speed * 0.9 + 40  # starts off-screen so the warning shows for ~0.9 s
        x = -lead if d > 0 else WIDTH + lead
        self.rope = {"band": band, "x": x, "dir": d, "speed": speed}
        top, bottom = ROPE_BANDS[band]
        events.append({"t": "rope", "band": band, "top": top, "bottom": bottom,
                       "x": round(x, 1), "dir": d, "speed": speed})

    def rope_hits(self, p: Player, prev_x: float, x: float) -> bool:
        top, bottom = ROPE_BANDS[self.rope["band"]]
        if not (p.y + PH / 2 > top + 4 and p.y - PH / 2 < bottom):
            return False
        lo, hi = min(prev_x, x), max(prev_x, x)
        return lo - PW / 2 + 6 <= p.x <= hi + PW / 2 - 6

    def _update_rope(self, now: float, dt: float, events: list) -> None:
        if self.rope is None:
            if now >= self.rope_next:
                self._new_rope(now, events)
            return
        r = self.rope
        prev = r["x"]
        r["x"] += r["dir"] * r["speed"] * dt
        if -20 <= r["x"] <= WIDTH + 20 or -20 <= prev <= WIDTH + 20:
            for p in self.active():
                if now < p.safe_until or not self.rope_hits(p, prev, r["x"]):
                    continue
                p.lives -= 1
                p.safe_until = now + HIT_GRACE
                p.out = p.lives <= 0
                p.hit_by, p.hit_at = None, now
                events.append({"t": "snag", "id": p.id, "lives": p.lives, "out": p.out,
                               "dir": r["dir"]})
                body = self.bots.get(p.id)
                if body is not None:
                    body.knock(r["dir"] * 300, -300)
        if (r["dir"] > 0 and r["x"] > WIDTH + 40) or (r["dir"] < 0 and r["x"] < -40):
            self.rope = None
            self.rope_next = now + max(0.4, 1.5 - 0.06 * self.ropes)
            for p in self.active():
                p.score += 1
            events.append({"t": "rope_done", "scores": self.scores()})
            self._last_standing(now, events)

    # Bumper Brawl / Crumble: falling in the pit ------------------------------------
    def _check_falls(self, now: float, events: list) -> None:
        for p in list(self.players.values()):
            if self.state != "playing":
                return
            if p.bot:
                continue  # bots are checked in _update_bots, where they respawn
            if p.falling and p.y < HEIGHT - 20:
                p.falling = False
            elif not p.falling and not p.out and p.y > FALL_Y:
                self._fell(p, now, events)

    def _fell(self, p: Player, now: float, events: list) -> None:
        p.falling = True
        by = None
        if self.mode == "bumper":
            q = self.players.get(p.hit_by or "")
            if q is not None and q is not p and now - p.hit_at <= KO_CREDIT:
                by = q.id
                q.score += KO_POINTS
            else:
                p.score = max(0, p.score - 1)  # jumped in by yourself
            p.out = self.sudden
        else:  # crumble
            p.out = True
        p.hit_by = None
        events.append({"t": "ko", "id": p.id, "by": by, "out": p.out,
                       "scores": self.scores()})
        if p.out:
            self._last_standing(now, events)

    def _update_bumper(self, now: float, events: list) -> None:
        if not self.sudden and self.round_ends - now <= SUDDEN_DEATH:
            self.sudden = True
            events.append({"t": "sudden"})
        alive = [p for p in self.active() if not p.falling]
        for i, a in enumerate(alive):
            for b in alive[i + 1:]:
                if abs(a.x - b.x) >= SHOVE_RADIUS or abs(a.y - b.y) >= PH * 0.6:
                    continue
                pair = (min(a.id, b.id), max(a.id, b.id))
                if now - self.last_shove.get(pair, -100.0) < SHOVE_COOLDOWN:
                    continue
                self.last_shove[pair] = now
                d = (1 if b.x > a.x else -1) if abs(b.x - a.x) > 1 else self.rng.choice((-1, 1))
                a.hit_by, a.hit_at, b.hit_by, b.hit_at = b.id, now, a.id, now
                for q, qd in ((a, -d), (b, d)):
                    body = self.bots.get(q.id)
                    if body is not None:
                        body.knock(qd * SHOVE_SPEED, -260)
                events.append({"t": "shove", "a": a.id, "b": b.id, "dir": d,
                               "x": round((a.x + b.x) / 2), "y": round((a.y + b.y) / 2)})
        self._check_falls(now, events)

    # Crumble --------------------------------------------------------------------
    def platform_under(self, p: Player) -> int | None:
        """The platform the player is standing on right now (not mid-air)."""
        feet = p.y + PH / 2
        for i, (px, py, pw, _) in enumerate(PLATFORMS):
            if i not in self.gone and px - 6 <= p.x <= px + pw + 6 and abs(feet - py) <= 6:
                return i
        return None

    def _update_crumble(self, now: float, dt: float, events: list) -> None:
        busy = set()
        if now - self.round_started >= CRUMBLE_START:
            busy = {i for p in self.active() if (i := self.platform_under(p)) is not None}
        for i in busy | set(self.cracks):
            full = FLOOR_CRACK_SECONDS if PLATFORMS[i][3] > 30 else CRACK_SECONDS
            left = self.cracks.get(i, full) + (-dt if i in busy else CRACK_HEAL * full * dt)
            if left >= full:  # healed up completely
                self.cracks.pop(i, None)
                self.crack_level.pop(i, None)
                events.append({"t": "crack", "index": i, "level": 0})
                continue
            if left <= 0:
                self.cracks.pop(i, None)
                self.crack_level.pop(i, None)
                self.gone[i] = now + GONE_SECONDS
                events.append({"t": "crumble", "index": i})
                continue
            self.cracks[i] = left
            level = min(4, 1 + int((1 - left / full) * 4))
            if level != self.crack_level.get(i):
                self.crack_level[i] = level
                events.append({"t": "crack", "index": i, "level": level})
                for q in self.players.values():   # bots standing there start moving now
                    if q.id in self.bots and self.bots[q.id].stand == i:
                        self.bots[q.id].next_think = 0.0
        for i, t in list(self.gone.items()):
            if now >= t:
                del self.gone[i]
                events.append({"t": "restore", "index": i})
        self._check_falls(now, events)
        if self.state == "playing":
            self._survive_points(dt, events)
            self._last_standing(now, events)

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
        elif self.mode == "color":
            if self.call_color is not None and now >= self.call_ends - self.call_seconds() \
                    + 0.25 + (1 - bot.skill) * 0.9:
                spots = [i for i, c in enumerate(self.panels) if c == self.call_color]
                if bot.target not in [str(i) for i in spots]:
                    best = min(spots, key=lambda i: abs(PLATFORMS[i][0] + PLATFORMS[i][2] / 2 - p.x)
                               + 1.5 * abs(PLATFORMS[i][1] - p.y) + self.rng.uniform(0, 60))
                    bot.target = str(best)
                px, py, pw, _ = PLATFORMS[int(bot.target)]
                bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
            elif self.call_color is None:
                bot.target = None
                wander()
        elif self.mode == "blocks" and self.blocks:
            if bot.target not in self.blocks:
                bot.target = min(self.blocks, key=lambda b: (
                    ((self.blocks[b][0] - p.x) ** 2 + 2 * (self.blocks[b][1] - p.y) ** 2)
                    * (0.4 if self.blocks[b][2] else 1.0) + self.rng.uniform(0, 30000)))
            bx, by, _ = self.blocks[bot.target]
            bot.goal = (bx, by)
        elif self.mode == "star":
            holder = self.players.get(self.star_holder or "")
            if holder is p:
                chaser = nearest(others)
                if chaser and (chaser.x - p.x) ** 2 + (chaser.y - p.y) ** 2 < 300 ** 2:
                    bot.goal = max(SPAWNS, key=lambda s: (s[0] - chaser.x) ** 2
                                   + (s[1] - chaser.y) ** 2 + self.rng.uniform(0, 30000))
                else:
                    wander()
            elif holder is not None:
                bot.goal = (holder.x, holder.y - 60)
            elif self.star:
                bot.goal = self.star
            else:
                wander()
        elif self.mode == "crumble":
            def risky(i):
                return i in self.gone or self.crack_level.get(i, 0) >= 2
            if bot.target is None or risky(int(bot.target)):
                ok = [i for i in range(len(PLATFORMS)) if not risky(i) and i != bot.stand] or \
                     [i for i in range(len(PLATFORMS)) if i not in self.gone and i != bot.stand]
                taken = {b.target for b in self.bots.values() if b is not bot}
                if ok:  # nearest healthy platform, preferably one no other bot is heading for
                    bot.target = str(min(ok, key=lambda i: abs(PLATFORMS[i][0] + PLATFORMS[i][2] / 2 - p.x)
                                         + abs(PLATFORMS[i][1] - p.y) + 60 * self.crack_level.get(i, 0)
                                         + (250 if str(i) in taken else 0) + self.rng.uniform(0, 150)))
            if bot.target is not None:
                px, py, pw, _ = PLATFORMS[int(bot.target)]
                bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
        elif self.mode == "bumper":
            # go after whoever is nearest the pit, and bump them in
            target = min(others, key=lambda q: abs(q.x - WIDTH / 2) + abs(q.x - p.x) * 0.5
                         + self.rng.uniform(0, 80), default=None)
            if target and self.rng.random() < 0.5 + 0.4 * bot.skill:
                side = 1 if target.x > WIDTH / 2 else -1
                bot.goal = (target.x + side * 30, target.y)
            else:
                wander()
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
            bot.blocked = set(self.gone)
            bot.navigate(now)
            if playing and self.mode == "rope" and self.rope and not p.out and bot.ground:
                r = self.rope
                if self.rope_hits(p, r["x"], r["x"]):
                    pass  # already on top of us
                elif (p.x - r["x"]) * r["dir"] > 0:
                    top, bottom = ROPE_BANDS[r["band"]]
                    level = p.y + PH / 2 > top + 4 and p.y - PH / 2 < bottom
                    eta = (p.x - r["x"]) * r["dir"] / r["speed"]
                    if level and eta < 0.22 + (1 - bot.skill) * bot.offset * 0.35:
                        bot.want_jump = True
            run = RUN * (1.15 if self.bomb == pid else STAR_SLOW if self.star_holder == pid else 1.0)
            if bot.physics(dt, run, stunned, self.gone):
                if (self.state == "playing" and self.mode in ("bumper", "crumble")
                        and not p.out and not p.falling):
                    self._fell(p, now, events)
                p.falling = False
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
            if playing and self.mode == "blocks" and bot.vy < 0 and not p.out:
                head = p.y - PH / 2
                for bid, (bx, by, _) in list(self.blocks.items()):
                    if abs(bx - p.x) < 17 + PW / 2 - 6 and by - 17 <= head <= by + 17:
                        bot.vy = 60.0
                        hit = self.bump(pid, bid, now)
                        if hit:
                            events.append(hit)
                            bot.next_think = now + 0.5 - 0.3 * bot.skill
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
            elif self.mode == "color":
                self._update_color(now, events)
            elif self.mode == "blocks":
                self._update_blocks(now, events)
            elif self.mode == "star":
                self._update_star(now, dt, events)
            elif self.mode == "rope":
                self._update_rope(now, dt, events)
            elif self.mode == "bumper":
                self._update_bumper(now, events)
            elif self.mode == "crumble":
                self._update_crumble(now, dt, events)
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
            "panels": self.panels,
            "callColor": self.call_color,
            "callLeft": round(max(0.0, self.call_ends - (time.monotonic() if now is None else now)), 2)
                        if self.call_color is not None else None,
            "blocks": self.block_list(),
            "star": list(self.star) if self.star else None,
            "starHolder": self.star_holder,
            "starRush": self.star_rush,
            "rope": ({"band": self.rope["band"], "top": ROPE_BANDS[self.rope["band"]][0],
                      "bottom": ROPE_BANDS[self.rope["band"]][1], "x": round(self.rope["x"], 1),
                      "dir": self.rope["dir"], "speed": self.rope["speed"]} if self.rope else None),
            "sudden": self.sudden,
            "cracks": {str(i): level for i, level in self.crack_level.items()},
            "gone": sorted(self.gone),
        }
