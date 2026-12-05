"""Game groups, the 🎲 random pick and tournaments (four games in a row)."""

import json
import random

import pytest

from game import (GROUPS, MODES, TOUR_BREAK, TOUR_FIRST_DELAY, TOUR_GAMES, TOUR_POINTS, Room)
from scoreboard import Scoreboard
from server import ROOMS, make_app


def make_room(humans=2, bots=0, seed=1):
    room = Room("TEST", rng=random.Random(seed))
    people = [room.add_player(f"p{i}") for i in range(humans)]
    for _ in range(bots):
        room.add_bot()
    return room, people


def finish(room, scores, now):
    """End the current round with these scores ((player, score) pairs)."""
    for p, s in scores:
        p.score = s
    room.round_ends = now
    room.update(now)
    assert room.state == "results"


def test_every_game_is_in_exactly_one_group():
    seen = [m for g in GROUPS.values() for m in g["modes"]]
    assert sorted(seen) == sorted(MODES)
    for key, g in GROUPS.items():
        assert g["name"] and g["icon"]
        assert all(MODES[m]["group"] == key for m in g["modes"])


def test_random_pick_from_everything_or_one_group():
    room, _ = make_room(seed=3)
    picked = {room.pick_random() for _ in range(60)}
    assert len(picked) > 8                              # spreads over all the games
    for _ in range(20):
        before = room.mode
        mode = room.pick_random("survival")
        assert mode in GROUPS["survival"]["modes"] and mode != before and room.mode == mode
    spin = room.snapshot(0)["roulette"]
    assert spin["mode"] == room.mode and spin["pool"] == GROUPS["survival"]["modes"]
    seq = spin["seq"]
    room.pick_random("race")
    assert room.snapshot(0)["roulette"]["seq"] == seq + 1   # each spin shows once
    assert room.pick_random("nope") is None
    room.start_round(now=0)
    assert room.pick_random() is None                   # not during a round


def test_tournament_plays_four_games_and_crowns_a_champion():
    room, (ann, bob) = make_room(bots=1)
    ended = []
    room.on_tour_end = ended.append
    assert room.start_tour(["race", "?survival", None, "quiz"], now=0)
    tour = room.snapshot(0)["tour"]
    assert tour["i"] == 0 and tour["games"][0] == "race" and room.mode == "race"
    assert tour["nextIn"] == TOUR_FIRST_DELAY and not tour["final"]
    # while it runs the host can't pick games by hand or start another one
    assert not room.set_mode("crown") and room.pick_random() is None
    assert not room.start_tour(["crown"] * 4, now=0)

    # the first game starts by itself after the countdown
    events = room.update(TOUR_FIRST_DELAY - 0.05)
    assert room.state == "lobby"
    events = room.update(TOUR_FIRST_DELAY + 0.05)
    assert room.state == "playing" and any(e["t"] == "state" for e in events)
    t = TOUR_FIRST_DELAY + 1
    bot = next(p for p in room.players.values() if p.bot)

    finish(room, [(ann, 12), (bob, 10), (bot, 0)], t)
    tour = room.snapshot(t)["tour"]
    assert tour["i"] == 1 and tour["winners"][0] == ["p0"]
    assert tour["games"][1] in GROUPS["survival"]["modes"] and room.mode == tour["games"][1]
    assert room.snapshot(t)["roulette"]["mode"] == room.mode   # a random slot spins
    assert tour["nextIn"] == TOUR_BREAK
    assert {s["name"]: s["points"] for s in tour["standings"]} == {
        "p0": TOUR_POINTS[0], "p1": TOUR_POINTS[1], bot.name: 0}

    # the host may start the next game early; the countdown then stops
    room.start_round(now=t + 1)
    assert room.tour["next_at"] is None
    finish(room, [(ann, 0), (bob, 5), (bot, 5)], t + 2)                # a tie shares the place
    assert room.tour["winners"][1] == ["p1", bot.name]

    # an "any" slot avoids games and kinds we've had
    third = room.tour["games"][2]
    assert third not in room.tour["games"][:2]
    assert MODES[third]["group"] not in {MODES[g]["group"] for g in room.tour["games"][:2]}
    room.start_round(now=t + 3)
    finish(room, [(ann, 3), (bob, 1), (bot, 2)], t + 4)
    assert room.snapshot(t + 4)["tour"]["final"]
    assert room.mode == "quiz"
    room.start_round(now=t + 5)
    finish(room, [(ann, 0), (bob, 9), (bot, 1)], t + 6)                 # the final counts double

    tour = room.snapshot(t + 6)["tour"]
    assert tour["done"] and tour["nextIn"] is None
    pts = {s["name"]: s["points"] for s in tour["standings"]}
    assert pts["p0"] == TOUR_POINTS[0] + 0 + TOUR_POINTS[0] + 0
    assert pts["p1"] == TOUR_POINTS[1] + TOUR_POINTS[0] + TOUR_POINTS[2] + 2 * TOUR_POINTS[0]
    assert tour["champions"] == [bob.id]
    json.dumps(room.snapshot(t + 6))
    # humans without a scoreboard key aren't recorded
    assert ended == []

    # nothing starts by itself any more; picking a game clears the old standings
    room.update(t + 100)
    assert room.state == "results"
    assert room.set_mode("crown") and room.tour is None


def test_tournament_validates_slots_and_can_be_ended():
    room, _ = make_room()
    assert not room.start_tour(["nope", "?", "?", "?"], now=0)
    assert not room.start_tour("crown", now=0)  # not a list: nothing to play
    assert room.start_tour(["crown"], now=0)    # missing slots are random
    assert room.tour["slots"] == ["crown"] + ["?"] * (TOUR_GAMES - 1)
    assert room.end_tour() and room.tour is None and room.snapshot(0)["tour"] is None
    assert room.set_mode("rain")


def test_tournament_champions_get_a_cup_on_the_scoreboard(tmp_path):
    board = Scoreboard(tmp_path / "board.json")
    room, (ann, bob) = make_room()
    ann.key, bob.key = "k-ann", "k-bob"
    room.on_round_end, room.on_tour_end = board.record, board.record_tour
    room.start_tour(["crown", "rain", "paint", "star"], now=0)
    t = 0.0
    for _ in range(TOUR_GAMES):
        room.start_round(now=t)
        finish(room, [(ann, 5), (bob, 1)], t + 1)
        t += 2
    top = {r["name"]: r for r in Scoreboard(tmp_path / "board.json").top()["top"]}
    assert top["p0"]["cups"] == 1 and top["p0"]["tours"] == 1
    assert top["p1"]["cups"] == 0 and top["p1"]["tours"] == 1
    assert top["p0"]["rounds"] == TOUR_GAMES


@pytest.fixture
async def client(aiohttp_client, tmp_path):
    return await aiohttp_client(make_app(tmp_path))


async def next_state(ws):
    while True:
        msg = await ws.receive_json(timeout=3)
        if msg["t"] == "state":
            return msg["room"]


async def test_host_messages_for_random_and_tournament(client):
    a = await client.ws_connect("/ws")
    await a.send_json({"t": "create", "name": "Ann"})
    welcome = await a.receive_json()
    assert set(welcome["groups"]) == set(GROUPS) and welcome["tourGames"] == TOUR_GAMES
    assert all("group" in m for m in welcome["modes"].values())
    code = welcome["room"]["code"]

    await a.send_json({"t": "random", "group": "top"})
    room = await next_state(a)
    assert room["mode"] in GROUPS["top"]["modes"] and room["roulette"]["mode"] == room["mode"]

    await a.send_json({"t": "tour", "slots": ["paint", "?", "?battle", "?"]})
    room = await next_state(a)
    assert room["tour"]["games"][0] == "paint" and room["mode"] == "paint"

    # guests can't steer it
    b = await client.ws_connect("/ws")
    await b.send_json({"t": "join", "room": code, "name": "Bob"})
    await b.receive_json()
    await b.send_json({"t": "tourend"})
    await a.send_json({"t": "tourend"})
    room = await next_state(a)
    assert room["tour"] is None
    assert client.server.app[ROOMS][code].tour is None
    await a.close()
    await b.close()
