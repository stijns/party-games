# Agent notes (Papercut Party)

## Shape of the app
- `server.py` (aiohttp) serves `public/` and the `/ws` WebSocket; `game.py` has rooms, modes,
  themes menu, party points; `bots.py` simulates bots server-side. `Room.update()` runs 20×/s.
- Client is plain ES modules, no build step: `public/main.js` (lobby, physics, renderer,
  WebRTC) imports `public/retro.js` (the 16-bit theme's drawing code).
- Deployed under a path prefix (`/shared/apps/party-games/`): every URL in the client must be
  relative (WebSocket is `new URL("ws", location.href)`). Page needs the trailing slash.

## Art themes
- Menu (names/icons/blurbs + `DEFAULT_THEME`) lives in `game.py THEMES`; the drawing lives in
  `THEMES` in `main.js`. Adding a theme = entry in both + optional `body[data-theme=…]` CSS.
- Theme fields used by game text: `dropWord`, `dropIcon`, `outText`, `goldName`, `goldWord`,
  `bonkText`, `stealText`, `confetti`, `weather`. Keep every theme filling all of them.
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
- `python -m pytest` (38 tests). A venv with playwright + chromium exists at `/data/tmp/venv`
  (outside the repo; may not survive). Fake webcam: chromium args
  `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`.
- Port 8765 is taken on this machine by something else; use a random high port.
- `ps`/`pkill` aren't installed; find the server pid via `/proc/*/cmdline`.

## Ideas not done
- Theme-specific sound sets (retro could use harsher square/noise SFX).
- Retro hill highlight/wave column still use the generic translucent rectangles.
