import random

from bots import Bot, build_graph, platform_below, shortest_path
from game import (ARENAS, FRENZY_COINS, FRENZY_SECONDS, GOLD_VALUE, LEVEL, LIVES,
                  MAX_PLAYERS, MODES, PLATFORMS, PH, SHELTER_HP, SIZZLE_SECONDS, WAVE_FIRST, WAVE_GAP,
                  Room)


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


def test_every_arena_lets_bots_reach_every_platform():
    assert set(ARENAS) == set(MODES)
    for mode, arena in ARENAS.items():
        plats = arena["platforms"]
        graph = build_graph(plats, arena["physics"])
        for a in range(len(plats)):
            for b in range(len(plats)):
                assert shortest_path(graph, a, b), (mode, a, b)
        assert len(arena["spawns"]) >= 1 and arena["spots"]


def test_platform_below():
    plats = ARENAS["blocks"]["platforms"]
    assert platform_below(plats, 480, 110) == 7  # top platform
    assert platform_below(plats, 480, 420) in (0, 1)  # the floor


def test_bot_physics_springs_belts_ice_and_wrap():
    rng = random.Random(0)
    body = Bot(ARENAS["potato"], rng)          # springs
    x, y, w, power = ARENAS["potato"]["pads"][0]
    body.place(x + w / 2, 400)
    for _ in range(20):
        body.physics(0.05)
        if body.vy < 0:
            break
    assert body.vy < -900                       # launched
    body = Bot(ARENAS["blocks"], rng)          # conveyor floor
    body.place(100, 470)
    for _ in range(20):
        body.physics(0.05)
    assert body.ground and body.x > 150         # carried right without walking
    body = Bot(ARENAS["buttons"], rng)         # the screen wraps
    body.place(20, 470)
    body.dir = -1
    for _ in range(10):
        body.physics(0.05)
    assert body.x > 800
    ice, plain = Bot(ARENAS["crown"], rng), Bot(ARENAS["rope"], rng)
    for b in (ice, plain):
        b.place(480, 470)
        for _ in range(10):
            b.physics(0.05)
        b.vx, b.dir = 300.0, 0
        x0 = b.x
        for _ in range(10):
            b.physics(0.05)
        b.slide = b.x - x0
    assert ice.slide > 2 * plain.slide          # slippery


def test_bot_physics_lands_and_jumps():
    body = Bot(LEVEL, random.Random(0))
    body.place(200, 300)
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
    px, py, pw, _ = room.plats[room.hill]
    a.x, a.y = px + pw / 2, py - PH / 2
    b.x, b.y = 5, 475
    if room.on_hill(b):  # pragma: no cover - floors are never the hill
        raise AssertionError
    t = 0.0
    for _ in range(45):
        t += 0.05
        room.update(t)
    # alone on the hill: King, double points
    assert a.score == 4 and b.score == 0 and room.king == a.id
    # share the hill: one point a second each, no King
    b.x, b.y = a.x + 20, a.y
    events = room.update(t + 0.05)
    assert room.king is None and {"t": "king", "id": None, "count": 2} in events
    for _ in range(20):
        t += 0.05
        room.update(t + 0.05)
    assert a.score == 5 and b.score == 1
    # the next platform is announced before the crown moves there
    first = room.hill
    events = room.update(room.hill_ends - 1)
    soon = next(e for e in events if e["t"] == "hill_soon")
    assert soon["index"] != first and room.hill_next == soon["index"]
    events = room.update(room.hill_ends + 0.01)
    assert room.hill == soon["index"] and {"t": "hill", "index": room.hill} in events


def test_hot_potato_sizzles_before_it_pops():
    room, _, _ = make_room("potato", humans=3)
    room.start_round(now=0)
    for p in room.players.values():  # keep everyone apart
        p.x, p.y = 100 + 300 * list(room.players).index(p.id), 475
    assert not any(e["t"] == "sizzle" for e in room.update(room.fuse_ends - SIZZLE_SECONDS - 1))
    events = room.update(room.fuse_ends - SIZZLE_SECONDS + 0.1)
    assert {"t": "sizzle", "holder": room.bomb} in events and room.snapshot(0)["sizzling"]
    assert not any(e["t"] == "sizzle" for e in room.update(room.fuse_ends - 1))


def test_golden_buttons_and_frenzy():
    room, (a, _), _ = make_room("buttons")
    room.start_round(now=0)
    cid, (cx, cy) = next(iter(room.coins.items()))
    room.golden = {cid}
    a.x, a.y = cx, cy
    assert room.grab(a.id, cid) and a.score == GOLD_VALUE and not room.golden
    for p in room.players.values():  # out of the way: buttons never spawn next to people
        p.x, p.y = 480, -150
    events = room.update(MODES["buttons"]["seconds"] - FRENZY_SECONDS + 0.1)
    assert any(e["t"] == "frenzy" for e in events)
    assert room.frenzy and len(room.coins) == FRENZY_COINS


def test_buttons_never_spawn_next_to_a_player():
    room, (a, b), _ = make_room("buttons")
    room.start_round(now=0)
    for _ in range(30):
        cid, (cx, cy) = next(iter(room.coins.items()))
        a.x, a.y = cx, cy
        assert room.grab(a.id, cid)
        room.fill_coins()
        for x, y in room.coins.values():
            for p in (a, b):
                assert (p.x - x) ** 2 + (p.y - y) ** 2 >= 90 ** 2


def test_stomp_knocks_bots_away():
    room, (a,), (bot,) = make_room("buttons", humans=1, bots=1)
    room.start_round(now=0)
    body = room.bots[bot.id]
    body.place(200, 475)
    bot.x, bot.y = 200, 475
    a.x, a.y = 190, 435
    assert room.stomp(a.id, bot.id, now=1)
    event = room.bonk_event(a.id, bot.id)
    assert event["dir"] == 1 and event["stole"] is False
    assert body.vx > 300 and body.vy < 0


def test_party_points_add_up_across_rounds():
    room, (a, b, c, d), _ = make_room("buttons", humans=4)
    for _ in range(2):
        room.start_round(now=0)
        a.score, b.score, c.score, d.score = 5, 5, 2, 0
        room.tick(now=1000)
    # a and b tie for first, c is third (no second place), d scored nothing
    assert (a.party, b.party, c.party, d.party) == (6, 6, 2, 0)
    assert room.snapshot(0)["players"][0]["party"] == 6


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
        room.drops["x"] = [200.0, a.y - 40, 300.0, False]
        t += 2.0  # past the grace period
        events = room.update(t)
        assert any(e["t"] == "hit" and e["id"] == a.id for e in events)
        assert a.lives == LIVES - hit - 1
    assert a.out
    # with only one left standing the round ends and the survivor gets a bonus
    assert room.state == "results"
    assert b.score > a.score


def test_pencil_rain_shelters_catch_pencils_until_they_break():
    room, (a, b), _ = make_room("rain")
    room.start_round(now=0)
    room.next_drop = room.next_wave = 1e9
    sx, sy, sw, _ = room.plats[1]
    a.x, a.y = sx + sw / 2, 475                   # under the first shelter
    b.x, b.y = 900, 475
    assert room.sheltered(a.x, a.y) and not room.sheltered(b.x, b.y)
    t = 0.0
    for k in range(SHELTER_HP):
        room.drops[f"x{k}"] = [a.x, sy - 30, 600.0, False]
        t += 0.2
        events = room.update(t)
        assert any(e["t"] == "thunk" for e in events) and a.lives == LIVES
    assert 1 in room.gone and any(e["t"] == "crumble" and e["index"] == 1 for e in events)
    assert not room.sheltered(a.x, a.y)
    room.drops["heavy"] = [b.x, b.y - 80, 300.0, True]   # wave pencils go through anything
    events = room.update(t + 0.2)
    assert any(e["t"] == "hit" and e["id"] == b.id for e in events)
    events = room.update(t + 8)
    assert 1 not in room.gone and room.shelter_hp[1] == SHELTER_HP


def test_pencil_rain_waves_leave_a_gap():
    room, (a, b), _ = make_room("rain")
    room.start_round(now=0)
    room.next_drop = 1e9
    a.x, a.y, b.x, b.y = 20, 475, 940, 475
    events = room.update(WAVE_FIRST + 0.01)
    wave = next(e for e in events if e["t"] == "wave")
    xs = [e["x"] for e in events if e["t"] == "drop"]
    assert len(xs) > 15
    assert all(abs(x - wave["gap"]) > WAVE_GAP / 2 for x in xs)
    assert any(abs(x - wave["gap"]) < WAVE_GAP / 2 + 40 for x in xs)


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
