"""Perfect Match, Block Party, Star Chase, Micro Mayhem, Snowball Fight, Paint Party."""

import random

from game import (BALL_SPEED, BLOCKS_ON, BUMP_COOLDOWN, COLOR_FIRST, DROP_SECONDS, FALL_Y,
                  MICRO_INTRO, MICRO_LIVES, PH, STAR_GRACE, SURVIVOR_BONUS, THROW_COOLDOWN, Room)


def make_room(mode, humans=2, bots=0, seed=1):
    room = Room("TEST", rng=random.Random(seed))
    people = [room.add_player(f"p{i}") for i in range(humans)]
    for _ in range(bots):
        room.add_bot()
    assert room.set_mode(mode)
    return room, people


def stand_on(p, i, dx=0.0, room=None):
    px, py, pw, _ = room.plats[i]
    p.x, p.y = px + pw / 2 + dx, py - PH / 2


def run(room, start, end, step=0.05):
    events, t = [], start
    while t < end - 1e-9 and room.state == "playing":
        t += step
        events += room.update(t)
    return events, t


# -- Perfect Match ----------------------------------------------------------------
def test_perfect_match_shows_then_drops_the_wrong_tiles():
    room, (a, b, c) = make_room("color", humans=3)
    room.start_round(now=0)
    events = room.update(COLOR_FIRST + 0.01)
    call = next(e for e in events if e["t"] == "call")
    color = call["color"]
    assert call["panels"].count(color) == 4 and len(call["panels"]) == len(room.plats) == 12
    assert 0 < call["show"] < call["in"]            # memorise first, then the call
    good = call["panels"].index(color)
    bad = next(i for i, x in enumerate(call["panels"]) if x != color)
    for p, i in ((a, good), (b, good), (c, bad)):
        stand_on(p, i, room=room)
    events, t = run(room, COLOR_FIRST + 0.01, COLOR_FIRST + call["in"] + 0.05)
    zap = next(e for e in events if e["t"] == "zap")
    assert set(zap["safe"]) == {a.id, b.id} and bad in zap["dropped"] and good not in zap["dropped"]
    assert a.score == 1 and not c.out                # c is only out once they actually fall
    assert room.standing_on(c) != bad
    c.y = FALL_Y + 10
    events, t = run(room, t, t + 0.1)
    assert c.out and any(e["t"] == "ko" and e["id"] == c.id for e in events)
    events, t = run(room, t, t + DROP_SECONDS + 0.1)
    assert not room.gone and any(e["t"] == "restore" for e in events)


def test_perfect_match_in_the_air_counts_the_tile_you_will_land_on():
    room, (a, _) = make_room("color")
    room.panels = [0] * len(room.plats)
    stand_on(a, 0, room=room)
    assert room.standing_on(a) == 0
    a.y -= 60   # mid-jump over tile 0
    assert room.standing_on(a) == 0


def test_perfect_match_everybody_missing_drops_nothing():
    room, (a, b) = make_room("color")
    room.start_round(now=0)
    events = room.update(COLOR_FIRST + 0.01)
    call = next(e for e in events if e["t"] == "call")
    bad = next(i for i, x in enumerate(call["panels"]) if x != call["color"])
    stand_on(a, bad, room=room)
    stand_on(b, bad, dx=10, room=room)
    events, _ = run(room, COLOR_FIRST, COLOR_FIRST + call["in"] + 0.1)
    zap = next(e for e in events if e["t"] == "zap")
    assert zap["dropped"] == [] and not room.gone and not a.out and not b.out


def test_perfect_match_calls_speed_up():
    room, _ = make_room("color")
    first = room.call_seconds(), room.show_seconds()
    room.calls = 10
    assert room.call_seconds() < first[0] and room.show_seconds() < first[1]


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
    a.x, a.y = 480, 700   # in the moon base's pit
    events = room.update(1)
    assert room.star_holder is None and room.star is not None
    assert any(e["t"] == "star" and e.get("dropped") == a.id for e in events)
    events = room.update(room.round_ends - 19)
    assert room.star_rush and any(e["t"] == "rush" for e in events)
    snap = room.snapshot(1)
    assert snap["starRush"] and snap["star"] and snap["starHolder"] is None


# -- Micro Mayhem -------------------------------------------------------------------
def test_micro_freeze_and_verdict():
    room, (a, b) = make_room("micro")
    room.start_round(now=0)
    assert a.lives == MICRO_LIVES
    events, t = run(room, 0, 1.6)
    m = next(e for e in events if e["t"] == "micro")
    room.micro["kind"] = "freeze"      # force a FREEZE!
    stand_on(a, 0, room=room)
    stand_on(b, 0, dx=200, room=room)
    events, t = run(room, t, room.micro["starts"] + 0.5)
    b.x += 40                          # b moves during the freeze
    events, t = run(room, t, room.micro["ends"] + 0.05) if room.micro else (events, t)
    verdict = next(e for e in events if e["t"] == "verdict")
    assert verdict["pass"] == [a.id] and verdict["fail"] == [b.id]
    assert a.score == 1 and b.lives == MICRO_LIVES - 1
    assert m["intro"] == MICRO_INTRO and m["len"] > 0


def test_micro_everyone_failing_costs_nobody_and_last_one_standing_wins():
    room, (a, b) = make_room("micro")
    room.start_round(now=0)
    run(room, 0, 1.6)
    room.micro["kind"] = "high"        # nobody is up high
    for p in (a, b):
        stand_on(p, 0, room=room)
    events, t = run(room, 1.6, room.micro["ends"] + 0.05)
    verdict = next(e for e in events if e["t"] == "verdict")
    assert verdict["fail"] == [] and a.lives == b.lives == MICRO_LIVES
    b.lives = 1
    events, t = run(room, t, t + 2)
    room.micro["kind"] = "left"
    a.x, b.x = 100, 800
    events, t = run(room, t, room.micro["ends"] + 0.05)
    assert b.out and room.state == "results" and a.score >= 1 + SURVIVOR_BONUS


def test_micro_stomp_counts_as_done():
    room, (a, b) = make_room("micro")
    room.start_round(now=0)
    run(room, 0, 1.6)
    room.micro["kind"] = "stomp"
    t = room.micro["starts"] + 0.1
    room.update(t)
    b.x, b.y, a.x, a.y = 300, 475, 300, 430
    assert room.stomp(a.id, b.id, now=t)
    assert a.id in room.micro["done"] and b.id not in room.micro["done"]


# -- Snowball Fight -------------------------------------------------------------------
def test_snowballs_fly_hit_and_score():
    room, (a, b) = make_room("snowball")
    room.start_round(now=0)
    stand_on(a, 0, dx=-200, room=room)
    stand_on(b, 0, dx=0, room=room)
    ball = room.throw(a.id, now=1, f=1)
    assert ball and ball["vx"] == BALL_SPEED and ball["by"] == a.id
    assert room.throw(a.id, now=1 + THROW_COOLDOWN / 2) is None        # cooldown
    events, t = run(room, 1, 1.6)
    splat = next(e for e in events if e["t"] == "splat")
    assert splat["hit"] == b.id and splat["by"] == a.id and a.score == 1
    assert not room.balls
    # a ball thrown backwards at nobody hits a wall or leaves the stage, and scores nothing
    assert room.throw(a.id, now=t + 1, f=-1)
    run(room, t + 1, t + 3)
    assert a.score == 1 and not room.balls


def test_snowball_platforms_are_cover():
    room, (a, b) = make_room("snowball")
    room.start_round(now=0)
    a.x, a.y = 130, 300                 # above the left fort platform (40..220, y=380)
    b.x, b.y = 130, 475                 # under it
    room.balls["x"] = [130.0, 340.0, 0.0, 300.0, a.id]   # dropping straight down onto it
    events, _ = run(room, 0, 0.5)
    assert any(e["t"] == "splat" and not e.get("hit") for e in events) and b.id and a.score == 0


# -- Paint Party ----------------------------------------------------------------------
def test_paint_claims_cells_and_stomps_splash():
    room, (a, b) = make_room("paint")
    room.start_round(now=0)
    stand_on(a, 0, dx=-300, room=room)
    stand_on(b, 0, dx=300, room=room)
    events = room.update(0.05)
    paint = next(e for e in events if e["t"] == "paint")
    assert len(paint["cells"]) == 2 and a.score == 1 and b.score == 1
    for dx in range(0, 200, 20):     # a walks along and paints a trail
        a.x += 20
        room.update(0.1 + dx / 1000)
    assert a.score > 5
    b.x, b.y, a.x, a.y = a.x, 475, a.x, 430      # b lands... no: a stomps b
    a.y = b.y - 45
    before = b.score
    assert room.stomp(a.id, b.id, now=1)
    assert room.bonk_event(a.id, b.id)["paint"]
    assert a.score >= before


def test_bots_play_every_mode_without_crashing():
    from game import MODES
    for mode in MODES:
        room, _ = make_room(mode, humans=1, bots=3)
        room.start_round(now=0)
        run(room, 0, 40)
