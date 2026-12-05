# Agent notes (Papercut Party)

## Shape of the app
- `server.py` (aiohttp) serves `public/` and the `/ws` WebSocket; `game.py` has rooms, modes,
  themes menu, party points; `bots.py` simulates bots server-side. `Room.update()` runs 20×/s.
- `scoreboard.py`: all-time board across all rooms (owner asked for "all time across all
  rooms", identity = "user name + some google account identifier"). JSON at
  `$DATA_DIR/scoreboard.json` (default `./data/`, git-ignored; tests pass `make_app(tmp_path)`).
  Key = sha256(account + lowercased name)[:16]. Account = auth-proxy header if present
  (`ACCOUNT_HEADERS`), else the browser's random `pp-uid` from localStorage. The hosting
  note says the visitor's identity is NOT passed on, so in practice it's the browser id;
  if the owner can make the proxy forward an email header it picks that up automatically.
  `Room.on_round_end(mode, results)` is called from `_award_party_points`; bots and rounds
  with `started_with < 2` are skipped. Client: `GET scoreboard` (relative), lobby page list
  + "All time" column on the results card; your row is matched by `pp-key`.
- Per-game boards (run 32): `GET scoreboard?mode=KEY` (400 for unknown) ranks by wins in that
  mode, then `best[mode]`; "played in mode" = presence in `best`. `played` per-mode counts
  only exist since run 32 (older entries → `played: null`). Every response carries `modes`
  (name/icon) because the lobby page shows it before any WebSocket `welcome`. Lobby tabs
  live in `#board-tabs`; `state.board` is always the overall board (results card uses it).
- Client is plain ES modules, no build step: `public/main.js` (lobby, physics, renderer,
  WebRTC) imports `public/retro.js` (16-bit theme) and `public/toon.js` (32-bit cartoon theme).
- Deployed under a path prefix (`/shared/apps/party-games/`): every URL in the client must be
  relative (WebSocket is `new URL("ws", location.href)`). Page needs the trailing slash.

## Non-platform games (run 37: owner wanted "real variety", not only side-view platformers)
- `boom` 💥 Boom Maze (top-down Bomberman, `maze.py`), `trails` 🏍️ Light Trails (top-down
  Tron, `trails.py`), `quiz` 🧠 Brain Blitz (quiz show, `quiz.py`). `MODES[k]["view"]` is
  "top"/"show" (absent = platformer). `GAMES` in game.py maps mode -> class; `Room.game` is the
  instance during a round (None otherwise, cleared in `_reset_extras`). Interface: `update`,
  `update_bots`, `on_msg(pid, msg, now)`, `snapshot(now)` (sent as `room.game`).
  `Room._update_bots` returns early for these modes (platform bots are idle/hidden).
- Protocol: client -> `{"t":"g","k":...}` (server.py routes to `Room.game_msg`); server ->
  `{"t":"g","k":...}` events; main.js hands them to `arcade.onEvent`.
- ARENAS entries for them are a plain floor + `view` + `board` (preview data: grid size,
  spawns, speeds) so everything expecting an arena keeps working; the lobby draws the board
  as a preview (maze with everyone at a start corner, trails start lines, the quiz stage).
- Client: `public/arcade.js` (init(api) with helpers from main.js: say, head, drawBomb,
  sfx...). `loop()` takes the `flat` branch: `arcade.step` instead of `step()`, then
  `arcade.draw`, booms/confetti/pops, `drawHud`, `finishFrame` (banner, postFX, toon blow-up).
  `drawHead()` in main.js (+ `toon.drawHead`) draws just a face in each theme. Keys: extra
  `KEYMAP2` (up/down/act); `arcade.key(e)` runs first (1-4 answer the quiz). Canvas
  pointerdown -> `arcade.click` (quiz cards). Touch: `.touch.top` shows ▲▼ and the action
  button (💣/⚡), `.touch.show` hides the pad (tap the cards).
- Boom Maze: humans move client-side (`tryMove`: lanes + corner assist, bombs block except
  the one you stand on) and send `pos`; the server judges flames against reported cells.
  Speed constants are mirrored (SPEED/SPEED_UP via `board`). Bots: BFS over the grid, a
  `danger` map (bomb blast cells with seconds left + next closing cells), `_escape` only
  enters a cell if it's through before it burns. Pitfall fixed: walking must line up on one
  axis then the other, else bots oscillate and blow themselves up. HURRY: last 34 s the
  maze closes (`SPIRAL`), a falling block = out.
- Light Trails: fully server-side grid, substeps of 1/120 s, per-rider accumulators (boost
  = 0.6× step time). Riders crashing in the same substep are all marked dead before anyone
  scores. Heats: ready (2.2 s) -> run -> over (2.4 s); no new heat if < ~8 s left (round
  ends early). Client interpolates heads between cells using `step`.
- Brain Blitz: questions are generated (`make_question`, 9 kinds incl. "draw" quick draw);
  `answer` stays secret until `reveal`. Phases per question: intro (1.4 s) -> watch (kind
  specific) -> answer window -> reveal (3.2 s); everyone answered -> reveal after 0.4 s.
  Round ends after 10 questions by cutting `room.round_ends` (clients learn via `state`).

## Game modes (15 platformers) and arenas (run 34 rework, run 35 scrolling arenas)
- Owner (run 34): games "all look and feel the same" -> every mode got its own arena in
  `game.py ARENAS` (keyed by mode, built by `_arena()`): platforms, spawns, spots (coins/star),
  `physics` multipliers (g, jump, run, accel, fric), `pads` (springs: x, y, w, launch speed),
  `belts` ([platform index, speed]), `wrap`, `hazard` (pit look), `hue` (backdrop tint via a
  "hue" composite over the background) and `deco` (backdrop art, `drawDeco` in main.js).
  `Room.level`/`Room.plats` = the arena of `room.mode`. Welcome sends all `arenas`; the client
  switches `state.level` in `applyRoom` (also in the lobby, as a preview, and respawns you).
- Physics extras are mirrored in `step()` (main.js) and `Bot.physics` (bots.py): keep in sync.
  Bots get `set_level()` on mode change / round start; `build_graph(plats, phys)` scales jump
  reach and gap widths. `test_every_arena_lets_bots_reach_every_platform` checks every arena.
- Platforms with h > 30 are "floor slabs" (drawn and treated as floors: Crown never picks them,
  shelters/micro "floor" use them).
- Keys "color" (= Perfect Match) and "crumble" (= Hex-A-Gone) were kept so all-time stats carry over.
- Scrolling arenas (run 35): `width` > 960 (race) or `top` < 0 (tower: the level goes UP into
  negative y, so every `y > H` fall check and confetti/debris culling still work). `loop()` draws
  backdrop + tint + `drawDeco` in screen space, then `ctx.translate(-camX, -camY)` for the world,
  then weather/HUD/`drawProgress` in screen space. `say()` clamps to `camX`; use `onScreen()` to
  cull. `updateCamera` follows you (ghosts: the best player still going). retro.js caches
  platform art per level at world size (`platsFor`); the retro backdrop gets `SOLID_FLOOR` in
  scrolling arenas so its screen-space fire pit doesn't show (pits are drawn in world by `drawPits`).
- Moving hazards are pure functions of the round clock: `hammer_head`/`boulder_at`/`lava_y` in
  game.py = `hammerHead`/`boulderAt`/`lavaY` in main.js. Client clock = `roundClock()` from the
  snapshot's `elapsed` (lobby: its own clock; the server only whacks bots while playing).
  Humans get hit client-side (and send `whack` so others see it); bots in `_update_bots`.
- Obstacle Dash (`race`): `_race_course()`. Tip Toe `tiptoe` pairs; `room.fakes` (one per pair,
  sent in the snapshot) are non-solid for clients and bots (physics gets gone|fakes) but NOT
  blocked in bot pathing, so bots get fooled. Reveal = server sees someone's feet cross the tile
  top going down (`Player.prev_feet`). Checkpoints: client tracks `state.cp` for respawn; server
  tracks `progress` for score. First finish cuts the clock to RACE_HURRY. Bots ~21-34 s.
- Lava Tower (`tower`): `_lava_tower()` generated from a fixed seed (same every round). Score =
  metres (platform y, 50 px) + `bonus` (summit order, lava KOs via `hit_by`). Ends when nobody is
  still climbing. Out bots are placed on the summit; out humans respawn there. Bots fall out
  around 35-45 s (stomps, crumbly ledges); a good bot summits ~50 s.
- Adding a platform mode touches: `MODES` (+ `ELIMINATION`, + `PIT_MODES` if falling counts), `ARENAS`,
  `start_round`, `_reset_extras`, `update`, `snapshot`, `_bot_goal`; client `onMessage`,
  `applyRoom`, `hudText`, `scoreLabel`, `UNITS`, a draw function in `loop()`; README,
  index.html help line + tagline; `tests/test_server.py` asserts the exact set of mode keys.
- `self.gone` (platform -> back-at time, `math.inf` = never) is shared: Hex tiles, Perfect
  Match drops, broken shelters. `_restore_gone` brings them back; client draws gone/cracked
  platforms generically in `drawPlatforms` (merges neighbouring holes before the evenodd
  clip, else overlapping holes cancel out).
- PIT_MODES (bumper, crumble, color): server sees `y > FALL_Y`; client falls to H+300 before
  respawning so a 20 Hz update surely lands there. Bots: `bot.physics()` returning True.
- Micro Mayhem: `MICROS` (wording in `MICRO_TEXT` in main.js), judged at the end of the window
  by `_micro_passes`; `rev` flips controls client-side only; bots roll a per-micro `blunder`.
- Speed tweaks (bomb holder ×1.15, star holder ×0.9) are mirrored in `step()` and
  `_update_bots`. `Room.update()` clamps dt to 0.1 s: in tests, step in 0.05 s increments.
- Pitfall seen: a bot goal that only re-picks "when next_think is near" never re-picks
  (`_bot_goal` returns early until next_think). Re-pick every time you get past that check.

## Art themes
- Menu (names/icons/blurbs + `DEFAULT_THEME`) lives in `game.py THEMES`; the drawing lives in
  `THEMES` in `main.js`. Adding a theme = entry in both + optional `body[data-theme=…]` CSS
  (`test_every_theme_in_the_menu_has_client_art` checks the keys match).
- Theme fields used by game text: `dropWord`, `dropIcon`, `outText`, `goldName`, `goldWord`,
  `bonkText`, `stealText`, `confetti`, `weather`, `panels` (Perfect Match [name, colour] ×4),
  `rope`/`ropeWord`, `plat.tops` (debris colours), `block`. Keep every theme filling them.
- **`toon` = Wiggle World (default since run 36**, owner asked for a "cartoonish 32 bit" default).
  Drawn by `public/toon.js`; draw functions in main.js have `if (T.toon)` branches next to
  the `if (T.pixel)` (retro) ones. Key trick: `loop()` swaps the global `ctx` (now `let`; the
  real one is `mainCtx`) for a 480×270 canvas scaled 0.5 (`toon.beginFrame`), and
  `toon.endFrame` blows it up nearest-neighbour → everything (even paper-path code) gets
  2px pixels. Text would be unreadable at half res, so it goes through
  `toon.crisp(ctx, fn)`: queued with the current transform + alpha and replayed sharp on
  `mainCtx` after the blow-up (so all text ends up on top). Fading text uses `toon.stamp()`
  (pre-rendered canvas) because outline+fill drawn with alpha look murky. Line widths in
  toon art should be ≥ 4 to survive the halving.
- Toon has no hue wash (`drawArenaBack` skips it) and no tower darkening: instead each arena
  gets a palette from `MOODS` picked by `level.deco` (`DECO_MOOD`), cached on the level as
  `_toonMood`. Sky/hills/platform art are cached canvases; hills are 960-wide tileable strips
  with parallax on `state.cam`. `paperBlob` → `toon.blob` (ink outline + cel rim) so
  generic shapes (snowballs, mallets, boulders) match. Pits/lava = `toon.drawLiquid`.
- Toon players: accessory per player = hash of id (`ACCESSORIES`), dust `puff`s are module
  state drawn by `toon.drawPuffs` (called in loop before players). Pencil Rain drops pianos.
- `retro` (Pixel Riot, 16-bit, default runs 26-35): `pixel: true`, retro.js, 3px grid, `ptext()`
  bitmap font, webcam faces posterized 18×18, `postFX` scanlines/glitches. Paper themes write
  in ink `#2b2233`; `inkToWhite()` swaps it for white in retro and toon captions.
- Theme preference: localStorage `pp-art`, only saved when the host clicks a theme button
  (so people who never picked one get the new default; the old `pp-theme` key is ignored).

## Testing
- `python -m pytest` (103 tests; scrolling arenas in tests/test_scrolling.py, the
  non-platform games in tests/test_arcade.py). Bot-only sim of every mode (4 bots, a few seeds) is a quick
  balance/crash check: see the loop in `test_bots_play_every_mode_without_crashing`. A venv with playwright + chromium exists at `/data/tmp/venv`
  (outside the repo; may not survive; Pillow added in run 36 for crops). No `node` here: syntax
  errors only show in the browser (pageerror). Fake webcam: chromium args
  `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`.
- Port 8765 is taken on this machine by something else; use a random high port.
- `ps`/`pkill` aren't installed; find the server pid via `/proc/*/cmdline` (exclude your own
  shell, whose cmdline contains the same pattern: killing it aborts the command).

## Ideas not done
- More race courses / sections (the camera now exists): wind fans, moving platforms (would need
  carrying in step() and Bot.physics), doors (needs solid walls: physics is one-way floors only).
- More non-platform games: top-down soccer/air hockey (teams), a drawing/guessing game,
  rhythm, kart race. Quiz: more question kinds (odd one out by tapping a grid).
- A "🎲 random game" pick (Mario Party roulette); team 2v2 games; a board-game layer.
- Scoreboard: results card could show the current game's board; weekly/monthly boards.
- Theme-specific sound sets; retro/toon art for pads, belts, signboards, flags and the course
  map (they use the generic INK paths). Toon: per-mood landmarks (castle, chimneys, volcano).
