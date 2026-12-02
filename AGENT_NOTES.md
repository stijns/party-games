# Agent notes (Papercut Party)

## Shape of the app
- `server.py` (aiohttp) serves `public/` and the `/ws` WebSocket; `game.py` has rooms, modes,
  themes menu, party points; `bots.py` simulates bots server-side. `Room.update()` runs 20×/s.
- Client is plain ES modules, no build step: `public/main.js` (lobby, physics, renderer,
  WebRTC) imports `public/retro.js` (the 16-bit theme's drawing code).
- Deployed under a path prefix (`/shared/apps/party-games/`): every URL in the client must be
  relative (WebSocket is `new URL("ws", location.href)`). Page needs the trailing slash.

## Game modes (7)
- buttons, potato, crown, rain (run 22–24); color, blocks, star (run 27, Mario Party-inspired:
  Hexagon Heat / Coin Block Blitz / star stealing). Server rules: `_update_<mode>` in
  `game.py`, called from `Room.update()`; bot goals in `_bot_goal`.
- Adding a mode touches: `MODES` (+ `ELIMINATION` if you can be knocked out), `start_round`,
  `_reset_extras`/`_end_round`, `update`, `snapshot`, `_bot_goal`; client `onMessage`,
  `applyRoom`, `hudText`, `scoreLabel`, `UNITS`, a draw function in `loop()`; README,
  index.html help line; `tests/test_server.py` asserts the exact set of mode keys.
- Speed tweaks (bomb holder ×1.15, star holder ×0.9) are mirrored in `step()` (main.js)
  and `_update_bots` (game.py). Keep them in sync.
- Color Panic: `standing_on()` = the nearest platform under the feet (so mid-jump over a
  safe platform counts). `call_seconds()` shrinks with `calls`, so read `room.call_ends`
  rather than recomputing. Panel colours/names are per theme (`T.panels`), server only
  sends indices.
- Block Party: blocks are non-solid; the client detects a head-bump (vy < 0) and sends
  `bump`; server validates distance + `BUMP_COOLDOWN`. Bots bump in `_update_bots`.
- Star Chase: star steals happen inside `stomp()`; `bonk_event` carries `star` (holder).
- `Room.update()` clamps dt to 0.1 s: in tests, step time in 0.05 s increments.
- The results card has 7 mode buttons in 2 rows; the overlay uses `place-items: safe
  center` + overflow auto so a tall card scrolls instead of being cut off.

## Art themes
- Menu (names/icons/blurbs + `DEFAULT_THEME`) lives in `game.py THEMES`; the drawing lives in
  `THEMES` in `main.js`. Adding a theme = entry in both + optional `body[data-theme=…]` CSS.
- Theme fields used by game text: `dropWord`, `dropIcon`, `outText`, `goldName`, `goldWord`,
  `bonkText`, `stealText`, `confetti`, `weather`, `panels` (Color Panic [name, colour] ×4),
  and `block` (paper themes only; winter's is a gift box). Keep every theme filling them.
- `retro` (Pixel Riot) is the default since run 26. It has `pixel: true`; every draw function
  in main.js has an early `if (T.pixel)` branch into retro.js. Paper/winter code paths are
  untouched by it.
- retro.js conventions: everything snaps to a 3px grid (`P`), sprites are row strings cached
  as 1px canvases and blitted with smoothing off, text goes through `ptext()` (5×7 bitmap
  font, emoji fall back to the system font; results cached per string/size/colour).
  Static scene (sky, skyline, platforms) is cached per `level.platforms` reference.
- Paper themes write in dark ink `#2b2233`; in retro `inkToWhite()` swaps that for white.
- Webcam faces in retro: sampled to 18×18 and posterized via getImageData (~15 fps). If the
  video is tainted the readback throws and it falls back to un-posterized pixels.
- Theme preference: stored in localStorage `pp-art` only when the host clicks a theme
  button (the old `pp-theme` key auto-saved whatever was shown, so it's deliberately ignored
  — otherwise returning players would never see the new default).

## Testing
- `python -m pytest` (49 tests). A venv with playwright + chromium exists at `/data/tmp/venv`
  (outside the repo; may not survive). Fake webcam: chromium args
  `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`.
- Port 8765 is taken on this machine by something else; use a random high port.
- `ps`/`pkill` aren't installed; find the server pid via `/proc/*/cmdline`.

## Ideas not done
- More Mario Party-style modes: a sweeping "hot rope"/laser to jump over, team 2v2 games,
  a board-game layer between minigames.
- Color Panic and Star Chase draw generic shapes in the retro theme (rects/paths, not
  sprites) except the star and ? block, which are retro.js sprites.
- Theme-specific sound sets (retro could use harsher square/noise SFX).
- Retro hill highlight/wave column still use the generic translucent rectangles.
