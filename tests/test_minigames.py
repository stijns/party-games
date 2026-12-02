"""Color Panic, Block Party and Star Chase."""

import random

from game import (BLOCKS_ON, BUMP_COOLDOWN, COLOR_FIRST, PH, PLATFORMS, STAR_GRACE,
                  SURVIVOR_BONUS, Room)


def make_room(mode, humans=2, bots=0, seed=1):
    room = Room("TEST", rng=random.Random(seed))
    people = [room.add_player(f"p{i}") for i in range(humans)]
    for _ in range(bots):
        room.add_bot()
    assert room.set_mode(mode)
    return room, people


def stand_on(p, i, dx=0.0):
    px, py, pw, _ = PLATFORMS[i]
    p.x, p.y = px + pw / 2 + dx, py - PH / 2


# -- Color Panic ----------------------------------------------------------------
def test_color_call_zaps_whoever_is_on_the_wrong_colour():
    room, (a, b, c) = make_room("color", humans=3)
    room.start_round(now=0)
    events = room.update(COLOR_FIRST + 0.01)
    call = next(e for e in events if e["t"] == "call")
    color = call["color"]
    assert call["panels"].count(color) == 3 and len(call["panels"]) == len(PLATFORMS)
    good = call["panels"].index(color)
    bad = next(i for i, k in enumerate(call["panels"]) if k != color)
    stand_on(a, good)
    stand_on(b, good, dx=10)
    stand_on(c, bad)
    events = room.update(room.call_ends + 0.1)
    zap = next(e for e in events if e["t"] == "zap")
    assert zap["out"] == [c.id] and set(zap["safe"]) == {a.id, b.id}
    assert c.out and not a.out and a.score == 1 and c.score == 0
    assert room.call_color is None and room.state == "playing"


def test_color_in_the_air_counts_the_platform_you_will_land_on():
    room, (a, _) = make_room("color")
    room.panels = [0] * len(PLATFORMS)
    stand_on(a, 0)
    a.y -= 80  # mid-jump above the floor
    assert room.standing_on(a) == 0
    a.x, a.y = 480, 520  # down in the pit
    assert room.standing_on(a) is None


def test_color_everybody_missing_knocks_nobody_out():
    room, (a, b) = make_room("color")
    room.start_round(now=0)
    room.update(COLOR_FIRST + 0.01)
    for p in (a, b):
        p.x, p.y = 480, 520  # in the pit
    events = room.update(room.call_ends + 0.1)
    zap = next(e for e in events if e["t"] == "zap")
    assert zap["out"] == [] and not a.out and not b.out


def test_color_last_one_standing_wins_and_calls_speed_up():
    room, (a, b) = make_room("color")
    room.start_round(now=0)
    first = room.call_seconds()
    room.update(COLOR_FIRST + 0.01)
    assert room.call_seconds() < first
    good = room.panels.index(room.call_color)
    bad = next(i for i, k in enumerate(room.panels) if k != room.call_color)
    stand_on(a, good)
    stand_on(b, bad)
    room.update(COLOR_FIRST + 10)
    assert room.state == "results" and a.score == 1 + SURVIVOR_BONUS
    assert a.party == 3


def test_color_latecomers_watch_as_ghosts():
    room, _ = make_room("color")
    room.start_round(now=0)
    assert room.add_player("late").out


# -- Block Party ----------------------------------------------------------------
def test_blocks_spawn_and_pay_out_when_bumped_from_below():
    room, (a, b) = make_room("blocks")
    room.start_round(now=0)
    assert len(room.blocks) == BLOCKS_ON
    bid, (x, y, _) = next(iter(room.blocks.items()))
    a.x, a.y = x, y + 40
    b.x, b.y = x + 300, y
    assert room.bump(b.id, bid, now=1) is None  # too far away
    hit = room.bump(a.id, bid, now=1)
    assert hit and hit["by"] == a.id and bid not in room.blocks
    assert a.score == max(0, hit["gain"])
    # a new block shows up after a moment
    events = room.update(1.05)
    assert not any(e["t"] == "blocks" for e in events)
    room.update(1 + 1.3)
    assert len(room.blocks) == BLOCKS_ON


def test_blocks_have_a_bump_cooldown_and_duds_cost_points():
    room, (a, _) = make_room("blocks", seed=4)
    room.start_round(now=0)
    a.score = 1
    gains = []
    t = 1.0
    for _ in range(40):
        room.blocks.clear()
        room.blocks["z"] = (300.0, 300.0, False)
        a.x, a.y = 300, 340
        hit = room.bump(a.id, "z", now=t)
        gains.append(hit["gain"])
        if hit["gain"] < 0:
            assert a.score >= 0 and a.last_bonked == t
        room.blocks["z"] = (300.0, 300.0, False)
        assert room.bump(a.id, "z", now=t + BUMP_COOLDOWN / 2) is None
        t += 2
    assert -2 in gains and any(g > 0 for g in gains)


def test_blocks_stomps_steal_points():
    room, (a, b) = make_room("blocks")
    room.start_round(now=0)
    b.score = 2
    a.x, a.y, b.x, b.y = 300, 400, 300, 450
    assert room.stomp(a.id, b.id, now=1)
    assert a.score == 1 and b.score == 1


def test_bots_hit_blocks():
    room, _ = make_room("blocks", humans=0, bots=3, seed=5)
    room.start_round(now=0)
    t, hits = 0.0, 0
    while room.state == "playing":
        t += 0.05
        hits += sum(e["t"] == "block" for e in room.update(t))
    assert hits >= 10


# -- Star Chase -------------------------------------------------------------------
def test_star_is_grabbed_scores_and_can_be_stolen():
    room, (a, b) = make_room("star")
    room.start_round(now=0)
    sx, sy = room.star
    a.x, a.y = sx, sy
    b.x, b.y = sx + 400 if sx < 480 else sx - 400, sy
    events = room.update(0.05)
    assert room.star_holder == a.id and room.star is None
    assert any(e["t"] == "star" and e["holder"] == a.id for e in events)
    t = 0.05
    while t < 1.3:
        t += 0.05
        room.update(t)
    assert a.score >= 1
    # stomping the holder during their grace period doesn't take the star
    b.x, b.y = a.x, a.y - 45
    assert room.stomp(b.id, a.id, now=0.5)
    assert room.star_holder == a.id
    a.last_bonked = -100
    assert room.stomp(b.id, a.id, now=STAR_GRACE + 1)
    assert room.star_holder == b.id
    assert room.bonk_event(b.id, a.id)["star"] == b.id


def test_star_drops_when_the_holder_falls_in_the_pit_and_rush_doubles():
    room, (a, _) = make_room("star")
    room.start_round(now=0)
    room.star, room.star_holder = None, a.id
    a.x, a.y = 480, 700
    events = room.update(1)
    assert room.star_holder is None and room.star is not None
    assert any(e["t"] == "star" and e.get("dropped") == a.id for e in events)
    events = room.update(room.round_ends - 19)
    assert room.star_rush and any(e["t"] == "rush" for e in events)
    snap = room.snapshot(1)
    assert snap["starRush"] and snap["star"] and snap["starHolder"] is None
