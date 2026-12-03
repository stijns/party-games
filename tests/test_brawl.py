"""Jump Rope, Bumper Brawl, Hex-A-Gone and the all-time scoreboard store."""

import random

from game import (ARENAS, CRUMBLE_START, FALL_Y, HEIGHT, KO_POINTS, PH, ROPE_FIRST, SURVIVOR_BONUS,
                  TILE_FUSE, Room)
from scoreboard import Scoreboard, player_key


def make_room(mode, humans=2, bots=0, seed=1):
    room = Room("TEST", rng=random.Random(seed))
    people = [room.add_player(f"p{i}", key=f"k{i}") for i in range(humans)]
    for _ in range(bots):
        room.add_bot()
    assert room.set_mode(mode)
    return room, people


def stand_on(p, i, dx=0.0, room=None):
    plats = room.plats if room else ARENAS["rope"]["platforms"]
    px, py, pw, _ = plats[i]
    p.x, p.y = px + pw / 2 + dx, py - PH / 2


def run(room, start, end, step=0.05):
    events, t = [], start
    while t < end and room.state == "playing":
        t += step
        events += room.update(t)
    return events, t


# -- Jump Rope ------------------------------------------------------------------
def test_rope_snags_whoever_is_on_its_level_and_scores_the_rest():
    room, (a, b) = make_room("rope")
    room.start_round(now=0)
    assert a.lives == 2
    events = room.update(ROPE_FIRST + 0.01)
    rope = next(e for e in events if e["t"] == "rope")
    assert rope["band"] == 0 and (rope["top"], rope["bottom"]) == ARENAS["rope"]["bands"][0]
    stand_on(a, 0)            # on the floor: in the way
    stand_on(b, 2)            # up on a platform: safe from a floor sweep
    events, t = run(room, ROPE_FIRST + 0.01, ROPE_FIRST + 6)
    snag = [e for e in events if e["t"] == "snag"]
    assert [e["id"] for e in snag] == [a.id] and a.lives == 1 and not a.out
    assert any(e["t"] == "rope_done" for e in events)
    assert a.score == 1 and b.score == 1


def test_rope_last_one_standing_wins():
    room, (a, b) = make_room("rope")
    room.start_round(now=0)
    a.lives = 1
    stand_on(a, 0)
    stand_on(b, 2)
    events, _ = run(room, 0, 10)
    assert a.out and room.state == "results"
    assert b.score == 1 + SURVIVOR_BONUS


# -- Bumper Brawl ------------------------------------------------------------------
def test_bumper_knockout_scores_for_whoever_shoved_you():
    room, (a, b) = make_room("bumper")
    room.start_round(now=0)
    stand_on(a, 0, dx=150, room=room)
    stand_on(b, 0, dx=170, room=room)
    events = room.update(0.05)
    shove = next(e for e in events if e["t"] == "shove")
    assert {shove["a"], shove["b"]} == {a.id, b.id}
    b.y = FALL_Y + 10           # into the pit
    events = room.update(0.5)
    ko = next(e for e in events if e["t"] == "ko")
    assert ko["id"] == b.id and ko["by"] == a.id and not ko["out"]
    assert a.score == KO_POINTS
    room.update(0.55)           # still falling: counted once
    assert a.score == KO_POINTS
    b.y = 100                   # respawned
    room.update(0.6)
    assert not b.falling


def test_bumper_stomp_hits_harder_and_sudden_death_knocks_out():
    room, (a, b) = make_room("bumper")
    room.start_round(now=0)
    b.x, b.y, a.x, a.y = 300, 405, 300, 360
    assert room.stomp(a.id, b.id, now=1)
    assert room.bonk_event(a.id, b.id)["power"] > 1
    events, _ = run(room, 1, 75)
    assert any(e["t"] == "sudden" for e in events)
    a.y = FALL_Y + 5            # jumped in alone: lose a point, and you're out
    events = room.update(75.1)
    ko = next(e for e in events if e["t"] == "ko")
    assert ko["by"] is None and ko["out"] and room.state == "results"


# -- Hex-A-Gone -------------------------------------------------------------------
def test_hex_tiles_fall_once_touched_and_never_come_back():
    room, (a, b) = make_room("crumble")
    room.start_round(now=0)
    assert len(room.plats) == 64 and all(h < 30 for *_, h in room.plats)
    stand_on(a, 2, room=room)
    stand_on(b, 5, room=room)
    events, t = run(room, 0, CRUMBLE_START - 0.2)
    assert not any(e["t"] == "crack" for e in events)     # a moment to look around first
    events, t = run(room, t, CRUMBLE_START + 0.1)
    assert {e["index"] for e in events if e["t"] == "crack"} == {2, 5}
    b.y = 50                    # b hops off: the tile still falls (touched is touched)
    events, t = run(room, t, CRUMBLE_START + TILE_FUSE + 0.2)
    assert {2, 5} <= set(room.gone) and sum(e["t"] == "crumble" for e in events) == 2
    assert room.platform_under(a) is None
    events, t = run(room, t, t + 20)
    assert 2 in room.gone and not any(e["t"] == "restore" for e in events)


def test_hex_falling_in_is_out():
    room, (a, b, c) = make_room("crumble", humans=3)
    room.start_round(now=0)
    a.y = HEIGHT + 100
    events = room.update(0.05)
    assert a.out and any(e["t"] == "ko" and e["out"] for e in events)
    b.y = HEIGHT + 100
    room.update(0.1)
    assert room.state == "results" and c.score >= SURVIVOR_BONUS


def test_bots_play_the_new_modes_without_crashing():
    for mode in ("rope", "bumper", "crumble"):
        room, _ = make_room(mode, humans=1, bots=4, seed=3)
        room.start_round(now=0)
        run(room, 0, 60)


# -- scoreboard ----------------------------------------------------------------------
def test_round_end_reports_humans_only(tmp_path):
    board = Scoreboard(tmp_path / "s.json")
    room, (a, b) = make_room("buttons", bots=1)
    room.on_round_end = board.record
    room.start_round(now=0)
    a.score, b.score = 3, 0
    room.tick(now=1000)
    assert board.rounds == 1 and set(board.players) == {"k0", "k1"}
    assert board.players["k0"]["stars"] == 3 and board.players["k1"]["rounds"] == 1
    assert board.players["k1"]["stars"] == 0


def test_solo_rounds_dont_count(tmp_path):
    board = Scoreboard(tmp_path / "s.json")
    room, (a,) = make_room("buttons", humans=1)
    room.on_round_end = board.record
    room.start_round(now=0)
    a.score = 9
    room.tick(now=1000)
    assert board.rounds == 0


def test_broken_scoreboard_file_is_kept_aside(tmp_path):
    (tmp_path / "s.json").write_text("{nope")
    board = Scoreboard(tmp_path / "s.json")
    assert board.players == {}
    assert list(tmp_path.glob("s.broken-*"))
    assert player_key("uid:x", "Ann ") == player_key("uid:x", "ann")


def test_per_game_board_handles_old_entries(tmp_path):
    board = Scoreboard(tmp_path / "s.json")
    # an entry from before per-game round counts were kept
    board.players["old"] = {"name": "Old", "stars": 9, "wins": 1, "podiums": 1, "rounds": 3,
                            "modes": {"rain": 1}, "best": {"rain": 40}}
    board.record("rain", [{"key": "new", "name": "New", "score": 50, "place": 0, "party": 3}])
    rows = board.top(mode="rain")["top"]
    assert [(r["name"], r["wins"], r["best"], r["played"]) for r in rows] == [
        ("New", 1, 50, 1), ("Old", 1, 40, None)]
    assert board.top(mode="crown")["top"] == []
