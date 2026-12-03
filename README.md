# party-games

## Papercut Party

A browser party platformer inspired by classic jump-and-run party games. Everyone
turns on their webcam and **their face becomes their character's head**, so it
feels like you're playing in the same room.

- Make a room, share the 4-letter code (or the `?room=CODE` link), and up to 8 people join.
- The host picks one of ten party games (inspired by Mario Party minigames) before each round:
  - 🔘 **Button Snatch**: grab as many sewing buttons as you can in 90 seconds.
    Land on someone's head to steal one. Now and then a sparkly **golden button**
    (worth 3) appears, and the last 15 seconds are a **button frenzy** with a fuller board.
  - 💣 **Hot Potato**: one player holds a paper bomb; touch someone to pass it
    (the holder runs a bit faster). The fuse is hidden, but the bomb ticks, and in its
    last 3 seconds it **sizzles**: it swells, flashes red and ticks faster. When it pops,
    the holder is out and everyone else scores. Last one standing wins.
  - 👑 **Crown Hill**: stand on the crowned platform to score. Alone up there you're
    **King** (you wear the crown) and score double; share it and everyone scores
    single. The next platform blinks 3 seconds before the crown moves there (every 12 s).
    Stomps steal points and shove people off.
  - ✏️ **Pencil Rain**: dodge pencils falling from the sky. Three hits and you're out.
    Every 15 seconds a **pencil wave** (a wall of pencils with one gap) comes down;
    the gap is marked in green. You score a point for every second you survive, plus a
    bonus if you're the last one left.
  - 🎨 **Color Panic** (think Hexagon Heat): every platform has a colour (and a shape,
    ● ▲ ■ ◆, so it doesn't rely on colour alone). A colour is called with a countdown bar;
    be on a platform of that colour when it runs out or you're zapped out. Calls get faster
    and fewer platforms are safe as it goes on. +1 per call survived, +3 for the last one
    standing. If everybody misses, nobody is out.
  - ❓ **Block Party** (think Coin Block Blitz): jump into the floating ? blocks from below
    for 1, 2, 3 or 5 points. Flashing golden "!" blocks hold 5 or 8. Some blocks are a
    dud bomb that costs 2 points and stuns you. Stomps steal points.
  - ⭐ **Star Chase**: grab the star and hold it to score a point a second (double in the
    last 20 s, the **Star Rush**). Stomp whoever has it to steal it; the holder runs a
    little slower and is safe for a moment after grabbing it. Fall in the pit and the
    star flies off somewhere else.
  - 🪢 **Jump Rope**: a rope (a laser in Pixel Riot) sweeps across one level of the stage,
    first the floor, later the platforms too, faster each time. An arrow warns where it
    comes in. Jump it! Two hits and you're out; +1 per sweep survived, +3 for the last one up.
  - 🥊 **Bumper Brawl** (think Bumper Balls): stomps shove much harder and walking into
    someone bumps you both apart. Knock a rival into the pit within 4 s of shoving them
    for +2; jump in by yourself and lose 1. The last 20 s are **Sudden Death**: fall and
    you're out.
  - 🧱 **Crumble**: platforms crack while someone stands on them and fall after 1.8 s of
    standing time in total (the floor holds 2.8 s); an empty cracked platform slowly mends,
    and fallen ones come back after 4 s. Fall in the pit and you're out.
    +1 per second alive, +3 for the last one standing.
- Land on heads to stun people and **knock them back** in every game. Knocked-out players watch as ghosts.
- **Party standings**: 1st/2nd/3rd place in a round earn 3/2/1 ⭐, and the stars add up
  over the session. The results card shows the round and the overall standings.
- **All-time scoreboard**: every round in every room adds to a shared, permanent board
  (⭐ party points, wins, podiums), shown on the front page and on the results card.
  The front page also has a board per game (tabs with the game icons): wins in that game,
  then best score. It's
  stored in `$DATA_DIR/scoreboard.json` (default `./data/`, git-ignored), so it survives
  deploys. A player is their **name + an account id**: the signed-in account if the proxy
  passes one on (`X-Forwarded-Email` and similar headers, see `scoreboard.py`), otherwise a
  random id the browser keeps in localStorage. Only a hash of the two is stored. Bots and
  rounds played alone don't count.
- Juice: synthesized sound effects (WebAudio, no files; there's a Sound on/off button),
  screen shake, floating "+1 / BONK! / STOLEN!" text and big cut-paper announcements.
- **Bots**: the host can add or remove bots (🤖) between rounds to fill the room up to 8.
  Bots play every game (they go for golden buttons and run for the gap in a pencil wave),
  and their face is a little robot visor.
- Press 1–4 to emote. Mic audio is shared too (there's a mute button).

### Art style
All art is drawn in code on a canvas (no image assets). The look is cut paper and craft:
kraft-paper backdrop, torn-edge cardboard platforms with stitching, layered paper
hills, a halftone sun, clouds hanging on strings, bean-shaped paper characters with
a white cut-out border and a party-hat tab, and buttons instead of coins.

The artwork is themable: the host picks the room's **art theme** in the lobby/results
card and everyone in the room sees it. Themes are defined in `THEMES` in `public/main.js`
(palette, what hangs from the sky, what falls in Pencil Rain, ambient weather), and the
menu of names lives in `THEMES` in `game.py`. A new room starts in the theme its creator
last picked, or the default.
- 🕹️ **Pixel Riot** (default): 16-bit neon night, drawn on a 3px grid by `public/retro.js`.
  A dithered synthwave sky with a sliced sun, a city skyline with flickering windows and a
  "NO MERCY" billboard, a scrolling neon floor grid, a fire pit with rising embers, skulls
  swinging on chains, steel girders with neon edges, hazard stripes and spikes. Players are
  little pixel brawlers with a mohawk and shoulder spikes, and **webcam faces are
  pixelated and posterized** into 16-bit portraits. Buttons become spinning coins (the
  golden one is a power gem), Pencil Rain drops daggers, bombs and explosions are
  chunky pixels, all text uses a built-in bitmap font, and the frame gets CRT scanlines,
  a vignette and VHS glitches (on hits, explosions and now and then).
- ✂️ **Cut Paper**: the look described above.
- ❄️ **Gingerbread Night**: a starry night sky with a paper moon, paper snowflakes on
  strings, falling snow, snowy hills, iced gingerbread platforms with snow drips, red
  buttons, and icicles instead of pencils.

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
- `game.py` holds the server-side rules: rooms, host, game modes, round timer,
  button spawns, pickups, stomps and knockback, the bomb, the crown, the pencils,
  colour calls, ? blocks, the star and party points. Human movement
  is simulated on each client. `Room.update()` runs 20 times a second from the
  server's game loop.
- `bots.py` simulates bots on the server, using the same physics as the browser
  plus a small path-finder over the platforms. Their positions are relayed like a
  player's, so clients draw them like anyone else.
- `public/main.js` handles the lobby, physics, the canvas renderer, and peer-to-peer
  webcams (a full mesh of peer connections, using a public STUN server).
  Players behind strict NATs need a TURN server to see each other's video.

### Tests
```bash
pip install -r requirements-dev.txt
python -m pytest
```
