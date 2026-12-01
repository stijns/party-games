import pytest

from server import make_app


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
