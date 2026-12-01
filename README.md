# party-games

## Papercut Party

A browser party platformer inspired by classic jump-and-run party games. Everyone
turns on their webcam and **their face becomes their character's head**, so it
feels like you're playing in the same room.

- Make a room, share the 4-letter code (or the `?room=CODE` link), and up to 8 people join.
- In each 90-second round, grab as many sewing **buttons** as you can.
- Land on someone's head to stun them and steal a button.
- Press 1–4 to emote. Mic audio is shared too (there's a mute button).

### Art style
All art is drawn in code on a canvas (no image assets). The look is cut paper and craft:
kraft-paper backdrop, torn-edge cardboard platforms with stitching, layered paper
hills, a halftone sun, clouds hanging on strings, bean-shaped paper characters with
a white cut-out border and a party-hat tab, and buttons instead of coins.

### Run it
```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python server.py --port 8080      # open http://localhost:8080
```

Browsers only allow webcam access on **https** or **localhost**. For friends on other
machines, put the server behind a TLS reverse proxy (Caddy, nginx, or `tailscale serve`).
Without a camera you get a doodled face, and you still see everyone else's camera.

### How it works
- `server.py` (aiohttp) serves `public/` and runs a WebSocket at `/ws` for rooms,
  position relay and WebRTC signaling.
- `game.py` holds the server-side rules: rooms, host, round timer, button spawns,
  pickups and stomps. Movement is simulated on each client.
- `public/main.js` handles the lobby, physics, the canvas renderer, and peer-to-peer
  webcams (a full mesh of peer connections, using a public STUN server).
  Players behind strict NATs need a TURN server to see each other's video.

### Tests
```bash
pip install -r requirements-dev.txt
python -m pytest
```
