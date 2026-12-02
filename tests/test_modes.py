import random

from bots import Bot, build_graph, platform_below, shortest_path
from game import (LEVEL, LIVES, MAX_PLAYERS, MODES, PLATFORMS, PH, Room)


def make_room(mode, humans=2, bots=0, seed=1):
    room = Room("TEST", rng=random.Random(seed))
    people = [room.add_player(f"p{i}") for i in range(humans)]
    robots = [room.add_bot() for _ in range(bots)]
    assert room.set_mode(mode)
    return room, people, robots


def run(room, start, seconds, step=0.05):
    t, events = start, []
    while t < start + seconds and room.state == "playing":
        t += step
        events += room.update(t)
    return t, events


def test_mode_can_only_change_outside_a_round():
    room, _, _ = make_room("crown")
    assert room.mode == "crown"
    assert not room.set_mode("nope")
    room.start_round(now=0)
    assert not room.set_mode("rain")
    assert room.snapshot(0)["mode"] == "crown"


def test_bots_are_players_but_never_host_and_dont_keep_rooms():
    room = Room("TEST", rng=random.Random(2))
    bot = room.add_bot()
    assert bot.bot and room.host is None and not room.humans()
    human = room.add_player("Ann")
    assert room.host == human.id
    room.remove_player(human.id)
    assert room.host is None
    assert room.remove_bot() == bot.id and not room.players and not room.bots
    assert room.remove_bot() is None


def test_bots_fill_up_to_room_limit():
    room = Room("TEST", rng=random.Random(3))
    room.add_player("Ann")
    for _ in range(MAX_PLAYERS - 1):
        room.add_bot()
    assert len({p.name for p in room.players.values()}) == MAX_PLAYERS
    try:
        room.add_bot()
    except ValueError:
        pass
    else:
        raise AssertionError("room should be full")


def test_bot_moves_are_ignored_from_the_network():
    room, _, (bot,) = make_room("buttons", humans=1, bots=1)
    x, y = bot.x, bot.y
    room.move(bot.id, 1, 1)
    assert (bot.x, bot.y) == (x, y)


def test_level_graph_lets_bots_reach_every_platform():
    graph = build_graph(PLATFORMS)
    for a in range(len(PLATFORMS)):
        for b in range(len(PLATFORMS)):
            assert shortest_path(graph, a, b), (a, b)
    assert platform_below(PLATFORMS, 480, 110) == 7  # top platform
    assert platform_below(PLATFORMS, 480, 420) in (0, 1)  # over the pit


def test_bot_physics_lands_and_jumps():
    body = Bot(LEVEL, random.Random(0))
    body.place(100, 300)
    for _ in range(40):
        body.physics(0.05)
    assert body.ground and body.stand == 0 and body.y == PLATFORMS[0][1] - PH / 2
    body.want_jump = True
    body.physics(0.05)
    assert body.vy < 0 and not body.ground


def test_bots_collect_buttons():
    room, _, bots = make_room("buttons", humans=0, bots=3)
    room.start_round(now=0)
    _, events = run(room, 0, 30)
    assert any(e["t"] == "coin" for e in events)
    assert sum(b.score for b in bots) > 5
    assert any(e["t"] == "pos" for e in events)


def test_buttons_round_ends_on_the_clock():
    room, _, _ = make_room("buttons", humans=1, bots=1)
    room.start_round(now=0)
    t, events = run(room, 0, MODES["buttons"]["seconds"] + 1)
    assert room.state == "results"
    assert events[-1]["t"] == "state" and events[-1]["room"]["state"] == "results"


def test_hot_potato_passes_and_explodes():
    room, (a, b, c), _ = make_room("potato", humans=3)
    room.start_round(now=0)
    holder = room.players[room.bomb]
    others = [p for p in (a, b, c) if p is not holder]
    for i, p in enumerate((a, b, c)):
        p.x, p.y = 100 + 300 * i, 475
    # walk up to someone: the bomb moves to them (after the pass cooldown)
    room.update(0.1)
    assert room.bomb == holder.id
    holder.x, holder.y = others[0].x + 20, others[0].y
    events = room.update(1.0)
    assert room.bomb == others[0].id
    assert {"t": "bomb", "holder": others[0].id, "from": holder.id} in events
    # no instant pass-back
    assert room.bomb == others[0].id and not any(
        e["t"] == "bomb" for e in room.update(1.1))
    # fuse runs out: holder is out, everyone else scores, a new bomb appears
    victim = room.players[room.bomb]
    events = room.update(room.fuse_ends + 0.01)
    assert victim.out and victim.score == 0
    assert all(p.score == 1 for p in room.active())
    assert any(e["t"] == "boom" and e["id"] == victim.id for e in events)
    assert room.bomb in {p.id for p in room.active()}
    # second explosion leaves one player: round over, survivor wins
    events = room.update(room.fuse_ends + 0.01)
    assert room.state == "results"
    winner = max(room.players.values(), key=lambda p: p.score)
    assert not winner.out and winner.score == 2


def test_hot_potato_bomb_moves_on_when_holder_leaves():
    room, _, _ = make_room("potato", humans=3)
    room.start_round(now=0)
    old = room.bomb
    room.remove_player(old)
    events = room.update(0.5)
    assert room.bomb and room.bomb != old
    assert any(e["t"] == "bomb" for e in events)


def test_crown_hill_scores_while_standing_on_it_and_moves():
    room, (a, b), _ = make_room("crown")
    room.start_round(now=0)
    px, py, pw, _ = PLATFORMS[room.hill]
    a.x, a.y = px + pw / 2, py - PH / 2
    b.x, b.y = 5, 475
    if room.on_hill(b):  # pragma: no cover - floors are never the hill
        raise AssertionError
    t = 0.0
    for _ in range(45):
        t += 0.05
        room.update(t)
    assert a.score == 2 and b.score == 0
    first = room.hill
    events = room.update(room.hill_ends + 0.01)
    assert room.hill != first and {"t": "hill", "index": room.hill} in events


def test_stomps_only_steal_points_in_point_modes():
    for mode, steals in (("buttons", True), ("crown", True), ("potato", False), ("rain", False)):
        room, (a, b), _ = make_room(mode)
        room.start_round(now=0)
        b.score = 2
        a.x, a.y, b.x, b.y = 100, 300, 100, 340
        assert room.stomp(a.id, b.id, now=1)
        assert (b.score == 1) == steals, mode


def test_pencil_rain_hits_and_knocks_out():
    room, (a, b), _ = make_room("rain")
    room.start_round(now=0)
    a.x, a.y, b.x, b.y = 200, 475, 700, 475
    room.next_drop = 1e9  # place pencils by hand
    t = 0.0
    for hit in range(LIVES):
        room.drops["x"] = [200.0, a.y - 40, 300.0]
        t += 2.0  # past the grace period
        events = room.update(t)
        assert any(e["t"] == "hit" and e["id"] == a.id for e in events)
        assert a.lives == LIVES - hit - 1
    assert a.out
    # with only one left standing the round ends and the survivor gets a bonus
    assert room.state == "results"
    assert b.score > a.score


def test_pencil_rain_grace_period():
    room, (a, _), _ = make_room("rain")
    room.start_round(now=0)
    room.next_drop = 1e9
    a.x, a.y = 200, 475
    room.drops["x"] = [200.0, a.y, 300.0]
    room.update(1.0)
    room.drops["y"] = [200.0, a.y, 300.0]
    room.update(1.05)
    assert a.lives == LIVES - 1


def test_every_mode_runs_with_bots():
    for mode in MODES:
        room, _, bots = make_room(mode, humans=0, bots=4, seed=7)
        room.start_round(now=0)
        run(room, 0, MODES[mode]["seconds"] + 1)
        assert room.state == "results", mode
        assert any(b.score > 0 for b in bots), mode
        snap = room.snapshot(0)
        assert all(p["bot"] for p in snap["players"])
