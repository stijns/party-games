"""Brain Blitz: a quiz show (no running or jumping), one of the non-platformer games.

Ten quick questions, all made up on the spot so they're never the same: count the
animals in a stampede, quick sums, add up the dice, which emoji is there most of,
remember a sequence, spot what went missing, the colour of a word (not what it says), the
biggest number (drawn at the wrong size) and a quick-draw reaction test. Everyone answers
with the 1-4 keys or by tapping a card; right answers score, the fastest right answers
score extra.

Messages in: {"t": "g", "k": "answer", "a": 0-3}. Events out ({"t": "g", "k": ...}):
q (a new question), green (quick draw), locked (someone answered), reveal.
"""

from __future__ import annotations

import random

QUESTIONS = 10
INTRO = 1.4           # the question shows this long before anything happens
REVEAL = 3.2          # the answer stays up this long
RIGHT = 2             # a right answer
FAST = (2, 1)         # extra for the first and second right answers
DRAW_POINTS = (4, 3, 2)  # quick draw: the first three after green (everyone else +1)
CRITTERS = ["\U0001f411", "\U0001f414", "\U0001f437", "\U0001f42e", "\U0001f438", "\U0001f427",
            "\U0001f98a", "\U0001f43c", "\U0001f984", "\U0001f422"]  # sheep chick pig cow frog penguin fox panda unicorn turtle
FOOD = ["\U0001f34e", "\U0001f34c", "\U0001f347", "\U0001f353", "\U0001f349", "\U0001f352",
        "\U0001f34d", "\U0001f951", "\U0001f369", "\U0001f355", "\U0001f9c1", "\U0001f36a"]
THINGS = ["\U0001f388", "⚽", "\U0001f3b8", "\U0001f680", "\U0001f451", "\U0001f381",
          "\U0001f511", "\U0001f6b2", "\U0001f3a9", "\U0001f9f8", "⏰", "\U0001f4a1"]
COLOURS = [("RED", "#ff4d5e"), ("BLUE", "#3f7dff"), ("GREEN", "#3fc45a"), ("YELLOW", "#ffd23a"),
           ("PURPLE", "#9a5cff"), ("ORANGE", "#ff9a2e"), ("PINK", "#ff6fc0")]
KINDS = ["count", "math", "stroop", "most", "memory", "bigger", "dice", "missing", "draw"]
# how often a bot gets each kind right (scaled by its skill)
BOT_SMARTS = {"count": 0.55, "math": 0.8, "stroop": 0.85, "most": 0.7, "memory": 0.6,
              "bigger": 0.9, "dice": 0.85, "missing": 0.6, "draw": 1.0}


def _options(rng: random.Random, answer: int, spread: int, low: int = 0) -> tuple[list[str], int]:
    """Four different numbers near `answer`, one of them right."""
    opts = {answer}
    while len(opts) < 4:
        v = answer + rng.choice((-1, 1)) * rng.randint(1, spread)
        if v >= low:
            opts.add(v)
    nums = sorted(opts)
    return [str(n) for n in nums], nums.index(answer)


def make_question(rng: random.Random, kind: str) -> dict:
    """A question: public fields for clients, plus `answer` (kept secret until the reveal)."""
    q: dict = {"kind": kind, "watch": 0.0, "len": 7.0, "data": {}}
    if kind == "count":
        target, *others = rng.sample(CRITTERS, 3)
        n = rng.randint(5, 11)
        herd = [target] * n + [rng.choice(others) for _ in range(rng.randint(3, 7))]
        rng.shuffle(herd)
        dur = 5.0
        parade = [[e, rng.randrange(4), round(i * (dur - 1.6) / len(herd) + rng.uniform(0, 0.2), 2),
                   rng.choice((-1, 1))] for i, e in enumerate(herd)]
        q.update(prompt=f"How many {target} ran past?", watch=dur, len=6.0,
                 data={"parade": parade, "cross": 1.6})
        q["opts"], q["answer"] = _options(rng, n, 3, 1)
    elif kind == "math":
        a, b, c = rng.randint(2, 9), rng.randint(2, 9), rng.randint(2, 19)
        form = rng.randrange(3)
        if form == 0:
            text, val = f"{a} × {b} + {c}", a * b + c
        elif form == 1:
            text, val = f"{a * b} ÷ {a} + {c}", b + c
        else:
            text, val = f"{a} × {b} − {min(c, a * b - 1)}", a * b - min(c, a * b - 1)
        q.update(prompt="Quick maths!", len=8.0, data={"sum": text + " = ?"})
        q["opts"], q["answer"] = _options(rng, val, 6)
    elif kind == "stroop":
        (word, _), (ink_name, ink) = rng.sample(COLOURS, 2)
        rest = [n for n, _ in COLOURS if n not in (word, ink_name)]
        names = [ink_name, word] + rng.sample(rest, 2)
        rng.shuffle(names)
        q.update(prompt="What COLOUR is this word painted in?", len=5.0,
                 data={"word": word, "ink": ink}, opts=names, answer=names.index(ink_name))
    elif kind == "most":
        kinds = rng.sample(FOOD, 4)
        counts = rng.sample(range(3, 10), 4)
        spots = [(x, y) for x in range(12) for y in range(4)]
        rng.shuffle(spots)
        items = []
        for e, n in zip(kinds, counts):
            for _ in range(n):
                x, y = spots.pop()
                items.append([e, round((x + rng.uniform(0.15, 0.85)) / 12, 3),
                              round((y + rng.uniform(0.15, 0.85)) / 4, 3)])
        q.update(prompt="Which is there MOST of?", len=6.0, data={"items": items},
                 opts=kinds, answer=counts.index(max(counts)))
    elif kind == "memory":
        seq = rng.sample(THINGS, 5)
        ask = rng.randrange(5)
        others = [e for e in seq if e != seq[ask]]
        opts = [seq[ask]] + rng.sample(others, 3)
        rng.shuffle(opts)
        q.update(prompt="Remember the order!", watch=5 * 0.95 + 0.4, len=6.0,
                 data={"seq": seq, "each": 0.95, "ask": ask,
                       "then": f"What was number {ask + 1}?"},
                 opts=opts, answer=opts.index(seq[ask]))
    elif kind == "bigger":
        nums = rng.sample(range(11, 99), 4)
        order = sorted(range(4), key=lambda i: nums[i])
        sizes = [0] * 4
        for rank, i in enumerate(order):  # the biggest number is drawn the smallest
            sizes[i] = (58, 46, 34, 22)[rank]
        q.update(prompt="Hit the BIGGEST number!", len=4.5, data={"sizes": sizes},
                 opts=[str(n) for n in nums], answer=nums.index(max(nums)))
    elif kind == "dice":
        dice = [rng.randint(1, 6) for _ in range(rng.choice((3, 4)))]
        q.update(prompt="Add up the dice!", len=6.0, data={"dice": dice})
        q["opts"], q["answer"] = _options(rng, sum(dice), 4, len(dice))
    elif kind == "missing":
        shown = rng.sample(THINGS, 7)
        gone = rng.randrange(7)
        later = [e for i, e in enumerate(shown) if i != gone]
        rng.shuffle(later)
        opts = [shown[gone]] + rng.sample(later, 3)
        rng.shuffle(opts)
        q.update(prompt="Look closely…", watch=4.2, len=6.0,
                 data={"shown": shown, "later": later, "look": 3.2, "then": "Which one went missing?"},
                 opts=opts, answer=opts.index(shown[gone]))
    else:  # quick draw: wait for green, then press anything
        q.update(prompt="QUICK DRAW! Wait for GREEN…", len=0.0,
                 data={}, opts=["BANG!"] * 4, answer=-1)
        q["green"] = round(rng.uniform(1.8, 4.2), 2)
        q["len"] = q["green"] + 2.5
    return q


class BrainBlitz:
    view = "show"

    def __init__(self, room, now: float):
        self.room, self.rng = room, room.rng
        kinds = KINDS[:]
        self.rng.shuffle(kinds)
        if kinds[0] == "draw":  # warm up with a proper question first
            kinds.append(kinds.pop(0))
        extra = [k for k in KINDS if k != "draw"]
        while len(kinds) < QUESTIONS:
            kinds.insert(self.rng.randrange(1, len(kinds) + 1), self.rng.choice(extra))
        self.kinds = kinds[:QUESTIONS]
        self.n = -1
        self.q: dict | None = None
        self.phase, self.phase_at = "wait", now + 1.0
        self.picks: dict[str, int] = {}
        self.times: dict[str, float] = {}
        self.early: set[str] = set()
        self.green = False
        self.bots: dict[str, tuple[float, int]] = {}
        self.skill = {pid: random.Random(self.rng.random()).uniform(0.55, 0.95)
                      for pid, p in room.players.items() if p.bot}
        self.opens = 0.0

    # -- flow -----------------------------------------------------------------
    def _ask(self, now: float, events: list) -> None:
        self.n += 1
        if self.n >= len(self.kinds):
            self.phase = "done"
            self.room.round_ends = min(self.room.round_ends, now + 0.5)
            return
        self.q = make_question(self.rng, self.kinds[self.n])
        self.picks, self.times, self.early, self.green = {}, {}, set(), False
        self.opens = now + INTRO + self.q["watch"]
        self.phase, self.phase_at = "ask", self.opens + self.q["len"]
        self._plan_bots()
        events.append({"t": "g", "k": "q", **self.public(now)})

    def _plan_bots(self) -> None:
        q, rng = self.q, self.rng
        self.bots = {}
        for pid, skill in self.skill.items():
            if pid not in self.room.players:
                continue
            if q["kind"] == "draw":
                if rng.random() < 0.08 * (1.2 - skill):
                    when = q["green"] - rng.uniform(0.2, 0.8)  # jumped the gun
                else:
                    when = q["green"] + rng.uniform(0.22, 0.4) + (1 - skill) * rng.uniform(0, 0.5)
                self.bots[pid] = (when, 0)
                continue
            right = rng.random() < BOT_SMARTS[q["kind"]] * (0.6 + 0.45 * skill)
            pick = q["answer"] if right else rng.choice([i for i in range(4) if i != q["answer"]])
            when = rng.uniform(0.9, 2.2) + (1 - skill) * rng.uniform(0.5, q["len"] * 0.6)
            self.bots[pid] = (min(when, q["len"] - 0.2), pick)

    def on_msg(self, pid: str, msg: dict, now: float) -> list[dict]:
        if msg.get("k") != "answer":
            return []
        a = msg.get("a")
        return self.answer(pid, a if a in (0, 1, 2, 3) else 0, now)

    def answer(self, pid: str, a: int, now: float) -> list[dict]:
        if self.phase != "ask" or pid in self.picks or pid in self.early or pid not in self.room.players:
            return []
        if self.q["kind"] == "draw":
            if now < self.opens - 0.2:
                return []  # still reading the question
            if not self.green:
                self.early.add(pid)
                return [{"t": "g", "k": "early", "id": pid}]
        elif now < self.opens:
            return []
        self.picks[pid] = a
        self.times[pid] = round(now - (self.opens + self.q.get("green", 0)), 2)
        out = [{"t": "g", "k": "locked", "id": pid, "n": len(self.picks)}]
        if len(self.picks) + len(self.early) >= len(self.room.players):
            self.phase_at = min(self.phase_at, now + 0.4)  # everyone's in
        return out

    def update(self, now: float, dt: float, events: list) -> None:
        if self.phase == "done":
            return
        if self.phase in ("wait", "reveal"):
            if now >= self.phase_at:
                self._ask(now, events)
            return
        q = self.q
        if q["kind"] == "draw" and not self.green and now >= self.opens + q["green"]:
            self.green = True
            events.append({"t": "g", "k": "green"})
        for pid, (when, pick) in list(self.bots.items()):
            if now >= self.opens + when:
                del self.bots[pid]
                events += self.answer(pid, pick, now)
        if now >= self.phase_at:
            self._reveal(now, events)

    def _reveal(self, now: float, events: list) -> None:
        q = self.q
        gain: dict[str, int] = {}
        order = sorted(self.picks, key=lambda pid: self.times[pid])
        if q["kind"] == "draw":
            for i, pid in enumerate(order):
                gain[pid] = DRAW_POINTS[i] if i < len(DRAW_POINTS) else 1
        else:
            right = [pid for pid in order if self.picks[pid] == q["answer"]]
            for i, pid in enumerate(right):
                gain[pid] = RIGHT + (FAST[i] if i < len(FAST) else 0)
        for pid, pts in gain.items():
            if pid in self.room.players:
                self.room.players[pid].score += pts
        self.phase, self.phase_at = "reveal", now + REVEAL
        events.append({"t": "g", "k": "reveal", "n": self.n, "answer": q["answer"],
                       "picks": self.picks, "times": self.times, "gain": gain,
                       "early": sorted(self.early), "scores": self.room.scores(),
                       "last": self.n + 1 >= len(self.kinds)})

    def update_bots(self, now: float, dt: float, events: list) -> None:
        pass  # bots answer inside update()

    def public(self, now: float) -> dict:
        q = self.q
        if q is None:
            return {"kind": "quiz", "n": -1, "of": len(self.kinds), "phase": self.phase}
        out = {"kind": "quiz", "n": self.n, "of": len(self.kinds), "phase": self.phase,
               "qk": q["kind"], "prompt": q["prompt"], "opts": q["opts"], "data": q["data"],
               "intro": INTRO, "watch": q["watch"], "len": q["len"],
               "opensIn": round(self.opens - now, 2), "endsIn": round(self.phase_at - now, 2),
               "locked": sorted(self.picks) + sorted(self.early), "green": self.green}
        if self.phase == "reveal":
            out["answer"] = q["answer"]
            out["picks"] = self.picks
        return out

    def snapshot(self, now: float) -> dict:
        return self.public(now)


def preview() -> dict:
    return {"questions": QUESTIONS}
