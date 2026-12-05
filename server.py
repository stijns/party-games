"""Papercut Party server: static files, rooms over WebSocket, WebRTC signaling."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import time
from pathlib import Path

from aiohttp import WSMsgType, web

from game import ARENAS, GROUPS, LEVEL, MODES, THEMES, TOUR_GAMES, Room, clean_name, new_room_code
from scoreboard import Scoreboard, account_from_headers, clean_uid, player_key

PUBLIC = Path(__file__).parent / "public"
log = logging.getLogger("papercut")

TICK = 0.05  # seconds between server ticks (bots, game-mode rules, clock)

ROOMS = web.AppKey("rooms", dict)
SOCKETS = web.AppKey("sockets", dict)  # room code -> {player id: ws}
SCOREBOARD = web.AppKey("scoreboard", Scoreboard)


async def send(ws: web.WebSocketResponse, msg: dict) -> None:
    if not ws.closed:
        try:
            await ws.send_str(json.dumps(msg))
        except ConnectionError:
            pass


async def broadcast(app: web.Application, code: str, msg: dict,
                    exclude: str | None = None) -> None:
    for pid, ws in list(app[SOCKETS].get(code, {}).items()):
        if pid != exclude:
            await send(ws, msg)


async def websocket(request: web.Request) -> web.WebSocketResponse:
    app = request.app
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=64 * 1024)
    await ws.prepare(request)
    room: Room | None = None
    pid: str | None = None

    try:
        async for raw in ws:
            if raw.type != WSMsgType.TEXT:
                continue
            try:
                msg = json.loads(raw.data)
                kind = msg["t"]
            except (ValueError, KeyError, TypeError):
                await send(ws, {"t": "error", "msg": "bad message"})
                continue

            if room is None:
                if kind not in ("create", "join"):
                    continue
                rooms = app[ROOMS]
                if kind == "create":
                    code = new_room_code(set(rooms))
                    rooms[code] = Room(code, on_round_end=app[SCOREBOARD].record,
                                       on_tour_end=app[SCOREBOARD].record_tour)
                    rooms[code].set_theme(str(msg.get("theme")))
                else:
                    code = str(msg.get("room", "")).strip().upper()
                    if code not in rooms:
                        await send(ws, {"t": "error", "msg": "No room with that code"})
                        continue
                # All-time identity: the signed-in account if the proxy passes it on,
                # else the random id this browser keeps; combined with the name.
                account = account_from_headers(request.headers) or clean_uid(msg.get("uid"))
                key = player_key(account, clean_name(msg.get("name"))) if account else None
                try:
                    player = rooms[code].add_player(msg.get("name"), key=key)
                except ValueError as exc:
                    await send(ws, {"t": "error", "msg": str(exc)})
                    continue
                room, pid = rooms[code], player.id
                app[SOCKETS].setdefault(code, {})[pid] = ws
                await send(ws, {"t": "welcome", "you": pid, "key": key, "level": LEVEL,
                                "arenas": ARENAS, "modes": MODES, "groups": GROUPS, "tourGames": TOUR_GAMES,
                                "themes": THEMES, "room": room.snapshot()})
                await broadcast(app, code, {"t": "joined", "player": player.public(),
                                            "host": room.host}, exclude=pid)
                continue

            if kind == "pos":
                try:
                    room.move(pid, msg["x"], msg["y"], msg.get("f"))
                except (KeyError, TypeError, ValueError):
                    continue
                out = {k: msg[k] for k in ("x", "y", "vx", "vy", "f", "s") if k in msg}
                out.update(t="pos", id=pid)
                await broadcast(app, room.code, out, exclude=pid)
            elif kind == "grab":
                if room.grab(pid, str(msg.get("id"))):
                    added = room.fill_coins()
                    await broadcast(app, room.code, {
                        "t": "coin", "taken": msg.get("id"), "by": pid,
                        "score": room.players[pid].score, "added": added})
            elif kind == "bump":
                hit = room.bump(pid, str(msg.get("id")))
                if hit:
                    await broadcast(app, room.code, hit)
            elif kind == "throw":
                ball = room.throw(pid, f=msg.get("f"))
                if ball:
                    await broadcast(app, room.code, ball)
            elif kind == "stomp":
                target = str(msg.get("target"))
                if room.stomp(pid, target):
                    await broadcast(app, room.code, room.bonk_event(pid, target))
            elif kind == "start":
                if pid == room.host and room.state != "playing":
                    room.start_round()
                    await broadcast(app, room.code, {"t": "state", "room": room.snapshot()})
            elif kind == "mode":
                if pid == room.host and room.set_mode(str(msg.get("mode"))):
                    await broadcast(app, room.code, {"t": "state", "room": room.snapshot()})
            elif kind == "random":  # 🎲 pick the next game at random (from a group, or all)
                group = msg.get("group")
                if pid == room.host and room.pick_random(str(group) if group else None):
                    await broadcast(app, room.code, {"t": "state", "room": room.snapshot()})
            elif kind == "tour":  # start a tournament: {"slots": [mode | "?" | "?group", ...]}
                if pid == room.host and room.start_tour(msg.get("slots")):
                    await broadcast(app, room.code, {"t": "state", "room": room.snapshot()})
            elif kind == "tourend":
                if pid == room.host and room.end_tour():
                    await broadcast(app, room.code, {"t": "state", "room": room.snapshot()})
            elif kind == "theme":
                if pid == room.host and room.set_theme(str(msg.get("theme"))):
                    await broadcast(app, room.code, {"t": "state", "room": room.snapshot()})
            elif kind == "addbot":
                if pid == room.host and room.state != "playing":
                    try:
                        bot = room.add_bot()
                    except ValueError as exc:
                        await send(ws, {"t": "notice", "msg": str(exc)})
                        continue
                    await broadcast(app, room.code, {"t": "joined", "player": bot.public(),
                                                     "host": room.host})
            elif kind == "kickbot":
                if pid == room.host and room.state != "playing":
                    gone = room.remove_bot(msg.get("id") and str(msg["id"]))
                    if gone:
                        await broadcast(app, room.code, {"t": "left", "id": gone,
                                                         "host": room.host})
            elif kind == "g":  # Boom Maze / Light Trails / Brain Blitz input
                for out in room.game_msg(pid, msg):
                    await broadcast(app, room.code, out)
            elif kind == "whack":  # a human got hit by a hammer/boulder: show the others
                p = room.players.get(pid)
                if p is not None and room.mode == "race" and room.state == "playing":
                    await broadcast(app, room.code, {"t": "whack", "id": pid, "x": round(p.x),
                                                     "y": round(p.y)}, exclude=pid)
            elif kind == "emote":
                await broadcast(app, room.code, {"t": "emote", "id": pid,
                                                 "e": str(msg.get("e", ""))[:4]})
            elif kind == "signal":
                target_ws = app[SOCKETS].get(room.code, {}).get(str(msg.get("to")))
                if target_ws is not None:
                    await send(target_ws, {"t": "signal", "from": pid,
                                           "data": msg.get("data")})
    finally:
        if room is not None and pid is not None:
            room.remove_player(pid)
            socks = app[SOCKETS].get(room.code, {})
            socks.pop(pid, None)
            if not room.humans():  # bots don't keep a room alive
                app[ROOMS].pop(room.code, None)
                app[SOCKETS].pop(room.code, None)
            else:
                await broadcast(app, room.code, {"t": "left", "id": pid,
                                                 "host": room.host})
    return ws


async def game_loop(app: web.Application) -> None:
    while True:
        await asyncio.sleep(TICK)
        now = time.monotonic()
        for room in list(app[ROOMS].values()):
            try:
                events = room.update(now)
            except Exception:  # one broken room shouldn't stop the others
                log.exception("room %s update failed", room.code)
                continue
            for msg in events:
                await broadcast(app, room.code, msg)


async def start_clock(app: web.Application):
    task = asyncio.create_task(game_loop(app))
    yield
    task.cancel()


async def index(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(PUBLIC / "index.html")


async def scoreboard(request: web.Request) -> web.Response:
    mode = request.query.get("mode") or None
    if mode is not None and mode not in MODES:
        raise web.HTTPBadRequest(text="unknown mode")
    board = request.app[SCOREBOARD].top(50, mode)
    # the lobby page shows this before joining a room, so it needs the game names/icons too
    board["modes"] = {k: {"name": m["name"], "icon": m["icon"]} for k, m in MODES.items()}
    return web.json_response(board,
                             headers={"Cache-Control": "no-store"})


async def health(_request: web.Request) -> web.Response:
    return web.json_response({"ok": True})


def make_app(data_dir: str | Path | None = None) -> web.Application:
    app = web.Application()
    data = Path(data_dir or os.environ.get("DATA_DIR") or Path(__file__).parent / "data")
    app[SCOREBOARD] = Scoreboard(data / "scoreboard.json")
    app[ROOMS] = {}
    app[SOCKETS] = {}
    app.router.add_get("/", index)
    app.router.add_get("/healthz", health)
    app.router.add_get("/scoreboard", scoreboard)
    app.router.add_get("/ws", websocket)
    app.router.add_static("/", PUBLIC)
    app.cleanup_ctx.append(start_clock)
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Papercut Party server")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    web.run_app(make_app(), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
