"""The games that aren't platformers: Boom Maze, Light Trails and Brain Blitz."""

import json
import random

import maze
import quiz
import trails
from game import ARENAS, ELIMINATION, GAMES, MODES, Room


def make_room(mode, humans=2, bots=0, seed=1):
    room = Room("TEST", rng=random.Random(seed))
    people = [room.add_player(f"p{i}") for i in range(humans)]
    for _ in range(bots):
        room.add_bot()
    assert room.set_mode(mode)
    return room, people


def run(room, start, end, step=0.05):
    events, t = [], start
    while t < end - 1e-9 and room.state == "playing":
        t += step
        events += room.update(t)
    return events, t


def kinds(events):
    return [e["k"] for e in events if e["t"] == "g"]


def test_non_platform_modes_are_registered():
    for mode in ("boom", "trails", "quiz"):
        assert mode in GAMES and MODES[mode]["view"] in ("top", "show")
        assert ARENAS[mode]["view"] == MODES[mode]["view"] and ARENAS[mode]["board"]
    assert "boom" in ELIMINATION
    room, _ = make_room("boom")
    assert room.snapshot(0)["game"] is None          # nothing until the round starts
    room.start_round(now=0)
    json.dumps(room.snapshot(0.5))                    # everything a client gets is JSON
    room._end_round()
    assert room.game is None


# -- Boom Maze -------------------------------------------------------------------
def put(p, c, r):
    p.x, p.y = maze.centre(c, r)


def boom_room(**kw):
    room, people = make_room("boom", **kw)
    room.start_round(now=0)
    g = room.game
    g.crates.clear()
    g.hidden.clear()
    return room, g, people


def test_boom_blast_is_a_cross_that_stops_at_pillars_and_crates():
    room, g, (a, b) = boom_room()
    g.crates = {(5, 1), (3, 3)}
    cells = set(g.blast_cells(3, 1, 3))
    assert {(3, 1), (2, 1), (1, 1), (4, 1), (5, 1), (3, 2), (3, 3)} == cells
    assert (6, 1) not in cells and (0, 1) not in cells   # past the crate / the wall
    # (2, 2) is a pillar and (0, 2) / (1, 0) are the outer wall
    assert set(g.blast_cells(1, 2, 3)) == {(1, 2), (1, 1), (1, 3), (1, 4), (1, 5)}


def test_boom_bombs_break_crates_hurt_rivals_and_score():
    room, g, (a, b) = boom_room()
    g.crates = {(5, 1)}
    g.hidden = {(5, 1): "fire"}
    put(a, 3, 1)
    ev = room.game_msg(a.id, {"t": "g", "k": "bomb"}, now=1.0)
    assert ev and ev[0]["k"] == "bomb" and ev[0]["reach"] == 2
    assert room.game_msg(a.id, {"t": "g", "k": "bomb"}, now=1.1) == []   # one bomb at a time
    put(a, 1, 3)                                        # stepped aside, round the corner
    put(b, 4, 1)                                        # in the line of fire
    events, t = run(room, 1.0, 1.0 + maze.FUSE + 0.1)
    assert "blast" in kinds(events)
    hurt = next(e for e in events if e["t"] == "g" and e["k"] == "hurt")
    assert hurt["id"] == b.id and hurt["by"] == a.id and b.lives == maze.LIVES - 1 and not b.out
    assert a.score == maze.CRATE_POINTS + maze.HIT_POINTS and a.lives == maze.LIVES
    assert (5, 1) not in g.crates and g.items[(5, 1)] == "fire"   # the crate dropped a power-up
    # flames last a moment, but you can't be hurt twice in a row
    events, t = run(room, t, t + 0.3)
    assert "hurt" not in kinds(events)
    put(a, 5, 1)                                        # grab the power-up
    events, t = run(room, t, t + 0.6)
    got = next(e for e in events if e["t"] == "g" and e["k"] == "got")
    assert got["id"] == a.id and g.stat(a.id)["fire"] == 3


def test_boom_chain_reaction_and_knockout_ends_the_round():
    room, g, (a, b) = boom_room()
    b.lives = 1
    put(a, 1, 1)
    room.game_msg(a.id, {"t": "g", "k": "bomb"}, now=1.0)
    g.stat(a.id)["bomb"] = 2
    put(a, 3, 1)
    room.game_msg(a.id, {"t": "g", "k": "bomb"}, now=2.0)   # set off early by the first one
    put(a, 7, 3)
    put(b, 5, 1)
    events, t = run(room, 2.0, 1.0 + maze.FUSE + 0.1)
    blast = next(e for e in events if e["t"] == "g" and e["k"] == "blast")
    assert len(blast["at"]) == 2 and not g.bombs
    assert b.out
    assert any(e["t"] == "g" and e["k"] == "last" and e["id"] == a.id for e in events)
    events, t = run(room, t, t + 2)
    assert room.state == "results" and a.score >= maze.HIT_POINTS + maze.LAST_BONUS


def test_boom_hurry_up_closes_the_maze_from_the_outside_in():
    assert maze.SPIRAL[0] == (1, 1) and len(set(maze.SPIRAL)) == len(maze.SPIRAL)
    assert all(not maze.pillar(*c) for c in maze.SPIRAL)
    room, g, (a, b) = boom_room()
    put(a, 1, 1)
    put(b, 8, 4 - 1)
    start = g.hurry_at
    events, t = run(room, 0, start + 2.0 + maze.CLOSE_EVERY * 0.5)
    assert "hurry" in kinds(events) and (1, 1) in g.closed
    assert a.out and not b.out                     # flattened by the first block
    assert g.blocked(1, 1) and (1, 1) not in g.blast_cells(1, 2, 3)


def test_bots_play_boom_maze_and_mostly_dodge_their_own_bombs():
    own = other = 0
    for seed in range(6):
        room, _ = make_room("boom", humans=0, bots=4, seed=seed)
        room.start_round(now=0)
        events, _ = run(room, 0, 90)
        hurts = [e for e in events if e["t"] == "g" and e["k"] == "hurt" and e["by"]]
        own += sum(1 for e in hurts if e["by"] == e["id"])
        other += sum(1 for e in hurts if e["by"] != e["id"])
        assert any(e["t"] == "pos" for e in events)
        assert sum(p.score for p in room.players.values()) > 0
    assert own < other * 1.5, (own, other)


# -- Light Trails ----------------------------------------------------------------
def test_trails_heat_countdown_then_riders_move_and_leave_trails():
    room, (a, b) = make_room("trails")
    room.start_round(now=0)
    g = room.game
    assert g.phase == "ready" and len(g.riders) == 2
    events, t = run(room, 0, trails.READY + 0.5)
    assert "go" in kinds(events) and "mv" in kinds(events)
    ra = g.riders[a.id]
    assert len(g.trails[a.id]) > 3 and g.grid[(ra.c, ra.r)] == a.id


def test_trails_turns_ignore_u_turns_and_walls_crash_you():
    room, (a, b) = make_room("trails")
    room.start_round(now=0)
    g = room.game
    run(room, 0, trails.READY + 0.05)
    ra = g.riders[a.id]
    d0 = ra.d
    room.game_msg(a.id, {"t": "g", "k": "turn", "d": (d0 + 2) % 4}, now=trails.READY + 0.05)
    room.game_msg(a.id, {"t": "g", "k": "turn", "d": (d0 + 1) % 4}, now=trails.READY + 0.05)
    run(room, trails.READY + 0.05, trails.READY + 0.3)
    assert ra.d == (d0 + 1) % 4                     # the U-turn was skipped
    # point a at the nearest wall and let it ride
    ra.d = 0
    events, t = [], trails.READY + 0.3
    while "heat_over" not in kinds(events):
        t += 0.05
        events += room.update(t)
    crash = next(e for e in events if e["t"] == "g" and e["k"] == "crash")
    assert crash["id"] == a.id and crash["into"] is None and a.out
    assert b.score == trails.CRASH_POINTS + trails.HEAT_BONUS  # outlived a, and won the heat
    over = next(e for e in events if e["t"] == "g" and e["k"] == "heat_over")
    assert over["winner"] == b.id


def test_trails_head_on_crashes_both_and_a_new_heat_starts():
    room, (a, b) = make_room("trails")
    room.start_round(now=0)
    g = room.game
    g.grid.clear()
    g.riders[a.id] = trails.Rider(10, 10, 1)
    g.riders[b.id] = trails.Rider(12, 10, 3)
    g.phase = "run"
    events, t = run(room, 0, 0.3)
    crashes = [e["id"] for e in events if e["t"] == "g" and e["k"] == "crash"]
    assert set(crashes) == {a.id, b.id} and a.score == b.score == 0
    assert "heat_over" in kinds(events)
    events, t = run(room, t, t + trails.REST + 0.1)
    heat = next(e for e in events if e["t"] == "g" and e["k"] == "heat")
    assert heat["heat"] == 2 and not a.out and not b.out and g.phase == "ready"


def test_trails_boost_recharges():
    room, (a, _) = make_room("trails")
    room.start_round(now=0)
    run(room, 0, trails.READY + 0.1)
    now = trails.READY + 0.1
    assert room.game_msg(a.id, {"t": "g", "k": "boost"}, now=now)[0]["k"] == "boost"
    assert room.game_msg(a.id, {"t": "g", "k": "boost"}, now=now + 1) == []
    assert room.game_msg(a.id, {"t": "g", "k": "boost"}, now=now + trails.BOOST_EVERY + 0.1)


def test_bots_ride_light_trails_for_several_heats():
    room, _ = make_room("trails", humans=0, bots=4, seed=3)
    room.start_round(now=0)
    events, t = run(room, 0, 101)
    assert kinds(events).count("heat_over") >= 3
    assert room.state == "results"
    assert sum(p.score for p in room.players.values()) > 10


# -- Brain Blitz -----------------------------------------------------------------
def test_every_quiz_question_has_four_options_and_one_right_answer():
    rng = random.Random(5)
    for _ in range(30):
        for kind in quiz.KINDS:
            q = quiz.make_question(rng, kind)
            assert len(q["opts"]) == 4 and q["len"] > 0 and q["prompt"]
            json.dumps(q)
            if kind == "draw":
                assert q["answer"] == -1 and q["green"] > 1
                continue
            assert len(set(q["opts"])) == 4, q
            assert 0 <= q["answer"] < 4
    q = quiz.make_question(random.Random(1), "count")
    target = q["prompt"].split()[2]
    assert str(sum(1 for e in q["data"]["parade"] if e[0] == target)) == q["opts"][q["answer"]]
    q = quiz.make_question(random.Random(2), "dice")
    assert q["opts"][q["answer"]] == str(sum(q["data"]["dice"]))
    q = quiz.make_question(random.Random(3), "bigger")
    assert q["opts"][q["answer"]] == str(max(int(o) for o in q["opts"]))
    assert q["data"]["sizes"][q["answer"]] == min(q["data"]["sizes"])   # drawn the smallest


def first_question(room):
    events, t = run(room, 0, 1.1)
    q = next(e for e in events if e["t"] == "g" and e["k"] == "q")
    return q, t


def test_quiz_right_answers_score_and_the_fastest_score_extra():
    room, (a, b, c) = make_room("quiz", humans=3)
    room.start_round(now=0)
    room.game.kinds[0] = "math"
    q, t = first_question(room)
    assert "answer" not in q                           # secret until the reveal
    right = room.game.q["answer"]
    wrong = (right + 1) % 4
    opens = t + q["opensIn"]
    assert room.game_msg(a.id, {"t": "g", "k": "answer", "a": right}, now=opens - 0.5) == []  # too early
    assert room.game_msg(a.id, {"t": "g", "k": "answer", "a": right}, now=opens + 0.5)
    assert room.game_msg(a.id, {"t": "g", "k": "answer", "a": wrong}, now=opens + 0.6) == []  # locked in
    room.game_msg(b.id, {"t": "g", "k": "answer", "a": right}, now=opens + 1.0)
    room.game_msg(c.id, {"t": "g", "k": "answer", "a": wrong}, now=opens + 1.2)
    events, t = run(room, opens + 1.2, opens + 2)      # everyone's in: the reveal comes quickly
    rev = next(e for e in events if e["t"] == "g" and e["k"] == "reveal")
    assert rev["answer"] == right and rev["picks"][c.id] == wrong
    assert a.score == quiz.RIGHT + quiz.FAST[0] and b.score == quiz.RIGHT + quiz.FAST[1] and c.score == 0


def test_quiz_quick_draw_punishes_jumping_the_gun():
    room, (a, b, c) = make_room("quiz", humans=3)
    room.start_round(now=0)
    room.game.kinds[0] = "draw"
    q, t = first_question(room)
    green_at = t + q["opensIn"] + room.game.q["green"]
    ev = room.game_msg(a.id, {"t": "g", "k": "answer", "a": 0}, now=green_at - 0.5)
    assert ev[0]["k"] == "early"
    events, t = run(room, t, green_at + 0.05)
    assert "green" in kinds(events)
    room.game_msg(c.id, {"t": "g", "k": "answer", "a": 2}, now=t + 0.2)
    room.game_msg(b.id, {"t": "g", "k": "answer", "a": 1}, now=t + 0.3)
    room.game_msg(a.id, {"t": "g", "k": "answer", "a": 0}, now=t + 0.35)  # still locked out
    events, t = run(room, t, t + 1)
    rev = next(e for e in events if e["t"] == "g" and e["k"] == "reveal")
    assert rev["early"] == [a.id] and a.score == 0
    assert c.score == quiz.DRAW_POINTS[0] and b.score == quiz.DRAW_POINTS[1]


def test_a_whole_quiz_with_bots_ends_after_the_last_question():
    room, _ = make_room("quiz", humans=1, bots=3, seed=4)
    room.start_round(now=0)
    events, t = run(room, 0, 200)
    assert kinds(events).count("q") == quiz.QUESTIONS == kinds(events).count("reveal")
    assert room.state == "results" and t < MODES["quiz"]["seconds"]
    assert sum(p.score for p in room.players.values() if p.bot) > 10
