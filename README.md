# party-games

## Papercut Party

A browser party platformer inspired by classic jump-and-run party games. Everyone
turns on their webcam and **their face becomes their character's head**, so it
feels like you're playing in the same room.

- Make a room, share the 4-letter code (or the `?room=CODE` link), and up to 8 people join.
- The host picks one of eighteen party games before each round: fifteen platformers, two
  games **seen from above** and a **quiz show**. Inspired by Mario Party,
  Fall Guys, WarioWare and Pummel Party, and **every game has its own arena**: its own
  layout, physics and gadgets (springs, conveyor belts, ice, low gravity, a screen that
  wraps around, lava/water/void pits) and its own colour mood and backdrop.
  - 🔘 **Button Snatch** (🏙️ *Rooftop Loop*: the screen wraps around, conveyor belts, lava
    pits): grab as many sewing buttons as you can in 90 seconds. Land on someone's head to
    steal one. Now and then a **golden button** (worth 3) appears, and the last 15 seconds
    are a **button frenzy** with a fuller board.
  - 💣 **Hot Potato** (🏰 *Bouncy Castle*: springs on the floor): one player holds a bomb;
    touch someone to pass it (the holder runs a bit faster). The fuse is hidden, but the
    bomb ticks, and in its last 3 seconds it **sizzles**. When it pops, the holder is out
    and everyone else scores. Last one standing wins.
  - 👑 **Crown Hill** (🏔️ *Ice Peak*: everything is slippery): stand on the crowned
    platform to score. Alone up there you're **King** and score double. The next platform
    blinks 3 seconds before the crown moves (every 12 s). Stomps steal points and shove.
  - ✏️ **Pencil Rain** (⛺ *Shelter Field*): dodge falling pencils. **Shelters** stop them,
    but each takes only 4 hits before it breaks (it comes back 7 s later). Every 15 seconds
    a **pencil wave** smashes straight through everything except one gap, marked in green.
    Three hits and you're out; +1 per second alive, a bonus for the last one left.
  - 🎨 **Perfect Match** (think Fall Guys; 🃏 twelve tiles over the void): the tiles show
    their colours (and shapes ● ▲ ■ ◆) for a few seconds, then go blank. Then a colour is
    called: get onto a tile of that colour from memory before the bar runs out, and every
    other tile drops away. Fall and you're out. +1 per call survived, +3 for the last one
    up. If nobody finds the colour, nothing drops.
  - ❓ **Block Party** (🏭 *Conveyor Factory*: the floor belts push everyone to the middle):
    jump into ? blocks from below for 1, 2, 3 or 5 points. Golden "!" blocks hold 5 or 8.
    Some blocks are a dud bomb that costs 2 points and stuns you. Stomps steal points.
  - ⭐ **Star Chase** (🌙 *Moon Base*: low gravity, a void in the middle): grab the star and
    hold it to score a point a second (double in the last 20 s, the **Star Rush**). Stomp
    whoever has it to steal it. Fall in the void and the star flies off somewhere else.
  - 🪢 **Jump Rope** (🏟️ *Jump Club*): a rope (a laser in Pixel Riot) sweeps across one
    level of the stage, first the floor, later the ledges too, faster each time. An arrow
    warns where it comes in. Two hits and you're out; +1 per sweep, +3 for the last one up.
  - 🥊 **Bumper Brawl** (think Bumper Balls; 🎯 *Sumo Ring* over lava): stomps shove much
    harder and walking into someone bumps you both apart. Push a rival off within 4 s of
    shoving them for +2; jump off by yourself and lose 1. The last 20 s are **Sudden
    Death**: fall and you're out.
  - 🧱 **Hex-A-Gone** (think Fall Guys): four floors of small tiles over slime. Any tile you
    touch lights up and falls 1.3 s later, for good. Keep hopping, drop to the floor below
    when you must. +1 per second alive, +3 for the last one up.
  - ⚡ **Micro Mayhem** (think WarioWare; 📺 *Game Show*): a quick instruction, then a few
    seconds on a burning fuse to do it: JUMP! FREEZE! GET HIGH! FLOOR IS LAVA! GO LEFT!
    STOMP SOMEONE! GRAB IT! HUG SOMEONE! SPREAD OUT! KEEP MOVING! DODGE! +1 for every one
    you pass, fail and lose one of 3 hearts. They get faster, and later some come with
    **reversed controls**. If everyone fails, nobody loses a heart. Last one left gets +3.
  - ❄️ **Snowball Fight** (think Pummel Party; 🏰 *Snow Forts*): press **F** / **J** (or the
    ❄ touch button) to throw a snowball the way you face. +1 per hit; a hit stuns and
    shoves. Snowballs splat on platforms, so they're cover.
  - 🖌️ **Paint Party** (🎨 *Paint Studio*, with a spring): every tile you walk on turns
    your colour. Stomp someone for a paint splash around them. Most tiles at the end wins.
  - 🏁 **Obstacle Dash** (think Fall Guys races; 🏁 *Dash Course*, five screens wide, the
    camera follows you): **Hammer Alley** (swinging hammers knock you flying), **Tip Toe**
    (two rows of tiles over lava, one tile of every pair is fake and drops you; once someone
    falls through one, everybody sees it), the **Treadmill** (a conveyor running backwards;
    the spring takes you up to the fast lane) and **Boulder Run** (jump the rolling
    boulders). Fall in and you're back at your last 🚩 checkpoint. Finishing 1st/2nd/3rd…
    scores 12/10/8/7/6/5; the first finish leaves everyone else 25 seconds. If you don't
    finish, you score a point per checkpoint. A map at the top shows where everyone is.
  - 🌋 **Lava Tower** (🗻 *Volcano Shaft*, six screens tall): climb thirty storeys of ledges
    while the lava rises, slowly at first and faster and faster. Cracked ledges crumble a
    moment after you land (and come back later), springs skip three floors, conveyors push
    you around, and a stomp can knock a rival off their ledge. If they hit the lava within
    4 s you get +3. +1 per metre climbed (a storey is 2 m), and reaching the summit
    first is worth +15 (then +10, +7…). Touch the lava and you're out. A meter at the side
    shows everyone's height and the lava.
- **Not platformers** (their rules live in `maze.py`, `trails.py` and `quiz.py`, the
  client side in `public/arcade.js`):
  - 💥 **Boom Maze** (think Bomberman; seen from above): arrows / WASD to walk the maze,
    **Space** (or F / J / the 💣 touch button) to drop a bomb. Bombs go off in a cross after
    2.4 s, stop at walls and crates, and set off other bombs. Crates (+1 each) hide power-ups:
    🔥 bigger blasts, 💣 more bombs at once, 👟 speed. Catch a rival in your flames for +3.
    Two hearts each; the last one standing gets +5. In the last 34 seconds the maze closes
    in, spiralling inwards (**HURRY UP!**), and a falling block knocks you out.
  - 🏍️ **Light Trails** (light cycles; seen from above): your bike never stops and leaves a
    wall behind it. Arrows steer, **Space** boosts (recharges in 4 s). Hit a wall or any
    trail and you crash. A round is a series of heats: every crash scores +1 for everyone
    still riding, the last rider of a heat gets +3, and the bikes speed up during a heat.
  - 🧠 **Brain Blitz** (a quiz show): ten quick questions made up on the spot. Count the
    animals in a stampede, quick sums, add up the dice, which fruit there's most of,
    remember a sequence, spot what went missing, the colour a word is painted in, the
    biggest number (drawn at the wrong size), and a quick draw (wait for green!). Answer
    with **1–4** or tap a card. Right answers score 2, the first and second right answers
    +2 / +1 extra; jumping the gun in the quick draw scores nothing. Everyone's webcam face
    sits on a podium.
- **Picking a game**: the host's picker groups the games by kind (💰 Grab & score, 💀 Survival,
  ⚔️ Battle, 🏃 Race & climb, 🗺️ Top-down, 💡 Quick wits). **🎲 Random game** lets chance pick,
  and the 🎲 next to a group picks one of that kind; everyone sees a roulette spin and land.
- **🏆 Tournament**: four games in a row. The host fills the four slots by tapping games, a
  group's 🎲 (a surprise of that kind) or leaves a slot empty (a surprise from anything;
  surprises avoid games and kinds you've already had). Each game's 1st/2nd/3rd/4th… earn
  10/7/5/4/3/2/1 tournament points, **the final counts double**, and the next game starts
  by itself 15 s after the results (the host can go sooner, or end the tournament). Most
  points wins the cup (ties: most games won); cups (🏅) go on the all-time scoreboard.
- Land on heads to stun people and **knock them back** in every platform game. Knocked-out players watch as ghosts.
- The lobby shows the picked game's arena behind the card, so you can walk around it before the round
  (in Obstacle Dash you can practise the whole course, hammers included).
- **Party standings**: 1st/2nd/3rd place in a round earn 3/2/1 ⭐, and the stars add up
  over the session. The results card shows the round and the overall standings.
- **All-time scoreboard**: every round in every room adds to a shared, permanent board
  (⭐ party points, wins, podiums, 🏅 tournament cups), shown on the front page and on the results card.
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
- 🌈 **Wiggle World** (default): a 32-bit cartoon, drawn by `public/toon.js`. The whole
  world is rendered at half resolution (480×270) and blown up with hard pixel edges, so
  everything gets chunky 2px pixels with smooth shading and thick ink outlines, while
  text stays sharp. A grinning sun with spinning rays (a sleepy moon in a nightcap on
  night stages), drifting clouds with faces, rolling outlined hills with lollipop trees
  and flowers (parallax in the scrolling arenas), and **every arena gets its own
  palette**: sunny meadow, candy pink, ice, stormy peach, a purple game-show night,
  factory amber, deep space, disco, sunset, slime green and volcano orange. Platforms are
  bubbly grass, frosting, snow or steel caps with drips over dirt, cookie, ice or moon
  rock. Players are glossy jelly-bean buddies with floating white gloves, sneakers,
  squash and stretch, dust puffs and speed lines; the webcam face sits in a glossy
  helmet, topped with a propeller cap, bunny or cat ears, a sprout, a party hat or a bow
  (picked per player). No camera gives you googly eyes and a grin; bots get robot
  visors. Coins spin (the rainbow coin is worth 3), Pencil Rain drops **pianos**, the
  bomb glares when it sizzles, explosions go KA-BOOM, and captions are chunky outlined
  comic text that springs in.
- 🕹️ **Pixel Riot**: 16-bit neon night, drawn on a 3px grid by `public/retro.js`.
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
- `game.py` holds the server-side rules: rooms, host, game modes and their arenas
  (`ARENAS`: platforms, spawns, physics, springs, belts, wrap, pit, backdrop, and for the
  scrolling arenas their size, hammers, boulders, fake tiles, checkpoints and lava), round
  timer, pickups, stomps and knockback, the bomb, the crown, the pencils and shelters,
  colour calls, ? blocks, the star, micro games, snowballs, paint and party points. Human movement
  is simulated on each client. `Room.update()` runs 20 times a second from the
  server's game loop.
- `maze.py`, `trails.py` and `quiz.py` are the games that aren't platformers. Each keeps its
  round in an object (`Room.game`, see `GAMES` in game.py) with `update`, `update_bots`,
  `on_msg` (client messages `{"t": "g", ...}`) and `snapshot`; their events go out as
  `{"t": "g", "k": ...}`. Light Trails and the quiz run fully on the server; in Boom Maze
  you walk on your own client like in the platformers, and the server owns the bombs.
- `bots.py` simulates bots on the server, using the same physics as the browser
  plus a small path-finder over the platforms (with each arena's physics). Their positions are relayed like a
  player's, so clients draw them like anyone else.
- `public/main.js` handles the lobby, physics, the canvas renderer, and peer-to-peer
  webcams (a full mesh of peer connections, using a public STUN server).
  Players behind strict NATs need a TURN server to see each other's video.

### Tests
```bash
pip install -r requirements-dev.txt
python -m pytest
```
