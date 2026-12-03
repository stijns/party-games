"""Obstacle Dash and Lava Tower: the two scrolling arenas."""

import math
import random

from bots import Bot
from game import (ARENAS, FINISH_POINTS, HEIGHT, LAVA_KO, METRE, PH, RACE_HURRY, SUMMIT_BONUS,
                  boulder_at, hammer_head, lava_y, Room)

STAND = 500 - PH / 2


def make_room(mode, humans=2, bots=0, seed=1):
    room = Room("TEST", rng=random.Random(seed))
    people = [room.add_player(f"p{i}", key=f"k{i}") for i in range(humans)]
    for _ in range(bots):
        room.add_bot()
    assert room.set_mode(mode)
    return room, people


def stand_on(p, i, room, dx=0.0):
    px, py, pw, _ = room.plats[i]
    p.x, p.y = px + pw / 2 + dx, py - PH / 2


def run(room, start, end, step=0.05):
    events, t = [], start
    while t < end - 1e-9 and room.state == "playing":
        t += step
        events += room.update(t)
    return events, t


# -- Obstacle Dash ------------------------------------------------------------------
def test_race_course_is_wide_and_moves_are_clamped_to_it():
    room, (a, _) = make_room("race")
    assert room.level["width"] > 4 * 960
    room.move(a.id, 4700, STAND)
    assert a.x == 4700
    room.move(a.id, 1e9, 0)
    assert a.x <= room.level["width"] + 50


def test_race_one_tile_of_every_pair_is_fake_and_dropping_through_reveals_it():
    room, (a, b) = make_room("race")
    room.start_round(now=0)
    pairs = room.level["tiptoe"]
    assert len(room.fakes) == len(pairs)
    assert all(len(set(pair) & room.fakes) == 1 for pair in pairs)
    fake = sorted(room.fakes)[0]
    px, py, pw, _ = room.plats[fake]
    a.x, a.y = px + pw / 2, py - PH / 2 - 30     # above it...
    room.update(0.05)
    a.y = py + 40                                  # ...then through it
    events = room.update(0.1)
    assert any(e["t"] == "reveal" and e["index"] == fake for e in events)
    assert fake not in room.fakes and room.gone[fake] == math.inf
    assert room.snapshot(0.1)["fakes"] == sorted(room.fakes)


def test_race_standing_on_a_real_tile_reveals_nothing():
    room, (a, _) = make_room("race")
    room.start_round(now=0)
    real = next(i for pair in room.level["tiptoe"] for i in pair if i not in room.fakes)
    stand_on(a, real, room)
    run(room, 0, 0.5)
    assert len(room.fakes) == len(room.level["tiptoe"])


def test_race_checkpoints_score_and_finishing_order_and_hurry():
    room, (a, b) = make_room("race")
    room.start_round(now=0)
    cps = room.level["checkpoints"]
    a.x, a.y = cps[1][0] + 10, STAND
    b.x, b.y = cps[0][0] + 10, STAND
    events = room.update(1.0)
    assert (a.progress, a.score, b.progress, b.score) == (2, 2, 1, 1)
    assert [e["n"] for e in events if e["t"] == "checkpoint"] == [2, 1]
    a.x = room.level["finish"] + 30
    events = room.update(2.0)
    assert a.done == 0 and a.score == FINISH_POINTS[0]
    assert any(e["t"] == "hurry" for e in events)
    assert room.round_ends == 2.0 + RACE_HURRY
    b.x = room.level["finish"] + 60
    events = room.update(3.0)
    assert b.done == 1 and b.score == FINISH_POINTS[1]
    assert room.state == "results"                  # everyone is home


def test_race_hammers_and_boulders_hit_and_swing():
    room, _ = make_room("race")
    h = room.level["hammers"][0]
    hx, hy, _ = hammer_head(h, 0.0)
    assert room.race_hazard(hx, hy, 0.0) is not None
    assert room.race_hazard(hx, hy - 200, 0.0) is None
    positions = {round(hammer_head(h, t / 10)[0]) for t in range(30)}
    assert max(positions) - min(positions) > 300     # it really swings
    b = room.level["boulders"][0]
    seen = [boulder_at(b, t / 10) for t in range(60)]
    xs = [s[0] for s in seen if s]
    assert xs and xs[0] > xs[-1]                      # rolls towards the start
    x, y = next(s for s in seen if s)
    assert room.race_hazard(x, y, seen.index((x, y)) / 10) is not None


def test_race_bots_get_whacked_respawn_at_checkpoints_and_finish():
    room, _ = make_room("race", humans=0, bots=4, seed=3)
    room.start_round(now=0)
    events, t = run(room, 0, 120)
    kinds = {e["t"] for e in events}
    assert {"whack", "checkpoint", "finish"} <= kinds
    assert room.state == "results" and t < 120
    assert sorted(p.score for p in room.players.values())[-1] == FINISH_POINTS[0]


def test_race_bot_falls_back_to_its_checkpoint():
    room, _ = make_room("race", humans=0, bots=1)
    room.start_round(now=0)
    (p,) = room.players.values()
    p.progress = 2
    x, y = room._respawn_point(p)
    assert abs(x - room.level["checkpoints"][1][1]) <= 25 and y == room.level["checkpoints"][1][2]


def test_bot_physics_ignores_fake_tiles_it_is_told_about():
    room, _ = make_room("race")
    i = room.level["tiptoe"][0][0]
    px, py, pw, _ = room.plats[i]
    body = Bot(room.level, random.Random(0))
    body.place(px + pw / 2, py - 80)
    for _ in range(10):
        body.physics(0.05, gone={i})
    assert body.stand != i and body.y > py


# -- Lava Tower --------------------------------------------------------------------
def test_tower_is_tall_and_lava_rises_then_stops_below_the_summit():
    L = ARENAS["tower"]
    summit_y = L["platforms"][L["summit"]][1]
    assert L["top"] < summit_y < -2000
    lava = L["lava"]
    assert lava_y(lava, 0) == lava_y(lava, lava["grace"]) == lava["start"]
    ys = [lava_y(lava, t) for t in range(0, 200, 5)]
    assert all(a >= b for a, b in zip(ys, ys[1:]))     # only ever rises
    assert ys[-1] == lava["stop"] > summit_y           # the summit stays dry
    speed = [a - b for a, b in zip(ys, ys[1:])]
    assert speed[8] > speed[2]                         # and speeds up


def test_tower_scores_metres_climbed_and_the_summit():
    room, (a, b) = make_room("tower")
    room.start_round(now=0)
    i = next(k for k, pl in enumerate(room.plats) if pl[1] == 500 - 400 and k not in room.level["crumbly"])
    stand_on(a, i, room)
    stand_on(b, 0, room)
    room.update(0.05)
    assert a.progress == 400 // METRE and a.score == a.progress
    stand_on(a, room.level["summit"], room)
    events = room.update(0.1)
    assert any(e["t"] == "summit" and e["id"] == a.id for e in events)
    assert a.done == 0 and a.score == a.progress + SUMMIT_BONUS[0]
    assert room.state == "playing"                     # b is still climbing


def test_tower_lava_knocks_out_and_credits_the_stomper():
    room2, (c, d) = make_room("tower")
    room2.start_round(now=0)
    stand_on(c, 0, room2)
    i = next(k for k, pl in enumerate(room2.plats) if pl[1] == 0 and k not in room2.level["crumbly"])
    stand_on(d, i, room2)
    c.hit_by, c.hit_at = d.id, 8.0
    events, _ = run(room2, 0, 12)
    ko = next(e for e in events if e["t"] == "ko")
    assert ko["id"] == c.id and ko["by"] == d.id and ko["pts"] == LAVA_KO
    assert c.out and d.bonus == LAVA_KO


def test_tower_round_ends_when_nobody_is_climbing():
    room, (a, b) = make_room("tower")
    room.start_round(now=0)
    stand_on(a, room.level["summit"], room)
    stand_on(b, 0, room)
    events, t = run(room, 0, 30)
    assert b.out and a.done == 0 and room.state == "results"
    assert t < 30


def test_tower_crumbly_ledges_fall_and_come_back():
    room, (a, _) = make_room("tower")
    room.start_round(now=0)
    i = room.level["crumbly"][0]
    stand_on(a, i, room)
    events, _ = run(room, 0, 1.0)
    assert i in room.gone and any(e["t"] == "crumble" and e["index"] == i for e in events)
    a.x, a.y = 480, room.plats[room.level["summit"]][1] - PH / 2  # get out of the way
    events, _ = run(room, 1.0, 5.0)
    assert i not in room.gone and any(e["t"] == "restore" and e["index"] == i for e in events)


def test_tower_bots_climb():
    room, _ = make_room("tower", humans=0, bots=4, seed=2)
    room.start_round(now=0)
    run(room, 0, 25)
    assert max(p.progress for p in room.players.values()) >= 20   # 1000 px up in 25 s
    assert all(p.y < HEIGHT for p in room.players.values())
