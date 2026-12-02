// Papercut Party client: lobby, platformer physics, cut-paper renderer, WebRTC webcams.

const $ = (id) => document.getElementById(id);
const W = 960, H = 540;
const PW = 38, PH = 50; // player hitbox
const GRAVITY = 2100, JUMP_V = 820, RUN = 300, ACCEL = 2600, FRICTION = 2200;
const EMOTES = ["🎉", "😂", "😱", "👋"];
const ICE = [{ urls: "stun:stun.l.google.com:19302" }];

const state = {
  ws: null, me: null, room: null, level: null,
  players: new Map(),   // id -> {id,name,color,score,x,y,tx,ty,vx,vy,f,s,emote,video}
  coins: new Map(),     // id -> {x,y,pending}
  local: null,          // my physics body
  keys: { left: false, right: false, jump: false },
  stream: null, micOn: true,
  peers: new Map(),     // id -> RTCPeerConnection
  confetti: [],
  lastSend: 0,
};

// ---------------------------------------------------------------- lobby
$("name").value = localStorage.getItem("pp-name") || "";
const urlRoom = new URLSearchParams(location.search).get("room");
if (urlRoom) $("code").value = urlRoom.toUpperCase();

$("cam-btn").onclick = async () => {
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
    state.stream = null;
    $("preview").srcObject = null;
    $("preview-empty").classList.remove("hidden");
    $("cam-btn").textContent = "Turn on camera";
    return;
  }
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 320, height: 320, facingMode: "user" }, audio: true,
    });
    $("preview").srcObject = state.stream;
    $("preview-empty").classList.add("hidden");
    $("cam-btn").textContent = "Turn off camera";
    $("lobby-error").textContent = "";
  } catch (err) {
    $("lobby-error").textContent = window.isSecureContext
      ? "Camera blocked: " + err.message
      : "Camera needs https:// or localhost.";
  }
};

$("create-btn").onclick = () => connect({ t: "create" });
$("join-btn").onclick = () => {
  const room = $("code").value.trim().toUpperCase();
  if (room.length !== 4) { $("lobby-error").textContent = "Room codes are 4 letters."; return; }
  connect({ t: "join", room });
};
$("code").addEventListener("keydown", (e) => { if (e.key === "Enter") $("join-btn").click(); });

function connect(hello) {
  const name = $("name").value.trim() || "Snipper";
  localStorage.setItem("pp-name", name);
  // Relative to the page so it works behind a path prefix (e.g. /shared/apps/party-games/).
  const wsUrl = new URL("ws", location.href);
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(wsUrl);
  state.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ ...hello, name }));
  ws.onmessage = (ev) => onMessage(JSON.parse(ev.data));
  ws.onclose = () => {
    if (state.me) { setStatus("Disconnected — reload to rejoin"); }
    else { $("lobby-error").textContent = "Could not reach the server."; }
  };
}

const send = (msg) => state.ws?.readyState === 1 && state.ws.send(JSON.stringify(msg));

// ---------------------------------------------------------------- network
function onMessage(m) {
  switch (m.t) {
    case "error":
      $("lobby-error").textContent = m.msg;
      break;
    case "welcome":
      state.me = m.you;
      state.level = m.level;
      enterRoom(m.room);
      for (const p of m.room.players) if (p.id !== state.me) startPeer(p.id, true);
      break;
    case "joined":
      addPlayer(m.player);
      state.room.host = m.host;
      renderStrip();
      break;
    case "left":
      removePlayer(m.id);
      state.room.host = m.host;
      renderStrip();
      break;
    case "pos": {
      const p = state.players.get(m.id);
      if (p) Object.assign(p, { tx: m.x, ty: m.y, vx: m.vx, vy: m.vy, f: m.f, s: m.s });
      break;
    }
    case "coin": {
      const c = state.coins.get(m.taken);
      if (c) burst(c.x, c.y, state.players.get(m.by)?.color);
      state.coins.delete(m.taken);
      for (const n of m.added) state.coins.set(n.id, { x: n.x, y: n.y, born: performance.now() });
      const p = state.players.get(m.by);
      if (p) p.score = m.score;
      renderStrip();
      break;
    }
    case "bonk": {
      for (const [id, s] of Object.entries(m.scores)) {
        const p = state.players.get(id);
        if (p) p.score = s;
      }
      const t = state.players.get(m.target);
      if (t) { t.squash = 1; burst(t.x, t.y - 20, "#ffffff"); }
      if (m.target === state.me) state.local.stun = 0.9;
      renderStrip();
      break;
    }
    case "emote": {
      const p = state.players.get(m.id);
      if (p) p.emote = { e: m.e, until: performance.now() + 1800 };
      break;
    }
    case "state":
      applyRoom(m.room);
      break;
    case "signal":
      onSignal(m.from, m.data);
      break;
  }
}

function enterRoom(room) {
  $("lobby").classList.add("hidden");
  $("play").classList.remove("hidden");
  $("room-code").textContent = room.code;
  history.replaceState(null, "", `?room=${room.code}`);
  for (const p of room.players) addPlayer(p);
  const me = state.players.get(state.me);
  me.video = makeVideo(state.stream, true);
  state.local = { x: me.x, y: me.y, vx: 0, vy: 0, f: 1, ground: false, coyote: 0, jumpBuf: 0, stun: 0 };
  applyRoom(room);
  requestAnimationFrame(loop);
}

function applyRoom(room) {
  const wasPlaying = state.room?.state === "playing";
  state.room = { code: room.code, state: room.state, host: room.host,
                 endsAt: performance.now() + room.timeLeft * 1000 };
  state.coins.clear();
  for (const c of room.coins) state.coins.set(c.id, { x: c.x, y: c.y, born: performance.now() });
  for (const p of room.players) {
    const known = state.players.get(p.id);
    if (known) known.score = p.score; else addPlayer(p);
  }
  if (room.state === "playing" && !wasPlaying) respawn();
  renderStrip();
  renderOverlay();
}

function addPlayer(p) {
  if (state.players.has(p.id)) return;
  state.players.set(p.id, { ...p, tx: p.x, ty: p.y, vx: 0, vy: 0, f: 1, s: "idle",
                            squash: 0, video: null, hue: 0 });
}

function removePlayer(id) {
  const p = state.players.get(id);
  p?.video?.remove();
  state.players.delete(id);
  state.peers.get(id)?.close();
  state.peers.delete(id);
}

// ---------------------------------------------------------------- webrtc
function makeVideo(stream, muted) {
  if (!stream) return null;
  const v = document.createElement("video");
  v.autoplay = true; v.playsInline = true; v.muted = muted;
  v.srcObject = stream;
  v.play().catch(() => {});
  return v;
}

function startPeer(id, initiator) {
  if (state.peers.has(id)) return state.peers.get(id);
  const pc = new RTCPeerConnection({ iceServers: ICE });
  state.peers.set(id, pc);
  pc.onicecandidate = (e) => e.candidate && send({ t: "signal", to: id, data: { ice: e.candidate } });
  pc.ontrack = (e) => {
    const p = state.players.get(id);
    if (!p) return;
    const stream = e.streams[0] || new MediaStream([e.track]);
    if (!p.video) p.video = makeVideo(stream, false);
    else if (p.video.srcObject !== stream) p.video.srcObject = stream;
    renderStrip();
  };
  if (initiator) {
    if (state.stream) state.stream.getTracks().forEach((t) => pc.addTrack(t, state.stream));
    else {
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });
    }
    pc.createOffer()
      .then((o) => pc.setLocalDescription(o))
      .then(() => send({ t: "signal", to: id, data: { sdp: pc.localDescription } }))
      .catch(console.error);
  }
  return pc;
}

async function onSignal(from, data) {
  const pc = state.peers.get(from) || startPeer(from, false);
  try {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      if (data.sdp.type === "offer") {
        if (state.stream) state.stream.getTracks().forEach((t) => pc.addTrack(t, state.stream));
        await pc.setLocalDescription(await pc.createAnswer());
        send({ t: "signal", to: from, data: { sdp: pc.localDescription } });
      }
    } else if (data.ice) {
      await pc.addIceCandidate(data.ice);
    }
  } catch (err) { console.warn("signal", err); }
}

$("mic-btn").onclick = () => {
  state.micOn = !state.micOn;
  state.stream?.getAudioTracks().forEach((t) => (t.enabled = state.micOn));
  $("mic-btn").textContent = state.micOn ? "Mic on" : "Mic off";
};
$("start-btn").onclick = () => send({ t: "start" });

// ---------------------------------------------------------------- DOM bits
function setStatus(text) { $("status").textContent = text; }

function renderStrip() {
  const strip = $("strip");
  const ids = [...state.players.keys()];
  for (const el of [...strip.children]) if (!state.players.has(el.dataset.id)) el.remove();
  ids.forEach((id, i) => {
    const p = state.players.get(id);
    let el = strip.querySelector(`[data-id="${id}"]`);
    if (!el) {
      el = document.createElement("div");
      el.className = "polaroid";
      el.dataset.id = id;
      el.style.setProperty("--tilt", `${(i % 2 ? 2 : -2) + (i % 3) - 1}deg`);
      el.innerHTML = `<div class="frame"></div><div class="name"></div><div class="score"></div>`;
      strip.append(el);
    }
    el.style.setProperty("--c", p.color);
    el.classList.toggle("me", id === state.me);
    el.classList.toggle("host", id === state.room.host);
    el.querySelector(".name").textContent = p.name + (id === state.me ? " (you)" : "");
    el.querySelector(".score").textContent = `● ${p.score}`;
    const frame = el.querySelector(".frame");
    if (p.video && frame.firstChild !== p.video) { frame.textContent = ""; frame.append(p.video); }
    else if (!p.video && !frame.textContent) frame.textContent = p.name[0].toUpperCase();
  });
  const isHost = state.room.host === state.me;
  $("start-btn").classList.toggle("hidden", !isHost || state.room.state === "playing");
  $("start-btn").textContent = state.room.state === "results" ? "Play again" : "Start round";
}

function renderOverlay() {
  const ov = $("overlay");
  const st = state.room.state;
  if (st === "playing") { ov.classList.add("hidden"); return; }
  ov.classList.remove("hidden");
  const isHost = state.room.host === state.me;
  const link = `${location.origin}${location.pathname}?room=${state.room.code}`;
  if (st === "lobby") {
    ov.innerHTML = `<div class="card"><h2>Room ${state.room.code}</h2>
      <p>Share the code or this link with friends:<br><b class="link"></b></p>
      <p>${isHost ? "Hit <b>Start round</b> when everyone's in." : "Waiting for the host to start…"}</p>
      <p>Warm up! Run around while you wait.</p></div>`;
    ov.querySelector(".link").textContent = link;
  } else {
    const ranked = [...state.players.values()].sort((a, b) => b.score - a.score);
    ov.innerHTML = `<div class="card"><h2>🏆 ${escapeHtml(ranked[0]?.name || "")} wins!</h2><ol></ol>
      <p>${isHost ? "Press <b>Play again</b> for another round." : "Waiting for the host…"}</p></div>`;
    const ol = ov.querySelector("ol");
    for (const p of ranked) {
      const li = document.createElement("li");
      li.textContent = `${p.name} — ${p.score} button${p.score === 1 ? "" : "s"}`;
      ol.append(li);
    }
    for (let i = 0; i < 80; i++) burst(W / 2, H / 3, null, 1);
  }
  // Clicks should pass to the canvas region only when playing; keep overlay passive.
  ov.style.pointerEvents = "none";
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---------------------------------------------------------------- input
const KEYMAP = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
                 ArrowUp: "jump", KeyW: "jump", Space: "jump" };
addEventListener("keydown", (e) => {
  if (!state.me || e.target.tagName === "INPUT") return;
  const k = KEYMAP[e.code];
  if (k) {
    e.preventDefault();
    if (k === "jump" && !state.keys.jump && state.local) state.local.jumpBuf = 0.12;
    state.keys[k] = true;
  }
  const n = "1234".indexOf(e.key);
  if (n >= 0 && !e.repeat) send({ t: "emote", e: EMOTES[n] });
});
addEventListener("keyup", (e) => { const k = KEYMAP[e.code]; if (k) state.keys[k] = false; });
addEventListener("blur", () => { state.keys = { left: false, right: false, jump: false }; });
for (const b of document.querySelectorAll("#touch button")) {
  const k = b.dataset.key;
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (k === "jump" && state.local) state.local.jumpBuf = 0.12;
    state.keys[k] = true;
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, () => (state.keys[k] = false));
}

// ---------------------------------------------------------------- physics
function respawn() {
  const sp = state.level.spawns[Math.floor(Math.random() * state.level.spawns.length)];
  Object.assign(state.local, { x: sp[0], y: sp[1], vx: 0, vy: 0 });
}

function step(dt) {
  const b = state.local, k = state.keys;
  b.stun = Math.max(0, b.stun - dt);
  const dir = b.stun > 0 ? 0 : (k.right ? 1 : 0) - (k.left ? 1 : 0);
  if (dir) { b.vx += dir * ACCEL * dt; b.f = dir; }
  else { const d = Math.min(Math.abs(b.vx), FRICTION * dt); b.vx -= Math.sign(b.vx) * d; }
  b.vx = Math.max(-RUN, Math.min(RUN, b.vx));

  b.jumpBuf = Math.max(0, b.jumpBuf - dt);
  b.coyote = b.ground ? 0.1 : Math.max(0, b.coyote - dt);
  if (b.jumpBuf > 0 && b.coyote > 0 && b.stun <= 0) {
    b.vy = -JUMP_V; b.jumpBuf = 0; b.coyote = 0; b.ground = false;
  }
  if (!k.jump && b.vy < -300) b.vy = -300; // short hop when released early
  b.vy = Math.min(b.vy + GRAVITY * dt, 1400);

  // horizontal
  b.x += b.vx * dt;
  b.x = Math.max(PW / 2, Math.min(W - PW / 2, b.x));
  // vertical with one-way-ish platforms (solid from above only)
  const prevBottom = b.y + PH / 2;
  b.y += b.vy * dt;
  b.ground = false;
  if (b.vy >= 0) {
    for (const [px, py, pw] of state.level.platforms) {
      const bottom = b.y + PH / 2;
      if (b.x + PW / 2 > px && b.x - PW / 2 < px + pw && prevBottom <= py + 1 && bottom >= py) {
        b.y = py - PH / 2; b.vy = 0; b.ground = true;
      }
    }
  }
  if (b.y > H + 120) respawn();

  const playing = state.room.state === "playing";
  // buttons
  if (playing) {
    for (const [id, c] of state.coins) {
      if (c.pending && performance.now() - c.pending < 800) continue;
      if (Math.abs(c.x - b.x) < PW / 2 + 14 && Math.abs(c.y - b.y) < PH / 2 + 14) {
        c.pending = performance.now();
        send({ t: "grab", id });
      }
    }
  }
  // stomps: falling onto someone's head
  if (b.vy > 0) {
    for (const [id, p] of state.players) {
      if (id === state.me) continue;
      const feet = b.y + PH / 2, head = p.y - PH / 2;
      if (Math.abs(p.x - b.x) < PW * 0.8 && feet > head - 4 && feet < head + 18) {
        b.vy = -JUMP_V * 0.7;
        if (playing) send({ t: "stomp", target: id });
        p.squash = 1;
      }
    }
  }

  const me = state.players.get(state.me);
  Object.assign(me, { x: b.x, y: b.y, tx: b.x, ty: b.y, vx: b.vx, vy: b.vy, f: b.f,
                      s: b.stun > 0 ? "stun" : b.ground ? (Math.abs(b.vx) > 20 ? "run" : "idle") : "air" });
  const now = performance.now();
  if (now - state.lastSend > 50) {
    state.lastSend = now;
    send({ t: "pos", x: Math.round(b.x), y: Math.round(b.y), vx: Math.round(b.vx),
           vy: Math.round(b.vy), f: b.f, s: me.s });
  }
}

// ---------------------------------------------------------------- render
const canvas = $("canvas");
const ctx = canvas.getContext("2d");

// Deterministic pseudo-random so torn edges don't flicker.
function rand(seed) { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

const paperGrain = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const img = g.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 120 + Math.random() * 135;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 18;
  }
  g.putImageData(img, 0, 0);
  return ctx.createPattern(c, "repeat");
})();

function tornRect(g, x, y, w, h, seed, jag = 3) {
  g.beginPath();
  const stepPx = 12;
  g.moveTo(x, y + rand(seed) * jag);
  for (let i = stepPx; i <= w; i += stepPx) g.lineTo(x + Math.min(i, w), y + rand(seed + i) * jag);
  for (let i = 0; i <= h; i += stepPx) g.lineTo(x + w + rand(seed + 99 + i) * jag - jag / 2, y + Math.min(i, h));
  for (let i = w; i >= 0; i -= stepPx) g.lineTo(x + i, y + h - rand(seed + 199 + i) * jag);
  g.closePath();
}

let bgCache = null;
function drawBackground(t) {
  if (!bgCache) {
    bgCache = document.createElement("canvas");
    bgCache.width = W; bgCache.height = H;
    const g = bgCache.getContext("2d");
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#9fdcd4"); sky.addColorStop(1, "#f6e6c4");
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    // halftone sun
    g.fillStyle = "#ffb54a";
    for (let y = -90; y <= 90; y += 9) for (let x = -90; x <= 90; x += 9) {
      const d = Math.hypot(x, y);
      if (d < 90) { g.beginPath(); g.arc(780 + x, 110 + y, 3.8 * (1 - d / 130), 0, 7); g.fill(); }
    }
    // layered paper hills
    const hills = [["#c9b8f0", 330, 70, 1], ["#8fcfb0", 380, 55, 2], ["#e9a28f", 430, 40, 3]];
    for (const [col, base, amp, s] of hills) {
      g.save();
      g.shadowColor = "rgba(43,34,51,.25)"; g.shadowOffsetY = -4; g.shadowBlur = 0;
      g.fillStyle = col;
      g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) {
        const y = base - Math.sin(x / (140 + s * 30) + s) * amp - Math.sin(x / 47 + s * 3) * 8 + rand(x + s) * 3;
        g.lineTo(x, y);
      }
      g.lineTo(W, H); g.closePath(); g.fill();
      g.restore();
    }
    g.fillStyle = paperGrain; g.fillRect(0, 0, W, H);
  }
  ctx.drawImage(bgCache, 0, 0);
  // hanging paper clouds sway on strings
  for (let i = 0; i < 4; i++) {
    const cx = 110 + i * 230 + (i % 2) * 30, len = 40 + (i % 3) * 25;
    const sway = Math.sin(t / 1400 + i * 1.7) * 0.06;
    ctx.save();
    ctx.translate(cx, 0); ctx.rotate(sway);
    ctx.strokeStyle = "rgba(43,34,51,.5)"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, len); ctx.stroke();
    ctx.translate(0, len + 18);
    paperBlob(() => {
      ctx.beginPath();
      ctx.arc(-26, 4, 18, 0, 7); ctx.arc(0, -6, 24, 0, 7); ctx.arc(28, 4, 16, 0, 7);
      ctx.rect(-40, 4, 80, 16);
    }, "#fffaf0");
    ctx.restore();
  }
}

// Fill a shape like a paper cut-out: dark offset shadow, white border, coloured face.
function paperBlob(path, fill, outline = 3) {
  ctx.save();
  ctx.translate(3, 4); path(); ctx.fillStyle = "rgba(43,34,51,.28)"; ctx.fill();
  ctx.restore();
  path(); ctx.lineJoin = "round";
  ctx.lineWidth = outline * 2; ctx.strokeStyle = "#fffaf0"; ctx.stroke();
  ctx.fillStyle = fill; ctx.fill();
}

function drawPlatforms() {
  state.level.platforms.forEach(([x, y, w, h], i) => {
    const big = h > 30;
    ctx.save();
    ctx.translate(4, 6); tornRect(ctx, x, y, w, h, i * 13); ctx.fillStyle = "rgba(43,34,51,.3)"; ctx.fill();
    ctx.restore();
    tornRect(ctx, x, y, w, big ? h + 10 : h, i * 13);
    ctx.fillStyle = big ? "#c7965f" : "#d9a86c"; ctx.fill();
    // corrugated cardboard stripe
    ctx.save(); ctx.clip();
    ctx.fillStyle = "rgba(255,255,255,.18)";
    for (let sx = x; sx < x + w; sx += 10) ctx.fillRect(sx, y + 8, 4, h);
    ctx.fillStyle = paperGrain; ctx.fillRect(x, y, w, h + 10);
    ctx.restore();
    // grass-paper top strip
    tornRect(ctx, x - 2, y - 4, w + 4, 10, i * 31 + 7, 4);
    ctx.fillStyle = ["#5fcf6b", "#3fb8af", "#ff8fc7"][i % 3]; ctx.fill();
    // stitching
    ctx.setLineDash([6, 5]); ctx.strokeStyle = "rgba(255,250,240,.85)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + 8, y + 12); ctx.lineTo(x + w - 8, y + 12); ctx.stroke();
    ctx.setLineDash([]);
  });
}

function drawCoins(t) {
  for (const [id, c] of state.coins) {
    if (c.pending && performance.now() - c.pending < 800) continue;
    const pop = Math.min(1, (t - (c.born || 0)) / 250);
    const bob = Math.sin(t / 300 + c.x) * 4;
    const spin = Math.cos(t / 400 + c.y);
    ctx.save();
    ctx.translate(c.x, c.y + bob);
    ctx.scale(Math.max(0.25, Math.abs(spin)) * pop, pop);
    paperBlob(() => { ctx.beginPath(); ctx.arc(0, 0, 14, 0, 7); }, "#ffc94a", 2.5);
    ctx.strokeStyle = "#c98a1a"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 9, 0, 7); ctx.stroke();
    ctx.fillStyle = "#2b2233";
    for (const [dx, dy] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) { ctx.beginPath(); ctx.arc(dx, dy, 1.8, 0, 7); ctx.fill(); }
    ctx.restore();
  }
}

function drawPlayer(p, t, isMe) {
  const run = p.s === "run";
  const legSwing = run ? Math.sin(t / 60) * 8 : 0;
  const squash = p.squash || 0;
  const air = p.s === "air";
  const sy = 1 - squash * 0.35 + (air ? Math.min(0.12, Math.abs(p.vy || 0) / 4000) : 0);
  const sx = 1 + squash * 0.3;
  p.squash = Math.max(0, squash - 0.06);

  ctx.save();
  ctx.translate(p.x, p.y + PH / 2);
  ctx.scale(sx, sy);
  // ground shadow
  ctx.fillStyle = "rgba(43,34,51,.18)";
  ctx.beginPath(); ctx.ellipse(0, 2, 18, 4, 0, 0, 7); ctx.fill();
  // legs: paper strips with little feet
  ctx.strokeStyle = "#2b2233"; ctx.lineWidth = 4; ctx.lineCap = "round";
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(s * 7, -14); ctx.lineTo(s * 8 + legSwing * s, -3); ctx.stroke();
  }
  // bean body
  paperBlob(() => {
    ctx.beginPath(); ctx.ellipse(0, -24, 17, 15, 0, 0, 7);
  }, p.color);
  // belly patch
  ctx.fillStyle = "rgba(255,250,240,.55)";
  ctx.beginPath(); ctx.ellipse(p.f * 3, -21, 8, 7, 0, 0, 7); ctx.fill();
  // arms
  ctx.strokeStyle = p.color; ctx.lineWidth = 5;
  const arm = air ? -10 : run ? Math.sin(t / 60 + 2) * 5 : 4;
  ctx.beginPath(); ctx.moveTo(-14, -26); ctx.lineTo(-22, -26 + arm); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(14, -26); ctx.lineTo(22, -26 + arm); ctx.stroke();

  // head: a round window with the player's webcam
  const hr = 22, hy = -54;
  paperBlob(() => { ctx.beginPath(); ctx.arc(0, hy, hr, 0, 7); }, p.color);
  const v = p.video;
  ctx.save();
  ctx.beginPath(); ctx.arc(0, hy, hr - 3, 0, 7); ctx.clip();
  if (v && v.readyState >= 2 && v.videoWidth) {
    const s = Math.min(v.videoWidth, v.videoHeight);
    ctx.save();
    ctx.translate(0, hy);
    if (isMe) ctx.scale(-1, 1);
    ctx.drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, -hr, -hr, hr * 2, hr * 2);
    ctx.restore();
  } else {
    // doodle face
    ctx.fillStyle = "#fffaf0"; ctx.fillRect(-hr, hy - hr, hr * 2, hr * 2);
    ctx.fillStyle = "#2b2233";
    const blink = Math.sin(t / 900 + p.x) > 0.97 ? 0.2 : 1;
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * 7 + p.f * 3, hy - 3, 3, 4 * blink, 0, 0, 7); ctx.fill(); }
    ctx.strokeStyle = "#2b2233"; ctx.lineWidth = 2;
    ctx.beginPath();
    if (p.s === "stun") ctx.arc(p.f * 3, hy + 10, 4, 0, 7);
    else ctx.arc(p.f * 3, hy + 5, 6, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }
  ctx.restore();
  // paper party-hat tab
  paperBlob(() => {
    ctx.beginPath(); ctx.moveTo(-9, hy - hr + 3); ctx.lineTo(4, hy - hr - 18); ctx.lineTo(13, hy - hr + 6); ctx.closePath();
  }, "#fffaf0", 1.5);
  ctx.fillStyle = p.color;
  ctx.beginPath(); ctx.arc(4, hy - hr - 18, 4, 0, 7); ctx.fill();
  ctx.restore();

  // stun stars
  if (p.s === "stun") {
    ctx.fillStyle = "#ffc94a"; ctx.font = "16px sans-serif"; ctx.textAlign = "center";
    for (let i = 0; i < 3; i++) {
      const a = t / 200 + (i * Math.PI * 2) / 3;
      ctx.fillText("✦", p.x + Math.cos(a) * 24, p.y - 58 + Math.sin(a) * 6);
    }
  }
  // name tag
  ctx.font = "bold 13px Trebuchet MS, sans-serif";
  ctx.textAlign = "center";
  const label = isMe ? "you" : p.name;
  const tw = ctx.measureText(label).width + 12;
  const ly = p.y - 96;
  ctx.fillStyle = "#2b2233"; ctx.fillRect(p.x - tw / 2 + 2, ly - 11, tw, 18);
  ctx.fillStyle = "#fffaf0"; ctx.fillRect(p.x - tw / 2, ly - 13, tw, 18);
  ctx.fillStyle = "#2b2233"; ctx.fillText(label, p.x, ly + 1);
  // emote
  if (p.emote && performance.now() < p.emote.until) {
    const k = 1 - (p.emote.until - performance.now()) / 1800;
    ctx.font = "30px sans-serif";
    ctx.fillText(p.emote.e, p.x + 30, p.y - 90 - k * 20);
  }
}

function burst(x, y, color, spread = 0) {
  const cols = ["#ff6b5b", "#3fb8af", "#ffc94a", "#7d6bff", "#ff8fc7"];
  const n = spread ? 1 : 14;
  for (let i = 0; i < n; i++) {
    state.confetti.push({
      x: spread ? Math.random() * W : x, y: spread ? -10 - Math.random() * 200 : y,
      vx: (Math.random() - 0.5) * (spread ? 80 : 360), vy: spread ? Math.random() * 60 : -Math.random() * 380,
      r: Math.random() * 6, vr: (Math.random() - 0.5) * 12,
      c: color && Math.random() < 0.5 ? color : cols[i % cols.length], life: spread ? 5 : 1.2,
    });
  }
}

function drawConfetti(dt) {
  state.confetti = state.confetti.filter((c) => (c.life -= dt) > 0 && c.y < H + 20);
  for (const c of state.confetti) {
    c.vy += 900 * dt * 0.5; c.x += c.vx * dt; c.y += c.vy * dt; c.r += c.vr * dt;
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.r);
    ctx.fillStyle = c.c; ctx.fillRect(-4, -2.5, 8, 5);
    ctx.restore();
  }
}

function drawHud(t) {
  if (state.room.state !== "playing") return;
  const left = Math.max(0, (state.room.endsAt - t) / 1000);
  setStatus(left > 0 ? `⏱ ${Math.ceil(left)}s — grab the buttons!` : "Time!");
  if (left < 10 && left > 0) {
    ctx.save();
    ctx.font = "bold 90px Trebuchet MS, sans-serif"; ctx.textAlign = "center";
    ctx.globalAlpha = 0.35 + 0.25 * Math.sin(t / 120);
    ctx.fillStyle = "#ff6b5b"; ctx.fillText(Math.ceil(left), W / 2, H / 2 + 30);
    ctx.restore();
  }
}

let lastT = performance.now();
function loop(t) {
  const dt = Math.min(0.033, (t - lastT) / 1000);
  lastT = t;
  if (state.local) step(dt);
  for (const [id, p] of state.players) {
    if (id === state.me) continue;
    // extrapolate a touch then ease toward the latest network position
    const k = 1 - Math.pow(0.0001, dt);
    p.x += ((p.tx ?? p.x) - p.x) * k;
    p.y += ((p.ty ?? p.y) - p.y) * k;
  }
  if (state.room.state !== "playing") setStatus(state.room.state === "results" ? "Round over!" : "Lobby — warm up!");
  drawBackground(t);
  drawPlatforms();
  drawCoins(t);
  const sorted = [...state.players.values()].sort((a, b) => (a.id === state.me) - (b.id === state.me));
  for (const p of sorted) drawPlayer(p, t, p.id === state.me);
  drawConfetti(dt);
  drawHud(t);
  requestAnimationFrame(loop);
}
