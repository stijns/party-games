"""Boom Maze: a top-down bomb maze (think Bomberman), one of the non-platformer games.

The board is a grid of cells seen from above: a wall around the edge, pillars on every
other cell, and crates everywhere else except around the start corners. Humans walk on
their own client (like in the platform games) and report their position in board pixels;
the server owns the bombs, the flames, the crates, the power-ups and the bots.

Messages in (via Room.game_msg): {"t": "g", "k": "bomb"}.
Events out are {"t": "g", "k": ...}: bomb, blast, item, got, hurt (see the client in
public/arcade.js).
"""

from __future__ import annotations

import random
from collections import deque

COLS, ROWS, CELL = 17, 9, 56
X0, Y0 = (960 - COLS * CELL) // 2, (540 - ROWS * CELL) // 2
FUSE = 2.4            # seconds from dropping a bomb to the bang
FLAME = 0.5           # how long the flames stay
LIVES = 2
HURT_GRACE = 2.0      # blinking (can't be hurt) after a hit
CRATE_SHARE = 0.72    # share of the free cells that start with a crate
ITEM_CHANCE = 0.32    # a crate hides a power-up
ITEMS = ("fire", "bomb", "speed")
MAX = {"fire": 6, "bomb": 5, "speed": 3}
HIT_POINTS = 3        # your flame hurts a rival
CRATE_POINTS = 1
LAST_BONUS = 5        # the last one standing
HURRY = 34.0          # the last seconds: the maze closes in, spiralling inwards
CLOSE_EVERY = 0.3
SPEED = 3.6           # cells per second, +0.6 per speed-up (mirrored in public/arcade.js)
SPEED_UP = 0.6
SPAWN_CELLS = [(1, 1), (COLS - 2, ROWS - 2), (COLS - 2, 1), (1, ROWS - 2),
               (8, 1), (8, ROWS - 2), (1, 4), (COLS - 2, 4)]
DIRS = ((1, 0), (-1, 0), (0, 1), (0, -1))


def centre(c: int, r: int) -> tuple[float, float]:
    return X0 + (c + 0.5) * CELL, Y0 + (r + 0.5) * CELL


def cell_of(x: float, y: float) -> tuple[int, int]:
    return int((x - X0) // CELL), int((y - Y0) // CELL)


def pillar(c: int, r: int) -> bool:
    """The fixed walls: the border and every other cell inside."""
    if c <= 0 or r <= 0 or c >= COLS - 1 or r >= ROWS - 1:
        return True
    return c % 2 == 0 and r % 2 == 0


def spiral() -> list[tuple[int, int]]:
    """The free cells inside the wall, from the outside in (the order the maze closes)."""
    out = []
    left, top, right, bottom = 1, 1, COLS - 2, ROWS - 2
    while left <= right and top <= bottom:
        ring = [(c, top) for c in range(left, right + 1)]
        ring += [(right, r) for r in range(top + 1, bottom + 1)]
        if bottom > top:
            ring += [(c, bottom) for c in range(right - 1, left - 1, -1)]
        if right > left:
            ring += [(left, r) for r in range(bottom - 1, top, -1)]
        out += [cell for cell in ring if not pillar(*cell)]
        left, top, right, bottom = left + 1, top + 1, right - 1, bottom - 1
    return out


SPIRAL = spiral()


class BotBrain:
    def __init__(self, rng: random.Random):
        self.rng = rng
        self.skill = rng.uniform(0.5, 0.95)
        self.path: list[tuple[int, int]] = []
        self.think_at = 0.0
        self.f = 1


class BoomMaze:
    """One round of Boom Maze. `room` is the game.Room that owns it."""

    view = "top"

    def __init__(self, room, now: float):
        self.room, self.rng = room, room.rng
        self.crates: set[tuple[int, int]] = set()
        self.items: dict[tuple[int, int], str] = {}   # power-ups lying on the floor
        self.hidden: dict[tuple[int, int], str] = {}  # power-ups still inside a crate
        self.bombs: dict[str, dict] = {}
        self.fire: dict[tuple[int, int], tuple[float, str]] = {}  # cell -> (until, owner)
        self.stats: dict[str, dict] = {}
        self.safe_until: dict[str, float] = {}
        self.brains: dict[str, BotBrain] = {}
        self._seq = 0
        self.over = False
        self.closed: set[tuple[int, int]] = set()  # cells the closing maze has filled
        self.hurry_at = room.round_ends - HURRY
        self.hurry = False
        players = list(room.players.values())
        spawns = SPAWN_CELLS[:]
        keep = set()
        for c, r in spawns:  # leave room to drop a first bomb and step aside
            keep |= {(c, r), (c + 1, r), (c - 1, r), (c, r + 1), (c, r - 1)}
        for c in range(COLS):
            for r in range(ROWS):
                if not pillar(c, r) and (c, r) not in keep and self.rng.random() < CRATE_SHARE:
                    self.crates.add((c, r))
                    if self.rng.random() < ITEM_CHANCE:
                        self.hidden[(c, r)] = self.rng.choice(ITEMS)
        for i, p in enumerate(players):
            c, r = spawns[i % len(spawns)]
            p.x, p.y = centre(c, r)
            p.lives = LIVES
            self.stats[p.id] = {"fire": 2, "bomb": 1, "speed": 0}
            if p.bot:
                self.brains[p.id] = BotBrain(random.Random(self.rng.random()))

    # -- helpers ----------------------------------------------------------
    def solid(self, c: int, r: int) -> bool:
        return pillar(c, r) or (c, r) in self.closed

    def close_time(self, k: int) -> float:
        return self.hurry_at + 2.0 + k * CLOSE_EVERY

    def blocked(self, c: int, r: int, bombs: bool = True) -> bool:
        if self.solid(c, r) or (c, r) in self.crates:
            return True
        return bombs and any((b["c"], b["r"]) == (c, r) for b in self.bombs.values())

    def blast_cells(self, c: int, r: int, reach: int) -> list[tuple[int, int]]:
        """Cells a bomb at (c, r) would set alight: a cross that stops at walls and crates."""
        cells = [(c, r)]
        for dc, dr in DIRS:
            for k in range(1, reach + 1):
                cc, rr = c + dc * k, r + dr * k
                if self.solid(cc, rr):
                    break
                cells.append((cc, rr))
                if (cc, rr) in self.crates:
                    break
        return cells

    def stat(self, pid: str) -> dict:
        return self.stats.setdefault(pid, {"fire": 2, "bomb": 1, "speed": 0})

    # -- messages ---------------------------------------------------------
    def on_msg(self, pid: str, msg: dict, now: float) -> list[dict]:
        if msg.get("k") != "bomb":
            return []
        ev = self.drop_bomb(pid, now)
        return [ev] if ev else []

    def drop_bomb(self, pid: str, now: float) -> dict | None:
        p = self.room.players.get(pid)
        if p is None or p.out or self.over:
            return None
        c, r = cell_of(p.x, p.y)
        if self.blocked(c, r):
            return None
        mine = sum(1 for b in self.bombs.values() if b["by"] == pid)
        if mine >= self.stat(pid)["bomb"]:
            return None
        self._seq += 1
        bid = f"b{self._seq}"
        self.bombs[bid] = {"c": c, "r": r, "by": pid, "at": now + FUSE, "reach": self.stat(pid)["fire"]}
        return {"t": "g", "k": "bomb", "id": bid, "c": c, "r": r, "by": pid, "fuse": FUSE,
                "reach": self.stat(pid)["fire"]}

    # -- the clock ----------------------------------------------------------
    def update(self, now: float, dt: float, events: list) -> None:
        room = self.room
        due = [bid for bid, b in self.bombs.items() if b["at"] <= now]
        if due:
            self._explode(due, now, events)
        if not self.hurry and now >= self.hurry_at:
            self.hurry = True
            events.append({"t": "g", "k": "hurry", "every": CLOSE_EVERY, "in": 2.0})
        while self.hurry and len(self.closed) < len(SPIRAL) and now >= self.close_time(len(self.closed)):
            self._close(SPIRAL[len(self.closed)], now, events)
        for cell, (until, _) in list(self.fire.items()):
            if until <= now:
                del self.fire[cell]
        for p in room.players.values():
            if p.out:
                continue
            cell = cell_of(p.x, p.y)
            item = self.items.pop(cell, None)
            if item:
                st = self.stat(p.id)
                st[item] = min(MAX[item], st[item] + 1)
                events.append({"t": "g", "k": "got", "id": p.id, "item": item, "c": cell[0],
                               "r": cell[1], "stats": st})
            if cell in self.fire and now >= self.safe_until.get(p.id, 0):
                self._hurt(p, self.fire[cell][1], now, events)
        self._check_end(now, events)

    def _explode(self, first: list[str], now: float, events: list) -> None:
        todo, cells, centres = list(first), {}, []
        broke, revealed = [], []
        while todo:
            bid = todo.pop()
            b = self.bombs.pop(bid, None)
            if b is None:
                continue
            centres.append([b["c"], b["r"]])
            for cell in self.blast_cells(b["c"], b["r"], b["reach"]):
                cells.setdefault(cell, b["by"])
                for other, ob in self.bombs.items():  # chain reaction
                    if (ob["c"], ob["r"]) == cell and other not in todo:
                        todo.append(other)
        for cell, by in cells.items():
            if cell in self.crates:
                self.crates.discard(cell)
                broke.append(cell)
                owner = self.room.players.get(by)
                if owner is not None and self.room.state == "playing":
                    owner.score += CRATE_POINTS
                if cell in self.hidden:
                    revealed.append(cell)
            elif cell in self.items:
                del self.items[cell]  # flames burn power-ups that were lying around
            self.fire[cell] = (now + FLAME, by)
        for cell in revealed:
            self.items[cell] = self.hidden.pop(cell)
        events.append({"t": "g", "k": "blast", "at": centres,
                       "cells": [[c, r, by] for (c, r), by in cells.items()],
                       "broke": [list(c) for c in broke],
                       "items": [[c, r, self.items[(c, r)]] for c, r in revealed],
                       "scores": self.room.scores()})

    def _close(self, cell, now: float, events: list) -> None:
        """Hurry up: a block slams down. Whoever stands there is flattened (out)."""
        self.closed.add(cell)
        self.crates.discard(cell)
        self.hidden.pop(cell, None)
        self.items.pop(cell, None)
        for bid in [k for k, b in self.bombs.items() if (b["c"], b["r"]) == cell]:
            del self.bombs[bid]
        events.append({"t": "g", "k": "close", "c": cell[0], "r": cell[1]})
        for p in self.room.active():
            if cell_of(p.x, p.y) == cell:
                p.lives = 1
                self.safe_until[p.id] = 0
                self._hurt(p, "", now, events)

    def _hurt(self, p, by: str, now: float, events: list) -> None:
        self.safe_until[p.id] = now + HURT_GRACE
        p.lives -= 1
        p.out = p.lives <= 0
        p.last_bonked = now
        owner = self.room.players.get(by)
        if owner is not None and owner is not p:
            owner.score += HIT_POINTS
        events.append({"t": "g", "k": "hurt", "id": p.id, "by": by, "lives": p.lives,
                       "out": p.out, "scores": self.room.scores()})

    def _check_end(self, now: float, events: list) -> None:
        room = self.room
        alive = room.active()
        if self.over or room.state != "playing":
            return
        if (room.started_with >= 2 and len(alive) <= 1) or not alive:
            self.over = True
            for p in alive:
                p.score += LAST_BONUS
                events.append({"t": "g", "k": "last", "id": p.id, "bonus": LAST_BONUS,
                               "scores": room.scores()})
            room.round_ends = min(room.round_ends, now + 1.5)  # a moment to see it

    # -- bots ---------------------------------------------------------------
    def danger(self, now: float, extra=None) -> dict[tuple[int, int], float]:
        """Cell -> seconds until it burns (0 = burning now) for every bomb on the board."""
        out: dict[tuple[int, int], float] = {cell: 0.0 for cell in self.fire}
        if self.hurry:  # the next cells the maze will fill
            k0 = len(self.closed)
            for k in range(k0, min(len(SPIRAL), k0 + 8)):
                out[SPIRAL[k]] = max(0.0, self.close_time(k) - now)
        bombs = list(self.bombs.values()) + ([extra] if extra else [])
        for b in bombs:
            for cell in self.blast_cells(b["c"], b["r"], b["reach"]):
                out[cell] = min(out.get(cell, 99.0), max(0.0, b["at"] - now))
        return out

    def _bfs(self, start, ok, goal, limit=200):
        """Shortest walk from `start` to a cell where goal(cell) is true.

        ok(cell, steps) says whether the cell can be entered as step number `steps`.
        """
        prev = {start: None}
        depth = {start: 0}
        todo = deque([start])
        while todo and len(prev) < limit:
            cell = todo.popleft()
            if goal(cell) and cell != start:
                path = []
                while cell is not None:
                    path.append(cell)
                    cell = prev[cell]
                return path[::-1][1:]
            for dc, dr in DIRS:
                nxt = (cell[0] + dc, cell[1] + dr)
                if nxt not in prev and not self.blocked(*nxt) and ok(nxt, depth[cell] + 1):
                    prev[nxt] = cell
                    depth[nxt] = depth[cell] + 1
                    todo.append(nxt)
        return None

    def _escape(self, start, danger, speed):
        """A path to a cell no bomb will reach, never crossing a cell while it burns."""
        step_t = 1.0 / speed

        def ok(cell, steps):  # through before it goes off (flames last FLAME seconds)
            return cell not in danger or danger[cell] > (steps + 1) * step_t + 0.15

        return self._bfs(start, ok, lambda cell: cell not in danger)

    def update_bots(self, now: float, dt: float, events: list) -> None:
        room = self.room
        for pid, brain in self.brains.items():
            p = room.players.get(pid)
            if p is None or p.out:
                continue
            speed = SPEED + SPEED_UP * self.stat(pid)["speed"]
            here = cell_of(p.x, p.y)
            cx, cy = centre(*here)
            at_centre = abs(p.x - cx) < 2 and abs(p.y - cy) < 2
            if at_centre and now >= brain.think_at:
                self._bot_think(p, brain, here, now, speed, events)
            self._bot_walk(p, brain, dt * speed * CELL, now)
            events.append({"t": "pos", "id": pid, "x": round(p.x), "y": round(p.y), "f": brain.f,
                           "s": "run" if brain.path else "idle", "vx": 0, "vy": 0})

    def _bot_think(self, p, brain, here, now, speed, events) -> None:
        danger = self.danger(now)
        if here in danger:  # run for it
            path = self._escape(here, danger, speed)
            brain.path = path or []
            return
        safe = lambda cell, _steps: cell not in danger  # noqa: E731
        # Drop a bomb when it would hit a crate or a rival and there's a way out.
        st = self.stat(p.id)
        mine = sum(1 for b in self.bombs.values() if b["by"] == p.id)
        if mine < st["bomb"] and not self.blocked(*here):
            cells = self.blast_cells(here[0], here[1], st["fire"])
            crates = sum(1 for c in cells if c in self.crates)
            rivals = any(cell_of(q.x, q.y) in cells for q in self.room.active() if q is not p)
            if crates or (rivals and brain.rng.random() < 0.5 + brain.skill * 0.4):
                fake = {"c": here[0], "r": here[1], "reach": st["fire"], "at": now + FUSE}
                # careless bots sometimes don't check the way out
                if brain.rng.random() < (1 - brain.skill) * 0.08:
                    out = [here]
                else:
                    out = self._escape(here, self.danger(now, fake), speed)
                if out:
                    ev = self.drop_bomb(p.id, now)
                    if ev:
                        events.append(ev)
                        brain.path = out if out != [here] else []
                        if not brain.path:
                            brain.path = self._escape(here, self.danger(now), speed) or []
                        return
        # Otherwise: a power-up, a spot next to a crate, or a rival.
        rivals = {cell_of(q.x, q.y) for q in self.room.active() if q is not p}
        goals = [
            lambda c: c in self.items,
            lambda c: any((c[0] + dc, c[1] + dr) in self.crates for dc, dr in DIRS),
            lambda c: any(abs(c[0] - rc) + abs(c[1] - rr) <= 1 for rc, rr in rivals),
        ]
        for goal in goals:
            path = self._bfs(here, safe, goal)
            if path:
                brain.path = path[:3]
                return
        brain.path = []
        brain.think_at = now + 0.3

    def _bot_walk(self, p, brain, dist: float, now: float) -> None:
        while brain.path and dist > 0:
            nxt = brain.path[0]
            if self.blocked(*nxt) and nxt != cell_of(p.x, p.y):
                brain.path = []  # something got in the way: think again
                break
            tx, ty = centre(*nxt)
            dx, dy = tx - p.x, ty - p.y
            d = abs(dx) + abs(dy)
            if dx:
                brain.f = 1 if dx > 0 else -1
            if d <= dist:
                p.x, p.y = tx, ty
                dist -= d
                brain.path.pop(0)
                if not brain.path:
                    brain.think_at = now + (1 - brain.skill) * 0.35
            else:  # line up on one axis first, then go along the other
                mx = max(-dist, min(dist, dx))
                p.x += mx
                dist -= abs(mx)
                p.y += max(-dist, min(dist, dy))
                dist = 0
        if not brain.path:  # settle on the centre of the cell
            cx, cy = centre(*cell_of(p.x, p.y))
            p.x += max(-dist, min(dist, cx - p.x))
            p.y += max(-dist, min(dist, cy - p.y))

    # -- state for clients ----------------------------------------------------
    def snapshot(self, now: float) -> dict:
        return {"kind": "boom", "cols": COLS, "rows": ROWS, "cell": CELL, "x0": X0, "y0": Y0,
                "crates": [list(c) for c in sorted(self.crates)],
                "items": [[c, r, k] for (c, r), k in self.items.items()],
                "bombs": [{"id": k, "c": b["c"], "r": b["r"], "by": b["by"], "reach": b["reach"],
                           "left": round(b["at"] - now, 2)} for k, b in self.bombs.items()],
                "fire": [[c, r] for (c, r) in self.fire],
                "closed": [list(c) for c in SPIRAL[:len(self.closed)]], "hurry": self.hurry,
                "stats": self.stats}


def preview() -> dict:
    """What the lobby shows before a round: the empty maze and where everyone starts."""
    return {"cols": COLS, "rows": ROWS, "cell": CELL, "x0": X0, "y0": Y0,
            "spawns": [list(centre(c, r)) for c, r in SPAWN_CELLS],
            "speed": SPEED, "speedUp": SPEED_UP}
