// Papercut Party client: lobby, platformer physics, cut-paper renderer, WebRTC webcams,
// plus the party-game modes and their arenas (every game has its own stage, see
// ARENAS in game.py) and bots.

import * as retro from "./retro.js";
import * as toon from "./toon.js";
import * as arcade from "./arcade.js";

const $ = (id) => document.getElementById(id);
const W = 960, H = 540;
const PW = 38, PH = 50; // player hitbox
const GRAVITY = 2100, JUMP_V = 820, RUN = 300, ACCEL = 2600, FRICTION = 2200;
const EMOTES = ["🎉", "😂", "😱", "👋"];
const ICE = [{ urls: "stun:stun.l.google.com:19302" }];

const state = {
  ws: null, me: null, room: null, level: null, modes: {}, themes: {}, arenas: {},
  players: new Map(),   // id -> {id,name,color,score,x,y,tx,ty,vx,vy,f,s,emote,video}
  coins: new Map(),     // id -> {x,y,pending}
  blocks: new Map(),    // block party: id -> {x,y,lucky,born,pending}
  zap: null,            // color panic: {color,born} right after a zap
  drops: new Map(),     // pencil rain: id -> {x,y,speed}
  flash: 0,             // red flash when you get hit
  booms: [],            // hot potato explosions: {x,y,born}
  local: null,          // my physics body
  keys: { left: false, right: false, jump: false, throw: false, up: false, down: false, act: false },
  stream: null, micOn: true,
  peers: new Map(),     // id -> RTCPeerConnection
  confetti: [],
  pops: [],             // floating "+1" / "BONK!" text: {x,y,text,color,born}
  banner: null,         // big centre-screen announcement: {text,sub,color,born,dur}
  shake: 0,             // screen shake in pixels, decays every frame
  wave: null,           // pencil rain wave: {gap,width,until}
  rope: null,           // jump rope: {band,top,bottom,x,dir,speed}
  debris: [],           // crumble: falling platform chunks
  balls: new Map(),     // snowball fight: id -> {x,y,vx,vy,by}
  splats: [],           // snowball fight: {x,y,born,hit}
  micro: null,          // micro mayhem: the current instruction
  verdict: null,        // micro mayhem: {pass:Set, fail:Set, born}
  paint: new Map(),     // paint party: platform index -> [owner id per cell]
  cam: { x: 0, y: 0 },  // scrolling arenas (Obstacle Dash, Lava Tower): top-left of the view
  cp: 0,                // obstacle dash: checkpoints I've passed (where I respawn)
  key: null,            // my all-time scoreboard key
  nextTick: 0, lastBeep: 0, lastCallBeep: 0,
  lastSend: 0,
};

// The camera (top-left of the view, in world pixels) while drawing the world.
let camX = 0, camY = 0;

// ---------------------------------------------------------------- sound
// Every sound is synthesized with WebAudio, so there are no audio files.
const audio = { ctx: null, on: localStorage.getItem("pp-sound") !== "off" };
function audioCtx() {
  if (!audio.ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    audio.ctx = new C();
  }
  if (audio.ctx.state === "suspended") audio.ctx.resume();
  return audio.ctx;
}
// Browsers only start audio after a user gesture.
for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, audioCtx, { once: true });

function tone(freq, dur, { type = "square", vol = 0.1, slide = 0, delay = 0 } = {}) {
  const a = audio.ctx;
  if (!audio.on || !a || a.state !== "running") return;
  const t0 = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

function noise(dur, vol, cutoff) {
  const a = audio.ctx;
  if (!audio.on || !a || a.state !== "running") return;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  src.buffer = buf; f.type = "lowpass"; f.frequency.value = cutoff; g.gain.value = vol;
  src.connect(f).connect(g).connect(a.destination);
  src.start();
}

const notes = (list, step, opts) => list.forEach((f, i) => tone(f, step * 1.6, { ...opts, delay: i * step }));
const SFX = {
  jump: () => tone(300, 0.12, { vol: 0.035, slide: 300 }),
  boing: () => tone(240, 0.2, { type: "sine", vol: 0.2, slide: 420 }),
  coin: (mine) => notes([988, 1319], 0.06, { vol: mine ? 0.07 : 0.025 }),
  gold: () => notes([784, 988, 1319, 1568, 2093], 0.05, { vol: 0.06 }),
  bonk: () => tone(200, 0.16, { type: "triangle", vol: 0.3, slide: -140 }),
  steal: () => notes([880, 660, 440], 0.05, { type: "sawtooth", vol: 0.05 }),
  pass: () => tone(420, 0.12, { type: "sawtooth", vol: 0.06, slide: 500 }),
  tick: (hot, loud) => tone(hot ? 1500 : 950, 0.03, { vol: (loud ? 0.08 : 0.03) * (hot ? 1.5 : 1) }),
  boom: () => { noise(0.8, 0.6, 700); tone(120, 0.6, { type: "sine", vol: 0.45, slide: -90 }); },
  hit: () => { noise(0.15, 0.3, 2500); tone(320, 0.2, { type: "sawtooth", vol: 0.08, slide: -220 }); },
  king: () => notes([523, 659, 784, 1046], 0.07, { type: "triangle", vol: 0.12 }),
  warn: () => notes([880, 0.0001, 880], 0.09, { type: "triangle", vol: 0.1 }),
  wave: () => tone(160, 0.7, { type: "sawtooth", vol: 0.07, slide: 500 }),
  frenzy: () => notes([523, 659, 784, 1046, 784, 1046, 1319], 0.05, { vol: 0.06 }),
  beep: () => tone(660, 0.08, { vol: 0.06 }),
  go: () => { notes([523, 784], 0.09, { vol: 0.08 }); tone(1046, 0.35, { vol: 0.08, delay: 0.18 }); },
  call: () => notes([660, 880, 1175], 0.07, { type: "square", vol: 0.07 }),
  zap: () => { noise(0.35, 0.35, 5000); tone(1800, 0.3, { type: "sawtooth", vol: 0.07, slide: -1600 }); },
  bump: () => tone(180, 0.08, { type: "square", vol: 0.08, slide: 120 }),
  dud: () => { noise(0.4, 0.4, 900); tone(200, 0.4, { type: "sine", vol: 0.3, slide: -150 }); },
  star: () => notes([784, 1046, 1319, 1568], 0.06, { type: "triangle", vol: 0.1 }),
  win: () => { notes([523, 659, 784, 1046, 784, 1046], 0.11, { type: "triangle", vol: 0.12 });
               tone(1319, 0.6, { type: "triangle", vol: 0.1, delay: 0.66 }); },
};
function sfx(name, ...args) { try { SFX[name]?.(...args); } catch { /* audio is best-effort */ } }

// Juice: floating text, big banners, screen shake.
function popText(x, y, text, color = "#2b2233") {
  state.pops.push({ x, y, text, color, born: performance.now() });
}
function announce(text, sub = "", color = "#ffc94a", dur = 1.8) {
  state.banner = { text, sub, color, born: performance.now(), dur };
}
const shake = (px) => { state.shake = Math.max(state.shake, px); };
const nameOf = (id) => (id === state.me ? "You" : state.players.get(id)?.name || "Someone");

// ---------------------------------------------------------------- lobby
$("name").value = localStorage.getItem("pp-name") || "";
// A random id this browser keeps, so the all-time scoreboard knows you (with your name).
let uid = localStorage.getItem("pp-uid");
if (!uid) {
  uid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  localStorage.setItem("pp-uid", uid);
}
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

$("create-btn").onclick = () => connect({ t: "create", theme: localStorage.getItem("pp-art") || DEFAULT_THEME });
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
  ws.onopen = () => ws.send(JSON.stringify({ ...hello, name, uid }));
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
      state.key = m.key || null;
      if (m.key) localStorage.setItem("pp-key", m.key);
      state.arenas = m.arenas || {};
      state.level = state.arenas[m.room.mode] || m.level;
      state.modes = m.modes || {};
      state.groups = m.groups || {};
      state.tourGames = m.tourGames || 4;
      state.themes = m.themes || {};
      state.rouletteSeen = m.room.roulette?.seq || 0; // don't replay a spin from before you came
      enterRoom(m.room);
      for (const p of m.room.players) if (p.id !== state.me && !p.bot) startPeer(p.id, true);
      break;
    case "joined":
      addPlayer(m.player);
      state.room.host = m.host;
      renderStrip();
      renderOverlay();
      break;
    case "left":
      removePlayer(m.id);
      state.room.host = m.host;
      renderStrip();
      renderOverlay();
      break;
    case "notice":
      flashNotice(m.msg);
      break;
    case "scores":
      setScores(m.scores);
      break;
    case "bomb": {
      state.room.bomb = m.holder;
      if (!m.from) state.room.sizzling = false; // a fresh bomb with a new fuse
      const p = state.players.get(m.holder);
      if (p && m.from) {
        burst(p.x, p.y - 40, "#2b2233");
        popText(p.x, p.y - 80, "TAG!", "#ff6b5b");
        sfx("pass");
      }
      if (m.holder === state.me) announce("💣 You've got the bomb!", "Touch someone to pass it", "#ff9f40", 1.4);
      else if (m.from === state.me) popText(state.local.x, state.local.y - 80, "Phew!", "#3fb8af");
      break;
    }
    case "sizzle": {
      state.room.sizzling = true;
      const p = state.players.get(m.holder);
      if (p) popText(p.x, p.y - 90, "SSSSS…", "#ff6b5b");
      if (m.holder === state.me) announce("🔥 It's gonna blow!", "PASS IT NOW", "#ff6b5b", 1.5);
      sfx("warn");
      break;
    }
    case "boom": {
      const p = state.players.get(m.id);
      if (p) p.out = true;
      state.room.bomb = null;
      state.room.sizzling = false;
      state.booms.push({ x: m.x, y: m.y, born: performance.now() });
      for (let i = 0; i < 3; i++) burst(m.x, m.y - 30, "#ff9f40");
      setScores(m.scores);
      shake(m.id === state.me ? 22 : 12);
      retro.glitch(m.id === state.me ? 400 : 180);
      sfx("boom");
      const left = [...state.players.values()].filter((q) => !q.out).length;
      announce(m.id === state.me ? "💥 KABOOM! You're out" : `💥 ${nameOf(m.id)} went boom!`,
               left > 1 ? `${left} left — everyone else +1` : "", "#ff9f40");
      break;
    }
    case "hill_soon":
      state.room.hillNext = m.index;
      sfx("warn");
      break;
    case "hill":
      state.room.hill = m.index;
      state.room.hillNext = null;
      state.room.king = null;
      announce("👑 The crown moved!", "Get up there", "#ffc94a", 1.1);
      break;
    case "king": {
      const was = state.room.king;
      state.room.king = m.id;
      state.room.onHill = m.count;
      const p = state.players.get(m.id);
      if (p && m.id !== was) {
        popText(p.x, p.y - 100, m.id === state.me ? "KING! ×2" : "KING", "#ff9f40");
        if (m.id === state.me) sfx("king");
      }
      break;
    }
    case "drop":
      state.drops.set(m.id, { x: m.x, y: m.y, speed: m.speed, heavy: !!m.heavy });
      break;
    case "wave":
      state.wave = { gap: m.gap, width: m.width, until: performance.now() + 3200 };
      announce(`${T.dropIcon} ${T.dropWord.toUpperCase()} WAVE!`, "Run to the gap!", "#7d6bff", 1.6);
      sfx("wave");
      break;
    case "hit": {
      const d = state.drops.get(m.drop);
      state.drops.delete(m.drop);
      const p = state.players.get(m.id);
      if (p) {
        Object.assign(p, { lives: m.lives, out: m.out, hitAt: performance.now() });
        p.squash = 1;
        burst(d ? d.x : p.x, p.y - 40, "#ffc94a");
        popText(p.x, p.y - 90, m.out ? "OUT!" : "−1 ❤️", "#ff6b5b");
        if (m.out && m.id !== state.me) announce(`${T.dropIcon} ${p.name} is out!`, "", "#ffc94a", 1.2);
      }
      if (m.id === state.me) {
        state.flash = 1;
        shake(14);
        retro.glitch(220);
        if (m.out) announce(T.outText, "Watch the others as a ghost", "#ff6b5b");
      }
      sfx("hit");
      renderStrip();
      break;
    }
    case "call": { // Perfect Match: colours show for m.show s, then go blank and the colour is called
      state.room.panels = m.panels;
      state.room.callColor = m.color;
      state.room.revealEndsAt = performance.now() + m.show * 1000;
      state.room.callEndsAt = performance.now() + m.in * 1000;
      state.room.callLen = m.in - m.show;
      state.room.showLen = m.show;
      state.room.called = false;
      state.zap = null;
      announce("👀 MEMORISE!", "Remember the colours", "#ffffff", Math.min(1.4, m.show));
      sfx("warn");
      break;
    }
    case "zap": {
      state.room.callColor = null;
      state.zap = { color: m.color, born: performance.now() };
      for (const i of m.dropped) {
        state.room.gone.add(i);
        const [x, y, w] = state.level.platforms[i];
        for (let k = 0; k < Math.ceil(w / 26); k++) {
          state.debris.push({ x: x + k * 26, y, vx: (Math.random() - 0.5) * 60, vy: Math.random() * -60,
                              r: 0, vr: (Math.random() - 0.5) * 4, c: panelColor(state.room.panels[i]).color });
        }
      }
      for (const id of m.safe) {
        const p = state.players.get(id);
        if (p) popText(p.x, p.y - 90, "+1", p.color);
      }
      setScores(m.scores);
      sfx("zap");
      shake(m.dropped.length ? 8 : 3);
      if (!m.safe.length) announce("Everybody missed!", "Nothing drops — try again", "#ffc94a", 1.2);
      break;
    }
    case "thunk": { // Pencil Rain: a shelter caught a pencil
      const d = state.drops.get(m.drop);
      state.drops.delete(m.drop);
      if (d) { burst(d.x, state.level.platforms[m.index][1] - 4, "#ffffff"); popText(d.x, state.level.platforms[m.index][1] - 20, "THUNK", "#2b2233"); }
      sfx("bump");
      break;
    }
    case "micro": {
      state.micro = { kind: m.kind, rev: m.rev, target: m.target, radius: m.radius, len: m.len,
                      startsAt: performance.now() + m.intro * 1000, n: m.n };
      state.verdict = null;
      const info = MICRO_TEXT[m.kind] || ["???", ""];
      announce(info[0], (m.rev ? "🔀 CONTROLS REVERSED! · " : "") + info[1], m.rev ? "#ff8fc7" : "#ffc94a", m.intro + 0.4);
      sfx("call");
      if (m.rev) retro.glitch(300);
      break;
    }
    case "micro_ok": {
      const p = state.players.get(m.id);
      if (p) { popText(p.x, p.y - 90, "✔", "#5fcf6b"); burst(p.x, p.y - 40, "#5fcf6b"); }
      if (m.id === state.me) sfx("coin", true);
      break;
    }
    case "verdict": {
      const mine = m.pass.includes(state.me) ? "pass" : m.fail.includes(state.me) ? "fail" : null;
      state.verdict = { pass: new Set(m.pass), fail: new Set(m.fail), born: performance.now(), kind: m.kind, target: m.target };
      state.micro = null;
      for (const [id, lives] of Object.entries(m.lives)) {
        const p = state.players.get(id);
        if (p) { p.lives = lives; if (m.out.includes(id)) { p.out = true; p.squash = 1; } }
      }
      if (m.kind === "dodge" && m.target) { state.booms.push({ x: m.target[0], y: m.target[1], born: performance.now() }); shake(10); sfx("boom"); }
      setScores(m.scores);
      if (mine === "pass") { sfx("king"); announce("✔ NICE!", "+1", "#5fcf6b", 0.8); }
      else if (mine === "fail") {
        sfx("hit"); state.flash = 1; shake(8); retro.glitch(200);
        announce(m.out.includes(state.me) ? "💀 GAME OVER" : "✘ FAIL", m.out.includes(state.me) ? "Watch the others as a ghost" : "−1 ❤️", "#ff6b5b", 1);
      } else if (!m.pass.length) announce("Everybody failed!", "Nobody loses a heart", "#ffc94a", 1);
      renderStrip();
      break;
    }
    case "ball":
      state.balls.set(m.id, { x: m.x, y: m.y, vx: m.vx, vy: m.vy, by: m.by });
      if (m.by === state.me) sfx("pass");
      break;
    case "splat": {
      state.balls.delete(m.id);
      state.splats.push({ x: m.x, y: m.y, born: performance.now(), hit: !!m.hit });
      if (m.hit) {
        const p = state.players.get(m.hit);
        if (p) { p.squash = 1; p.hitAt = performance.now(); popText(p.x, p.y - 80, m.by === state.me ? "+1 SPLAT!" : "SPLAT!", "#4aa3ff"); }
        burst(m.x, m.y, "#ffffff");
        setScores(m.scores);
        if (m.hit === state.me) {
          Object.assign(state.local, { stun: 0.7, vx: (m.dir || 1) * 380, vy: -250, ground: false });
          shake(8); state.flash = 0.5; retro.glitch(120);
        }
        sfx(m.by === state.me ? "coin" : "bonk", true);
      } else sfx("bump");
      break;
    }
    case "paint":
      for (const [i, c, owner] of m.cells) {
        const row = state.paint.get(i);
        if (row) row[c] = owner;
      }
      setScores(m.scores);
      break;
    case "blocks":
      for (const n of m.added) state.blocks.set(n.id, { x: n.x, y: n.y, lucky: n.lucky, born: performance.now() });
      break;
    case "block": {
      state.blocks.delete(m.id);
      const p = state.players.get(m.by);
      if (p) { p.score = m.score; if (m.gain < 0) p.squash = 1; }
      if (m.gain > 0) {
        burst(m.x, m.y - 10, m.lucky ? "#ffc94a" : p?.color);
        if (m.lucky) for (let i = 0; i < 2; i++) burst(m.x, m.y - 10, "#ffc94a");
        popText(m.x, m.y - 30, `+${m.gain}${m.gain >= 5 ? " ✨" : ""}`, m.lucky ? "#ff9f40" : p?.color);
        sfx(m.gain >= 5 ? "gold" : "coin", m.by === state.me);
        if (m.gain >= 5 && m.by !== state.me) popText(m.x, m.y - 54, `${p?.name || "?"} hit the jackpot!`, "#2b2233");
      } else {
        state.booms.push({ x: m.x, y: m.y + 20, born: performance.now() });
        popText(m.x, m.y - 30, m.lost ? `DUD! −${m.lost}` : "DUD!", "#ff6b5b");
        sfx("dud");
        if (m.by === state.me) {
          shake(12); retro.glitch(200); state.flash = 0.7;
          Object.assign(state.local, { stun: 0.9, vy: 200 });
        }
      }
      renderStrip();
      break;
    }
    case "star": {
      const was = state.room.starHolder;
      state.room.starHolder = m.holder;
      state.room.star = m.holder ? null : [m.x, m.y];
      if (m.holder) {
        const p = state.players.get(m.holder);
        if (p) { burst(p.x, p.y - 60, "#ffc94a"); popText(p.x, p.y - 110, m.holder === state.me ? "GOT THE STAR!" : "⭐", "#ff9f40"); }
        if (m.holder === state.me) { sfx("star"); announce("⭐ You've got the star!", "Keep away from everyone", "#ffc94a", 1.3); }
        else sfx("coin", false);
      } else if (was) {
        popText(m.x, m.y - 30, "⭐ the star flew off!", "#ff9f40");
        sfx("warn");
      }
      break;
    }
    case "rush":
      state.room.starRush = true;
      announce("⭐ STAR RUSH!", "Double points for the holder", "#ff8fc7");
      sfx("frenzy");
      break;
    case "reveal": { // Obstacle Dash: someone dropped through a fake tile
      state.room.fakes.delete(m.index);
      state.room.gone.add(m.index);
      const [x, y, w] = state.level.platforms[m.index];
      for (let i = 0; i < Math.ceil(w / 20); i++) {
        state.debris.push({ x: x + i * 20, y, vx: (Math.random() - 0.5) * 80, vy: Math.random() * -120,
                            r: 0, vr: (Math.random() - 0.5) * 4, c: "#ff6b5b" });
      }
      popText(x + w / 2, y - 30, m.by === state.me ? "FAKE! 😱" : "FAKE!", "#ff6b5b");
      sfx("dud");
      break;
    }
    case "checkpoint": {
      const p = state.players.get(m.id);
      if (p) p.progress = m.n;
      if (m.id === state.me) {
        state.cp = Math.max(state.cp, m.n);
        popText(state.local.x, state.local.y - 90, "🚩 CHECKPOINT", "#5fcf6b");
        sfx("king");
      }
      renderStrip();
      break;
    }
    case "finish": case "summit": {
      const p = state.players.get(m.id);
      if (p) {
        p.done = m.place;
        for (let i = 0; i < 2; i++) burst(p.x, p.y - 40, p.color);
        popText(p.x, p.y - 110, `${ordinal(m.place + 1)}! +${m.pts}`, "#ffc94a");
      }
      const what = m.t === "finish" ? "🏁" : "🏔️";
      if (m.id === state.me) {
        announce(`${what} ${m.t === "finish" ? "FINISHED" : "SUMMIT"}! ${ordinal(m.place + 1)}`, `+${m.pts}`, "#ffc94a", 2);
        sfx("win");
      } else {
        flashNotice(`${what} ${p?.name || "Someone"} ${m.t === "finish" ? "crossed the line" : "reached the top"} ${ordinal(m.place + 1)}!`);
        sfx("star");
      }
      renderStrip();
      break;
    }
    case "hurry":
      state.room.endsAt = performance.now() + m.left * 1000;
      announce(`⏱ ${m.left} SECONDS LEFT!`, "Someone finished — hurry!", "#ff8fc7", 1.8);
      sfx("frenzy");
      break;
    case "whack": { // a hammer or boulder sent someone flying
      const p = state.players.get(m.id);
      if (p && m.id !== state.me) { p.squash = 1; popText(m.x, m.y - 70, "WHACK!", "#ff9f40"); burst(m.x, m.y - 20, "#ffffff"); }
      break;
    }
    case "rope":
      state.rope = { band: m.band, top: m.top, bottom: m.bottom, x: m.x, dir: m.dir, speed: m.speed };
      sfx("wave");
      break;
    case "snag": {
      const p = state.players.get(m.id);
      if (p) {
        Object.assign(p, { lives: m.lives, out: m.out, hitAt: performance.now() });
        p.squash = 1;
        burst(p.x, p.y - 20, T.rope[0]);
        popText(p.x, p.y - 90, m.out ? "OUT!" : "SNAGGED! −1 ❤️", "#ff6b5b");
        if (m.out && m.id !== state.me) announce(`🪢 ${p.name} is out!`, "", "#ffc94a", 1.2);
      }
      if (m.id === state.me) {
        Object.assign(state.local, { stun: 0.4, vx: (m.dir || 1) * 300, vy: -300, ground: false });
        state.flash = 1; shake(12); retro.glitch(200);
        if (m.out) announce("🪢 Tripped out!", "Watch the others as a ghost", "#ff6b5b");
      }
      sfx("hit");
      renderStrip();
      break;
    }
    case "rope_done":
      state.rope = null;
      setScores(m.scores);
      break;
    case "shove": {
      popText(m.x, m.y - 60, "BUMP!", "#ff9f40");
      burst(m.x, m.y, "#ffffff");
      const d = m.a === state.me ? -m.dir : m.b === state.me ? m.dir : 0;
      if (d) {
        Object.assign(state.local, { stun: 0.25, vx: d * 560, vy: -260, ground: false });
        shake(6);
      }
      sfx("boing");
      break;
    }
    case "ko": {
      const p = state.players.get(m.id);
      setScores(m.scores);
      if (p) {
        p.out = m.out;
        const lava = state.room.mode === "tower";
        const who = m.by ? `${nameOf(m.by)} KO'd ${m.id === state.me ? "you" : p.name}!` : `${m.id === state.me ? "You" : p.name} ${lava ? "got toasted" : "fell in"}!`;
        flashNotice((modeInfo().icon || "") + " " + who);
        popText(p.x, Math.min(p.y, H - 40) - 40, m.by ? `KO! +${m.pts || 2}` : lava ? "TOASTED!" : m.out ? "OUT!" : "SPLAT!", "#ff6b5b");
        if (lava) for (let i = 0; i < 2; i++) burst(p.x, p.y, "#ff9f40");
      }
      if (m.by === state.me) { sfx("steal"); announce("🥊 KO!", `+${m.pts || 2}`, "#ffc94a", 1); }
      if (m.id === state.me) {
        shake(10); retro.glitch(250);
        if (m.out) announce(state.room.mode === "bumper" ? "🥊 Knocked out!" : state.room.mode === "tower" ? "🔥 Toasted!" : "😱 You fell!",
                            "Watch the others as a ghost", "#ff6b5b");
        if (state.room.mode === "tower") respawn(); // ghosts watch from the top
      }
      sfx("boom");
      renderStrip();
      break;
    }
    case "sudden":
      state.room.sudden = true;
      announce("☠️ SUDDEN DEATH", "Fall now and you're out", "#ff6b5b", 2);
      retro.glitch(300);
      sfx("go");
      break;
    case "crack": // level 1..4 = how cracked; 0 = healed
      if (m.level) state.room.cracks.set(m.index, m.level); else state.room.cracks.delete(m.index);
      if (m.level > (state.room.cracksPrev?.get(m.index) || 0)) sfx("tick", m.level >= 3, false);
      (state.room.cracksPrev ||= new Map()).set(m.index, m.level);
      break;
    case "crumble": {
      state.room.cracks.delete(m.index);
      state.room.gone.add(m.index);
      const [x, y, w] = state.level.platforms[m.index];
      for (let i = 0; i < Math.ceil(w / 20); i++) {
        state.debris.push({ x: x + i * 20, y, vx: (Math.random() - 0.5) * 60, vy: Math.random() * -80,
                            r: 0, vr: (Math.random() - 0.5) * 4, c: T.plat.tops[m.index % T.plat.tops.length] });
      }
      shake(4);
      sfx("bump");
      break;
    }
    case "restore":
      state.room.gone.delete(m.index);
      break;
    case "frenzy":
      state.room.frenzy = true;
      for (const n of m.added) state.coins.set(n.id, { x: n.x, y: n.y, gold: n.gold, born: performance.now() });
      announce("🔘 BUTTON FRENZY!", "Last 15 seconds — grab everything!", "#ff8fc7");
      sfx("frenzy");
      break;
    case "pos": {
      const p = state.players.get(m.id);
      if (p) Object.assign(p, { tx: m.x, ty: m.y, vx: m.vx, vy: m.vy, f: m.f, s: m.s });
      break;
    }
    case "coin": {
      const c = state.coins.get(m.taken);
      const p = state.players.get(m.by);
      if (c) {
        burst(c.x, c.y, c.gold ? "#ffc94a" : p?.color);
        if (c.gold) for (let i = 0; i < 2; i++) burst(c.x, c.y, "#ffc94a");
        popText(c.x, c.y - 20, c.gold ? "+3 ✨" : "+1", c.gold ? "#ff9f40" : p?.color);
        if (c.gold) {
          sfx("gold");
          if (m.by !== state.me) popText(c.x, c.y - 44, `${p?.name || "?"} got the ${T.goldWord}!`, "#2b2233");
        } else sfx("coin", m.by === state.me);
      }
      state.coins.delete(m.taken);
      for (const n of m.added) state.coins.set(n.id, { x: n.x, y: n.y, gold: n.gold, born: performance.now() });
      if (m.added.some((n) => n.gold)) popText(W / 2, 40, `✨ A ${T.goldName} appeared! ✨`, "#ff9f40");
      if (p && m.score != null) p.score = m.score;
      renderStrip();
      break;
    }
    case "bonk": {
      for (const [id, s] of Object.entries(m.scores)) {
        const p = state.players.get(id);
        if (p) p.score = s;
      }
      const t = state.players.get(m.target);
      if (t) {
        t.squash = 1;
        burst(t.x, t.y - 20, "#ffffff");
        popText(t.x, t.y - 70, m.stole ? T.stealText : T.bonkText, m.stole ? "#ff6b5b" : "#7d6bff");
      }
      sfx(m.stole ? "steal" : "bonk");
      if (m.paint) {
        state.paint = new Map(Object.entries(m.paint).map(([i, cells]) => [Number(i), cells]));
        const t2 = state.players.get(m.target);
        if (t2) popText(t2.x, t2.y - 100, "SPLASH!", state.players.get(m.by)?.color);
      }
      if (m.star !== undefined && m.star !== state.room.starHolder) {
        state.room.starHolder = m.star;
        const h = state.players.get(m.star);
        if (h) { burst(h.x, h.y - 60, "#ffc94a"); popText(h.x, h.y - 110, "STAR STOLEN!", "#ff9f40"); }
        if (m.star === state.me) { sfx("star"); announce("⭐ Stolen! It's yours", "Now run!", "#ffc94a", 1.2); }
        else if (m.target === state.me) announce("⭐ Your star got nicked!", "Stomp them back", "#ff6b5b", 1.2);
      }
      if (m.target === state.me) {
        // stunned and shoved away from whoever landed on you
        Object.assign(state.local, { stun: 0.9, vx: (m.dir || 1) * 520 * (m.power || 1), vy: -420, ground: false });
        shake(9);
        retro.glitch(120);
      } else if (m.by === state.me) shake(4);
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
    case "g": // Boom Maze, Light Trails, Brain Blitz (see arcade.js)
      arcade.onEvent(m);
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
  const prev = state.room?.state;
  if (room.state === "results" && prev === "playing") state.roundMode = state.room.mode; // a tournament moves on to the next game
  setTheme(room.theme || DEFAULT_THEME);
  // every game has its own arena: switch to it (also in the lobby, as a preview)
  const arena = state.arenas[room.mode];
  const moved = arena && arena !== state.level;
  if (arena) state.level = arena;
  $("touch")?.classList.toggle("snow", room.mode === "snowball");
  const view = state.modes[room.mode]?.view || "side";
  $("touch")?.classList.toggle("top", view === "top");
  $("touch")?.classList.toggle("show", view === "show");
  const act = $("touch")?.querySelector(".throw-btn");
  if (act) act.textContent = room.mode === "boom" ? "💣" : room.mode === "trails" ? "⚡" : "❄";
  state.room = { code: room.code, state: room.state, host: room.host, mode: room.mode, theme: room.theme || DEFAULT_THEME,
                 bomb: room.bomb, hill: room.hill, hillNext: room.hillNext, king: room.king,
                 sizzling: !!room.sizzling, frenzy: !!room.frenzy,
                 panels: room.panels || [], callColor: room.callColor ?? null,
                 callEndsAt: performance.now() + (room.callLeft || 0) * 1000, callLen: Math.max(0.5, (room.callLeft || 1) - (room.revealLeft || 0)),
                 star: room.star || null, starHolder: room.starHolder || null, starRush: !!room.starRush,
                 sudden: !!room.sudden, gone: new Set(room.gone || []),
                 revealEndsAt: performance.now() + (room.revealLeft || 0) * 1000,
                 called: !room.revealLeft,
                 cracks: new Map(Object.entries(room.cracks || {}).map(([i, lv]) => [Number(i), lv])),
                 fakes: new Set(room.fakes || []),
                 startedAt: room.elapsed != null ? performance.now() - room.elapsed * 1000 : null,
                 endsAt: performance.now() + room.timeLeft * 1000 };
  state.coins.clear();
  for (const c of room.coins) state.coins.set(c.id, { x: c.x, y: c.y, gold: c.gold, born: performance.now() });
  state.blocks.clear();
  for (const b of room.blocks || []) state.blocks.set(b.id, { x: b.x, y: b.y, lucky: b.lucky, born: performance.now() });
  state.rope = room.rope || null;
  state.micro = room.micro ? { ...room.micro, startsAt: performance.now() + room.micro.startsIn * 1000 } : null;
  state.balls.clear();
  for (const b of room.balls || []) state.balls.set(b.id, { ...b });
  state.paint = new Map(Object.entries(room.paint || {}).map(([i, cells]) => [Number(i), cells]));
  state.drops.clear();
  for (const d of room.drops || []) state.drops.set(d.id, { x: d.x, y: d.y, speed: d.speed, heavy: !!d.heavy });
  const ended = room.state === "results" && prev === "playing";
  const tourWasDone = !!state.tour?.done;
  state.tour = room.tour || null;
  state.tourNextAt = room.tour?.nextIn != null ? performance.now() + room.tour.nextIn * 1000 : null;
  if (state.tour) state.tourSetup = null; // it started: the setup panel makes way for the progress
  if (room.roulette && room.roulette.seq > (state.rouletteSeen || 0)) {
    state.rouletteSeen = room.roulette.seq;
    // after a tournament game, let people see the results before the next pick spins
    spinRoulette(room.roulette, ended ? 3000 : 0);
  }
  for (const p of room.players) {
    const known = state.players.get(p.id);
    if (known) {
      if (ended) known.partyGain = (p.party || 0) - (known.party || 0);
      Object.assign(known, { score: p.score, out: p.out, lives: p.lives, party: p.party, progress: p.progress, done: p.done });
    } else addPlayer(p);
  }
  if (moved && state.local && room.state !== "playing") respawn();
  if (room.state === "playing" && prev !== "playing") {
    state.cp = 0;
    respawn();
    stopRoulette(); // the host skipped ahead: no spinning over the game
    state.wave = null;
    state.zap = null;
    state.verdict = null;
    state.splats = [];
    for (const p of state.players.values()) p.partyGain = 0;
    const tourLine = state.tour && !state.tour.done
      ? (state.tour.final ? "🏆 FINAL · double points! · " : `🏆 Game ${state.tour.i + 1} of ${state.tourGames} · `) : "";
    announce(`${modeInfo().icon} ${modeInfo().name}`, `${tourLine}${state.level.icon || ""} ${state.level.name || ""} · GO!`, "#ffc94a", 1.8);
    retro.glitch(250);
    sfx("go");
  }
  arcade.onRoom(room, room.state === "playing" && prev !== "playing");
  renderStrip();
  renderOverlay();
  if (ended) {
    const champion = state.tour?.done && !tourWasDone;
    for (let i = 0; i < (champion ? 220 : 80); i++) burst(W / 2, H / 3, null, 1);
    state.banner = null; // the results card says who won
    loadBoard().then(renderOverlay);
    sfx("win");
  }
}

const ordinal = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th");

// Everyone tied on the best score (nobody, if nobody scored).
function roundWinners() {
  const all = [...state.players.values()];
  const best = Math.max(0, ...all.map((p) => p.score));
  return best > 0 ? all.filter((p) => p.score === best) : [];
}

function setScores(scores) {
  for (const [id, s] of Object.entries(scores)) {
    const p = state.players.get(id);
    if (p) p.score = s;
  }
  renderStrip();
}

let noticeTimer = 0;
function flashNotice(text) {
  setStatus(text);
  noticeTimer = performance.now() + 2500;
}

const modeInfo = () => state.modes[state.room?.mode] || { name: "Button Snatch", icon: "🔘" };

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
$("start-btn").onclick = () => {
  if (state.tourSetup && !tourRunning()) send({ t: "tour", slots: state.tourSetup });
  else send({ t: "start" });
};
const soundLabel = () => ($("sound-btn").textContent = audio.on ? "Sound on" : "Sound off");
soundLabel();
$("sound-btn").onclick = () => {
  audio.on = !audio.on;
  localStorage.setItem("pp-sound", audio.on ? "on" : "off");
  soundLabel();
  audioCtx();
  sfx("coin", true);
};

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
    el.classList.toggle("bot", !!p.bot);
    el.classList.toggle("out", !!p.out && state.room.state === "playing");
    el.querySelector(".name").textContent = p.name + (id === state.me ? " (you)" : "");
    el.querySelector(".score").textContent = scoreLabel(p);
    const frame = el.querySelector(".frame");
    if (p.video && frame.firstChild !== p.video) { frame.textContent = ""; frame.append(p.video); }
    else if (!p.video && !frame.textContent) frame.textContent = p.bot ? "🤖" : p.name[0].toUpperCase();
  });
  const isHost = state.room.host === state.me;
  $("start-btn").classList.toggle("hidden", !isHost || state.room.state === "playing");
  $("start-btn").textContent = tourRunning() ? "Next game now" : state.tourSetup ? "Start tournament"
    : state.room.state === "results" ? "Play again" : "Start round";
}

function scoreLabel(p) {
  const mode = state.room.mode;
  // in a tournament the strip shows tournament points instead of the session's party stars
  const tp = state.tour?.standings?.find((s) => s.id === p.id)?.points;
  const party = state.tour ? ` · 🏆${tp || 0}` : p.party ? ` · ⭐${p.party}` : "";
  if (mode === "rain" && state.room.state === "playing") {
    return p.out ? `out · ${p.score}` : `${"❤️".repeat(Math.max(0, p.lives ?? 3))} · ${p.score}`;
  }
  if (mode === "potato" && state.room.state === "playing" && p.out) return `💥 ${p.score}`;
  if (mode === "color" && state.room.state === "playing" && p.out) return `⚡ out · ${p.score}`;
  if (mode === "rope" && state.room.state === "playing") {
    return p.out ? `out · ${p.score}` : `${"❤️".repeat(Math.max(0, p.lives ?? 2))} · ${p.score}`;
  }
  if ((mode === "bumper" || mode === "crumble") && state.room.state === "playing" && p.out) return `💀 out · ${p.score}`;
  if (mode === "micro" && state.room.state === "playing") {
    return p.out ? `out · ${p.score}` : `${"❤️".repeat(Math.max(0, p.lives ?? 3))} · ${p.score}`;
  }
  if (mode === "paint" && state.room.state === "playing") return `🖌️ ${p.score} tiles`;
  if (mode === "boom" && state.room.state === "playing") {
    return p.out ? `💥 out · ${p.score}` : `${"❤️".repeat(Math.max(0, p.lives ?? 2))} · ${p.score}`;
  }
  if (mode === "trails" && state.room.state === "playing" && p.out) return `💥 ${p.score}`;
  if (mode === "race" && state.room.state === "playing") {
    return p.done != null ? `🏁 ${ordinal(p.done + 1)} · ${p.score}` : `🚩 ${p.progress || 0}/${state.level.checkpoints?.length || 3} · ${p.score}`;
  }
  if (mode === "tower" && state.room.state === "playing") {
    return p.out ? `🔥 out · ${p.score}` : p.done != null ? `🏔️ ${ordinal(p.done + 1)} · ${p.score}` : `⬆️ ${p.score}`;
  }
  if (mode === "star" && state.room.state === "playing" && state.room.starHolder === p.id) return `⭐ ${p.score} ← has it`;
  const shown = state.room.state === "results" && state.modes[state.roundMode] ? state.modes[state.roundMode] : modeInfo();
  return `${shown.icon} ${p.score}${party}`;
}

const UNITS = { buttons: ["button", "buttons"], potato: ["blast survived", "blasts survived"],
                crown: ["crown second", "crown seconds"], rain: ["point", "points"],
                color: ["point", "points"], blocks: ["point", "points"], star: ["point", "points"],
                rope: ["point", "points"], bumper: ["point", "points"], crumble: ["point", "points"],
                micro: ["point", "points"], snowball: ["hit", "hits"], paint: ["tile", "tiles"],
                race: ["point", "points"], tower: ["point", "points"], boom: ["point", "points"],
                trails: ["point", "points"], quiz: ["point", "points"] };

// ---------------------------------------------------------------- picker & tournament
// Games are grouped by how they play (state.groups, from game.py GROUPS). 🎲 picks at
// random (from a group or from all) and the server answers with a roulette to spin.
// A tournament is state.tourGames games in a row; while the host sets one up,
// state.tourSetup holds the slots: a mode key, "?" (any game) or "?group".
const tourRunning = () => !!state.tour && !state.tour.done;
const TOUR_KEY = "pp-tour";

function slotInfo(slot) {
  if (state.modes[slot]) return { icon: state.modes[slot].icon, name: state.modes[slot].name };
  const g = slot && slot.length > 1 ? state.groups[slot.slice(1)] : null;
  return g ? { icon: `🎲${g.icon}`, name: `Random ${g.name}` } : { icon: "🎲", name: "Any game" };
}

function openTourSetup() {
  let slots = [];
  try { slots = JSON.parse(localStorage.getItem(TOUR_KEY) || "[]"); } catch { /* fresh */ }
  slots = Array.from({ length: state.tourGames }, (_, i) => {
    const s = slots[i];
    return typeof s === "string" && (state.modes[s] || s === "?" || state.groups[s.slice(1)]) ? s : "?";
  });
  state.tourSetup = slots;
  state.tourCursor = Math.max(0, slots.indexOf("?"));
}

function setSlot(value) {
  const slots = state.tourSetup;
  let i = slots.indexOf("?");                        // first empty slot, else round and round
  if (i < 0) i = state.tourCursor % slots.length;
  slots[i] = value;
  state.tourCursor = i + 1;
  localStorage.setItem(TOUR_KEY, JSON.stringify(slots));
  renderOverlay();
  renderStrip();
}

// The tournament's games: done (with winners), now/next, and the ones still to come.
function tourPanel(isHost) {
  const t = state.tour;
  const box = document.createElement("div");
  box.className = "tour-panel";
  const head = t.done ? "🏆 Tournament over" : `🏆 Tournament · game ${Math.min(t.i + 1, state.tourGames)} of ${state.tourGames}`;
  box.innerHTML = `<h3></h3><ol class="slots"></ol><p class="tour-count"></p>`;
  box.querySelector("h3").textContent = head;
  t.slots.forEach((slot, i) => {
    const li = document.createElement("li");
    const now = !t.done && i === t.i;
    const game = now && state.spinning ? null : t.games[i]; // no spoilers while the roulette spins
    const info = slotInfo(game || slot);
    li.className = "slot" + (i < t.i ? " done" : "") + (now ? " now" : "");
    const winners = t.winners[i];
    const sub = i < t.i ? (!winners?.length ? "nobody scored" : winners.length > 2 ? `${winners.length}-way tie`
        : `🥇 ${winners.join(" & ")}`)
      : i === state.tourGames - 1 ? "final · ×2" : now ? (state.room.state === "playing" ? "playing" : "next up") : "";
    li.innerHTML = `<span class="n">${i + 1}</span><span class="icon"></span><span class="label"></span><small></small>`;
    li.querySelector(".icon").textContent = info.icon;
    li.querySelector(".label").textContent = info.name;
    li.querySelector("small").textContent = sub;
    box.querySelector(".slots").append(li);
  });
  box.querySelector(".tour-count").textContent = tourCountdown() || "";
  if (isHost && !t.done) {
    const end = document.createElement("button");
    end.type = "button";
    end.className = "btn small ghost";
    end.textContent = "End tournament";
    end.onclick = () => { if (confirm("End the tournament? The standings are dropped.")) send({ t: "tourend" }); };
    box.append(end);
  }
  return box;
}

function tourCountdown() {
  if (!tourRunning() || state.room.state === "playing") return "";
  const next = state.spinning ? { icon: "🎲", name: "…" } : state.modes[state.room.mode];
  const secs = state.tourNextAt ? Math.max(0, Math.ceil((state.tourNextAt - performance.now()) / 1000)) : 0;
  const what = `${state.tour.final ? "The final" : `Game ${state.tour.i + 1}`}: ${next?.icon || ""} ${next?.name || ""}`;
  return secs > 0 ? `${what} starts in ${secs} s` : `${what}, here we go!`;
}

// Host controls (game picker, tournament setup and bots) shown in the lobby and results cards.
function hostControls(isHost) {
  const box = document.createElement("div");
  box.className = "setup";
  const bots = [...state.players.values()].filter((p) => p.bot).length;
  const full = state.players.size >= 8;
  if (tourRunning() || state.tour?.done) box.append(tourPanel(isHost));
  if (isHost && !tourRunning()) {
    const setup = state.tourSetup;
    const picker = document.createElement("div");
    picker.className = "picker";
    picker.innerHTML = `<div class="kinds" role="radiogroup" aria-label="Play">
        <button type="button" class="kind" data-kind="single" role="radio">🎮 One game</button>
        <button type="button" class="kind" data-kind="tour" role="radio">🏆 Tournament · ${state.tourGames} games</button>
        <button type="button" class="btn small alt dice" data-act="random" title="Let chance pick the next game">🎲 Random game</button>
      </div>
      <div class="tour-setup"><ol class="slots"></ol>
        <p class="hint">Tap games to fill the slots (tap a slot to empty it). Empty slots are a 🎲 surprise,
          🎲 next to a group picks one of that kind. The final counts double.</p>
        <div class="row"><button type="button" class="btn small ghost" data-act="clear">Clear</button>
          <button type="button" class="btn small" data-act="tourstart">🏆 Start tournament</button></div></div>
      <div class="groups"></div>`;
    for (const b of picker.querySelectorAll(".kind")) {
      const on = (b.dataset.kind === "tour") === !!setup;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", String(on));
      b.onclick = () => {
        if (b.dataset.kind === "tour") openTourSetup(); else state.tourSetup = null;
        renderOverlay();
        renderStrip();
      };
    }
    picker.querySelector('[data-act="random"]').classList.toggle("hidden", !!setup);
    picker.querySelector('[data-act="random"]').onclick = () => send({ t: "random" });
    picker.querySelector(".tour-setup").classList.toggle("hidden", !setup);
    if (setup) {
      const ol = picker.querySelector(".tour-setup .slots");
      setup.forEach((slot, i) => {
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.className = "slot" + (slot === "?" ? " empty" : "");
        const info = slotInfo(slot);
        b.innerHTML = `<span class="n">${i + 1}</span><span class="icon"></span><span class="label"></span>`;
        b.querySelector(".icon").textContent = info.icon;
        b.querySelector(".label").textContent = info.name + (i === setup.length - 1 ? " ×2" : "");
        b.title = slot === "?" ? "A surprise: picked when it comes up" : "Tap to empty this slot";
        b.onclick = () => {
          setup[i] = "?";
          state.tourCursor = i;
          localStorage.setItem(TOUR_KEY, JSON.stringify(setup));
          renderOverlay();
        };
        li.append(b);
        ol.append(li);
      });
      picker.querySelector('[data-act="clear"]').onclick = () => {
        state.tourSetup = setup.map(() => "?");
        state.tourCursor = 0;
        localStorage.setItem(TOUR_KEY, JSON.stringify(state.tourSetup));
        renderOverlay();
      };
      picker.querySelector('[data-act="tourstart"]').onclick = () => send({ t: "tour", slots: setup });
    }
    const groups = picker.querySelector(".groups");
    const grouped = Object.entries(state.groups);
    const loose = Object.keys(state.modes).filter((k) => !grouped.some(([, g]) => g.modes.includes(k)));
    if (loose.length) grouped.push(["", { name: "More", icon: "🎮", modes: loose }]);
    for (const [gkey, g] of grouped) {
      const row = document.createElement("div");
      row.className = "group";
      row.innerHTML = `<div class="ghead"><span class="gname"></span></div><div class="modes" role="radiogroup"></div>`;
      row.querySelector(".gname").textContent = `${g.icon} ${g.name}`;
      row.querySelector(".modes").setAttribute("aria-label", g.name);
      if (gkey) {
        const dice = document.createElement("button");
        dice.type = "button";
        dice.className = "gdice";
        dice.textContent = "🎲";
        dice.title = setup ? `Add a random ${g.name} game` : `Random ${g.name} game`;
        dice.setAttribute("aria-label", dice.title);
        dice.onclick = () => (setup ? setSlot(`?${gkey}`) : send({ t: "random", group: gkey }));
        row.querySelector(".ghead").append(dice);
      }
      for (const key of g.modes) {
        const m = state.modes[key];
        if (!m) continue;
        const b = document.createElement("button");
        b.type = "button";
        const picks = setup ? setup.map((s, i) => (s === key ? i + 1 : 0)).filter(Boolean) : [];
        const on = setup ? picks.length > 0 : key === state.room.mode;
        b.className = "mode" + (on ? " on" : "");
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(on));
        b.title = m.blurb || "";
        b.innerHTML = `<span class="icon"></span><span class="label"></span>`;
        b.querySelector(".icon").textContent = m.icon;
        b.querySelector(".label").textContent = m.name;
        if (picks.length) {
          const badge = document.createElement("span");
          badge.className = "badge";
          badge.textContent = picks.join("·");
          b.append(badge);
        }
        b.onclick = () => (setup ? setSlot(key) : send({ t: "mode", mode: key }));
        row.querySelector(".modes").append(b);
      }
      groups.append(row);
    }
    box.append(picker);
  } else if (!tourRunning()) {
    const picked = document.createElement("p");
    picked.className = "picked";
    picked.innerHTML = `<span class="icon"></span> <b></b>`;
    picked.querySelector(".icon").textContent = modeInfo().icon;
    picked.querySelector("b").textContent = modeInfo().name;
    box.append(picked);
  }
  const blurb = document.createElement("p");
  blurb.className = "blurb";
  const arena = state.arenas[state.room.mode];
  blurb.textContent = state.spinning ? "🎲 …" : (tourRunning() ? `Next: ${modeInfo().icon} ${modeInfo().name}. ` : "")
    + (arena ? `${arena.icon} ${arena.name}: ` : "") + (modeInfo().blurb || "");
  box.append(blurb);
  if (isHost) {
    const extra = document.createElement("div");
    extra.className = "setup";
    extra.innerHTML = `<div class="bots"><span>Bots: <b>${bots}</b></span>
        <button class="btn small alt" data-act="addbot" type="button" ${full ? "disabled" : ""}>+ Add bot</button>
        <button class="btn small ghost" data-act="kickbot" type="button" ${bots ? "" : "disabled"}>− Remove bot</button></div>
      <div class="themes" role="radiogroup" aria-label="Art theme"><span>Art:</span></div>`;
    const themes = extra.querySelector(".themes");
    for (const [key, th] of Object.entries(state.themes)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "theme" + (key === state.room.theme ? " on" : "");
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", key === state.room.theme);
      b.title = th.blurb || "";
      b.textContent = `${th.icon} ${th.name}`;
      b.onclick = () => {
        localStorage.setItem("pp-art", key); // your pick for the next room you make
        send({ t: "theme", theme: key });
      };
      themes.append(b);
    }
    extra.querySelector('[data-act="addbot"]').onclick = () => send({ t: "addbot" });
    extra.querySelector('[data-act="kickbot"]').onclick = () => send({ t: "kickbot" });
    box.append(extra);
  }
  return box;
}

// 🎲 The roulette: flicks through the pool, slowing down, and lands on the pick.
let rouletteRun = 0;
function stopRoulette() {
  rouletteRun++;
  state.spinning = false;
  $("roulette")?.classList.add("hidden");
}
function spinRoulette(r, delay = 0) {
  const pool = (r.pool || []).filter((k) => state.modes[k]);
  if (!state.modes[r.mode] || !pool.length) return;
  const run = ++rouletteRun;
  state.spinning = true;
  let el = $("roulette");
  if (!el) {
    el = document.createElement("div");
    el.id = "roulette";
    el.className = "roulette hidden";
    el.setAttribute("aria-live", "polite");
    el.innerHTML = `<div class="r-title"></div><div class="r-icon"></div><div class="r-name"></div>`;
    document.querySelector(".stage").append(el);
  }
  const t = state.tour;
  const title = t && !t.done && state.room.state !== "playing"
    ? `🏆 ${t.final ? "The final" : `Game ${t.i + 1}`} · 🎲` : "🎲 Random game";
  const steps = [];
  let last = null;
  for (let i = 0; i < 18; i++) {
    const choices = pool.length > 1 ? pool.filter((k) => k !== last) : pool;
    last = choices[Math.floor(Math.random() * choices.length)];
    steps.push(last);
  }
  if (steps[steps.length - 1] === r.mode && pool.length > 1) steps.pop();
  steps.push(r.mode);
  const show = (key) => {
    el.querySelector(".r-icon").textContent = state.modes[key].icon;
    el.querySelector(".r-name").textContent = state.modes[key].name;
  };
  setTimeout(() => {
    if (run !== rouletteRun) return;
    el.querySelector(".r-title").textContent = title;
    el.classList.remove("hidden", "landed", "bye");
    let i = 0;
    const next = () => {
      if (run !== rouletteRun) return;
      show(steps[i]);
      if (i === steps.length - 1) {
        el.classList.add("landed");
        sfx("star");
        state.spinning = false;
        if (state.room.state !== "playing") renderOverlay();
        setTimeout(() => { if (run === rouletteRun) el.classList.add("bye"); }, 1500);
        setTimeout(() => { if (run === rouletteRun) el.classList.add("hidden"); }, 1900);
        return;
      }
      sfx("tick", false, true);
      const k = i / (steps.length - 1);
      i += 1;
      setTimeout(next, 55 + 330 * k * k); // slows down towards the end
    };
    next();
  }, delay);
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
      <p>${tourRunning() ? "🏆 A tournament is about to start!"
        : isHost ? "Pick a game (or 🎲, or a 🏆 tournament), add bots if you like, then hit <b>Start round</b>."
        : "Waiting for the host to start…"}</p></div>`;
    ov.querySelector(".link").textContent = link;
  } else {
    const ranked = [...state.players.values()].sort((a, b) => b.score - a.score);
    const winners = roundWinners();
    const iWon = winners.some((p) => p.id === state.me);
    const tour = state.tour;
    const champs = tour?.done ? tour.champions.map((id) => state.players.get(id)).filter(Boolean) : [];
    const title = champs.length
      ? (champs.length === 1 && champs[0].id === state.me ? "🏅 You are the champion!"
        : `🏅 ${champs.map((p) => (p.id === state.me ? "You" : p.name)).join(" & ")} ${champs.length > 1 ? "share the cup" : "is the champion"}!`)
      : !winners.length ? "Nobody scored!"
      : iWon && winners.length === 1 ? "🏆 You win!"
      : `🏆 ${winners.map((p) => (p.id === state.me ? "You" : p.name)).join(" & ")} ${winners.length > 1 ? "tie" : "wins"}!`;
    const roundMode = state.roundMode || state.room.mode;
    const footer = tourRunning() ? "The next game starts by itself." + (isHost ? " Or press <b>Next game now</b>." : "")
      : isHost ? "Pick the next game and press <b>Play again</b>." : "Waiting for the host…";
    ov.innerHTML = `<div class="card"><h2 class="win-title"></h2>
      <div class="tables">
        <div><h3 class="round-title">This round</h3><ol class="round"></ol></div>
        <div><h3>${tour ? "🏆 Tournament" : "⭐ Party standings"}</h3><ol class="party"></ol></div>
        <div><h3>🏆 All time</h3><ol class="alltime"></ol></div>
      </div>
      <p>${footer}</p></div>`;
    ov.querySelector(".win-title").textContent = title;
    if (state.modes[roundMode]) ov.querySelector(".round-title").textContent = `${state.modes[roundMode].icon} This round`;
    const [one, many] = UNITS[roundMode] || ["point", "points"];
    const medals = ["🥇", "🥈", "🥉"];
    let place = 0;
    ranked.forEach((p, i) => {
      if (i && p.score < ranked[i - 1].score) place = i;
      const li = document.createElement("li");
      li.classList.toggle("me", p.id === state.me);
      const medal = p.score > 0 && medals[place] ? medals[place] + " " : "";
      const gain = p.partyGain ? `  +${p.partyGain}⭐` : "";
      li.textContent = `${medal}${p.name}${p.bot ? " 🤖" : ""} — ${p.score} ${p.score === 1 ? one : many}${gain}`;
      ov.querySelector(".round").append(li);
    });
    if (tour) {
      for (const r of tour.standings) {
        const p = state.players.get(r.id);
        if (!p) continue;
        const li = document.createElement("li");
        li.classList.toggle("me", p.id === state.me);
        li.textContent = `${tour.champions.includes(p.id) ? "🏅 " : ""}${p.name}${p.bot ? " 🤖" : ""} — ${r.points} pts${r.wins ? ` · ${r.wins}🥇` : ""}`;
        ov.querySelector(".party").append(li);
      }
    }
    const byParty = tour ? [] : [...state.players.values()].sort((a, b) => (b.party || 0) - (a.party || 0));
    for (const p of byParty) {
      const li = document.createElement("li");
      li.classList.toggle("me", p.id === state.me);
      li.textContent = `${p.name}${p.bot ? " 🤖" : ""} — ${p.party || 0} ⭐`;
      ov.querySelector(".party").append(li);
    }
    fillBoard(ov.querySelector(".alltime"), 5);
  }
  ov.querySelector(".card").append(hostControls(isHost));
  // The overlay itself lets clicks through; only its card (with the host controls) takes them.
  ov.style.pointerEvents = "none";
}

// ---------------------------------------------------------------- all-time scoreboard
// Shared by every room and kept on the server across deploys (see scoreboard.py).
state.board = null;       // the overall board (also used by the results card)
state.boardMode = "";     // lobby page tab: "" = overall, else a mode key
async function loadBoard(mode = "") {
  try {
    const res = await fetch(mode ? `scoreboard?mode=${encodeURIComponent(mode)}` : "scoreboard",
                            { cache: "no-store" });
    if (!res.ok) return null;
    const board = await res.json();
    if (!mode) state.board = board;
    return board;
  } catch { return mode ? null : state.board; /* offline: keep the last one */ }
}

// Top `limit` players, plus your own row if you're further down.
// A per-game board (board.mode set) shows wins and best score in that game.
function fillBoard(ol, limit, board = state.board) {
  if (!ol) return;
  ol.textContent = "";
  const rows = board?.top || [];
  const mine = state.key || localStorage.getItem("pp-key");
  const modes = board?.modes || state.modes;
  if (!rows.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = !board ? "…" : board.mode
      ? "Nobody has played this one yet." : "No rounds yet. Play one with a friend or a bot!";
    ol.append(li);
    return;
  }
  rows.forEach((r, i) => {
    if (i >= limit && r.key !== mine) return;
    const li = document.createElement("li");
    li.value = i + 1;
    li.classList.toggle("me", r.key === mine);
    const who = `${r.name}${r.tag ? ` #${r.tag}` : ""}`;
    if (board.mode) {
      const [one, many] = UNITS[board.mode] || ["point", "points"];
      li.textContent = `${who} — ${r.wins} 🏆 · best ${r.best} ${r.best === 1 ? one : many}`;
      li.title = r.played ? `${r.played} round${r.played === 1 ? "" : "s"} of ${modes[board.mode]?.name || board.mode}` : "";
    } else {
      const fav = r.fav && modes[r.fav] ? ` ${modes[r.fav].icon}` : "";
      li.textContent = `${who} — ${r.stars} ⭐ · ${r.wins} 🏆${r.cups ? ` · ${r.cups} 🏅` : ""}${fav}`;
      li.title = `${r.rounds} rounds · ${r.wins} wins · ${r.podiums} podiums`
        + (r.tours ? ` · ${r.tours} tournament${r.tours === 1 ? "" : "s"}, ${r.cups || 0} won` : "");
    }
    ol.append(li);
  });
}

// Tabs above the lobby board: overall, then one per game.
function boardTabs(modes) {
  const box = $("board-tabs");
  if (!box || box.childElementCount || !modes) return;
  const tabs = [["", "All", "All games"], ...Object.entries(modes).map(([k, m]) => [k, m.icon, m.name])];
  for (const [key, icon, name] of tabs) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small ghost";
    b.dataset.mode = key;
    b.textContent = icon;
    b.title = name;
    b.setAttribute("aria-label", name);
    b.addEventListener("click", () => { state.boardMode = key; showLobbyBoard(); });
    box.append(b);
  }
}

async function showLobbyBoard() {
  const mode = state.boardMode;
  const board = await loadBoard(mode);
  if (mode !== state.boardMode) return;  // another tab was clicked meanwhile
  boardTabs(board?.modes || state.board?.modes);
  for (const b of $("board-tabs")?.children || []) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  fillBoard($("board-list"), 10, board);
  if (!board) return;
  const name = mode ? board.modes?.[mode]?.name : "";
  $("board-meta").textContent = mode
    ? `${name}: ranked by wins, then best score · ${board.players} player${board.players === 1 ? "" : "s"}`
    : `${board.rounds} round${board.rounds === 1 ? "" : "s"} · ${board.players} player${board.players === 1 ? "" : "s"}`;
}
showLobbyBoard();

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---------------------------------------------------------------- input
const KEYMAP = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
                 ArrowUp: "jump", KeyW: "jump", Space: "jump", KeyF: "throw", KeyJ: "throw", KeyX: "throw" };
// The games seen from above also need up/down, and an action key (bomb / boost / quick draw).
const KEYMAP2 = { ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
                  Space: "act", KeyF: "act", KeyJ: "act", KeyX: "act", Enter: "act" };
addEventListener("keydown", (e) => {
  if (!state.me || e.target.tagName === "INPUT") return;
  if (e.target.tagName === "BUTTON" && (e.code === "Space" || e.code === "Enter")) e.target.blur();
  if (KEYMAP2[e.code]) {
    state.keys[KEYMAP2[e.code]] = true;
    if (arcade.viewOf(state.room?.mode)) e.preventDefault();
  }
  if (arcade.key(e)) { e.preventDefault(); return; } // e.g. 1-4 answer the quiz
  const k = KEYMAP[e.code];
  if (k) {
    e.preventDefault();
    if (k === "jump" && !state.keys.jump && state.local) state.local.jumpBuf = 0.12;
    state.keys[k] = true;
  }
  const n = "1234".indexOf(e.key);
  if (n >= 0 && !e.repeat) send({ t: "emote", e: EMOTES[n] });
});
addEventListener("keyup", (e) => {
  const k = KEYMAP[e.code];
  if (k) state.keys[k] = false;
  if (KEYMAP2[e.code]) state.keys[KEYMAP2[e.code]] = false;
});
addEventListener("blur", () => { state.keys = { left: false, right: false, jump: false, throw: false, up: false, down: false, act: false }; });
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
  const L = state.level, playing = state.room?.state === "playing";
  let [x, y] = L.spawns[Math.floor(Math.random() * L.spawns.length)];
  if (playing && state.room.mode === "race" && state.cp > 0 && L.checkpoints) { // back to your last flag
    [, x, y] = L.checkpoints[state.cp - 1];
    x += (Math.random() - 0.5) * 50;
  } else if (state.room?.mode === "tower" && state.players.get(state.me)?.out && L.summit != null) {
    const [px, py, pw] = L.platforms[L.summit]; // ghosts watch from the top
    x = px + pw / 2 + (Math.random() - 0.5) * (pw - 60); y = py - PH / 2 - 2;
  }
  Object.assign(state.local, { x, y, vx: 0, vy: 0, ground: false, stand: null });
}

// Moving hazards are pure functions of the round clock (mirrors hammer_head, boulder_at
// and lava_y in game.py), so everyone sees them in the same place without extra messages.
function roundClock() {
  const r = state.room;
  return r?.state === "playing" && r.startedAt != null ? (performance.now() - r.startedAt) / 1000 : performance.now() / 1000;
}
function hammerHead([x, y, len, amp, period, phase], t) {
  const w = (2 * Math.PI) / period, a = amp * Math.sin(w * t + phase);
  return [x + len * Math.sin(a), y + len * Math.cos(a), amp * w * Math.cos(w * t + phase), a];
}
function boulderAt([x0, x1, ground, r, speed, period, phase], t) {
  const d = ((((t + phase) % period) + period) % period) * speed;
  if (d > Math.abs(x1 - x0)) return null;
  return [x0 + Math.sign(x1 - x0) * d, ground - r, d / r];
}
function lavaY(lava, t) {
  const s = Math.max(0, t - lava.grace);
  return Math.max(lava.stop, lava.start - (lava.v0 * s + 0.5 * lava.acc * s * s));
}
const lavaNow = () => (state.level.lava ? (state.room.state === "playing" ? lavaY(state.level.lava, roundClock()) : state.level.lava.start) : Infinity);
function hitsCircle(px, py, cx, cy, r) {
  const nx = Math.max(px - PW / 2, Math.min(cx, px + PW / 2)), ny = Math.max(py - PH / 2, Math.min(cy, py + PH / 2));
  return (nx - cx) ** 2 + (ny - cy) ** 2 < r * r;
}
// Obstacle Dash: the shove direction if a body at (x, y) touches a hammer or a boulder.
function raceHazard(x, y, t) {
  for (const h of state.level.hammers || []) {
    const [hx, hy, swing] = hammerHead(h, t);
    if (hitsCircle(x, y, hx, hy, HAMMER_R)) return Math.sign(swing) || (x > hx ? 1 : -1);
  }
  for (const b of state.level.boulders || []) {
    const at = boulderAt(b, t);
    if (at && hitsCircle(x, y, at[0], at[1], b[3])) return Math.sign(b[1] - b[0]);
  }
  return 0;
}
const HAMMER_R = 30;

// Snowball Fight: throw the way you face (the server simulates the ball).
let lastThrow = 0;
function throwBall() {
  const now = performance.now();
  const me = state.players.get(state.me);
  if (now - lastThrow < 600 || me?.out || state.local.stun > 0) return;
  lastThrow = now;
  send({ t: "throw", f: state.local.f });
}

// The arena's physics multipliers (ice, low gravity...), mirrored in bots.py.
const phys = () => ({ g: 1, jump: 1, run: 1, accel: 1, fric: 1, ...(state.level?.physics || {}) });
const PIT_MODES = ["bumper", "crumble", "color"];

function step(dt) {
  const b = state.local, k = state.keys, L = state.level, ph = phys();
  b.stun = Math.max(0, b.stun - dt);
  // Micro Mayhem sometimes swaps left and right
  const rev = state.room.state === "playing" && state.room.mode === "micro" && state.micro?.rev ? -1 : 1;
  const dir = b.stun > 0 ? 0 : ((k.right ? 1 : 0) - (k.left ? 1 : 0)) * rev;
  if (dir) { b.vx += dir * ACCEL * ph.accel * dt; b.f = dir; }
  else { const d = Math.min(Math.abs(b.vx), FRICTION * ph.fric * dt); b.vx -= Math.sign(b.vx) * d; }
  // the bomb holder gets a boost; the star holder is a bit slower (mirrors game.py)
  const run = RUN * ph.run * (state.room.bomb === state.me ? 1.15 : state.room.starHolder === state.me ? 0.9 : 1);
  // a stunned body keeps its knockback until friction eats it (mirrors bots.py)
  if (b.stun <= 0) b.vx = Math.max(-run, Math.min(run, b.vx));

  b.jumpBuf = Math.max(0, b.jumpBuf - dt);
  b.coyote = b.ground ? 0.1 : Math.max(0, b.coyote - dt);
  if (b.jumpBuf > 0 && b.coyote > 0 && b.stun <= 0) {
    b.vy = -JUMP_V * ph.jump; b.jumpBuf = 0; b.coyote = 0; b.ground = false;
    sfx("jump");
  }
  const hop = 300 * ph.jump;
  if (!k.jump && b.vy < -hop && b.stun <= 0 && !b.sprung) b.vy = -hop; // short hop when released early
  b.vy = Math.min(b.vy + GRAVITY * ph.g * dt, 1400);
  if (b.vy >= 0) b.sprung = false;

  // horizontal (conveyor belts carry whoever stands on them)
  const belt = b.ground && b.stand != null ? (L.belts || []).find(([i]) => i === b.stand)?.[1] || 0 : 0;
  b.x += (b.vx + belt) * dt;
  if (L.wrap) b.x = ((b.x % W) + W) % W;
  else b.x = Math.max(PW / 2, Math.min((L.width || W) - PW / 2, b.x));
  // vertical with one-way-ish platforms (solid from above only)
  const prevBottom = b.y + PH / 2;
  b.y += b.vy * dt;
  b.ground = false; b.stand = null;
  if (b.vy >= 0) {
    const bottom = b.y + PH / 2;
    const pad = (L.pads || []).find(([px, py, pw]) => b.x + PW / 2 > px && b.x - PW / 2 < px + pw && prevBottom <= py + 1 && bottom >= py);
    if (pad) { // springs: thrown up high
      b.y = pad[1] - PH / 2; b.vy = -pad[3]; b.sprung = true;
      pad.boing = performance.now();
      sfx("boing");
    } else {
      for (const [i, [px, py, pw]] of L.platforms.entries()) {
        if (state.room.gone.has(i)) continue; // fallen tiles / broken shelters
        if (state.room.fakes.has(i)) continue; // Obstacle Dash: a fake tile (you drop right through)
        if (b.x + PW / 2 > px && b.x - PW / 2 < px + pw && prevBottom <= py + 1 && bottom >= py) {
          b.y = py - PH / 2; b.vy = 0; b.ground = true; b.stand = i;
        }
      }
    }
  }
  const playing = state.room.state === "playing";
  // In the pit games, fall a bit further so the server surely sees you go in.
  if (b.y > H + (playing && PIT_MODES.includes(state.room.mode) ? 300 : 120)) {
    if (playing && state.room.mode === "race") { sfx("hit"); shake(6); flashNotice("🚩 Back to your last checkpoint"); }
    respawn();
  }
  if (playing && state.room.mode === "snowball" && state.keys.throw) throwBall();

  const meOut = !!state.players.get(state.me)?.out;
  b.hazardCd = Math.max(0, (b.hazardCd || 0) - dt);
  if (L.hammers && !meOut && b.hazardCd <= 0) { // Obstacle Dash: hammers and boulders (also in the lobby, to practise)
    const d = raceHazard(b.x, b.y, roundClock());
    if (d) {
      Object.assign(b, { vx: d * 650, vy: -450, stun: 0.5, ground: false, hazardCd: 0.8 });
      popText(b.x, b.y - 80, "WHACK!", "#ff9f40");
      burst(b.x, b.y - 20, "#ffffff");
      shake(10); retro.glitch(120); sfx("bonk");
      if (playing) send({ t: "whack", x: Math.round(b.x), y: Math.round(b.y) });
    }
  }
  if (playing && L.checkpoints && b.y < H) { // checkpoints you pass are where you come back
    const n = L.checkpoints.filter(([cx]) => b.x >= cx).length;
    if (n > state.cp) state.cp = n;
  }
  if (playing && L.lava && !meOut && b.y + PH / 2 > lavaNow() + 2) { // Lava Tower: you sink (the server calls it)
    b.vy = Math.min(b.vy, 60); b.vx *= 0.85; b.jumpBuf = 0;
    if (Math.random() < 0.3) burst(b.x, b.y, "#ff9f40");
  }
  // buttons
  if (playing && state.room.mode === "buttons") {
    for (const [id, c] of state.coins) {
      if (c.pending && performance.now() - c.pending < 800) continue;
      if (Math.abs(c.x - b.x) < PW / 2 + 14 && Math.abs(c.y - b.y) < PH / 2 + 14) {
        c.pending = performance.now();
        send({ t: "grab", id });
      }
    }
  }
  // ? blocks: headbutt them from below
  if (playing && state.room.mode === "blocks" && b.vy < 0 && !meOut) {
    const head = b.y - PH / 2;
    for (const [id, c] of state.blocks) {
      if (Math.abs(c.x - b.x) < 17 + PW / 2 - 6 && head >= c.y - 17 && head <= c.y + 17) {
        b.vy = 60; // bonk your head
        if (!c.pending || performance.now() - c.pending > 800) {
          c.pending = performance.now();
          send({ t: "bump", id });
          sfx("bump");
        }
        break;
      }
    }
  }
  // stomps: falling onto someone's head
  if (b.vy > 0 && !meOut) {
    for (const [id, p] of state.players) {
      if (id === state.me || p.out) continue;
      const feet = b.y + PH / 2, head = p.y - PH / 2;
      if (Math.abs(p.x - b.x) < PW * 0.8 && feet > head - 4 && feet < head + 18) {
        b.vy = -JUMP_V * ph.jump * 0.7;
        if (playing) send({ t: "stomp", target: id });
        p.squash = 1;
        sfx("boing");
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
const mainCtx = canvas.getContext("2d");
// Wiggle World (toon) draws each frame into a half-resolution canvas: `ctx` points there
// while a frame is being drawn (see loop()), and at the real canvas otherwise.
let ctx = mainCtx;

// ---------------------------------------------------------------- art themes
// Everything theme-specific lives here: palettes plus a few shape choices
// (what hangs from the sky, what falls in Pencil Rain, ambient weather).
// The host picks the room's theme; the list of names comes from game.py THEMES.
const THEMES = {
  // 32-bit cartoon "Wiggle World" (the default): drawn by toon.js at half resolution.
  toon: {
    toon: true,
    sky: ["#36acff", "#c6f1ff"],
    plat: { big: "#c9773a", small: "#e8a35a", tops: [toon.POP.lime, toon.POP.pink, toon.POP.sky] },
    coin: { fill: "#ffd23a", ring: "#e08a00", gold: "#ffe14a", goldRing: "#ff8a1f", holes: toon.K },
    drop: "piano", dropWord: "piano", dropIcon: "🎹", outText: "🎹 Flattened!",
    goldName: "rainbow coin", goldWord: "rainbow", bonkText: "BOING!", stealText: "SWIPED!",
    confetti: [toon.POP.red, toon.POP.yellow, toon.POP.sky, toon.POP.lime, toon.POP.pink, toon.POP.grape],
    weather: "bubbles",
    panels: [["RED", "#ff4d5e"], ["BLUE", "#3f8cff"], ["GREEN", "#6fdc3c"], ["YELLOW", "#ffd23a"]],
    block: { fill: "#9a5cff", edge: "#4a1fa8", mark: "#ffe14a" },
    rope: ["#ff4d5e", "#ffffff"], ropeWord: "skipping rope",
    canvasBg: "#36acff",
  },
  paper: {
    sky: ["#9fdcd4", "#f6e6c4"],
    orb: { kind: "sun", color: "#ffb54a", x: 780, y: 110 },
    hills: [["#c9b8f0", 330, 70, 1], ["#8fcfb0", 380, 55, 2], ["#e9a28f", 430, 40, 3]],
    hang: "cloud", hangColor: "#fffaf0", string: "rgba(43,34,51,.5)",
    plat: { big: "#c7965f", small: "#d9a86c", ribs: "rgba(255,255,255,.18)",
            tops: ["#5fcf6b", "#3fb8af", "#ff8fc7"], stitch: "rgba(255,250,240,.85)" },
    coin: { fill: "#ffc94a", ring: "#c98a1a", gold: "#ffdf3a", goldRing: "#e07a00", holes: "#2b2233" },
    drop: "pencil", dropWord: "pencil", dropIcon: "✏️", outText: "✏️ Pencilled out!",
    goldName: "golden button", goldWord: "gold", bonkText: "BONK!", stealText: "STOLEN!",
    confetti: ["#ff6b5b", "#3fb8af", "#ffc94a", "#7d6bff", "#ff8fc7"],
    weather: null,
    panels: [["RED", "#ff6b5b"], ["BLUE", "#4aa3ff"], ["GREEN", "#5fcf6b"], ["YELLOW", "#ffc94a"]],
    block: { fill: "#ffc94a", edge: "#c98a1a", mark: "#2b2233" },
    rope: ["#ff6b5b", "#fffaf0"], ropeWord: "rope",
    canvasBg: "#bfe6df",
  },
  winter: {
    sky: ["#1b2150", "#6b6fb3"],
    orb: { kind: "moon", color: "#f6efc6", x: 170, y: 105 },
    hills: [["#7f8cc9", 330, 70, 1], ["#b8c7ee", 385, 55, 2], ["#eef3ff", 435, 40, 3]],
    hang: "flake", hangColor: "#eaf2ff", string: "rgba(234,242,255,.55)",
    plat: { big: "#9a5b3a", small: "#b06d45", ribs: "rgba(255,255,255,.1)",
            tops: ["#ffffff", "#f2f7ff", "#ffffff"], stitch: "rgba(255,255,255,.95)", icing: true },
    coin: { fill: "#ff6b6b", ring: "#b23a3a", gold: "#ffdf3a", goldRing: "#e07a00", holes: "#fffaf0" },
    drop: "icicle", dropWord: "icicle", dropIcon: "🧊", outText: "🧊 Iced out!",
    goldName: "golden button", goldWord: "gold", bonkText: "BONK!", stealText: "STOLEN!",
    confetti: ["#ffffff", "#bfe3ff", "#ff6b6b", "#5fcf6b", "#ffdf3a"],
    weather: "snow",
    panels: [["RED", "#ff6b6b"], ["BLUE", "#7fb8ff"], ["GREEN", "#5fcf6b"], ["GOLD", "#ffdf3a"]],
    block: { fill: "#ff6b6b", edge: "#b23a3a", mark: "#ffffff", gift: true },
    rope: ["#e8323c", "#ffffff"], ropeWord: "candy rope",
    canvasBg: "#2a3170",
  },
  // 16-bit "Pixel Riot": drawn by retro.js on a 3px grid (see `pixel`).
  retro: {
    pixel: true,
    sky: ["#06021a", "#ff7a5c"],
    plat: { tops: [retro.NEON.pink, retro.NEON.cyan, retro.NEON.lime] },
    drop: "dagger", dropWord: "dagger", dropIcon: "🗡️", outText: "💀 FRAGGED!",
    goldName: "power gem", goldWord: "gem", bonkText: "REKT!", stealText: "YOINK!",
    confetti: [retro.NEON.pink, retro.NEON.cyan, retro.NEON.yellow, retro.NEON.lime, "#ffffff"],
    weather: "embers",
    panels: [["PINK", retro.NEON.pink], ["CYAN", retro.NEON.cyan], ["LIME", retro.NEON.lime], ["YELLOW", retro.NEON.yellow]],
    rope: [retro.NEON.red, "#ffffff"], ropeWord: "laser",
    canvasBg: "#06021a",
  },
};
const DEFAULT_THEME = "toon";
let T = THEMES[DEFAULT_THEME];
let themeKey = null;
function setTheme(key) {
  if (!THEMES[key] || key === themeKey) return;
  themeKey = key;
  T = THEMES[key];
  bgCache = null;
  document.body.dataset.theme = key;
}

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
const SOLID_FLOOR = [[0, 500, W, 40]]; // scrolling arenas: no fire pit in the (fixed) backdrop
function drawBackground(t) {
  if (T.pixel) { retro.drawBackground(ctx, t, W, H, scrolling() ? SOLID_FLOOR : state.level.platforms); return; }
  if (T.toon) { toon.drawBackground(ctx, t, W, H, state.level, state.cam); return; }
  if (!bgCache) {
    bgCache = document.createElement("canvas");
    bgCache.width = W; bgCache.height = H;
    const g = bgCache.getContext("2d");
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, T.sky[0]); sky.addColorStop(1, T.sky[1]);
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    const o = T.orb;
    if (o.kind === "moon") {
      // pinprick paper stars, then a cut-out crescent moon
      for (let i = 0; i < 70; i++) {
        g.fillStyle = `rgba(255,250,230,${0.35 + rand(i * 7) * 0.6})`;
        g.beginPath(); g.arc(rand(i) * W, rand(i + 300) * 300, 0.8 + rand(i + 600) * 1.6, 0, 7); g.fill();
      }
      g.save();
      g.shadowColor = "rgba(246,239,198,.55)"; g.shadowBlur = 40;
      g.fillStyle = o.color;
      g.beginPath(); g.arc(o.x, o.y, 54, 0, 7); g.fill();
      g.restore();
      g.fillStyle = "rgba(43,34,51,.12)";
      for (const [dx, dy, r] of [[-16, -12, 9], [14, 10, 12], [-6, 22, 6], [22, -18, 5]]) {
        g.beginPath(); g.arc(o.x + dx, o.y + dy, r, 0, 7); g.fill();
      }
    } else {
      // halftone sun
      g.fillStyle = o.color;
      for (let y = -90; y <= 90; y += 9) for (let x = -90; x <= 90; x += 9) {
        const d = Math.hypot(x, y);
        if (d < 90) { g.beginPath(); g.arc(o.x + x, o.y + y, 3.8 * (1 - d / 130), 0, 7); g.fill(); }
      }
    }
    // layered paper hills
    for (const [col, base, amp, s] of T.hills) {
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
  // hanging paper clouds (or snowflakes) sway on strings
  for (let i = 0; i < 4; i++) {
    const cx = 110 + i * 230 + (i % 2) * 30, len = 40 + (i % 3) * 25;
    const sway = Math.sin(t / 1400 + i * 1.7) * 0.06;
    ctx.save();
    ctx.translate(cx, 0); ctx.rotate(sway);
    ctx.strokeStyle = T.string; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, len); ctx.stroke();
    ctx.translate(0, len + 18);
    if (T.hang === "flake") drawFlake(t, i);
    else paperBlob(() => {
      ctx.beginPath();
      ctx.arc(-26, 4, 18, 0, 7); ctx.arc(0, -6, 24, 0, 7); ctx.arc(28, 4, 16, 0, 7);
      ctx.rect(-40, 4, 80, 16);
    }, T.hangColor);
    ctx.restore();
  }
}

// A folded-and-cut paper snowflake, slowly turning on its string.
function drawFlake(t, i) {
  ctx.rotate(Math.sin(t / 2000 + i) * 0.4);
  const r = 22 + (i % 2) * 6;
  paperBlob(() => {
    ctx.beginPath();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2, rr = k % 2 ? r * 0.42 : r;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
  }, T.hangColor, 2);
  // cut-out holes
  ctx.fillStyle = T.sky[0];
  ctx.beginPath(); ctx.arc(0, 0, 4, 0, 7); ctx.fill();
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, 2.2, 0, 7); ctx.fill();
  }
}

// Ambient weather drawn over the scene (the winter theme's snowfall).
const snowflakes = Array.from({ length: 70 }, (_, i) => ({
  x: rand(i * 3) * W, y: rand(i * 5 + 1) * H, r: 1.5 + rand(i * 11) * 2.5, v: 25 + rand(i * 13) * 45,
}));
function drawWeather(t, dt) {
  if (T.weather === "embers") { retro.drawEmbers(ctx, t, dt, W, H); return; }
  if (T.weather === "bubbles") { toon.drawBubbles(ctx, t, dt, W, H); return; }
  if (T.weather !== "snow") return;
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,.85)";
  for (const f of snowflakes) {
    f.y += f.v * dt;
    if (f.y > H + 5) { f.y = -5; f.x = Math.random() * W; }
    const x = f.x + Math.sin(t / 900 + f.r * 7) * 12;
    ctx.beginPath(); ctx.arc(x, f.y, f.r, 0, 7); ctx.fill();
  }
  ctx.restore();
}

// Fill a shape like a paper cut-out: dark offset shadow, white border, coloured face.
function paperBlob(path, fill, outline = 3) {
  if (T.toon) { toon.blob(ctx, path, fill, outline); return; }
  ctx.save();
  ctx.translate(3, 4); path(); ctx.fillStyle = "rgba(43,34,51,.28)"; ctx.fill();
  ctx.restore();
  path(); ctx.lineJoin = "round";
  ctx.lineWidth = outline * 2; ctx.strokeStyle = "#fffaf0"; ctx.stroke();
  ctx.fillStyle = fill; ctx.fill();
}

// Crumble: fallen platforms are clipped out (with a faint outline where they'll come
// back), cracking ones shake a little and get cracks drawn over them.
function drawPlatforms(t) {
  const gone = state.room.gone, cracks = state.room.cracks;
  if (!gone.size && !cracks.size) { drawPlatformArt(t); return; }
  ctx.save();
  if (gone.size) {
    ctx.beginPath();
    const L = state.level;
    ctx.rect(-100, (L.top || 0) - 400, (L.width || W) + 200, H - (L.top || 0) + 500);
    // merge neighbouring gone tiles first: overlapping holes would cancel out under evenodd
    const runs = [...gone].map((i) => state.level.platforms[i]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const merged = [];
    for (const [x, y, w, h] of runs) {
      const last = merged[merged.length - 1];
      if (last && last[1] === y && x - (last[0] + last[2]) < 20) last[2] = x + w - last[0];
      else merged.push([x, y, w, h]);
    }
    for (const [x, y, w, h] of merged) ctx.rect(x - 8, y - 12, w + 16, h + 40);
    ctx.clip("evenodd");
  }
  drawPlatformArt(t);
  ctx.restore();
  for (const i of gone) {
    if (state.room.mode === "crumble") break; // Hex-A-Gone tiles never come back
    const [x, y, w, h] = state.level.platforms[i];
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.2 * Math.sin(t / 200);
    ctx.setLineDash([6, 6]); ctx.lineWidth = 2; ctx.strokeStyle = T.pixel ? retro.NEON.cyan : INK();
    ctx.strokeRect(x, y, w, Math.min(h, 22));
    ctx.restore();
  }
  for (const [i, level] of cracks) {
    if (gone.has(i)) continue;
    const [x, y, w, h] = state.level.platforms[i];
    const k = level / 4;
    ctx.save();
    if (level >= 4) ctx.translate((Math.random() - 0.5) * 4, 0);
    ctx.globalAlpha = 0.25 + 0.35 * k * (Math.floor(t / 90) % 2 ? 1 : 0.6);
    ctx.fillStyle = "#ff3b3b"; ctx.fillRect(x, y, w, Math.min(h, 22));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = T.pixel ? "#ffffff" : INK(); ctx.lineWidth = T.pixel ? 3 : 2;
    const n = 2 + Math.round(k * 4);
    for (let c = 0; c < n; c++) {
      let cx = x + (c + 0.5) * (w / n), cy = y;
      ctx.beginPath(); ctx.moveTo(cx, cy);
      for (let s = 0; s < 3; s++) { cx += (rand(i * 17 + c * 5 + s) - 0.5) * 18; cy += 6; ctx.lineTo(cx, cy); }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawDebris(dt) {
  state.debris = state.debris.filter((d) => d.y < H + 40);
  for (const d of state.debris) {
    d.vy += 1400 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.r += d.vr * dt;
    ctx.save(); ctx.translate(d.x + 9, d.y + 8); ctx.rotate(T.pixel ? 0 : d.r);
    ctx.fillStyle = INK(); ctx.fillRect(-10, -9, 20, 18);
    ctx.fillStyle = T.pixel ? d.c : (T.plat.small || d.c); ctx.fillRect(-8, -7, 16, 14);
    ctx.fillStyle = d.c; ctx.fillRect(-8, -7, 16, 4);
    ctx.restore();
  }
}

// Jump Rope: the danger level glows across the whole stage, an arrow warns where the
// rope comes in, and the rope itself is a striped (or laser) bar with a motion trail.
function drawRope(t, dt) {
  const r = state.rope;
  if (!r || state.room.state !== "playing" || state.room.mode !== "rope") return;
  r.x += r.dir * r.speed * dt;
  const top = r.top - 6, h = r.bottom - r.top + 6;
  const [main, stripe] = T.rope;
  ctx.save();
  ctx.globalAlpha = 0.12 + 0.06 * Math.sin(t / 80);
  ctx.fillStyle = main; ctx.fillRect(0, top, W, h);
  ctx.restore();
  if (r.dir > 0 ? r.x > W + 20 : r.x < -20) return; // gone past
  if (r.dir > 0 ? r.x < 0 : r.x > W) { // not in yet: warning arrow at the edge it comes from
    const ex = r.dir > 0 ? 26 : W - 26;
    if (Math.floor(t / 120) % 2) say(r.dir > 0 ? "▶▶" : "◀◀", ex, top + h / 2 + 8, 26, main);
    return;
  }
  ctx.save();
  for (let k = 4; k >= 1; k--) { // trail
    ctx.globalAlpha = 0.12 * (5 - k) / 4;
    ctx.fillStyle = main;
    ctx.fillRect(r.x - r.dir * k * 14 - 5, top, 10, h);
  }
  ctx.globalAlpha = 1;
  if (T.pixel) {
    const x = Math.round(r.x / 3) * 3;
    ctx.fillStyle = "rgba(255,32,80,.35)"; ctx.fillRect(x - 12, top - 6, 24, h + 12);
    ctx.fillStyle = main; ctx.fillRect(x - 6, top - 3, 12, h + 6);
    ctx.fillStyle = stripe; ctx.fillRect(x - 3, top, 6, h);
    for (let y = top; y < top + h; y += 9) if (Math.random() < 0.5) ctx.fillRect(x + (Math.random() < 0.5 ? -12 : 9), y, 3, 3);
  } else {
    ctx.fillStyle = INK(); ctx.fillRect(r.x - 7, top - 2, 14, h + 4);
    ctx.fillStyle = main; ctx.fillRect(r.x - 5, top, 10, h);
    ctx.fillStyle = stripe;
    for (let y = top + ((t / 30) % 12); y < top + h - 4; y += 12) {
      ctx.beginPath(); ctx.moveTo(r.x - 5, y); ctx.lineTo(r.x + 5, y + 5); ctx.lineTo(r.x + 5, y + 9); ctx.lineTo(r.x - 5, y + 4); ctx.fill();
    }
  }
  ctx.restore();
}

function drawPlatformArt(t) {
  if (T.pixel) { retro.drawPlatforms(ctx, t, W, H, state.level.platforms); return; }
  if (T.toon) { toon.drawPlatforms(ctx, t, W, H, state.level); return; }
  state.level.platforms.forEach(([x, y, w, h], i) => {
    if (!onScreen(x, x + w, y - 20, y + h + 20)) return; // scrolling arenas: only what's in view
    const big = h > 30;
    ctx.save();
    ctx.translate(4, 6); tornRect(ctx, x, y, w, h, i * 13); ctx.fillStyle = "rgba(43,34,51,.3)"; ctx.fill();
    ctx.restore();
    tornRect(ctx, x, y, w, big ? h + 10 : h, i * 13);
    ctx.fillStyle = big ? T.plat.big : T.plat.small; ctx.fill();
    // corrugated cardboard stripe
    ctx.save(); ctx.clip();
    ctx.fillStyle = T.plat.ribs;
    for (let sx = x; sx < x + w; sx += 10) ctx.fillRect(sx, y + 8, 4, h);
    ctx.fillStyle = paperGrain; ctx.fillRect(x, y, w, h + 10);
    ctx.restore();
    // grass-paper top strip
    tornRect(ctx, x - 2, y - 4, w + 4, 10, i * 31 + 7, 4);
    ctx.fillStyle = T.plat.tops[i % 3]; ctx.fill();
    if (T.plat.icing) {
      // snow drips hanging off the edge, and a wavy icing line instead of stitches
      for (let dx = x + 10; dx < x + w - 6; dx += 26) {
        const len = 5 + rand(i * 7 + dx) * 9;
        ctx.beginPath(); ctx.ellipse(dx, y + 5, 4, len, 0, 0, 7); ctx.fill();
      }
      ctx.strokeStyle = T.plat.stitch; ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let sx = x + 8; sx <= x + w - 8; sx += 4) ctx.lineTo(sx, y + (big ? 24 : 15) + Math.sin(sx / 6) * 3);
      ctx.stroke();
    } else {
      // stitching
      ctx.setLineDash([6, 5]); ctx.strokeStyle = T.plat.stitch; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + 8, y + 12); ctx.lineTo(x + w - 8, y + 12); ctx.stroke();
      ctx.setLineDash([]);
    }
  });
}

function drawCoins(t) {
  for (const [id, c] of state.coins) {
    if (c.pending && performance.now() - c.pending < 800) continue;
    const pop = Math.min(1, (t - (c.born || 0)) / 250);
    const bob = Math.sin(t / 300 + c.x) * 4;
    if (T.pixel) { retro.drawCoin(ctx, c.x, c.y + bob, t, c.gold, pop); continue; }
    if (T.toon) { toon.drawCoin(ctx, c.x, c.y + bob, t, c.gold, pop); continue; }
    const spin = Math.cos(t / 400 + c.y);
    ctx.save();
    ctx.translate(c.x, c.y + bob);
    if (c.gold) { // golden button: bigger, with a glow and twinkles
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.2 * Math.sin(t / 150);
      ctx.fillStyle = "#fff3b0";
      ctx.beginPath(); ctx.arc(0, 0, 28, 0, 7); ctx.fill();
      ctx.restore();
      ctx.fillStyle = "#ff9f40"; ctx.font = "14px sans-serif"; ctx.textAlign = "center";
      for (let i = 0; i < 3; i++) {
        const a = t / 500 + i * 2.1;
        ctx.fillText("✦", Math.cos(a) * 26, Math.sin(a) * 26 + 5);
      }
      ctx.scale(1.35, 1.35);
    }
    ctx.scale(Math.max(0.25, Math.abs(spin)) * pop, pop);
    paperBlob(() => { ctx.beginPath(); ctx.arc(0, 0, 14, 0, 7); }, c.gold ? T.coin.gold : T.coin.fill, 2.5);
    ctx.strokeStyle = c.gold ? T.coin.goldRing : T.coin.ring; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 9, 0, 7); ctx.stroke();
    ctx.fillStyle = c.gold ? "#2b2233" : T.coin.holes;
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
  const playing = state.room.state === "playing";
  const ghost = playing && p.out;
  const blinking = playing && p.hitAt && performance.now() - p.hitAt < 1500 && Math.floor(t / 90) % 2;
  if (T.pixel) { drawPixelPlayer(p, t, isMe, { ghost, blinking, playing }); return; }
  if (T.toon) { drawToonPlayer(p, t, isMe, { ghost, blinking, playing }); return; }

  ctx.save();
  if (ghost) ctx.globalAlpha = 0.35;
  else if (blinking) ctx.globalAlpha = 0.45;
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
  } else if (p.bot) {
    // robot face: grey card with a visor and LED eyes
    ctx.fillStyle = "#c9c4d6"; ctx.fillRect(-hr, hy - hr, hr * 2, hr * 2);
    ctx.fillStyle = "#2b2233"; ctx.fillRect(-15, hy - 9, 30, 13);
    const look = p.f * 3, glow = p.s === "stun" ? "#ff6b5b" : "#5fffb0";
    ctx.fillStyle = glow;
    for (const s of [-1, 1]) ctx.fillRect(s * 6 + look - 3, hy - 5, 6, 5);
    ctx.strokeStyle = "#2b2233"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-7, hy + 11); ctx.lineTo(7, hy + 11); ctx.stroke();
    for (let i = -4; i <= 4; i += 4) { ctx.beginPath(); ctx.moveTo(i, hy + 8); ctx.lineTo(i, hy + 14); ctx.stroke(); }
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
  if (p.bot) { // little antenna on the hat
    ctx.strokeStyle = "#2b2233"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(4, hy - hr - 22); ctx.lineTo(4, hy - hr - 30); ctx.stroke();
    ctx.fillStyle = Math.sin(t / 200 + p.x) > 0 ? "#ff6b5b" : "#ffc94a";
    ctx.beginPath(); ctx.arc(4, hy - hr - 31, 2.5, 0, 7); ctx.fill();
  }
  if (playing && state.room.mode === "crown" && state.room.king === p.id) {
    ctx.save();
    ctx.translate(-2, hy - hr - 8 + Math.sin(t / 120) * 2); ctx.rotate(-0.15); ctx.scale(0.8, 0.8);
    drawCrownShape();
    ctx.restore();
  }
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
  const label = (isMe ? "you" : p.name) + (ghost ? " 👻" : "");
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
  ctx.restore();
  if (playing && state.room.bomb === p.id) drawBomb(p.x + p.f * 24, p.y - 6, t, state.room.sizzling);
}

// Retro theme: the 16-bit fighter, its pixel name tag and emote.
function drawPixelPlayer(p, t, isMe, { ghost, blinking, playing }) {
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.35;
  else if (blinking) ctx.globalAlpha = 0.45;
  retro.drawPlayer(ctx, p, t, {
    face: retro.pixelFace(p, p.video, isMe), bot: p.bot, squash: p.squash,
    king: playing && state.room.mode === "crown" && state.room.king === p.id,
  });
  p.squash = Math.max(0, (p.squash || 0) - 0.06);
  retro.drawTag(ctx, (isMe ? "you" : p.name) + (ghost ? " 👻" : ""), p.x, p.y - 96, isMe ? retro.NEON.yellow : p.color);
  if (p.emote && performance.now() < p.emote.until) {
    const k = 1 - (p.emote.until - performance.now()) / 1800;
    ctx.font = "30px sans-serif"; ctx.textAlign = "center";
    ctx.fillText(p.emote.e, p.x + 30, p.y - 90 - k * 20);
  }
  ctx.restore();
  if (playing && state.room.bomb === p.id) drawBomb(p.x + p.f * 24, p.y - 6, t, state.room.sizzling);
}

// Wiggle World: the cartoon buddy, its pill name tag and emote.
function drawToonPlayer(p, t, isMe, { ghost, blinking, playing }) {
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.4;
  else if (blinking) ctx.globalAlpha = 0.45;
  toon.drawPlayer(ctx, p, t, {
    face: p.video, mirror: isMe, bot: p.bot, squash: p.squash, ghost,
    king: playing && state.room.mode === "crown" && state.room.king === p.id,
  });
  p.squash = Math.max(0, (p.squash || 0) - 0.06);
  toon.drawTag(ctx, (isMe ? "you" : p.name) + (ghost ? " 👻" : ""), p.x, p.y - 100, p.color, isMe);
  if (p.emote && performance.now() < p.emote.until) {
    const k = 1 - (p.emote.until - performance.now()) / 1800, e = p.emote.e;
    toon.crisp(ctx, (g) => { g.font = "30px sans-serif"; g.textAlign = "center"; g.fillText(e, p.x + 34, p.y - 94 - k * 20); });
  }
  ctx.restore();
  if (playing && state.room.bomb === p.id) drawBomb(p.x + p.f * 26, p.y - 4, t, state.room.sizzling);
}

// Just a player's head (webcam face, robot or doodle) at (x, y), radius r, in the current
// theme: the games seen from above and the quiz show draw people like this (arcade.js).
function drawHead(g, p, x, y, r, t, isMe) {
  if (T.toon) { toon.drawHead(g, p, t, { face: p.video, mirror: isMe, bot: p.bot }, x, y, r); return; }
  const v = p.video, live = v && v.readyState >= 2 && v.videoWidth;
  if (T.pixel) { // a square 16-bit portrait in a neon frame
    const s = Math.round(r * 2 / 3) * 3, x0 = Math.round((x - s / 2) / 3) * 3, y0 = Math.round((y - s / 2) / 3) * 3;
    g.fillStyle = "#0b0614"; g.fillRect(x0 - 6, y0 - 6, s + 12, s + 12);
    g.fillStyle = p.color; g.fillRect(x0 - 3, y0 - 3, s + 6, s + 6);
    const face = retro.pixelFace(p, v, isMe);
    if (face) { g.save(); g.imageSmoothingEnabled = false; g.drawImage(face, x0, y0, s, s); g.restore(); return; }
    g.fillStyle = p.bot ? "#2a2450" : "#1d0744"; g.fillRect(x0, y0, s, s);
    g.fillStyle = p.bot ? "#5fffc8" : "#ffffff";
    const e = Math.max(3, Math.round(s / 9 / 3) * 3);
    g.fillRect(x0 + Math.round(s * 0.25), y0 + Math.round(s * 0.35), e, e * 2);
    g.fillRect(x0 + Math.round(s * 0.62), y0 + Math.round(s * 0.35), e, e * 2);
    g.fillRect(x0 + Math.round(s * 0.3), y0 + Math.round(s * 0.72), Math.round(s * 0.4), e);
    return;
  }
  g.save();
  g.translate(x, y);
  g.save(); g.translate(2, 3); g.beginPath(); g.arc(0, 0, r, 0, 7); g.fillStyle = "rgba(43,34,51,.28)"; g.fill(); g.restore();
  g.beginPath(); g.arc(0, 0, r, 0, 7);
  g.lineWidth = 4; g.strokeStyle = "#fffaf0"; g.stroke(); g.fillStyle = p.color; g.fill();
  g.beginPath(); g.arc(0, 0, r - 3, 0, 7); g.clip();
  const fr = r - 3;
  if (live) {
    const s = Math.min(v.videoWidth, v.videoHeight);
    if (isMe) g.scale(-1, 1);
    g.drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, -fr, -fr, fr * 2, fr * 2);
  } else if (p.bot) {
    g.fillStyle = "#c9c4d6"; g.fillRect(-fr, -fr, fr * 2, fr * 2);
    g.fillStyle = "#2b2233"; g.fillRect(-fr * 0.7, -fr * 0.4, fr * 1.4, fr * 0.6);
    g.fillStyle = "#5fffb0";
    for (const sx of [-1, 1]) g.fillRect(sx * fr * 0.3 - 3, -fr * 0.25, 6, 5);
  } else {
    g.fillStyle = "#fffaf0"; g.fillRect(-fr, -fr, fr * 2, fr * 2);
    g.fillStyle = "#2b2233";
    for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(sx * fr * 0.33, -fr * 0.15, 3, 4, 0, 0, 7); g.fill(); }
    g.strokeStyle = "#2b2233"; g.lineWidth = 2;
    g.beginPath(); g.arc(0, fr * 0.2, fr * 0.3, 0.2, Math.PI - 0.2); g.stroke();
  }
  g.restore();
}

// Hot Potato: a cut-paper bomb with a sputtering fuse.
function drawBomb(x, y, t, hot) {
  if (T.pixel) { retro.drawBomb(ctx, x, y, t, hot); return; }
  if (T.toon) { toon.drawBomb(ctx, x, y, t, hot); return; }
  const wob = Math.sin(t / (hot ? 25 : 70)) * (hot ? 0.3 : 0.12);
  ctx.save();
  ctx.translate(x, y); ctx.rotate(wob);
  if (hot) { // about to pop: swells, glows and flashes red
    const k = 1 + 0.18 * Math.abs(Math.sin(t / 60));
    ctx.scale(k, k);
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = "#ff6b5b";
    ctx.beginPath(); ctx.arc(0, 0, 24, 0, 7); ctx.fill();
    ctx.restore();
  }
  const red = hot && Math.floor(t / 90) % 2;
  paperBlob(() => { ctx.beginPath(); ctx.arc(0, 0, 13, 0, 7); }, red ? "#c0392b" : "#2b2233", 2.5);
  ctx.fillStyle = "rgba(255,250,240,.35)";
  ctx.beginPath(); ctx.arc(-4, -4, 4, 0, 7); ctx.fill();
  ctx.fillStyle = "#7b6f86"; ctx.fillRect(-4, -17, 8, 5);
  ctx.strokeStyle = "#c7965f"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, -17); ctx.quadraticCurveTo(6, -26, 2, -30); ctx.stroke();
  for (let i = 0; i < (hot ? 10 : 5); i++) {
    const a = t / (hot ? 20 : 40) + i * 1.3, r = (hot ? 5 : 3) + (Math.sin(t / 30 + i) + 1) * 3;
    ctx.fillStyle = i % 2 ? "#ffc94a" : "#ff6b5b";
    ctx.fillRect(2 + Math.cos(a) * r - 1.5, -30 + Math.sin(a) * r - 1.5, 3, 3);
  }
  ctx.restore();
}

function drawBooms(t) {
  state.booms = state.booms.filter((b) => t - b.born < 700);
  for (const b of state.booms) {
    const k = (t - b.born) / 700;
    if (T.pixel) { retro.drawBoom(ctx, b, t); continue; }
    if (T.toon) { toon.drawBoom(ctx, b, t); continue; }
    ctx.save();
    ctx.globalAlpha = 1 - k;
    ctx.translate(b.x, b.y - 20);
    paperBlob(() => {
      ctx.beginPath();
      for (let i = 0; i <= 16; i++) {
        const a = (i / 16) * Math.PI * 2, r = (i % 2 ? 40 : 75) * (0.4 + k);
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
    }, "#ff9f40");
    ctx.font = "bold 30px Trebuchet MS, sans-serif"; ctx.textAlign = "center";
    ctx.fillStyle = "#2b2233"; ctx.fillText("BOOM!", 0, 10);
    ctx.restore();
  }
}

// Crown Hill: the scoring platform gets a gold paper stripe and a floating crown.
function drawHill(t) {
  const i = state.room.hill;
  if (state.room.state !== "playing" || i == null) return;
  const [x, y, w] = state.level.platforms[i];
  ctx.save();
  ctx.globalAlpha = 0.35 + 0.15 * Math.sin(t / 250);
  ctx.fillStyle = "#ffc94a";
  ctx.fillRect(x - 4, y - 70, w + 8, 66);
  ctx.restore();
  ctx.save();
  ctx.setLineDash([8, 6]); ctx.lineDashOffset = -t / 40;
  ctx.strokeStyle = "#ff9f40"; ctx.lineWidth = 3;
  ctx.strokeRect(x - 4, y - 70, w + 8, 66);
  ctx.restore();
  const cx = x + w / 2, cy = y - 92 + Math.sin(t / 300) * 5;
  ctx.save();
  ctx.translate(cx, cy);
  drawCrownShape();
  ctx.restore();
  // contested? say so above the crown
  const n = state.room.onHill || 0;
  if (n > 1) {
    say(`${n} sharing — stomp them off!`, cx, cy - 26, 15, "#2b2233");
  }
  // the next crowned platform blinks a few seconds before the crown moves
  const j = state.room.hillNext;
  if (j != null && Math.floor(t / 200) % 2) {
    const [nx, ny, nw] = state.level.platforms[j];
    ctx.save();
    ctx.setLineDash([6, 6]); ctx.strokeStyle = "#ff6b5b"; ctx.lineWidth = 3;
    ctx.strokeRect(nx - 4, ny - 70, nw + 8, 66);
    say("👑 next!", nx + nw / 2, ny - 78, 16, "#ff6b5b");
    ctx.restore();
  }
}

function drawCrownShape() {
  if (T.pixel) { retro.drawCrown(ctx, 4); return; }
  if (T.toon) { toon.drawCrown(ctx, performance.now()); return; }
  paperBlob(() => {
    ctx.beginPath();
    ctx.moveTo(-20, 10); ctx.lineTo(-22, -10); ctx.lineTo(-10, 0); ctx.lineTo(0, -16);
    ctx.lineTo(10, 0); ctx.lineTo(22, -10); ctx.lineTo(20, 10); ctx.closePath();
  }, "#ffc94a");
  ctx.fillStyle = "#ff6b5b";
  for (const dx of [-10, 0, 10]) { ctx.beginPath(); ctx.arc(dx, 5, 2.5, 0, 7); ctx.fill(); }
}

// Pencil Rain wave: a soft green column marks the gap in the wall of pencils.
function drawWave(t) {
  const w = state.wave;
  if (!w || state.room.state !== "playing") return;
  if (t > w.until) { state.wave = null; return; }
  const left = (w.until - t) / 3200;
  ctx.save();
  ctx.globalAlpha = Math.min(1, left * 3) * (0.25 + 0.1 * Math.sin(t / 100));
  ctx.fillStyle = "#5fcf6b";
  const half = w.width / 2 - 14;
  ctx.fillRect(w.gap - half, 0, half * 2, H);
  ctx.globalAlpha = Math.min(1, left * 3);
  say("⬇ SAFE ⬇", w.gap, 60, 18, T.pixel ? retro.NEON.lime : "#1d6b28");
  ctx.restore();
}

// The paper themes write in dark ink; on the retro night that would vanish.
const inkToWhite = (c) => (!c || c === "#2b2233" ? "#ffffff" : c);

// Bold caption centred on x with its baseline at y: pixel font in the retro theme.
function say(text, x, y, px, color) {
  if (T.pixel) {
    const s = px >= 30 ? Math.round(px / 7) : 2, half = retro.textWidth(text, s) / 2;
    retro.ptext(ctx, text, Math.max(camX + half + 4, Math.min(camX + W - half - 4, x)), y, { s, color: inkToWhite(color) });
    return;
  }
  if (T.toon) {
    const x0 = camX;
    toon.crisp(ctx, (g) => {
      const half = toon.textWidth(g, text, px) / 2;
      toon.text(g, text, Math.max(x0 + half + 4, Math.min(x0 + W - half - 4, x)), y, { px, color: inkToWhite(color) });
    });
    return;
  }
  ctx.save();
  ctx.font = `bold ${px}px Trebuchet MS, sans-serif`; ctx.textAlign = "center"; ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawPops(t) {
  state.pops = state.pops.filter((p) => t - p.born < 1100);
  if (T.pixel) {
    for (const p of state.pops) {
      const k = (t - p.born) / 1100;
      if (k > 0.75 && Math.floor(t / 60) % 2) continue; // blink out
      const s = k < 0.08 ? 1 : [...p.text].length > 12 ? 2 : 3;
      retro.ptext(ctx, p.text, p.x, Math.round((p.y - k * 50) / 3) * 3, { s, color: inkToWhite(p.color) });
    }
    return;
  }
  if (T.toon) { // comic pops: spring in with an overshoot, float up, fade
    for (const p of state.pops) {
      const k = (t - p.born) / 1100;
      const s = k < 0.12 ? 0.3 + (k / 0.12) * 1.0 : k < 0.22 ? 1.3 - ((k - 0.12) / 0.1) * 0.3 : 1;
      const px = Math.round(([...p.text].length > 12 ? 17 : 22) * s), x = p.x, y = p.y - k * 50;
      const tilt = Math.sin(p.born) * 0.12, a = 1 - Math.max(0, (k - 0.7) / 0.3);
      const st = toon.stamp(p.text, 22, inkToWhite(p.color)), sc = px / 22;
      toon.crisp(ctx, (g) => {
        g.globalAlpha *= a; g.translate(x, y); g.rotate(tilt); g.scale(sc, sc);
        toon.drawStamp(g, st, 0, 0);
      });
    }
    return;
  }
  ctx.save();
  ctx.textAlign = "center"; ctx.lineJoin = "round";
  for (const p of state.pops) {
    const k = (t - p.born) / 1100;
    const grow = Math.min(1, k * 8);
    ctx.globalAlpha = 1 - k * k;
    ctx.font = `bold ${Math.round(14 + 8 * grow)}px Trebuchet MS, sans-serif`;
    const y = p.y - k * 50;
    ctx.lineWidth = 5; ctx.strokeStyle = "#fffaf0"; ctx.strokeText(p.text, p.x, y);
    ctx.fillStyle = p.color || "#2b2233"; ctx.fillText(p.text, p.x, y);
  }
  ctx.restore();
}

// A big cut-paper card in the middle of the screen that pops in, wobbles and fades.
function drawBanner(t) {
  const b = state.banner;
  if (!b) return;
  const age = (t - b.born) / 1000;
  if (age > b.dur) { state.banner = null; return; }
  const pop = age < 0.25 ? 0.5 + 0.7 * Math.sin((age / 0.25) * Math.PI * 0.6) : 1;
  ctx.save();
  ctx.globalAlpha = Math.min(1, (b.dur - age) / 0.3);
  ctx.translate(W / 2, 150);
  if (T.pixel) {
    ctx.scale(pop, pop);
    retro.drawBanner(ctx, b, t, W);
    ctx.restore();
    return;
  }
  if (T.toon) {
    ctx.scale(pop, pop);
    toon.drawBanner(ctx, b, t);
    ctx.restore();
    return;
  }
  ctx.rotate(-0.035 + Math.sin(t / 300) * 0.01);
  ctx.scale(pop, pop);
  ctx.font = "bold 44px Trebuchet MS, sans-serif";
  ctx.textAlign = "center";
  const tw = Math.max(ctx.measureText(b.text).width, b.sub ? 260 : 0) + 50;
  const th = b.sub ? 100 : 70;
  paperBlob(() => { tornRect(ctx, -tw / 2, -th / 2, tw, th, 77, 5); }, b.color, 4);
  ctx.fillStyle = "#2b2233";
  ctx.fillText(b.text, 0, b.sub ? -2 : 15);
  if (b.sub) { ctx.font = "bold 22px Trebuchet MS, sans-serif"; ctx.fillText(b.sub, 0, 32); }
  ctx.restore();
}

// Pencil Rain: pencils falling point-first. d.y is the tip.
function drawDrops(dt) {
  for (const [id, d] of state.drops) {
    const prev = d.y;
    d.y += d.speed * dt;
    if (d.y > H + 80) { state.drops.delete(id); continue; }
    if (!d.heavy && state.room.mode === "rain" && state.level.platforms.some(([px, py, pw, ph], i) =>
      ph < 30 && !state.room.gone.has(i) && d.x >= px && d.x <= px + pw && prev < py && d.y >= py)) {
      state.drops.delete(id); continue; // stuck in a shelter (the server says "thunk" too)
    }
    if (T.pixel) {
      if (d.y < 60) retro.drawWarning(ctx, d.x, performance.now());
      retro.drawDagger(ctx, d.x, d.y, performance.now());
      continue;
    }
    if (T.toon) {
      if (d.y < 60) toon.drawWarning(ctx, d.x, performance.now());
      toon.drawPiano(ctx, d.x, d.y, performance.now(), d.heavy);
      continue;
    }
    if (d.y < 60) { // warning marker at the top edge
      ctx.fillStyle = "#ff6b5b";
      ctx.beginPath(); ctx.moveTo(d.x - 7, 2); ctx.lineTo(d.x + 7, 2); ctx.lineTo(d.x, 14); ctx.closePath(); ctx.fill();
    }
    ctx.save();
    ctx.translate(d.x, d.y);
    if (T.drop === "icicle") { drawIcicle(); ctx.restore(); continue; }
    paperBlob(() => {
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(-7, -16); ctx.lineTo(-7, -70); ctx.lineTo(7, -70); ctx.lineTo(7, -16); ctx.closePath();
    }, "#ffc94a", 2);
    ctx.fillStyle = "#f3d3a4";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-7, -16); ctx.lineTo(7, -16); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#2b2233";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-3, -6); ctx.lineTo(3, -6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#e0a800"; ctx.fillRect(-1.5, -64, 3, 46);
    ctx.fillStyle = "#b9b4c4"; ctx.fillRect(-7, -78, 14, 8);
    ctx.fillStyle = "#ff8fc7"; ctx.fillRect(-7, -88, 14, 10);
    ctx.restore();
  }
}

// Winter stand-in for a pencil: a paper icicle with a lump of snow on top. Tip at 0,0.
function drawIcicle() {
  paperBlob(() => {
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(-4, -22); ctx.lineTo(-9, -48); ctx.lineTo(-10, -76);
    ctx.lineTo(10, -76); ctx.lineTo(8, -52); ctx.lineTo(4, -24); ctx.closePath();
  }, "#bfe3ff", 2);
  ctx.fillStyle = "rgba(255,255,255,.75)";
  ctx.beginPath(); ctx.moveTo(-1, -6); ctx.lineTo(-5, -50); ctx.lineTo(-1, -70); ctx.lineTo(1, -50); ctx.closePath(); ctx.fill();
  paperBlob(() => {
    ctx.beginPath();
    ctx.arc(-8, -78, 7, 0, 7); ctx.arc(2, -83, 9, 0, 7); ctx.arc(10, -78, 6, 0, 7);
  }, "#ffffff", 1.5);
}

// ---------------------------------------------------------------- color panic
const panelColor = (i) => { const [name, color] = T.panels[i] || ["?", "#ffffff"]; return { name, color }; };
const INK = () => (T.pixel ? "#0b0614" : T.toon ? toon.K : "#2b2233");

// Every colour also gets a shape (● ▲ ■ ◆), so the game doesn't rely on colour alone.
function panelShape(i, x, y, r, fill) {
  ctx.fillStyle = fill; ctx.strokeStyle = INK(); ctx.lineWidth = 2;
  ctx.beginPath();
  if (i === 0) ctx.arc(x, y, r, 0, 7);
  else if (i === 1) { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); }
  else if (i === 2) ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
  else { ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r * 1.15); ctx.lineTo(x - r, y); ctx.closePath(); }
  ctx.fill(); ctx.stroke();
}

// Perfect Match: every tile shows its colour while you memorise, goes blank while the
// colour is called, and shows again once the wrong tiles have dropped.
function drawPanels(t) {
  const r = state.room;
  if (r.state !== "playing" || r.mode !== "color" || !r.panels?.length) return;
  const calling = r.callColor != null;
  const blank = calling && t >= r.revealEndsAt;
  const shown = (calling && !blank) || (state.zap && t - state.zap.born < 2600);
  const snap = (v) => (T.pixel ? Math.round(v / 3) * 3 : v);
  state.level.platforms.forEach(([x, y, w], i) => {
    if (r.gone.has(i)) return;
    const c = r.panels[i], { color } = panelColor(c);
    const top = snap(y - 6);
    ctx.save();
    ctx.fillStyle = INK(); ctx.fillRect(x - 2, top - 2, w + 4, 18);
    if (shown) {
      ctx.fillStyle = color; ctx.fillRect(x, top, w, 14);
      ctx.fillStyle = "rgba(0,0,0,.22)"; ctx.fillRect(x, top + 10, w, 4);
      ctx.fillStyle = "rgba(255,255,255,.35)"; ctx.fillRect(x, top, w, 3);
      for (let sx = x + 26; sx < x + w - 12; sx += 52) panelShape(c, snap(sx), top + 7, 5, "#ffffff");
    } else {
      ctx.fillStyle = T.pixel ? "#3a3350" : "#b9b2c4"; ctx.fillRect(x, top, w, 14);
      ctx.fillStyle = "rgba(255,255,255,.25)"; ctx.fillRect(x, top, w, 3);
      say("?", x + w / 2, top + 12, 12, T.pixel ? "#8d84b0" : "#6b6378");
    }
    ctx.restore();
  });
}

// The countdown bar across the top: "memorise" while the colours show, then the call.
function drawCallTimer(t) {
  const r = state.room;
  if (r.state !== "playing" || r.mode !== "color" || r.callColor == null) return;
  const reveal = t < r.revealEndsAt;
  const left = Math.max(0, ((reveal ? r.revealEndsAt : r.callEndsAt) - t) / 1000);
  const { name, color } = panelColor(r.callColor);
  if (!reveal && !r.called) { // the tiles just went blank: now say which colour
    r.called = true;
    announce(`${name}!`, `Find a ${name.toLowerCase()} tile`, color, 1.2);
    sfx("call");
  }
  const k = Math.min(1, left / Math.max(0.1, reveal ? r.showLen || 3 : r.callLen));
  const bw = 520, x = (W - bw) / 2, y = 12;
  ctx.save();
  ctx.fillStyle = INK(); ctx.fillRect(x - 4, y - 4, bw + 8, 26);
  ctx.fillStyle = T.pixel ? "#1d0744" : "#fffaf0"; ctx.fillRect(x, y, bw, 18);
  ctx.fillStyle = reveal ? "#ffffff" : left < 1 && Math.floor(t / 100) % 2 ? "#ffffff" : color;
  ctx.fillRect(x, y, T.pixel ? Math.round(bw * k / 3) * 3 : bw * k, 18);
  ctx.restore();
  if (reveal) { say(`👀 MEMORISE! ${left.toFixed(1)}`, W / 2, y + 48, 22, T.pixel ? "#ffffff" : "#2b2233"); return; }
  panelShape(r.callColor, x - 22, y + 9, 10, color);
  panelShape(r.callColor, x + bw + 22, y + 9, 10, color);
  say(`${name}! ${left.toFixed(1)}`, W / 2, y + 48, 22, T.pixel ? color : "#2b2233");
  const sec = Math.ceil(left);
  if (sec <= 3 && sec > 0 && sec !== state.lastCallBeep) { state.lastCallBeep = sec; sfx("tick", true, true); }
  if (left <= 0) state.lastCallBeep = 0;
}

// ---------------------------------------------------------------- arenas
// Each arena tints the backdrop, fills its pit (lava, water, void, slime) and shows
// its gadgets: springs and conveyor belts.
const HAZARDS = {
  lava: ["#ff5a1f", "#ffb13d", "#7a1400"], water: ["#2f8fff", "#bfe3ff", "#0b2a6b"],
  void: ["#1a0b36", "#7d6bff", "#05010d"], slime: ["#4fdc4a", "#c8ff7a", "#0f4a12"],
};
function floorGaps() {
  const L = state.level, right = L.width || W;
  if (L._gaps) return L._gaps;
  const floor = L.platforms.filter(([, y, , h]) => y + h >= H - 1).sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let x0 = 0;
  for (const [x, , w] of floor) { if (x > x0) gaps.push([x0, x]); x0 = Math.max(x0, x + w); }
  if (x0 < right) gaps.push([x0, right]);
  return (L._gaps = gaps);
}

function drawArenaBack() {
  const L = state.level;
  if (L.hue && !T.toon) { // (Wiggle World gives every arena its own palette instead) // recolour the backdrop so every arena has its own mood
    ctx.save();
    ctx.globalCompositeOperation = "hue";
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = `hsl(${L.hue}, 85%, 50%)`;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

// The pits between floor slabs (world coordinates: drawn under the camera).
function drawPits(t) {
  const L = state.level;
  const hz = HAZARDS[L.hazard];
  if (!hz || L.lava) return; // Lava Tower draws its own rising lava
  const snap = (v) => (T.pixel ? Math.round(v / 3) * 3 : v);
  for (const [a, b] of floorGaps()) {
    if (b < camX - 20 || a > camX + W + 20) continue;
    if (T.toon) { toon.drawLiquid(ctx, a, b, H - 32, H + 10, t, hz); continue; }
    ctx.save();
    const g = ctx.createLinearGradient(0, H - 70, 0, H);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, hz[2]);
    ctx.fillStyle = g; ctx.fillRect(a, H - 90, b - a, 90);
    ctx.fillStyle = hz[0];
    ctx.beginPath(); ctx.moveTo(a, H);
    for (let x = a; x <= b; x += T.pixel ? 6 : 8) {
      ctx.lineTo(x, snap(H - 30 + Math.sin(x / 26 + t / 380) * 5 + Math.sin(x / 9 - t / 210) * 2));
    }
    ctx.lineTo(b, H); ctx.closePath(); ctx.fill();
    ctx.fillStyle = hz[1];
    for (let x = a + 10; x < b - 6; x += 34) { // bubbles / glints
      const k = ((t / 900 + rand(x) * 7) % 1);
      ctx.globalAlpha = 1 - k;
      ctx.fillRect(snap(x + Math.sin(t / 300 + x) * 4), snap(H - 24 - k * 26), T.pixel ? 6 : 5, T.pixel ? 6 : 5);
    }
    ctx.restore();
  }
}

// Backdrop decoration per arena (behind the platforms), so stages don't all look alike.
function drawDeco(t) {
  const d = state.level.deco;
  if (!d) return;
  const px = T.pixel, sn = (v) => (px ? Math.round(v / 3) * 3 : v);
  ctx.save();
  if (d === "snow") { // snowy peaks and snowfall
    for (const [cx, h, w] of [[180, 230, 260], [470, 300, 320], [790, 250, 280]]) {
      ctx.globalAlpha = 0.45; ctx.fillStyle = px ? "#1b3a5c" : "#8fb3d9";
      ctx.beginPath(); ctx.moveTo(cx - w, 470); ctx.lineTo(cx, 470 - h); ctx.lineTo(cx + w, 470); ctx.fill();
      ctx.globalAlpha = 0.8; ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.moveTo(cx - w * 0.22, 470 - h * 0.78); ctx.lineTo(cx, 470 - h);
      ctx.lineTo(cx + w * 0.22, 470 - h * 0.78); ctx.lineTo(cx + w * 0.08, 470 - h * 0.72); ctx.lineTo(cx - w * 0.06, 470 - h * 0.8); ctx.fill();
    }
    ctx.globalAlpha = 0.85; ctx.fillStyle = "#ffffff";
    for (const f of snowflakes) {
      const y = (f.y + t * f.v / 1000) % (H + 10), x = f.x + Math.sin(t / 900 + f.r * 7) * 12;
      if (px) ctx.fillRect(sn(x), sn(y), 3, 3); else { ctx.beginPath(); ctx.arc(x, y, f.r * 0.8, 0, 7); ctx.fill(); }
    }
  } else if (d === "planet") { // a ringed planet hanging in space
    const x = 170, y = 120;
    ctx.globalAlpha = 0.9; ctx.fillStyle = px ? "#3d6bd6" : "#7fb0ff";
    ctx.beginPath(); ctx.arc(x, y, 62, 0, 7); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.18)";
    for (const [dx, dy, rr] of [[-20, -15, 14], [18, 12, 9], [-5, 30, 7], [28, -24, 6]]) { ctx.beginPath(); ctx.arc(x + dx, y + dy, rr, 0, 7); ctx.fill(); }
    ctx.strokeStyle = px ? retro.NEON.yellow : "#ffd36b"; ctx.lineWidth = px ? 6 : 5; ctx.globalAlpha = 0.8;
    ctx.beginPath(); ctx.ellipse(x, y, 110, 22, -0.3, 0, 7); ctx.stroke();
    ctx.fillStyle = "#ffffff";
    for (let i = 0; i < 40; i++) {
      ctx.globalAlpha = 0.3 + 0.7 * Math.abs(Math.sin(t / 700 + i * 1.3));
      ctx.fillRect(sn(rand(i * 9) * W), sn(rand(i * 4 + 2) * 300), 3, 3);
    }
  } else if (d === "spotlights") { // a game-show stage: two sweeping spotlights
    for (const [x0, ph, col] of [[80, 0, "#fff3b0"], [W - 80, 2, "#ffd0f0"]]) {
      const a = Math.PI / 2 + Math.sin(t / 1300 + ph) * 0.55;
      const tx = x0 + Math.cos(a - Math.PI) * -600, ty = H - Math.sin(a) * 600;
      ctx.globalAlpha = 0.14; ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(x0, H); ctx.lineTo(tx - 90, ty); ctx.lineTo(tx + 90, ty); ctx.fill();
    }
    ctx.globalAlpha = 0.8;
    say("★ ON AIR ★", W / 2, 96, 18, Math.floor(t / 500) % 2 ? "#ff6b5b" : "#ffc94a");
  } else if (d === "gears") { // factory gears turning in the back
    for (const [x, y, rr, dir] of [[120, 150, 70, 1], [230, 230, 45, -1.5], [820, 170, 90, -0.8], [700, 90, 40, 1.8]]) {
      ctx.save(); ctx.translate(x, y); ctx.rotate((t / 2000) * dir);
      ctx.globalAlpha = px ? 0.5 : 0.35; ctx.fillStyle = px ? "#4a2e10" : "#8a6a4a";
      ctx.beginPath();
      for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, r2 = k % 2 ? rr : rr * 1.18; ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); }
      ctx.closePath(); ctx.fill();
      ctx.globalCompositeOperation = "destination-out"; ctx.globalAlpha = 0.35;
      ctx.beginPath(); ctx.arc(0, 0, rr * 0.35, 0, 7); ctx.fill();
      ctx.restore();
    }
  } else if (d === "bunting") { // party flags strung across the castle
    for (const [y0, sag, n] of [[30, 40, 14], [80, 30, 11]]) {
      ctx.globalAlpha = 0.9; ctx.strokeStyle = px ? "#ffffff" : "#2b2233"; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 20) ctx.lineTo(x, y0 + Math.sin((x / W) * Math.PI) * sag);
      ctx.stroke();
      for (let k = 0; k < n; k++) {
        const x = (k + 0.5) * (W / n), y = y0 + Math.sin((x / W) * Math.PI) * sag;
        ctx.fillStyle = T.confetti[k % T.confetti.length];
        const sw = Math.sin(t / 400 + k) * 3;
        ctx.beginPath(); ctx.moveTo(x - 14, y); ctx.lineTo(x + 14, y); ctx.lineTo(x + sw, y + 26); ctx.fill();
      }
    }
  } else if (d === "disco") { // a disco ball throwing light around
    const x = W / 2, y = 60;
    ctx.strokeStyle = px ? "#ffffff" : "#2b2233"; ctx.globalAlpha = 0.6; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, y - 24); ctx.stroke();
    ctx.globalAlpha = 1; ctx.fillStyle = "#c9c4d6"; ctx.beginPath(); ctx.arc(x, y, 24, 0, 7); ctx.fill();
    for (let k = 0; k < 16; k++) {
      ctx.fillStyle = (k + Math.floor(t / 150)) % 3 ? "#ffffff" : "#7d6bff";
      ctx.fillRect(sn(x - 18 + (k % 4) * 9), sn(y - 18 + Math.floor(k / 4) * 9), 6, 6);
    }
    for (let k = 0; k < 18; k++) {
      const a = t / 1500 + k * 2.4, rr = 120 + rand(k) * 380;
      ctx.globalAlpha = 0.35; ctx.fillStyle = T.confetti[k % T.confetti.length];
      ctx.fillRect(sn(x + Math.cos(a) * rr), sn(y + 60 + Math.abs(Math.sin(a * 1.3)) * 380), 6, 6);
    }
  } else if (d === "lanterns") { // paper lanterns over the sumo ring
    for (let k = 0; k < 5; k++) {
      const x = 120 + k * 180, len = 40 + (k % 2) * 30, sw = Math.sin(t / 900 + k) * 0.08;
      ctx.save(); ctx.translate(x, 0); ctx.rotate(sw);
      ctx.globalAlpha = 0.9; ctx.strokeStyle = px ? "#ffffff" : "#2b2233"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, len); ctx.stroke();
      ctx.fillStyle = "#ff3b3b"; ctx.beginPath(); ctx.ellipse(0, len + 22, 18, 24, 0, 0, 7); ctx.fill();
      ctx.globalAlpha = 0.3 + 0.2 * Math.sin(t / 300 + k); ctx.fillStyle = "#ffd36b";
      ctx.beginPath(); ctx.ellipse(0, len + 22, 10, 16, 0, 0, 7); ctx.fill();
      ctx.restore();
    }
  } else if (d === "hex") { // a faint honeycomb behind the tiles
    ctx.globalAlpha = 0.12; ctx.strokeStyle = px ? retro.NEON.lime : "#2b2233"; ctx.lineWidth = 2;
    for (let row = 0; row < 12; row++) for (let col = 0; col < 18; col++) {
      const x = col * 60 + (row % 2) * 30, y = row * 52;
      ctx.beginPath();
      for (let k = 0; k <= 6; k++) { const a = (k / 6) * Math.PI * 2 + Math.PI / 6; ctx.lineTo(x + Math.cos(a) * 30, y + Math.sin(a) * 30); }
      ctx.stroke();
    }
  } else if (d === "splats") { // paint splashed all over the studio wall
    for (let k = 0; k < 9; k++) {
      const x = rand(k * 3 + 1) * W, y = 40 + rand(k * 5 + 2) * 300, rr = 22 + rand(k) * 30;
      ctx.globalAlpha = 0.35; ctx.fillStyle = COLORS_SPLAT[k % COLORS_SPLAT.length];
      ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill();
      for (let j = 0; j < 6; j++) { const a = j + k; ctx.beginPath(); ctx.arc(x + Math.cos(a) * rr * 1.4, y + Math.sin(a) * rr * 1.4, rr * 0.22, 0, 7); ctx.fill(); }
      ctx.fillRect(x - 3, y, 6, rr + 30 * rand(k + 9));
    }
  } else if (d === "stands") { // a cheering crowd in the grandstands, scrolling slower than the course
    const off = -(state.cam.x * 0.35) % 240;
    ctx.globalAlpha = px ? 0.5 : 0.45;
    for (let row = 0; row < 4; row++) {
      const y = 250 + row * 34;
      ctx.fillStyle = px ? ["#1a0f2e", "#21123a", "#281646", "#2f1a52"][row] : ["#b9a48c", "#c9b49a", "#d9c4a8", "#e9d4b8"][row];
      ctx.fillRect(0, y + 10, W, 34);
      for (let x = off - 240 + row * 11; x < W + 20; x += 22) {
        const k = Math.floor((x - off) / 22) + row * 7;
        const jump = Math.max(0, Math.sin(t / 160 + k * 1.7)) * 6;
        ctx.fillStyle = COLORS_SPLAT[((k % 6) + 6) % 6];
        ctx.fillRect(sn(x), sn(y - jump), 12, 15);
        ctx.fillStyle = px ? "#ffd3b0" : "#f3d3a4";
        ctx.fillRect(sn(x + 1), sn(y - 10 - jump), 9, 9);
      }
    }
    for (let x = off - 240; x < W + 240; x += 240) { // pennants on poles
      ctx.fillStyle = px ? "#ffffff" : "#2b2233"; ctx.fillRect(sn(x + 120), 150, 3, 100);
      ctx.fillStyle = T.confetti[Math.abs(Math.round(x / 240)) % T.confetti.length];
      ctx.beginPath(); ctx.moveTo(x + 123, 152); ctx.lineTo(x + 165, 164 + Math.sin(t / 250 + x) * 4); ctx.lineTo(x + 123, 176); ctx.fill();
    }
  } else if (d === "shaft") { // a volcano shaft: rock walls with glowing magma veins, scrolling as you climb
    const off = -(state.cam.y * 0.5);
    for (const side of [0, 1]) {
      for (let k = -1; k < 8; k++) {
        const y = ((off % 90) + 90) % 90 + k * 90 - 90, seed = Math.floor((off - y) / 90) * 2 + side;
        const w = 36 + rand(seed) * 40, x = side ? W - w : 0;
        ctx.globalAlpha = px ? 0.85 : 0.6;
        ctx.fillStyle = px ? "#1a0a14" : "#5d4a52";
        ctx.fillRect(sn(x), sn(y), sn(w), 93);
        ctx.globalAlpha = 0.35 + 0.3 * Math.sin(t / 400 + seed);
        ctx.fillStyle = "#ff5a1f";
        ctx.fillRect(sn(side ? x + 6 : x + w - 12), sn(y + 20 + rand(seed + 3) * 40), 6, sn(18 + rand(seed + 5) * 30));
      }
    }
  } else if (d === "clouds") { // dark storm clouds the pencils pour from
    ctx.globalAlpha = px ? 0.55 : 0.4; ctx.fillStyle = px ? "#1a0f2e" : "#5d5470";
    for (let k = 0; k < 6; k++) {
      const x = ((k * 190 + t / 60) % (W + 200)) - 100;
      ctx.beginPath(); ctx.arc(x, 18, 40, 0, 7); ctx.arc(x + 45, 10, 50, 0, 7); ctx.arc(x + 95, 20, 36, 0, 7); ctx.fill();
    }
  }
  ctx.restore();
}
const COLORS_SPLAT = ["#ff6b5b", "#3fb8af", "#ffc94a", "#7d6bff", "#ff8fc7", "#5fcf6b"];

function drawArenaFront(t) {
  const L = state.level, now = performance.now();
  for (const pad of L.pads || []) { // a spring: base, coil, bouncy top
    const [x, y, w] = pad;
    const squish = pad.boing && now - pad.boing < 180 ? 8 : 0;
    const cx = x + w / 2, top = y - 24 + squish;
    ctx.save();
    ctx.fillStyle = INK(); ctx.fillRect(x - 3, top - 3, w + 6, 11); ctx.fillRect(x + 2, y - 5, w - 4, 7);
    ctx.strokeStyle = INK(); ctx.lineWidth = 7;
    const coil = () => { ctx.beginPath(); for (let k = 0; k <= 6; k++) ctx.lineTo(cx + (k % 2 ? 16 : -16), y - 3 - k * ((y - 3 - top - 6) / 6)); ctx.stroke(); };
    coil();
    ctx.strokeStyle = T.pixel ? retro.NEON.cyan : "#b9b4c4"; ctx.lineWidth = 3; coil();
    ctx.fillStyle = T.pixel ? retro.NEON.pink : "#ff6b5b"; ctx.fillRect(x, top, w, 6);
    ctx.fillStyle = "rgba(255,255,255,.6)"; ctx.fillRect(x + 3, top, w - 6, 2);
    if (Math.floor(t / 300) % 2) say("⇧", cx, top - 8, 16, T.pixel ? retro.NEON.yellow : "#ff6b5b");
    ctx.restore();
  }
  for (const [i, speed] of L.belts || []) { // conveyor: chevrons running along the top
    if (state.room.gone.has(i)) continue;
    const [x, y, w] = L.platforms[i];
    const dir = Math.sign(speed), off = ((t / 1000) * speed) % 24;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y - 2, w, 10); ctx.clip();
    ctx.fillStyle = INK(); ctx.fillRect(x, y - 2, w, 10);
    ctx.fillStyle = T.pixel ? retro.NEON.yellow : "#ffc94a";
    for (let sx = x - 24 + ((off + 24) % 24); sx < x + w + 24; sx += 24) {
      ctx.beginPath();
      ctx.moveTo(sx, y - 1); ctx.lineTo(sx + 6 * dir, y + 3); ctx.lineTo(sx, y + 7);
      ctx.lineTo(sx + 4 * dir, y + 7); ctx.lineTo(sx + 10 * dir, y + 3); ctx.lineTo(sx + 4 * dir, y - 1);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  if (L.wrap) { // portals at the edges: it wraps round
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.2 * Math.sin(t / 200);
    ctx.fillStyle = T.pixel ? retro.NEON.cyan : "#7d6bff";
    ctx.fillRect(0, 0, 6, H); ctx.fillRect(W - 6, 0, 6, H);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- scrolling arenas
// Obstacle Dash is five screens wide, Lava Tower six screens tall: the camera follows you
// (or, once you're out, whoever is doing best).
function scrolling() {
  const L = state.level;
  return !!L && ((L.width || W) > W || (L.top || 0) < 0);
}
const snapPx = (v) => (T.pixel ? Math.round(v / 3) * 3 : Math.round(v));
function updateCamera(dt) {
  const L = state.level, cam = state.cam;
  if (!scrolling() || !state.local) { cam.x = cam.y = 0; return; }
  let f = state.local;
  if (state.room.state === "playing" && state.players.get(state.me)?.out) {
    const alive = [...state.players.values()].filter((p) => !p.out);
    const going = alive.filter((p) => p.done == null); // still climbing / racing
    const pool = going.length ? going : alive;
    if (pool.length) f = pool.reduce((a, b) => (L.lava ? (b.y < a.y ? b : a) : (b.x > a.x ? b : a)));
  }
  const tx = Math.max(0, Math.min((L.width || W) - W, f.x - W * 0.4));
  const ty = Math.max(L.top || 0, Math.min(0, f.y - H * 0.62));
  if (Math.abs(tx - cam.x) > W * 0.8 || Math.abs(ty - cam.y) > H * 0.8) { cam.x = tx; cam.y = ty; }
  else {
    const k = 1 - Math.pow(0.0004, dt);
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
  }
}
const onScreen = (x0, x1, y0 = -1e9, y1 = 1e9) => x1 > camX - 40 && x0 < camX + W + 40 && y1 > camY - 40 && y0 < camY + H + 40;

// A little signboard on a post (world coordinates; y is where the post stands).
function signboard(x, y, text, t) {
  if (!onScreen(x - 200, x + 200, y - 120, y)) return;
  ctx.save();
  const sway = T.pixel ? 0 : Math.sin(t / 900 + x) * 0.02;
  ctx.translate(x, y); ctx.rotate(sway);
  ctx.fillStyle = INK(); ctx.fillRect(-4, -150, 8, 150);
  ctx.fillStyle = T.pixel ? "#4a3a6a" : "#c7965f"; ctx.fillRect(-2, -148, 4, 148);
  ctx.font = "bold 15px Trebuchet MS, sans-serif";
  const tw = T.pixel ? retro.textWidth(text, 2) + 16 : ctx.measureText(text).width + 22;
  ctx.fillStyle = INK(); ctx.fillRect(snapPx(-tw / 2 - 3), -183, snapPx(tw + 6), 36);
  ctx.fillStyle = T.pixel ? "#1d0744" : "#fffaf0"; ctx.fillRect(snapPx(-tw / 2), -180, snapPx(tw), 30);
  ctx.restore();
  say(text, x, y - 159, 15, T.pixel ? retro.NEON.yellow : "#2b2233");
}

// Flags, signs and the finish arch (Obstacle Dash); cracked ledges, height marks and the
// summit (Lava Tower).
function drawCourse(t) {
  const L = state.level, playing = state.room.state === "playing";
  for (const [x, y, text] of L.signs || []) signboard(x, y, text, t);
  (L.checkpoints || []).forEach(([cx], n) => {
    if (!onScreen(cx - 60, cx + 60)) return;
    const got = playing && state.cp > n;
    ctx.save();
    ctx.fillStyle = INK(); ctx.fillRect(snapPx(cx - 3), 360, 6, 140);
    const wave = T.pixel ? 0 : Math.sin(t / 200) * 4;
    ctx.fillStyle = got ? (T.pixel ? retro.NEON.lime : "#5fcf6b") : (T.pixel ? retro.NEON.pink : "#ff6b5b");
    ctx.beginPath(); ctx.moveTo(cx + 3, 362); ctx.lineTo(cx + 52, 378 + wave); ctx.lineTo(cx + 3, 396); ctx.fill();
    ctx.restore();
    say(got ? "✔" : String(n + 1), cx + 20, 386, 14, T.pixel ? "#ffffff" : "#2b2233");
  });
  if (L.finish != null && onScreen(L.finish - 100, L.width)) {
    const fx = L.finish, top = 290;
    ctx.save();
    for (const px of [fx - 8, L.width - 30]) { ctx.fillStyle = INK(); ctx.fillRect(px - 2, top, 12, 210); ctx.fillStyle = "#ffffff"; ctx.fillRect(px, top, 8, 210); }
    const sq = 12; // checkered banner and finish line
    for (let x = fx - 8, i = 0; x < L.width - 22; x += sq, i++) {
      for (let r = 0; r < 3; r++) { ctx.fillStyle = (i + r) % 2 ? "#ffffff" : INK(); ctx.fillRect(x, top - 36 + r * sq, sq, sq); }
    }
    for (let y = top, r = 0; y < 500; y += sq, r++) { ctx.fillStyle = r % 2 ? "#ffffff" : INK(); ctx.fillRect(fx - 8, y, 8, sq); }
    ctx.restore();
    say("FINISH", (fx + L.width - 30) / 2, top - 46, 26, T.pixel ? retro.NEON.yellow : "#2b2233");
    ctx.save(); ctx.translate((fx + L.width) / 2, 400 + Math.sin(t / 300) * 6); drawCrownShape(); ctx.restore();
  }
  if (L.crumbly) { // cracked ledges: a zig-zag crack so you know they won't hold
    ctx.save();
    ctx.strokeStyle = T.pixel ? "#ffb13d" : "rgba(43,34,51,.7)"; ctx.lineWidth = T.pixel ? 3 : 2;
    for (const i of L.crumbly) {
      if (state.room.gone.has(i)) continue;
      const [x, y, w] = L.platforms[i];
      if (!onScreen(x, x + w, y - 10, y + 30)) continue;
      ctx.beginPath();
      for (let k = 0; k <= 6; k++) ctx.lineTo(x + 10 + (k * (w - 20)) / 6, y + 6 + (k % 2 ? 8 : 0));
      ctx.stroke();
    }
    ctx.restore();
  }
  if (L.summit != null) {
    for (let m = 10; m * 50 < 500 - L.platforms[L.summit][1]; m += 10) { // height marks
      const y = 500 - m * 50;
      if (!onScreen(0, 80, y - 20, y + 20)) continue;
      ctx.save(); ctx.globalAlpha = 0.6; ctx.fillStyle = T.pixel ? retro.NEON.cyan : "#2b2233";
      ctx.fillRect(0, y, 26, 3); ctx.fillRect(W - 26, y, 26, 3); ctx.restore();
      say(`${m} m`, 46, y + 6, 14, T.pixel ? retro.NEON.cyan : "#2b2233");
    }
    const [sx, sy, sw] = L.platforms[L.summit];
    if (onScreen(sx, sx + sw, sy - 200, sy + 40)) {
      ctx.save();
      ctx.fillStyle = INK(); ctx.fillRect(sx + sw / 2 - 3, sy - 130, 6, 130);
      ctx.fillStyle = T.pixel ? retro.NEON.yellow : "#ffc94a";
      ctx.beginPath(); ctx.moveTo(sx + sw / 2 + 3, sy - 128); ctx.lineTo(sx + sw / 2 + 60, sy - 112 + (T.pixel ? 0 : Math.sin(t / 200) * 4)); ctx.lineTo(sx + sw / 2 + 3, sy - 96); ctx.fill();
      ctx.restore();
      say("🏔️ SUMMIT", sx + sw / 2, sy - 140, 18, T.pixel ? "#ffffff" : "#2b2233");
    }
  }
}

// Obstacle Dash: swinging hammers (a spiked wrecking ball in Pixel Riot) and rolling boulders.
function drawHazards(t) {
  const L = state.level;
  if (!L.hammers && !L.boulders) return;
  const clock = roundClock();
  for (const h of L.hammers || []) {
    const [px, py, len] = h;
    if (!onScreen(px - len, px + len)) continue;
    const [hx, hy, , a] = hammerHead(h, clock);
    ctx.save();
    ctx.fillStyle = INK(); ctx.fillRect(px - 26, py - 14, 52, 14); // the beam it hangs from
    ctx.fillStyle = T.pixel ? "#4a4560" : "#8a6a4a"; ctx.fillRect(px - 22, py - 11, 44, 8);
    ctx.strokeStyle = INK(); ctx.lineWidth = 8; // the chain
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(hx, hy); ctx.stroke();
    const links = Math.floor(len / 9);
    for (let k = 0; k < links; k++) {
      const q = k / links, cx = px + (hx - px) * q, cy = py + (hy - py) * q;
      ctx.fillStyle = k % 2 ? (T.pixel ? "#8b86a3" : "#7b6f86") : (T.pixel ? "#4a4560" : "#b9b4c4");
      ctx.fillRect(snapPx(cx - 3), snapPx(cy - 3), 6, 6);
    }
    if (T.pixel) { // spiked ball
      const x = snapPx(hx), y = snapPx(hy);
      ctx.fillStyle = retro.NEON.red;
      for (let k = 0; k < 8; k++) { const sa = k * Math.PI / 4 + a; ctx.fillRect(snapPx(x + Math.cos(sa) * 33) - 3, snapPx(y + Math.sin(sa) * 33) - 3, 6, 6); }
      ctx.fillStyle = K_INK; ctx.fillRect(x - 27, y - 21, 54, 42); ctx.fillRect(x - 21, y - 27, 42, 54);
      ctx.fillStyle = "#5a5470"; ctx.fillRect(x - 24, y - 18, 48, 36); ctx.fillRect(x - 18, y - 24, 36, 48);
      ctx.fillStyle = "#8b86a3"; ctx.fillRect(x - 15, y - 18, 12, 9);
      ctx.fillStyle = retro.NEON.red; ctx.fillRect(x - 6, y - 3, 12, 6);
    } else { // a big striped mallet
      const [main, stripe] = T.rope;
      ctx.translate(hx, hy); ctx.rotate(-a);
      paperBlob(() => { ctx.beginPath(); ctx.rect(-38, -24, 76, 48); }, main, 2.5);
      ctx.fillStyle = stripe;
      for (const sx of [-26, -6, 14]) ctx.fillRect(sx, -24, 9, 48);
      ctx.fillStyle = "rgba(43,34,51,.25)"; ctx.fillRect(-38, 12, 76, 12);
    }
    ctx.restore();
  }
  for (const b of L.boulders || []) {
    const at = boulderAt(b, clock);
    if (!at || !onScreen(at[0] - 40, at[0] + 40)) continue;
    const [x, y, roll] = at, r = b[3];
    ctx.save();
    if (T.pixel) {
      const sx = snapPx(x), sy = snapPx(y);
      ctx.fillStyle = K_INK; ctx.fillRect(sx - r, sy - r + 6, 2 * r, 2 * r - 12); ctx.fillRect(sx - r + 6, sy - r, 2 * r - 12, 2 * r);
      ctx.fillStyle = "#7a5a3a"; ctx.fillRect(sx - r + 3, sy - r + 9, 2 * r - 6, 2 * r - 18); ctx.fillRect(sx - r + 9, sy - r + 3, 2 * r - 18, 2 * r - 6);
      ctx.fillStyle = "#a8805a";
      for (let k = 0; k < 3; k++) { const ka = -roll + k * 2.1; ctx.fillRect(snapPx(sx + Math.cos(ka) * r * 0.5) - 3, snapPx(sy + Math.sin(ka) * r * 0.5) - 3, 6, 6); }
    } else {
      ctx.translate(x, y); ctx.rotate(-roll);
      paperBlob(() => { ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); }, "#a08a72", 2.5);
      ctx.strokeStyle = "rgba(43,34,51,.55)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-r * 0.6, -r * 0.2); ctx.lineTo(0, r * 0.1); ctx.lineTo(r * 0.4, -r * 0.5); ctx.stroke();
      ctx.beginPath(); ctx.arc(r * 0.2, r * 0.45, r * 0.15, 0, 7); ctx.stroke();
    }
    ctx.restore();
    if (Math.random() < 0.12) state.debris.push({ x: x + r * 0.6, y: y + r - 8, vx: 40, vy: -120, r: 0, vr: 2, c: T.pixel ? "#7a5a3a" : "#c7965f" });
  }
}

// Lava Tower: the rising lava, in front of anything it has swallowed.
function drawLava(t) {
  const L = state.level;
  if (!L.lava) return;
  const y = lavaNow(), bottom = camY + H + 20;
  if (y > bottom) return;
  const [hot, glint, deep] = HAZARDS.lava;
  if (T.toon) { toon.drawLiquid(ctx, 0, W, y, bottom, t, HAZARDS.lava); return; }
  ctx.save();
  const g = ctx.createLinearGradient(0, y - 160, 0, y);
  g.addColorStop(0, "rgba(255,90,31,0)"); g.addColorStop(1, "rgba(255,90,31,.45)");
  ctx.fillStyle = g; ctx.fillRect(0, y - 160, W, 160);
  ctx.fillStyle = hot;
  ctx.beginPath(); ctx.moveTo(0, bottom);
  for (let x = 0; x <= W; x += T.pixel ? 6 : 8) ctx.lineTo(x, snapPx(y + Math.sin(x / 30 + t / 300) * 6 + Math.sin(x / 11 - t / 170) * 3));
  ctx.lineTo(W, bottom); ctx.closePath(); ctx.fill();
  const deepG = ctx.createLinearGradient(0, y, 0, y + 200);
  deepG.addColorStop(0, "rgba(0,0,0,0)"); deepG.addColorStop(1, deep);
  ctx.fillStyle = deepG; ctx.fillRect(0, y + 14, W, Math.max(0, bottom - y - 14));
  ctx.fillStyle = glint;
  for (let x = 14; x < W; x += 41) { // bubbles popping
    const k = (t / 800 + rand(x) * 5) % 1;
    ctx.globalAlpha = 1 - k;
    ctx.fillRect(snapPx(x + Math.sin(t / 300 + x) * 5), snapPx(y + 4 - k * 34), T.pixel ? 6 : 5, T.pixel ? 6 : 5);
  }
  ctx.restore();
}

// Top-of-screen course map (Obstacle Dash) or a height meter with the lava (Lava Tower).
function drawProgress(t) {
  const L = state.level;
  if (!scrolling()) return;
  const players = [...state.players.values()];
  ctx.save();
  if (L.finish != null) {
    const x0 = 230, x1 = 730, y = 50, map = (x) => x0 + (x1 - x0) * Math.max(0, Math.min(1, x / L.finish));
    if (state.room.state !== "playing") { ctx.restore(); return; }
    ctx.fillStyle = INK(); ctx.fillRect(x0 - 4, y - 4, x1 - x0 + 8, 10);
    ctx.fillStyle = T.pixel ? "#3a3350" : "#fffaf0"; ctx.fillRect(x0, y - 1, x1 - x0, 4);
    for (const [cx] of L.checkpoints || []) { ctx.fillStyle = T.pixel ? retro.NEON.lime : "#5fcf6b"; ctx.fillRect(snapPx(map(cx)) - 2, y - 9, 4, 14); }
    say("🏁", x1 + 18, y + 8, 18, "#ffffff");
    for (const p of players.sort((a, b) => (a.id === state.me) - (b.id === state.me))) {
      const px = snapPx(map(p.x)), me = p.id === state.me, s = me ? 9 : 6;
      ctx.fillStyle = INK(); ctx.fillRect(px - s - 2, y + 1 - s - 2, 2 * s + 4, 2 * s + 4);
      ctx.fillStyle = p.color; ctx.fillRect(px - s, y + 1 - s, 2 * s, 2 * s);
      if (me) say("YOU", px, y + 30, 12, "#ffffff");
    }
  } else if (L.lava && L.summit != null) {
    const top = L.platforms[L.summit][1], y0 = 470, y1 = 90, x = W - 24;
    const map = (wy) => y0 + (y1 - y0) * Math.max(0, Math.min(1, (500 - wy) / (500 - top)));
    ctx.fillStyle = INK(); ctx.fillRect(x - 6, y1 - 4, 12, y0 - y1 + 8);
    ctx.fillStyle = T.pixel ? "#3a3350" : "#fffaf0"; ctx.fillRect(x - 2, y1, 4, y0 - y1);
    const ly = map(lavaNow());
    ctx.fillStyle = HAZARDS.lava[0]; ctx.fillRect(x - 4, snapPx(ly), 8, Math.max(0, y0 - ly + 2));
    say("🏔️", x - 4, y1 - 10, 16, "#ffffff");
    for (const p of players.sort((a, b) => (a.id === state.me) - (b.id === state.me))) {
      if (p.out && state.room.state === "playing") continue;
      const py = snapPx(map(p.y + PH / 2)), me = p.id === state.me, s = me ? 8 : 5;
      ctx.fillStyle = INK(); ctx.fillRect(x - 16 - s - 2, py - s - 2, 2 * s + 4, 2 * s + 4);
      ctx.fillStyle = p.color; ctx.fillRect(x - 16 - s, py - s, 2 * s, 2 * s);
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------- micro mayhem
const MICRO_TEXT = {
  jump: ["🦘 JUMP!", "Be in the air at the buzzer"], freeze: ["🧊 FREEZE!", "Don't move a pixel"],
  high: ["⬆️ GET HIGH!", "Be up on a top platform"], floor: ["⬇️ FLOOR!", "Stand on the floor"],
  lava: ["🌋 FLOOR IS LAVA!", "Don't be on the floor"], left: ["⬅️ GO LEFT!", "Left third of the stage"],
  right: ["➡️ GO RIGHT!", "Right third of the stage"], stomp: ["🥾 STOMP SOMEONE!", "Land on a head"],
  touch: ["⭐ GRAB IT!", "Touch the star"], hug: ["🤗 HUG SOMEONE!", "Stand right next to someone"],
  apart: ["🙅 SPREAD OUT!", "Nobody near you"], move: ["🏃 KEEP MOVING!", "Don't stop for a moment"],
  dodge: ["💣 DODGE!", "Get out of the circle"],
};

// The instruction, a WarioWare-style burning fuse, and the zone you need to be in.
function drawMicro(t) {
  const r = state.room, m = state.micro;
  if (r.state !== "playing" || r.mode !== "micro") return;
  const v = state.verdict;
  if (v && t - v.born < 1100) { // ✔ / ✘ over everyone
    for (const p of state.players.values()) {
      const ok = v.pass.has(p.id), bad = v.fail.has(p.id);
      if (ok || bad) say(ok ? "✔" : "✘", p.x, p.y - 112, 30, ok ? "#5fcf6b" : "#ff6b5b");
    }
  }
  if (!m) return;
  const go = t >= m.startsAt;
  const left = go ? Math.max(0, m.len - (t - m.startsAt) / 1000) : m.len;
  const zone = (x, y, w, h, col) => {
    ctx.save(); ctx.globalAlpha = 0.18 + 0.08 * Math.sin(t / 90); ctx.fillStyle = col; ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 0.7; ctx.setLineDash([8, 6]); ctx.lineDashOffset = -t / 40; ctx.strokeStyle = col; ctx.lineWidth = 3;
    ctx.strokeRect(x + 2, y + 2, w - 4, h - 4); ctx.restore();
  };
  const ok = T.pixel ? retro.NEON.lime : "#5fcf6b", bad = "#ff6b5b";
  if (m.kind === "left") zone(0, 0, W / 3, H, ok);
  else if (m.kind === "right") zone(W * 2 / 3, 0, W / 3, H, ok);
  else if (m.kind === "high") zone(0, 0, W, 305, ok);
  else if (m.kind === "floor") zone(0, 440, W, 100, ok);
  else if (m.kind === "lava") zone(0, 470, W, 70, bad);
  else if (m.kind === "touch" && m.target) starShape(m.target[0], m.target[1] + Math.sin(t / 200) * 4, 20, t);
  else if (m.kind === "dodge" && m.target) {
    const [x, y] = m.target;
    ctx.save();
    ctx.globalAlpha = 0.2 + 0.15 * Math.sin(t / 70); ctx.fillStyle = bad;
    ctx.beginPath(); ctx.arc(x, y, m.radius, 0, 7); ctx.fill();
    ctx.globalAlpha = 1; ctx.setLineDash([10, 8]); ctx.lineDashOffset = t / 30; ctx.strokeStyle = bad; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, m.radius, 0, 7); ctx.stroke();
    ctx.restore();
    if (go) drawBomb(x, y - 40 - 400 * (left / m.len), t, left < 1); // the bomb drops onto the mark
  }
  // fuse bar
  const bw = 560, bx = (W - bw) / 2, by = 14, k = Math.min(1, left / m.len);
  ctx.save();
  ctx.fillStyle = INK(); ctx.fillRect(bx - 4, by - 4, bw + 8, 20);
  ctx.fillStyle = T.pixel ? "#1d0744" : "#fffaf0"; ctx.fillRect(bx, by, bw, 12);
  ctx.fillStyle = go ? (left < 1 ? "#ff6b5b" : "#ffc94a") : "#8d84b0";
  const fw = T.pixel ? Math.round(bw * k / 3) * 3 : bw * k;
  ctx.fillRect(bx, by, fw, 12);
  if (go) for (let i = 0; i < 6; i++) { // spark at the burning end
    ctx.fillStyle = i % 2 ? "#ffffff" : "#ff9f40";
    ctx.fillRect(bx + fw + Math.sin(t / 20 + i * 2) * 8, by + 6 + Math.cos(t / 25 + i * 3) * 8, 4, 4);
  }
  ctx.restore();
  const info = MICRO_TEXT[m.kind] || ["?", ""];
  say((m.rev ? "🔀 " : "") + info[0], W / 2, by + 46, 26, T.pixel ? "#ffffff" : "#2b2233");
}

// ---------------------------------------------------------------- snowball fight
function drawBalls(t, dt) {
  const r = state.room;
  if (r.state !== "playing" || r.mode !== "snowball") { state.balls.clear(); return; }
  for (const [id, b] of state.balls) {
    b.vy += 700 * dt; b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.y > H + 60 || b.x < -60 || b.x > W + 60) { state.balls.delete(id); continue; }
    const owner = state.players.get(b.by);
    ctx.save();
    if (T.pixel) {
      const x = Math.round(b.x / 3) * 3, y = Math.round(b.y / 3) * 3;
      ctx.fillStyle = K_INK; ctx.fillRect(x - 9, y - 6, 18, 12); ctx.fillRect(x - 6, y - 9, 12, 18);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(x - 6, y - 3, 12, 6); ctx.fillRect(x - 3, y - 6, 6, 12);
      ctx.fillStyle = owner?.color || retro.NEON.cyan; ctx.fillRect(x + 3, y + 3, 3, 3);
    } else {
      ctx.globalAlpha = 0.25; ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(b.x - b.vx * 0.03, b.y - b.vy * 0.03, 8, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
      paperBlob(() => { ctx.beginPath(); ctx.arc(b.x, b.y, 10, 0, 7); }, "#ffffff", 1.5);
      ctx.fillStyle = owner?.color || "#bfe3ff";
      ctx.beginPath(); ctx.arc(b.x + 3, b.y + 3, 3, 0, 7); ctx.fill();
    }
    ctx.restore();
  }
  state.splats = state.splats.filter((s) => t - s.born < 450);
  for (const s of state.splats) {
    const k = (t - s.born) / 450;
    ctx.save();
    ctx.globalAlpha = 1 - k; ctx.fillStyle = "#ffffff";
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + s.x;
      ctx.fillRect(s.x + Math.cos(a) * (8 + k * (s.hit ? 40 : 24)) - 3, s.y + Math.sin(a) * (8 + k * (s.hit ? 40 : 24)) - 3, 6, 6);
    }
    ctx.restore();
  }
}
const K_INK = "#0b0614";

// ---------------------------------------------------------------- paint party
function drawPaint(t) {
  const r = state.room;
  if (r.state !== "playing" || r.mode !== "paint") return;
  for (const [i, cells] of state.paint) {
    const pl = state.level.platforms[i];
    if (!pl) continue;
    const [x, y, w] = pl, cw = w / cells.length;
    cells.forEach((owner, c) => {
      const p = owner && state.players.get(owner);
      const cx = x + c * cw;
      ctx.fillStyle = p ? p.color : "rgba(255,255,255,.18)";
      if (T.pixel) { ctx.fillRect(Math.round(cx / 3) * 3, y - 3, Math.round(cw / 3) * 3 - 3, 12); return; }
      ctx.fillRect(cx + 1, y - 3, cw - 2, 12);
      if (p) { // a drip or two
        ctx.beginPath(); ctx.ellipse(cx + cw * (0.3 + rand(i * 7 + c) * 0.4), y + 7, 3, 4 + rand(c + i) * 5, 0, 0, 7); ctx.fill();
      }
    });
  }
}

// ---------------------------------------------------------------- block party
function drawBlocks(t) {
  if (state.room.state !== "playing" || state.room.mode !== "blocks") return;
  for (const b of state.blocks.values()) {
    const pop = Math.min(1, (t - b.born) / 250);
    const hit = b.pending && t - b.pending < 220 ? Math.sin(((t - b.pending) / 220) * Math.PI) * 10 : 0;
    const y = b.y - hit;
    if (T.pixel) { retro.drawQBlock(ctx, b.x, y, t, b.lucky, pop); continue; }
    if (T.toon) { toon.drawQBlock(ctx, b.x, y, t, b.lucky, pop); continue; }
    const s = 34 * pop;
    ctx.save();
    ctx.translate(b.x, y);
    if (b.lucky) {
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.2 * Math.sin(t / 150);
      ctx.fillStyle = "#fff3b0";
      ctx.beginPath(); ctx.arc(0, 0, 32, 0, 7); ctx.fill();
      ctx.restore();
      ctx.fillStyle = "#ff9f40"; ctx.font = "14px sans-serif"; ctx.textAlign = "center";
      for (let i = 0; i < 3; i++) { const a = t / 500 + i * 2.1; ctx.fillText("✦", Math.cos(a) * 30, Math.sin(a) * 30 + 5); }
    }
    const fill = b.lucky ? "#ffdf3a" : T.block.fill;
    paperBlob(() => { ctx.beginPath(); ctx.rect(-s / 2, -s / 2, s, s); }, fill, 2.5);
    if (pop < 1) { ctx.restore(); continue; }
    ctx.strokeStyle = b.lucky ? "#e07a00" : T.block.edge; ctx.lineWidth = 2;
    ctx.strokeRect(-s / 2 + 4, -s / 2 + 4, s - 8, s - 8);
    ctx.fillStyle = b.lucky ? "#e07a00" : T.block.edge;
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { ctx.beginPath(); ctx.arc(dx * 11, dy * 11, 1.8, 0, 7); ctx.fill(); }
    if (T.block.gift && !b.lucky) { // a wrapped present: ribbon, bow, and a tag with the "?"
      ctx.fillStyle = "#ffffff"; ctx.fillRect(-3, -s / 2, 6, s); ctx.fillRect(-s / 2, -3, s, 6);
      ctx.beginPath(); ctx.ellipse(-6, -s / 2 - 3, 6, 4, -0.4, 0, 7); ctx.ellipse(6, -s / 2 - 3, 6, 4, 0.4, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(0, 0, 9, 0, 7); ctx.fill();
    }
    const wob = Math.sin(t / 250 + b.x) * 2;
    ctx.font = `bold ${T.block.gift && !b.lucky ? 15 : 22}px Trebuchet MS, sans-serif`; ctx.textAlign = "center";
    ctx.fillStyle = T.block.gift && !b.lucky ? "#2b2233" : T.block.mark;
    ctx.fillText(b.lucky ? "!" : "?", 0, (T.block.gift && !b.lucky ? 5 : 8) + wob * 0.5);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- star chase
function starShape(x, y, r, t) {
  if (T.pixel) { retro.drawStar(ctx, x, y, t, Math.max(2, Math.round(r / 6))); return; }
  if (T.toon) { toon.drawStar(ctx, x, y, t, r * 1.1); return; }
  ctx.save();
  ctx.translate(x, y); ctx.rotate(Math.sin(t / 300) * 0.15);
  paperBlob(() => {
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.45 : r;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
  }, "#ffc94a", 2.5);
  ctx.fillStyle = "#2b2233";
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * r * 0.17, -r * 0.05, r * 0.07, r * 0.13, 0, 0, 7); ctx.fill(); }
  ctx.restore();
}

function drawLooseStar(t) {
  const r = state.room;
  if (r.state !== "playing" || r.mode !== "star" || !r.star || r.starHolder) return;
  const [x, y] = r.star, bob = Math.sin(t / 250) * 5;
  ctx.save();
  ctx.globalAlpha = 0.25 + 0.15 * Math.sin(t / 120);
  ctx.fillStyle = "#fff3b0";
  if (T.pixel) ctx.fillRect(x - 27, y - 27 + bob, 54, 54);
  else { ctx.beginPath(); ctx.arc(x, y + bob, 32, 0, 7); ctx.fill(); }
  ctx.restore();
  starShape(x, y + bob, 22, t);
}

// The holder carries the star over their head and leaves a trail of sparkles.
function drawStarHolder(t) {
  const r = state.room;
  if (r.state !== "playing" || r.mode !== "star" || !r.starHolder) return;
  const p = state.players.get(r.starHolder);
  if (!p) return;
  if (Math.random() < 0.35) {
    state.confetti.push({ x: p.x + (Math.random() - 0.5) * 30, y: p.y - 20, vx: (Math.random() - 0.5) * 40, vy: -60,
                          r: 0, vr: 3, c: r.starRush ? T.confetti[Math.floor(Math.random() * T.confetti.length)] : "#ffc94a", life: 0.5 });
  }
  starShape(p.x, p.y - 128 + Math.sin(t / 150) * 3, r.starRush ? 20 : 17, t);
}

function burst(x, y, color, spread = 0) {
  const cols = T.confetti;
  const n = spread ? 1 : 14;
  for (let i = 0; i < n; i++) {
    state.confetti.push({
      x: spread ? state.cam.x + Math.random() * W : x, y: spread ? state.cam.y - 10 - Math.random() * 200 : y,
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
    if (T.pixel) { // square pixels that twinkle
      if (Math.sin(c.r * 3) > 0.7) continue;
      ctx.fillStyle = c.c; ctx.fillRect(Math.round(c.x / 3) * 3, Math.round(c.y / 3) * 3, 6, 6);
      continue;
    }
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.r);
    ctx.fillStyle = c.c;
    const shape = T.toon ? Math.abs(Math.round(c.vr * 7)) % 3 : 0;
    if (shape === 1) { ctx.beginPath(); ctx.arc(0, 0, 4, 0, 7); ctx.fill(); } // toon: dots and curly ribbons too
    else if (shape === 2) { ctx.strokeStyle = c.c; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(-3, 0, 4, 0, Math.PI); ctx.arc(5, 0, 4, Math.PI, 0, true); ctx.stroke(); }
    else ctx.fillRect(-4, -2.5, 8, 5);
    ctx.restore();
  }
}

function hudText(left) {
  if (arcade.viewOf(state.room.mode)) return arcade.hud(left);
  const r = state.room, me = state.players.get(state.me);
  const clock = `⏱ ${Math.ceil(left)}s`;
  const alive = [...state.players.values()].filter((p) => !p.out).length;
  switch (r.mode) {
    case "potato":
      if (me?.out) return `💥 You're out — ${alive} left`;
      if (r.bomb === state.me) return r.sizzling ? "🔥 IT'S SIZZLING — PASS IT!" : "💣 You have the bomb! Pass it on!";
      return `💣 Avoid ${nameOf(r.bomb)}${r.sizzling ? " — it's sizzling!" : ""} — ${alive} left`;
    case "crown":
      if (r.king === state.me) return `${clock} — 👑 You're King! Double points`;
      return `${clock} — 👑 ${r.king ? `${nameOf(r.king)} is King — knock them off!` : "stand on the crown platform!"}`;
    case "rain":
      if (me?.out) return `${T.dropIcon} You're out — ${alive} left`;
      return `${clock} — ${T.dropIcon} hide under a shelter (4 hits each), waves smash through!`;
    case "color": {
      if (me?.out) return `🎨 You fell — ${alive} left`;
      if (r.callColor == null) return `${clock} — 🎨 ${alive} left — get ready to memorise…`;
      if (performance.now() < r.revealEndsAt) return `${clock} — 👀 memorise the colours!`;
      return `${clock} — 🎨 get on ${panelColor(r.callColor).name}!`;
    }
    case "blocks":
      return `${clock} — ❓ jump into the ? blocks from below!`;
    case "rope":
      if (me?.out) return `🪢 You're out — ${alive} left`;
      return `${clock} — 🪢 jump the ${T.ropeWord}! ${alive} left`;
    case "bumper":
      if (me?.out) return `💀 You're out — ${alive} left`;
      return `${clock} — 🥊 ${r.sudden ? "SUDDEN DEATH: don't fall!" : "bump them into the pit!"}`;
    case "crumble":
      if (me?.out) return `🧱 You fell — ${alive} left`;
      return `${clock} — 🧱 tiles fall once touched: keep hopping! ${alive} left`;
    case "micro":
      if (me?.out) return `⚡ You're out — ${alive} left`;
      return `${clock} — ⚡ ${state.micro ? (MICRO_TEXT[state.micro.kind] || ["?"])[0] : "get ready…"} ${alive} left`;
    case "snowball":
      return `${clock} — ❄️ F / J to throw · platforms are cover`;
    case "race": {
      if (me?.done != null) return `${clock} — 🏁 You finished ${ordinal(me.done + 1)}! Cheer the others on`;
      const n = state.level.checkpoints?.length || 3;
      return `${clock} — 🏁 run to the finish! 🚩 ${state.cp}/${n} · ${alive} racing`;
    }
    case "tower": {
      if (me?.out) return `🔥 You're toast — ${alive} left`;
      if (me?.done != null) return `${clock} — 🏔️ You made it to the top!`;
      const gap = Math.max(0, Math.round((lavaNow() - (state.local.y + PH / 2)) / 50));
      return `${clock} — 🌋 climb! The lava is ${gap} m below you`;
    }
    case "paint": {
      const mine = me?.score || 0;
      return `${clock} — 🖌️ paint the tiles! You own ${mine}`;
    }
    case "star": {
      const x2 = r.starRush ? " (×2!)" : "";
      if (r.starHolder === state.me) return `${clock} — ⭐ You have the star${x2}! Run!`;
      if (r.starHolder) return `${clock} — ⭐ ${nameOf(r.starHolder)} has the star${x2} — stomp them!`;
      return `${clock} — ⭐ grab the star!`;
    }
    default:
      return `${clock} — ${r.frenzy ? "🔘 FRENZY! grab everything!" : "grab the buttons!"}`;
  }
}

function drawHud(t) {
  if (state.room.state !== "playing") return;
  const left = Math.max(0, (state.room.endsAt - t) / 1000);
  const tourTag = tourRunning() ? (state.tour.final ? "🏆 Final · " : `🏆 ${state.tour.i + 1}/${state.tourGames} · `) : "";
  if (t > noticeTimer) setStatus(tourTag + (left > 0 ? hudText(left) : "Time!"));
  if (state.flash > 0) {
    ctx.fillStyle = `rgba(255,107,91,${state.flash * 0.35})`;
    ctx.fillRect(0, 0, W, H);
    state.flash = Math.max(0, state.flash - 0.04);
  }
  // last ten seconds: one beep per second
  const sec = Math.ceil(left);
  if (left < 10 && left > 0 && sec !== state.lastBeep) { state.lastBeep = sec; sfx("beep"); }
  // Hot Potato: the bomb ticks, faster once it sizzles and louder if you hold it
  if (state.room.mode === "potato" && state.room.bomb && t > state.nextTick) {
    state.nextTick = t + (state.room.sizzling ? 140 : 480);
    sfx("tick", state.room.sizzling, state.room.bomb === state.me);
  }
  if (left < 10 && left > 0) {
    ctx.save();
    ctx.font = "bold 90px Trebuchet MS, sans-serif"; ctx.textAlign = "center";
    ctx.globalAlpha = 0.35 + 0.25 * Math.sin(t / 120);
    if (T.pixel) retro.glitchText(ctx, String(Math.ceil(left)), W / 2, H / 2 + 50, 13, retro.NEON.red, 4);
    else if (T.toon) { // a big number that thumps once a second
      const n = Math.ceil(left), thump = 1 + Math.max(0, (left % 1) - 0.75) * 1.6;
      const st = toon.stamp(String(n), 96, "#ff4d5e");
      toon.crisp(ctx, (g) => { g.translate(W / 2, H / 2 + 20); g.scale(thump, thump); toon.drawStamp(g, st, 0, 30); });
    }
    else { ctx.fillStyle = "#ff6b5b"; ctx.fillText(Math.ceil(left), W / 2, H / 2 + 30); }
    ctx.restore();
  }
}

let lastT = performance.now();
function loop(t) {
  const dt = Math.min(0.033, (t - lastT) / 1000);
  lastT = t;
  const flat = !!arcade.viewOf(state.room.mode); // a game seen from above, or the quiz show
  if (flat) arcade.step(dt);
  else if (state.local) step(dt);
  for (const [id, p] of state.players) {
    if (id === state.me) continue;
    // extrapolate a touch then ease toward the latest network position
    const k = 1 - Math.pow(0.0001, dt);
    if (Math.abs((p.tx ?? p.x) - p.x) > W / 2) p.x = p.tx; // wrapped round the screen edge
    p.x += ((p.tx ?? p.x) - p.x) * k;
    p.y += ((p.ty ?? p.y) - p.y) * k;
  }
  if (state.room.state !== "playing" && t > noticeTimer) {
    const count = tourCountdown();
    if (count) {
      setStatus(count);
      const el = document.querySelector("#overlay .tour-count");
      if (el && el.textContent !== count) el.textContent = count;
    } else setStatus(state.room.state === "results" ? "Round over!" : `Lobby — next up: ${state.spinning ? "🎲 …" : modeInfo().name}`);
  }
  if (T.toon) ctx = toon.beginFrame(W, H);
  ctx.save();
  if (state.shake > 0.3) {
    ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
    state.shake *= Math.pow(0.002, dt);
  } else state.shake = 0;
  if (flat) {
    state.cam.x = state.cam.y = 0;
    arcade.draw(ctx, t, dt);
    drawBooms(t);
    drawConfetti(dt);
    drawPops(t);
    ctx.restore();
    drawHud(t);
    finishFrame(t);
    return;
  }
  updateCamera(dt);
  drawBackground(t);
  if (state.cam.y < 0 && !T.toon) { // the sky darkens as you climb out of the volcano
    ctx.fillStyle = `rgba(6,2,26,${Math.min(0.55, -state.cam.y / 4000)})`;
    ctx.fillRect(0, 0, W, H);
  }
  drawArenaBack(t);
  drawDeco(t);
  // the world scrolls under the camera in Obstacle Dash and Lava Tower
  ctx.save();
  camX = snapPx(state.cam.x); camY = snapPx(state.cam.y);
  ctx.translate(-camX, -camY);
  drawPits(t);
  drawWave(t);
  drawHill(t);
  drawPlatforms(t);
  drawCourse(t);
  drawArenaFront(t);
  drawDebris(dt);
  drawPanels(t);
  drawPaint(t);
  drawBlocks(t);
  drawCoins(t);
  drawLooseStar(t);
  if (T.toon) toon.drawPuffs(ctx, dt);
  const sorted = [...state.players.values()].sort((a, b) => (a.id === state.me) - (b.id === state.me));
  for (const p of sorted) drawPlayer(p, t, p.id === state.me);
  drawStarHolder(t);
  drawBalls(t, dt);
  drawDrops(dt);
  drawRope(t, dt);
  drawHazards(t);
  drawLava(t);
  drawBooms(t);
  drawConfetti(dt);
  drawPops(t);
  ctx.restore();
  camX = camY = 0;
  drawWeather(t, dt);
  ctx.restore();
  drawHud(t);
  drawProgress(t);
  drawCallTimer(t);
  drawMicro(t);
  finishFrame(t);
}

// Banners on top of either kind of game, then the theme's post-processing.
function finishFrame(t) {
  drawBanner(t);
  if (T.pixel) retro.postFX(ctx, t, W, H);
  if (ctx !== mainCtx) { toon.endFrame(mainCtx, W, H); ctx = mainCtx; }
  requestAnimationFrame(loop);
}

// The games that aren't platformers (arcade.js) borrow these.
arcade.init({
  state, send, sfx, announce, popText, burst, shake, say, nameOf, setScores, renderStrip,
  head: drawHead, drawBomb: (x, y, t, hot) => drawBomb(x, y, t, hot),
  glitch: (ms) => retro.glitch(ms), crisp: (g, fn) => toon.crisp(g, fn), themeKey: () => themeKey,
});
// Taps and clicks on the canvas (the quiz cards).
canvas.addEventListener("pointerdown", (e) => {
  const r = canvas.getBoundingClientRect();
  if (arcade.click(((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H)) e.preventDefault();
});

// Dress the lobby page in the theme you last picked (or the default).
setTheme(THEMES[localStorage.getItem("pp-art")] ? localStorage.getItem("pp-art") : DEFAULT_THEME);
if ($("logo-pix")) retro.drawLogo($("logo-pix"));
