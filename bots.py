"""Server-side bots for Papercut Party.

Bots are simulated on the server with the same platformer physics the browser
uses (see `step()` in public/main.js), and their positions are relayed to
clients exactly like a human player's. This module only knows about physics
and getting around the level; *what* a bot wants to do in each game mode is
decided by `Room` in game.py, which hands the bot a goal point.
"""

from __future__ import annotations

import heapq
import math
import random

# Keep in sync with public/main.js.
GRAVITY, JUMP_V, RUN, ACCEL, FRICTION = 2100, 820, 300, 2600, 2200
PW, PH = 38, 50
SUBSTEP = 1 / 120  # small steps so jumps reach the same height as in a browser
JUMP_REACH = 150   # how far up (platform top to platform top) a bot will jump

BOT_NAMES = ["Glue Stick", "Sir Staple", "Clippy", "Crayonne", "Origami",
             "Tape Worm", "Scissor Sue", "Doodlebot", "Pom-Pom", "Glitter"]


def _sign(v: float) -> int:
    return (v > 0) - (v < 0)


DEFAULT_PHYSICS = {"g": 1.0, "jump": 1.0, "run": 1.0, "accel": 1.0, "fric": 1.0}


def jump_reach(phys: dict | None = None) -> float:
    """How far up a bot will jump in an arena with these physics multipliers."""
    phys = phys or DEFAULT_PHYSICS
    v, g = JUMP_V * phys.get("jump", 1.0), GRAVITY * phys.get("g", 1.0)
    return min(JUMP_REACH * (v * v / (2 * g)) / (JUMP_V ** 2 / (2 * GRAVITY)), 260)


def build_graph(platforms, phys: dict | None = None) -> dict[int, list[tuple[int, float]]]:
    """Which platform can a bot get to from which, and roughly how far it is."""
    phys = phys or DEFAULT_PHYSICS
    reach = jump_reach(phys)
    # longer air time (floaty jumps) and faster running both widen the gaps you can clear
    far = phys.get("run", 1.0) * (phys.get("jump", 1.0) / phys.get("g", 1.0))
    graph: dict[int, list[tuple[int, float]]] = {i: [] for i in range(len(platforms))}
    for i, (ax, ay, aw, _) in enumerate(platforms):
        for j, (bx, by, bw, _) in enumerate(platforms):
            if i == j:
                continue
            rise = ay - by  # > 0: b is higher up
            gap = max(bx - (ax + aw), ax - (bx + bw), 0)
            if rise > 0:
                ok = rise <= reach and gap <= (170 * far if rise <= reach * 0.67 else 40)
            elif rise == 0:
                ok = gap <= 170 * far
            else:
                ok = gap <= 220 * far
            if ok:
                cost = math.hypot(ax + aw / 2 - bx - bw / 2, ay - by) + 40
                graph[i].append((j, cost))
    return graph


def shortest_path(graph, start: int, goal: int, blocked=()) -> list[int]:
    dist = {start: 0.0}
    prev: dict[int, int] = {}
    todo = [(0.0, start)]
    while todo:
        d, node = heapq.heappop(todo)
        if node == goal:
            path = [node]
            while node in prev:
                node = prev[node]
                path.append(node)
            return path[::-1]
        if d > dist.get(node, math.inf):
            continue
        for nxt, cost in graph[node]:
            if nxt in blocked:
                continue
            nd = d + cost
            if nd < dist.get(nxt, math.inf):
                dist[nxt], prev[nxt] = nd, node
                heapq.heappush(todo, (nd, nxt))
    return []


def platform_below(platforms, gx: float, gy: float) -> int:
    """The platform you'd stand on to reach the point (gx, gy)."""
    under = [(py, i) for i, (px, py, pw, _) in enumerate(platforms)
             if py >= gy - 10 and px <= gx <= px + pw]
    if under:
        return min(under)[1]
    below = [(max(px - gx, gx - px - pw), py, i)
             for i, (px, py, pw, _) in enumerate(platforms) if py >= gy - 10]
    if below:
        return min(below)[2]
    return max((py, i) for i, (_, py, _, _) in enumerate(platforms))[1]


class Bot:
    """Physics body plus a tiny path-follower for one bot."""

    def __init__(self, level: dict, rng: random.Random):
        self.set_level(level)
        self.rng = rng
        self.skill = rng.uniform(0.55, 0.95)
        self.offset = rng.uniform(-0.8, 0.8)  # where on a platform it likes to stand
        self.x = self.y = self.vx = self.vy = 0.0
        self.f = 1
        self.ground = False
        self.stand: int | None = None
        self.jump_buf = self.coyote = 0.0
        self.dir = 0
        self.want_jump = False
        self.blunder = False  # Micro Mayhem: this bot misread the instruction
        self.air_x: float | None = None
        self.goal: tuple[float, float] | None = None
        self.target: str | None = None  # coin/player the bot is going for
        self.next_think = 0.0
        self.stuck_since = 0.0
        self.stuck_on: tuple | None = None
        self.panic_until = 0.0
        self.blocked: set[int] = set()  # platforms that are gone right now (Crumble)

    def set_level(self, level: dict) -> None:
        """Move to another arena (each game has its own layout and physics)."""
        self.platforms = [tuple(p) for p in level["platforms"]]
        self.width, self.height = level["width"], level["height"]
        self.phys = {**DEFAULT_PHYSICS, **level.get("physics", {})}
        self.pads = [tuple(p) for p in level.get("pads", [])]
        self.belts = {int(i): v for i, v in level.get("belts", [])}
        self.wrap = bool(level.get("wrap"))
        self.graph = build_graph(self.platforms, self.phys)
        self.reach = jump_reach(self.phys)
        self.stand = None

    def place(self, x: float, y: float) -> None:
        self.x, self.y, self.vx, self.vy = float(x), float(y), 0.0, 0.0
        self.ground, self.stand, self.air_x = False, None, None

    def knock(self, vx: float, vy: float) -> None:
        """Get shoved (someone landed on our head)."""
        self.vx, self.vy = vx, vy
        self.ground, self.stand, self.air_x = False, None, None

    # -- deciding where to steer -------------------------------------------
    def navigate(self, now: float) -> None:
        self.want_jump = False
        if now < self.panic_until:
            return  # keep the random hop we chose while stuck
        if not self.ground:
            if self.air_x is not None and abs(self.air_x - self.x) > 6:
                self.dir = _sign(self.air_x - self.x)
            else:
                self.dir = 0
            return
        if self.goal is None:
            self.dir = 0
            return
        gx, gy = self.goal
        cur = self.stand
        tgt = platform_below(self.platforms, gx, gy)
        if (cur, tgt) != self.stuck_on:
            self.stuck_on, self.stuck_since = (cur, tgt), now
        elif cur != tgt and now - self.stuck_since > 4:
            # Not getting anywhere: hop in a random direction and re-plan.
            self.dir = self.rng.choice((-1, 1))
            self.want_jump = True
            self.air_x = self.x + self.dir * 200
            self.panic_until = now + 0.5
            self.stuck_since = now
            return

        if cur is None or cur == tgt:
            self._on_goal_platform(gx, gy, cur)
            return
        path = shortest_path(self.graph, cur, tgt, self.blocked)
        if len(path) < 2:
            self._on_goal_platform(gx, gy, cur)
            return
        px, py, pw, _ = self.platforms[cur]
        nx, ny, nw, _ = self.platforms[path[1]]
        if ny < py - 1:
            lo, hi = max(px, nx), min(px + pw, nx + nw)
            if hi - lo >= 10:  # the next platform is overhead: jump up through it
                takeoff = (lo + hi) / 2 if hi - lo <= 30 else min(max(self.x, lo + 15), hi - 15)
                self._go_to(takeoff, 8)
                if abs(takeoff - self.x) <= 12:
                    self.want_jump = True
                    self.air_x = min(max(takeoff, nx + 25), nx + nw - 25)
                return
            self._gap_jump(px, pw, nx, nw)
        elif abs(ny - py) <= 1:
            self._gap_jump(px, pw, nx, nw)
        else:  # drop down: walk off the edge on the side where the next one sticks out
            left_ok, right_ok = nx < px - 5, nx + nw > px + pw + 5
            if left_ok and right_ok:
                go_left = self.x - px < px + pw - self.x
            elif left_ok or right_ok:
                go_left = left_ok
            else:
                go_left = self.x - px < px + pw - self.x
            if go_left:
                exit_x = px - 25
                seg = (nx, min(nx + nw, px))
            else:
                exit_x = px + pw + 25
                seg = (max(nx, px + pw), nx + nw)
            self.dir = _sign(exit_x - self.x)
            self.air_x = min(max((seg[0] + seg[1]) / 2, nx + 20), nx + nw - 20)

    def _go_to(self, x: float, deadzone: float) -> None:
        dx = x - self.x
        self.dir = _sign(dx) if abs(dx) > deadzone else 0

    def _gap_jump(self, px, pw, nx, nw) -> None:
        side = 1 if nx + nw / 2 > px + pw / 2 else -1
        edge = px + pw if side > 0 else px
        self.dir = side
        self.air_x = nx + 40 if side > 0 else nx + nw - 40
        if side * (edge - self.x) < 28 and side * self.vx > RUN * self.phys["run"] * 0.8:
            self.want_jump = True

    def _on_goal_platform(self, gx, gy, cur) -> None:
        self.air_x = gx
        self._go_to(gx, 6)
        if cur is not None:
            px, _, pw, _ = self.platforms[cur]
            off_edge = gx < px or gx > px + pw
            edge = px if gx < px else px + pw
            if off_edge and abs(edge - self.x) < 40:
                self.want_jump = True  # e.g. a button hovering over the pit
        if gy < self.y - 45 and abs(gx - self.x) < 30 * self.phys["run"]:
            self.want_jump = True

    def dodge(self, drops) -> float | None:
        """Pencil Rain: an x on this platform that's clear of falling pencils.

        `drops` is an iterable of (x, tip_y, speed). Returns None if nothing
        is about to land on the bot.
        """
        if not self.ground or self.stand is None:
            return None
        head = self.y - 55
        threats = []
        for dx, dy, speed in drops:
            if dy < 40 + (1 - self.skill) * 200:
                continue  # hasn't noticed this one yet
            t = (head - dy) / max(speed, 1)
            if -0.05 < t < 1.3:
                threats.append((dx, t))
        if not any(abs(tx - self.x) < 40 for tx, _ in threats):
            return None
        px, _, pw, _ = self.platforms[self.stand]
        best, best_score = None, math.inf
        for k in range(-6, 7):
            cx = min(max(self.x + k * 30, px + 12), px + pw - 12)
            score = sum(1.5 - t for tx, t in threats if abs(cx - tx) < 38)
            score += abs(cx - self.x) * 0.002
            if score < best_score:
                best, best_score = cx, score
        return best

    # -- physics (mirrors step() in main.js) ---------------------------------
    def physics(self, dt: float, run: float = RUN, stunned: bool = False, gone=()) -> bool:
        """Advance the body. Returns True if it fell out of the level.

        `run` is the top speed before the arena's own multiplier.
        """
        ph = self.phys
        grav, jump_v = GRAVITY * ph["g"], JUMP_V * ph["jump"]
        accel, fric, run = ACCEL * ph["accel"], FRICTION * ph["fric"], run * ph["run"]
        if self.want_jump and self.ground:
            self.jump_buf = 0.12
        n = max(1, math.ceil(dt / SUBSTEP - 1e-9))
        h = dt / n
        for _ in range(n):
            d = 0 if stunned else self.dir
            if d:
                self.vx += d * accel * h
                self.f = d
            else:
                self.vx -= _sign(self.vx) * min(abs(self.vx), fric * h)
            if not stunned:  # a stunned body keeps its knockback until friction eats it
                self.vx = max(-run, min(run, self.vx))
            self.jump_buf = max(0.0, self.jump_buf - h)
            self.coyote = 0.1 if self.ground else max(0.0, self.coyote - h)
            if self.jump_buf > 0 and self.coyote > 0 and not stunned:
                self.vy = -jump_v
                self.jump_buf = self.coyote = 0.0
                self.ground, self.stand = False, None
            self.vy = min(self.vy + grav * h, 1400)
            belt = self.belts.get(self.stand, 0.0) if self.ground else 0.0
            x = self.x + (self.vx + belt) * h
            if self.wrap:
                x %= self.width
            else:
                x = max(PW / 2, min(self.width - PW / 2, x))
            self.x = x
            prev_bottom = self.y + PH / 2
            self.y += self.vy * h
            self.ground, self.stand = False, None
            if self.vy >= 0:
                bottom = self.y + PH / 2
                for px, py, pw, power in self.pads:  # springs: land on one and get launched
                    if self.x + PW / 2 > px and self.x - PW / 2 < px + pw and prev_bottom <= py + 1 and bottom >= py:
                        self.y, self.vy = py - PH / 2, -power
                        self.air_x = self.air_x if self.air_x is not None else self.x
                        break
                else:
                    for i, (px, py, pw, _) in enumerate(self.platforms):
                        if i in gone:
                            continue
                        if (self.x + PW / 2 > px and self.x - PW / 2 < px + pw
                                and prev_bottom <= py + 1 and bottom >= py):
                            self.y = py - PH / 2
                            self.vy = 0.0
                            self.ground, self.stand = True, i
        return self.y > self.height + 120

    def pose(self, stunned: bool) -> str:
        if stunned:
            return "stun"
        if not self.ground:
            return "air"
        return "run" if abs(self.vx) > 20 else "idle"
