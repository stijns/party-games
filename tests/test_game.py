import random

from game import (ARENAS, MAX_COINS, MAX_PLAYERS, ROUND_SECONDS, Room,
                  clean_name, new_room_code)


def make_room(n=2):
    room = Room("TEST", rng=random.Random(1))
    players = [room.add_player(f"p{i}") for i in range(n)]
    return room, players


def test_room_codes_are_unique_and_readable():
    rng = random.Random(0)
    codes = set()
    for _ in range(200):
        code = new_room_code(codes, rng)
        assert len(code) == 4 and code.isalpha() and code.isupper()
        assert "I" not in code and "O" not in code
        codes.add(code)
    assert len(codes) == 200


def test_clean_name():
    assert clean_name("  ") == "Player"
    assert clean_name(None) == "Player"
    assert clean_name("x" * 40) == "x" * 16
    assert clean_name("a\nb") == "ab"


def test_first_player_is_host_and_host_moves_on_leave():
    room, (a, b) = make_room()
    assert room.host == a.id
    room.remove_player(a.id)
    assert room.host == b.id
    room.remove_player(b.id)
    assert room.host is None


def test_unique_colors_and_room_limit():
    room, players = make_room(MAX_PLAYERS)
    assert len({p.color for p in players}) == MAX_PLAYERS
    try:
        room.add_player("extra")
    except ValueError:
        pass
    else:
        raise AssertionError("room should be full")


def test_round_fills_coins_and_ends():
    room, (a, _) = make_room()
    a.score = 5
    room.start_round(now=100)
    assert room.state == "playing"
    assert a.score == 0
    assert len(room.coins) == MAX_COINS
    assert all(spot in ARENAS["buttons"]["spots"] for spot in room.coins.values())
    assert not room.tick(now=100 + ROUND_SECONDS - 1)
    assert room.tick(now=100 + ROUND_SECONDS)
    assert room.state == "results" and not room.coins


def test_grab_requires_proximity_and_scores_once():
    room, (a, b) = make_room()
    room.start_round(now=0)
    room.golden.clear()  # golden buttons are worth more; tested in test_modes
    cid, (cx, cy) = next(iter(room.coins.items()))
    room.move(a.id, cx + 500, cy)
    assert not room.grab(a.id, cid)
    room.move(a.id, cx + 10, cy - 10)
    room.move(b.id, cx, cy)
    assert room.grab(a.id, cid)
    assert not room.grab(b.id, cid)
    assert a.score == 1 and b.score == 0
    room.fill_coins()
    assert len(room.coins) == MAX_COINS


def test_no_grabs_outside_a_round():
    room, (a, _) = make_room()
    room.coins["c1"] = (a.x, a.y)
    assert not room.grab(a.id, "c1")


def test_stomp_steals_a_coin_with_cooldown():
    room, (a, b) = make_room()
    room.start_round(now=0)
    b.score = 2
    room.move(a.id, 100, 300)
    room.move(b.id, 100, 340)
    assert not room.stomp(b.id, a.id, now=1)  # from below doesn't count
    assert room.stomp(a.id, b.id, now=1)
    assert (a.score, b.score) == (1, 1)
    assert not room.stomp(a.id, b.id, now=1.5)  # still on cooldown
    assert room.stomp(a.id, b.id, now=3)
    assert (a.score, b.score) == (2, 0)
    assert room.stomp(a.id, b.id, now=5)  # nothing left to steal
    assert (a.score, b.score) == (2, 0)


def test_move_clamps_positions():
    room, (a, _) = make_room()
    room.move(a.id, 1e9, -1e9)
    assert a.x <= 1010 and a.y >= -200


def test_theme_defaults_and_validation():
    from game import DEFAULT_THEME, THEMES, Room
    room = Room("ABCD")
    assert room.theme == DEFAULT_THEME and room.snapshot()["theme"] == DEFAULT_THEME
    assert len(THEMES) >= 2
    assert not room.set_theme("bogus") and room.theme == DEFAULT_THEME
    assert room.set_theme("winter") and room.snapshot()["theme"] == "winter"


def test_wiggle_world_is_the_default_theme():
    from game import DEFAULT_THEME, THEMES, Room
    assert DEFAULT_THEME == "toon" and list(THEMES)[0] == "toon"
    assert Room("ABCD").snapshot()["theme"] == "toon"
    assert {"toon", "retro", "paper", "winter"} <= set(THEMES)


def test_every_theme_in_the_menu_has_client_art():
    from pathlib import Path
    from game import DEFAULT_THEME, THEMES
    js = (Path(__file__).parent.parent / "public" / "main.js").read_text()
    block = js[js.index("const THEMES = {"):js.index("const DEFAULT_THEME")]
    for key in THEMES:
        assert f"\n  {key}: {{" in block, key
    assert f'const DEFAULT_THEME = "{DEFAULT_THEME}";' in js
