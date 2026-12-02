import asyncio

import pytest

from server import ROOMS, make_app


@pytest.fixture
async def client(aiohttp_client):
    return await aiohttp_client(make_app())


async def test_serves_index_and_assets(client):
    resp = await client.get("/")
    assert resp.status == 200
    assert "Papercut Party" in await resp.text()
    for path in ("/main.js", "/style.css"):
        assert (await client.get(path)).status == 200
    assert (await client.get("/healthz")).status == 200


async def test_create_join_relay_and_signal(client):
    a = await client.ws_connect("/ws")
    await a.send_json({"t": "create", "name": "Ann"})
    welcome = await a.receive_json()
    assert welcome["t"] == "welcome"
    code, ann = welcome["room"]["code"], welcome["you"]
    assert welcome["room"]["host"] == ann
    assert welcome["level"]["platforms"]

    b = await client.ws_connect("/ws")
    await b.send_json({"t": "join", "room": code.lower(), "name": "Bob"})
    wb = await b.receive_json()
    bob = wb["you"]
    assert {p["name"] for p in wb["room"]["players"]} == {"Ann", "Bob"}
    joined = await a.receive_json()
    assert joined["t"] == "joined" and joined["player"]["id"] == bob

    await b.send_json({"t": "pos", "x": 10, "y": 20, "vx": 1, "vy": 2, "f": 1, "s": "run"})
    pos = await a.receive_json()
    assert pos == {"t": "pos", "id": bob, "x": 10, "y": 20, "vx": 1, "vy": 2, "f": 1, "s": "run"}

    await a.send_json({"t": "signal", "to": bob, "data": {"sdp": "x"}})
    sig = await b.receive_json()
    assert sig == {"t": "signal", "from": ann, "data": {"sdp": "x"}}

    # only the host can start
    await b.send_json({"t": "start"})
    await a.send_json({"t": "start"})
    st = await a.receive_json()
    assert st["t"] == "state" and st["room"]["state"] == "playing"
    assert len(st["room"]["coins"]) > 0
    assert (await b.receive_json())["room"]["state"] == "playing"

    await b.close()
    left = await a.receive_json()
    assert left == {"t": "left", "id": bob, "host": ann}
    await a.close()


async def test_join_unknown_room(client):
    ws = await client.ws_connect("/ws")
    await ws.send_json({"t": "join", "room": "ZZZZ", "name": "x"})
    msg = await ws.receive_json()
    assert msg["t"] == "error"
    await ws.close()


async def next_of(ws, kind):
    while True:
        msg = await ws.receive_json(timeout=3)
        if msg["t"] == kind:
            return msg


async def test_host_picks_mode_and_adds_bots(client):
    a = await client.ws_connect("/ws")
    await a.send_json({"t": "create", "name": "Ann"})
    welcome = await a.receive_json()
    assert set(welcome["modes"]) == {"buttons", "potato", "crown", "rain",
                                     "color", "blocks", "star"}
    assert welcome["room"]["mode"] == "buttons"

    await a.send_json({"t": "mode", "mode": "potato"})
    st = await next_of(a, "state")
    assert st["room"]["mode"] == "potato"

    await a.send_json({"t": "addbot"})
    joined = await next_of(a, "joined")
    bot = joined["player"]
    assert bot["bot"] is True
    # the server moves bots and relays their positions like a player's
    pos = await next_of(a, "pos")
    assert pos["id"] == bot["id"]

    await a.send_json({"t": "start"})
    st = await next_of(a, "state")
    assert st["room"]["state"] == "playing" and st["room"]["bomb"]

    await a.send_json({"t": "kickbot"})  # not during a round
    await a.close()


async def test_guests_cannot_add_bots_and_bots_dont_keep_rooms(client):
    a = await client.ws_connect("/ws")
    await a.send_json({"t": "create", "name": "Ann"})
    code = (await a.receive_json())["room"]["code"]
    b = await client.ws_connect("/ws")
    await b.send_json({"t": "join", "room": code, "name": "Bob"})
    await b.receive_json()
    await b.send_json({"t": "addbot"})
    await b.send_json({"t": "mode", "mode": "rain"})
    await a.send_json({"t": "addbot"})
    joined = await next_of(a, "joined")  # Bob's join comes first
    joined = await next_of(a, "joined")
    assert joined["player"]["bot"]
    room = client.server.app[ROOMS][code]
    assert len(room.bots) == 1 and room.mode == "buttons"

    await a.send_json({"t": "kickbot"})
    left = await next_of(a, "left")
    assert left["id"] == joined["player"]["id"]

    await a.send_json({"t": "addbot"})
    await next_of(a, "joined")
    await a.close()
    await b.close()
    for _ in range(50):
        if code not in client.server.app[ROOMS]:
            break
        await asyncio.sleep(0.02)
    assert code not in client.server.app[ROOMS]


async def test_host_picks_art_theme(client):
    a = await client.ws_connect("/ws")
    await a.send_json({"t": "create", "name": "Ann", "theme": "winter"})
    welcome = await a.receive_json()
    assert set(welcome["themes"]) >= {"retro", "paper", "winter"}
    assert welcome["room"]["theme"] == "winter"
    code = welcome["room"]["code"]

    b = await client.ws_connect("/ws")
    await b.send_json({"t": "join", "room": code, "name": "Bob"})
    assert (await b.receive_json())["room"]["theme"] == "winter"
    await a.receive_json()  # joined

    await b.send_json({"t": "theme", "theme": "paper"})  # not the host: ignored
    await a.send_json({"t": "theme", "theme": "nope"})   # unknown: ignored
    await a.send_json({"t": "theme", "theme": "paper"})
    st = await b.receive_json()
    assert st["t"] == "state" and st["room"]["theme"] == "paper"
    await a.close()
    await b.close()
