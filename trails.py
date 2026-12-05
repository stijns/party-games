"""Light Trails: top-down light cycles (think Tron), one of the non-platformer games.

Everyone rides a bike that never stops and leaves a solid trail behind it. Steer with the
arrow keys; hit a wall or any trail and your bike blows up. The round is a series of short
heats: every crash scores a point for everyone still riding, and the last rider of a heat
gets a bonus. The bikes get faster during a heat. Space gives a short boost (it recharges).

The server runs the whole thing on a grid (humans only send turns), so nobody can be in
two places at once. Messages in: {"t": "g", "k": "turn", "d": 0-3} (0 up, 1 right, 2 down,
3 left) and {"t": "g", "k": "boost"}. Events out ({"t": "g", "k": ...}): heat, go, mv
(cells entered this tick), crash, heat_over, boost.
"""

from __future__ import annotations

import random
from collections import deque

COLS, ROWS, CELL = 48, 27, 20
STEP = 0.085          # seconds per cell at the start of a heat
STEP_MIN = 0.048
SPEED_UP = 0.985      # STEP shrinks by this factor every second
BOOST = 0.9           # seconds of boost
BOOST_FACTOR = 0.6    # step time while boosting
BOOST_EVERY = 4.0
READY = 2.2           # countdown before a heat
REST = 2.4            # pause after a heat
CRASH_POINTS = 1      # for everyone still riding when someone crashes
HEAT_BONUS = 3        # the last rider of a heat
QUANTUM = 1 / 120
DIRS = ((0, -1), (1, 0), (0, 1), (-1, 0))  # up, right, down, left
# where the bikes start (column, row, direction), facing into the arena
STARTS = [(4, 5, 1), (43, 21, 3), (43, 5, 3), (4, 21, 1), (24, 2, 2), (23, 24, 0),
          (4, 13, 1), (43, 13, 3)]


class Rider:
    def __init__(self, c: int, r: int, d: int):
        self.c, self.r, self.d = c, r, d
        self.queue: list[int] = []
        self.acc = 0.0
        self.alive = True
        self.boost_until = 0.0
        self.boost_ready = 0.0


class LightTrails:
    view = "top"

    def __init__(self, room, now: float):
        self.room, self.rng = room, room.rng
        self.heat = 0
        self.skill = {pid: random.Random(self.rng.random()).uniform(0.55, 0.95)
                      for pid, p in room.players.items() if p.bot}
        self._new_heat(now, [])

    # -- heats ----------------------------------------------------------------
    def _new_heat(self, now: float, events: list) -> None:
        self.heat += 1
        self.phase, self.phase_at = "ready", now + READY
        self.grid: dict[tuple[int, int], str] = {}
        self.trails: dict[str, list] = {}
        self.riders: dict[str, Rider] = {}
        self.started = now + READY
        starts = STARTS[:]
        self.rng.shuffle(starts)
        for i, p in enumerate(self.room.players.values()):
            c, r, d = starts[i % len(starts)]
            self.riders[p.id] = Rider(c, r, d)
            self.grid[(c, r)] = p.id
            self.trails[p.id] = [[c, r]]
            p.out = False
        if events is not None and self.heat > 1:
            events.append({"t": "g", "k": "heat", **self.snapshot(now)})

    def step_time(self, now: float) -> float:
        return max(STEP_MIN, STEP * SPEED_UP ** max(0.0, now - self.started))

    # -- messages ---------------------------------------------------------------
    def on_msg(self, pid: str, msg: dict, now: float) -> list[dict]:
        rider = self.riders.get(pid)
        if rider is None or not rider.alive:
            return []
        if msg.get("k") == "turn":
            d = msg.get("d")
            if d in (0, 1, 2, 3) and len(rider.queue) < 3:
                rider.queue.append(d)
        elif msg.get("k") == "boost" and self.phase == "run" and now >= rider.boost_ready:
            rider.boost_until, rider.boost_ready = now + BOOST, now + BOOST_EVERY
            return [{"t": "g", "k": "boost", "id": pid, "len": BOOST, "every": BOOST_EVERY}]
        return []

    # -- the clock ----------------------------------------------------------------
    def update(self, now: float, dt: float, events: list) -> None:
        for pid, rd in self.riders.items():  # someone left mid-heat
            if rd.alive and pid not in self.room.players:
                rd.alive = False
        if self.phase == "ready":
            if now >= self.phase_at:
                self.phase = "run"
                events.append({"t": "g", "k": "go", "heat": self.heat})
            return
        if self.phase == "over":
            if now >= self.phase_at:
                if self.room.round_ends - now > READY + 6:
                    self._new_heat(now, events)
                else:  # no time for another heat: wrap the round up
                    self.room.round_ends = min(self.room.round_ends, now + 0.5)
            return
        moves: list[list] = []
        t, end = now - dt, now
        while t < end - 1e-9:
            t += QUANTUM
            self._substep(t, moves, events)
            if self.phase != "run":
                break
        if moves:
            events.append({"t": "g", "k": "mv", "m": moves})

    def _substep(self, t: float, moves: list, events: list) -> None:
        base = self.step_time(t)
        movers = []
        for pid, rd in self.riders.items():
            if not rd.alive:
                continue
            rd.acc += QUANTUM
            need = base * (BOOST_FACTOR if t < rd.boost_until else 1.0)
            if rd.acc >= need:
                rd.acc -= need
                movers.append(pid)
        if not movers:
            return
        targets: dict[str, tuple[int, int]] = {}
        for pid in movers:
            rd = self.riders[pid]
            if pid in self.skill:
                self._bot_steer(pid, rd)
            while rd.queue:  # the next turn that isn't a U-turn or "keep going"
                d = rd.queue.pop(0)
                if d != rd.d and d != (rd.d + 2) % 4:
                    rd.d = d
                    break
            dc, dr = DIRS[rd.d]
            targets[pid] = (rd.c + dc, rd.r + dr)
        crashed: dict[str, str | None] = {}
        for pid, cell in targets.items():
            c, r = cell
            if not (0 <= c < COLS and 0 <= r < ROWS):
                crashed[pid] = None
            elif cell in self.grid:
                crashed[pid] = self.grid[cell]
            elif sum(1 for other in targets.values() if other == cell) > 1:
                crashed[pid] = next(o for o, oc in targets.items() if oc == cell and o != pid)
        for pid, cell in targets.items():
            rd = self.riders[pid]
            if pid in crashed:
                continue
            rd.c, rd.r = cell
            self.grid[cell] = pid
            self.trails[pid].append(list(cell))
            moves.append([pid, cell[0], cell[1]])
        for pid in crashed:  # crashing together: nobody scores off the other
            self.riders[pid].alive = False
        for pid, into in crashed.items():
            self._crash(pid, into, targets[pid], events)
        self._check_heat(t, events)

    def _crash(self, pid: str, into: str | None, cell, events: list) -> None:
        rd = self.riders[pid]
        rd.alive = False
        p = self.room.players.get(pid)
        if p is not None:
            p.out = True
        for oid, other in self.riders.items():
            q = self.room.players.get(oid)
            if other.alive and q is not None:
                q.score += CRASH_POINTS
        events.append({"t": "g", "k": "crash", "id": pid, "into": into, "c": rd.c, "r": rd.r,
                       "scores": self.room.scores()})

    def _check_heat(self, now: float, events: list) -> None:
        alive = [pid for pid, rd in self.riders.items() if rd.alive]
        if len(self.riders) >= 2 and len(alive) > 1:
            return
        if alive and len(self.riders) < 2:
            return  # riding alone: go until you crash
        winner = alive[0] if alive else None
        if winner and winner in self.room.players:
            self.room.players[winner].score += HEAT_BONUS
        self.phase, self.phase_at = "over", now + REST
        events.append({"t": "g", "k": "heat_over", "heat": self.heat, "winner": winner,
                       "bonus": HEAT_BONUS if winner else 0, "scores": self.room.scores()})

    # -- bots ---------------------------------------------------------------------
    def update_bots(self, now: float, dt: float, events: list) -> None:
        pass  # bots steer inside _substep, right before their bike moves

    def free(self, c: int, r: int) -> bool:
        return 0 <= c < COLS and 0 <= r < ROWS and (c, r) not in self.grid

    def room_from(self, start, limit: int = 160) -> int:
        """How many free cells can be reached from `start` (up to `limit`)."""
        if not self.free(*start):
            return 0
        seen = {start}
        todo = deque([start])
        while todo and len(seen) < limit:
            c, r = todo.popleft()
            for dc, dr in DIRS:
                n = (c + dc, r + dr)
                if n not in seen and self.free(*n):
                    seen.add(n)
                    todo.append(n)
        return len(seen)

    def _bot_steer(self, pid: str, rd: Rider) -> None:
        skill = self.skill[pid]
        rng = self.rng
        ahead = (rd.c + DIRS[rd.d][0], rd.r + DIRS[rd.d][1])
        if not self.free(*ahead) and rng.random() < (1 - skill) * 0.12:
            return  # didn't react in time
        options = []
        for d in (rd.d, (rd.d + 1) % 4, (rd.d + 3) % 4):
            cell = (rd.c + DIRS[d][0], rd.r + DIRS[d][1])
            if not self.free(*cell):
                continue
            # a rider's next cell might get taken: keep a little distance from heads
            near = any(abs(o.c - cell[0]) + abs(o.r - cell[1]) <= 1 for oid, o in self.riders.items()
                       if oid != pid and o.alive)
            area = self.room_from(cell, 60 + int(skill * 140)) - (8 if near else 0)
            options.append((area, d))
        if not options:
            return
        best = max(a for a, _ in options)
        good = [d for a, d in options if a >= best * 0.85]
        if rd.d in good and rng.random() > 0.06:
            d = rd.d
        else:
            d = rng.choice(good)
        if d != rd.d:
            rd.queue = [d]

    # -- state for clients ---------------------------------------------------------
    def snapshot(self, now: float) -> dict:
        return {"kind": "trails", "cols": COLS, "rows": ROWS, "cell": CELL, "heat": self.heat,
                "phase": self.phase, "phaseIn": round(max(0.0, self.phase_at - now), 2)
                if self.phase != "run" else 0,
                "riders": {pid: {"c": rd.c, "r": rd.r, "d": rd.d, "alive": rd.alive}
                           for pid, rd in self.riders.items()},
                "trails": self.trails, "step": round(self.step_time(now), 3)}


def preview() -> dict:
    return {"cols": COLS, "rows": ROWS, "cell": CELL, "starts": STARTS}
