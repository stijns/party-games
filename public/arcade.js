// The games that aren't side-view platformers: 💥 Boom Maze and 🏍️ Light Trails (seen
// from above) and 🧠 Brain Blitz (a quiz show). The rules run on the server (maze.py,
// trails.py, quiz.py); this module draws them in every art theme, handles their controls
// and shows the lobby preview. main.js calls init() once and then, whenever the picked
// game has a `view` ("top" or "show"): onRoom, onEvent, key, click, step, draw and hud.

let api = null; // helpers from main.js (state, send, sfx, say, head, ...)
export function init(helpers) { api = helpers; }

const W = 960, H = 540;
const G = {          // the game being played (rebuilt from every room snapshot)
  kind: null, boom: null, trails: null, quiz: null,
};
const local = { x: 0, y: 0, f: 1, moving: false, lastSend: 0, order: [] };
let prevKeys = {};

export const viewOf = (mode) => api?.state.modes?.[mode]?.view || null;
const me = () => api.state.players.get(api.state.me);
const playing = () => api.state.room?.state === "playing";
const theme = () => api.themeKey();

// ---------------------------------------------------------------- palettes
const PAL = {
  toon: { bg: "#3a2a78", floor: ["#93e26c", "#7fd45a"], floorLine: "#68bd48", wallTop: "#d3dbf6", wallSide: "#8791c4",
          crate: "#f4ad5c", crateDark: "#b8682e", crateLine: "#ffd9a0", ink: "#22123a", lw: 4,
          fire: ["#fffbd0", "#ffd23a", "#ff7a2e"], grid: "#22145a", gridLine: "#3c2a8e", glow: "#8fe0ff",
          stage: ["#2b1060", "#a2348e"], curtain: "#e2365a", card: "#ffffff", text: "#22123a", light: "#fff3a0" },
  retro: { bg: "#07021a", floor: ["#140a30", "#1b0e3e"], floorLine: "#3df2ff", wallTop: "#5b3cb0", wallSide: "#24125a",
           crate: "#ff2fd0", crateDark: "#7a0c6e", crateLine: "#ffd23f", ink: "#0b0614", lw: 3,
           fire: ["#ffffff", "#ffd23f", "#ff2d55"], grid: "#05011a", gridLine: "#ff2fd0", glow: "#3df2ff",
           stage: ["#05011a", "#2a0a5a"], curtain: "#ff2fd0", card: "#1d0744", text: "#ffffff", light: "#b6ff3d" },
  paper: { bg: "#c9a676", floor: ["#e6cc9e", "#dcbf8e"], floorLine: "#c9a676", wallTop: "#b98a58", wallSide: "#80562f",
           crate: "#f7e8c9", crateDark: "#c7a676", crateLine: "#ff6b5b", ink: "#2b2233", lw: 2.5,
           fire: ["#fffaf0", "#ffc94a", "#ff6b5b"], grid: "#f2e6cc", gridLine: "#d4bf98", glow: "#ffffff",
           stage: ["#e8d3ad", "#c99f6a"], curtain: "#ff6b5b", card: "#fffaf0", text: "#2b2233", light: "#ffc94a" },
  winter: { bg: "#1b2c5c", floor: ["#f2f8ff", "#e1eefc"], floorLine: "#c8dcf2", wallTop: "#cdeaff", wallSide: "#6fa7da",
            crate: "#b8773f", crateDark: "#7a4620", crateLine: "#ffffff", ink: "#2b2233", lw: 2.5,
            fire: ["#ffffff", "#ffd27a", "#ff7a5a"], grid: "#14234a", gridLine: "#2f4f8f", glow: "#cfe9ff",
            stage: ["#0f1d45", "#3b5aa0"], curtain: "#c0392b", card: "#fffaf0", text: "#2b2233", light: "#ffe9a8" },
};
const pal = () => PAL[theme()] || PAL.toon;

function rrect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
// fill, then the theme's outline
function inked(g, fill, lw) {
  const P = pal();
  g.fillStyle = fill; g.fill();
  g.lineJoin = "round"; g.lineWidth = lw ?? P.lw; g.strokeStyle = P.ink; g.stroke();
}
// emoji stay sharp in the half-resolution cartoon frame
function emoji(g, e, x, y, px, alpha = 1) {
  const draw = (m) => {
    m.save(); m.globalAlpha *= alpha;
    m.font = `${px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    m.textAlign = "center"; m.textBaseline = "middle"; m.fillText(e, x, y);
    m.restore();
  };
  if (theme() === "toon") api.crisp(g, draw); else draw(g);
}
const say = (...a) => api.say(...a);
const lerp = (a, b, k) => a + (b - a) * k;

// ---------------------------------------------------------------- room / events
export function onRoom(room, started) {
  const view = viewOf(room.mode);
  G.kind = view ? room.mode : null;
  const gs = room.game;
  if (room.mode === "boom") {
    G.boom = gs && gs.kind === "boom" ? boomFrom(gs) : null;
    if (started || (playing() && !G.boom?.placed)) placeMe(room);
  } else G.boom = null;
  if (room.mode === "trails") G.trails = gs && gs.kind === "trails" ? trailsFrom(gs) : null;
  else G.trails = null;
  if (room.mode === "quiz") {
    G.quiz = gs && gs.kind === "quiz" ? quizFrom(gs, G.quiz) : null;
  } else G.quiz = null;
  prevKeys = { ...api.state.keys };
}

function placeMe(room) {
  const p = room.players.find((q) => q.id === api.state.me);
  if (!p) return;
  local.x = p.x; local.y = p.y;
  if (G.boom) G.boom.placed = true;
  const m = me();
  if (m) Object.assign(m, { x: p.x, y: p.y, tx: p.x, ty: p.y });
}

export function onEvent(m) {
  if (m.scores) api.setScores(m.scores);
  if (G.kind === "boom" && G.boom) boomEvent(m);
  else if (G.kind === "trails" && G.trails) trailsEvent(m);
  else if (G.kind === "quiz") quizEvent(m);
}

// Keys that mean something else here (1-4 answer the quiz). Returns true if handled.
export function key(e) {
  if (!G.kind || !playing()) return false;
  if (G.kind === "quiz") {
    const n = "1234".indexOf(e.key);
    if (n >= 0) { if (!e.repeat) answer(n); return true; }
    if (G.quiz?.qk === "draw" && (e.code === "Space" || e.code === "Enter")) { if (!e.repeat) answer(0); return true; }
  }
  return false;
}

// A click/tap on the canvas, in game pixels.
export function click(x, y) {
  if (G.kind !== "quiz" || !playing()) return false;
  const i = cardAt(x, y);
  if (i >= 0) { answer(i); return true; }
  return false;
}

// Every frame, before drawing: controls and your own movement.
export function step(dt) {
  if (!G.kind) return;
  const k = api.state.keys;
  const pressed = (name) => k[name] && !prevKeys[name];
  const dirs = [["up", 0], ["right", 1], ["down", 2], ["left", 3]];
  for (const [name, d] of dirs) {
    if (pressed(name)) { local.order = [d, ...local.order.filter((x) => x !== d)]; onTurn(d); }
  }
  local.order = local.order.filter((d) => k[dirs[d][0]]);
  if (pressed("act") || pressed("throw")) onAct();
  prevKeys = { ...k };
  if (G.kind === "boom") stepBoom(dt);
}

function onTurn(d) {
  if (G.kind === "trails" && playing() && G.trails) {
    const r = G.trails.riders[api.state.me];
    if (r && r.alive) api.send({ t: "g", k: "turn", d });
  }
}
function onAct() {
  if (!playing()) return;
  if (G.kind === "boom" && G.boom && !me()?.out) api.send({ t: "g", k: "bomb" });
  else if (G.kind === "trails" && G.trails) {
    const r = G.trails.riders[api.state.me];
    if (r && r.alive && performance.now() >= (G.trails.boostReady || 0)) api.send({ t: "g", k: "boost" });
  } else if (G.kind === "quiz" && G.quiz?.qk === "draw") answer(0);
}

export function hud(left) {
  const clock = `⏱ ${Math.ceil(left)}s`;
  const alive = [...api.state.players.values()].filter((p) => !p.out).length;
  if (G.kind === "boom") {
    const m = me();
    if (m?.out) return `💥 You're out — ${alive} left`;
    const st = G.boom?.stats[api.state.me] || { fire: 2, bomb: 1, speed: 0 };
    const hurry = G.boom?.hurry ? " · ⚠️ HURRY UP!" : "";
    return `${clock} — ${"❤️".repeat(Math.max(0, m?.lives ?? 2))} · 💣×${st.bomb} 🔥×${st.fire} 👟×${st.speed} · Space drops a bomb${hurry}`;
  }
  if (G.kind === "trails") {
    const T = G.trails;
    if (!T) return clock;
    const riding = Object.values(T.riders).filter((r) => r.alive).length;
    const mine = T.riders[api.state.me];
    if (!mine) return `${clock} — 🏍️ you ride in the next heat`;
    if (T.phase === "ready") return `${clock} — 🏍️ Heat ${T.heat}: get ready… (arrows steer)`;
    if (!mine.alive) return `${clock} — 💥 crashed! ${riding} still riding`;
    const boost = performance.now() >= (T.boostReady || 0) ? "⚡ Space to boost" : "⚡ recharging…";
    return `${clock} — 🏍️ Heat ${T.heat} · ${riding} riding · ${boost}`;
  }
  if (G.kind === "quiz") {
    const Q = G.quiz;
    if (!Q || Q.n < 0) return `${clock} — 🧠 get ready…`;
    return `🧠 Question ${Q.n + 1} of ${Q.of} — answer with 1–4 or tap a card`;
  }
  return clock;
}

// ---------------------------------------------------------------- drawing
export function draw(g, t, dt) {
  if (G.kind === "boom") drawBoom(g, t, dt);
  else if (G.kind === "trails") drawTrails(g, t, dt);
  else if (G.kind === "quiz") drawQuiz(g, t, dt);
}

// A player seen from above (Boom Maze): feet, a round body and their face on top.
function walker(g, p, x, y, t, isMe, { moving, ghost, blink }) {
  const P = pal();
  g.save();
  if (ghost) g.globalAlpha = 0.35;
  else if (blink) g.globalAlpha = 0.4;
  g.fillStyle = "rgba(20,8,40,.25)";
  g.beginPath(); g.ellipse(x, y + 20, 17, 6, 0, 0, 7); g.fill();
  const ph = moving ? Math.sin(t / 70) : 0;
  for (const s of [-1, 1]) {
    g.beginPath(); g.ellipse(x + s * 8, y + 17 + ph * s * 3, 6, 4.5, 0, 0, 7);
    inked(g, theme() === "retro" ? "#ffffff" : "#3b2d4f", Math.min(P.lw, 3));
  }
  g.beginPath(); g.ellipse(x, y + 7 - Math.abs(ph) * 2, 15, 12, 0, 0, 7);
  inked(g, p.color);
  api.head(g, p, x, y - 13 - Math.abs(ph) * 2, 17, t, isMe);
  g.restore();
  if (ghost) emoji(g, "👻", x + 16, y - 30, 16);
}

// -------- Boom Maze
const BOOM = () => api.state.level?.board || { cols: 17, rows: 9, cell: 56, x0: 4, y0: 18, spawns: [], speed: 3.6, speedUp: 0.6 };
const key2 = (c, r) => c * 100 + r;

function boomFrom(s) {
  return {
    crates: new Set(s.crates.map(([c, r]) => key2(c, r))),
    items: new Map(s.items.map(([c, r, k]) => [key2(c, r), k])),
    bombs: new Map(s.bombs.map((b) => [b.id, { ...b, at: performance.now() + b.left * 1000, fuse: 2.4 }])),
    fire: new Map(s.fire.map(([c, r]) => [key2(c, r), { at: performance.now(), by: null }])),
    closed: new Set((s.closed || []).map(([c, r]) => key2(c, r))),
    slam: new Map(), hurry: !!s.hurry,
    stats: s.stats || {}, placed: false,
  };
}
const pillar = (c, r) => { const B = BOOM(); return c <= 0 || r <= 0 || c >= B.cols - 1 || r >= B.rows - 1 || (c % 2 === 0 && r % 2 === 0); };
function boomSolid(c, r) { return pillar(c, r) || !!G.boom?.closed.has(key2(c, r)); }
function boomCell(x, y) { const B = BOOM(); return [Math.floor((x - B.x0) / B.cell), Math.floor((y - B.y0) / B.cell)]; }
function boomCentre(c, r) { const B = BOOM(); return [B.x0 + (c + 0.5) * B.cell, B.y0 + (r + 0.5) * B.cell]; }

function boomEvent(m) {
  const S = G.boom, now = performance.now();
  switch (m.k) {
    case "bomb":
      S.bombs.set(m.id, { ...m, at: now + m.fuse * 1000 });
      if (m.by === api.state.me) api.sfx("bump");
      break;
    case "blast": {
      for (const [c, r] of m.at) {
        S.bombs.forEach((b, id) => { if (b.c === c && b.r === r) S.bombs.delete(id); });
        const [x, y] = boomCentre(c, r);
        api.state.booms.push({ x, y: y + 20, born: now });
      }
      for (const [c, r, by] of m.cells) S.fire.set(key2(c, r), { at: now, by });
      for (const [c, r] of m.broke) {
        S.crates.delete(key2(c, r));
        const [x, y] = boomCentre(c, r);
        api.burst(x, y, pal().crate);
      }
      for (const [c, r, k] of m.items) S.items.set(key2(c, r), k);
      api.shake(m.at.length > 1 ? 14 : 8); api.glitch(120); api.sfx("boom");
      break;
    }
    case "got": {
      S.items.delete(key2(m.c, m.r));
      S.stats[m.id] = m.stats;
      const [x, y] = boomCentre(m.c, m.r);
      const label = { fire: "🔥 BIGGER BLAST", bomb: "💣 +1 BOMB", speed: "👟 SPEED UP" }[m.item];
      api.popText(x, y - 30, label, "#ff9f40");
      if (m.id === api.state.me) api.sfx("gold"); else api.sfx("coin", false);
      break;
    }
    case "hurt": {
      const p = api.state.players.get(m.id);
      if (p) {
        Object.assign(p, { lives: m.lives, out: m.out, hitAt: performance.now() });
        const by = m.by ? (m.by === m.id ? "OOPS!" : m.by === api.state.me ? "GOTCHA! +3" : "OUCH!") : "SQUASHED!";
        api.popText(p.x, p.y - 50, m.out ? "OUT!" : by, "#ff6b5b");
        api.burst(p.x, p.y, p.color);
        if (m.out && m.id !== api.state.me) api.announce(`💥 ${p.name} is out!`, m.by && m.by !== m.id ? `by ${api.nameOf(m.by)}` : "", "#ff9f40", 1.3);
      }
      if (m.id === api.state.me) {
        api.state.flash = 1; api.shake(16); api.glitch(250);
        api.announce(m.out ? "💥 You're out!" : "💔 Ouch! One heart left", m.out ? "Watch the others as a ghost" : "", "#ff6b5b", 1.4);
      }
      api.sfx("hit");
      api.renderStrip();
      break;
    }
    case "hurry":
      S.hurry = true;
      api.announce("⚠️ HURRY UP!", "The maze is closing in", "#ff6b5b", 2);
      api.sfx("wave");
      break;
    case "close":
      S.closed.add(key2(m.c, m.r));
      S.slam.set(key2(m.c, m.r), performance.now());
      S.crates.delete(key2(m.c, m.r)); S.items.delete(key2(m.c, m.r));
      S.bombs.forEach((b, id) => { if (b.c === m.c && b.r === m.r) S.bombs.delete(id); });
      api.shake(3); api.sfx("bump");
      break;
    case "last": {
      const p = api.state.players.get(m.id);
      if (p) api.announce(m.id === api.state.me ? "🏆 Last one standing!" : `🏆 ${p.name} is the last one standing!`, `+${m.bonus}`, "#ffc94a", 2);
      break;
    }
  }
}

function boomBlocked(c, r, here) {
  if (boomSolid(c, r)) return true;
  const S = G.boom;
  if (!S) return false;
  if (S.crates.has(key2(c, r))) return true;
  for (const b of S.bombs.values()) if (b.c === c && b.r === r && !(here && here[0] === c && here[1] === r)) return true;
  return false;
}

// Walk the grid: lanes are cell-wide, you slide round corners onto the lane you're nearest.
function tryMove(d, dist) {
  const [dc, dr] = [[0, -1], [1, 0], [0, 1], [-1, 0]][d];
  const here = boomCell(local.x, local.y), [cx, cy] = boomCentre(...here);
  const along = dc ? "x" : "y", across = dc ? "y" : "x";
  const off = (dc ? local.y - cy : local.x - cx);
  const ahead = boomBlocked(here[0] + dc, here[1] + dr, here);
  if (Math.abs(off) > 0.5) { // line up with the lane first (corner assist)
    if (ahead) return false;
    const s = Math.min(dist, Math.abs(off));
    local[across] -= Math.sign(off) * s;
    return true;
  }
  local[across] = dc ? cy : cx;
  const c0 = dc ? cx : cy, sign = dc || dr;
  let next = local[along] + sign * dist;
  if (ahead && (next - c0) * sign > 0) next = c0;
  if (Math.abs(next - local[along]) < 0.01) return false;
  local[along] = next;
  if (dc) local.f = dc;
  return true;
}

function stepBoom(dt) {
  const m = me();
  if (!m || !playing() || !G.boom || m.out) { local.moving = false; return; }
  const B = BOOM(), st = G.boom.stats[api.state.me] || { speed: 0 };
  const dist = (B.speed + B.speedUp * (st.speed || 0)) * B.cell * dt;
  local.moving = false;
  for (const d of local.order) { if (tryMove(d, dist)) { local.moving = true; break; } }
  Object.assign(m, { x: local.x, y: local.y, tx: local.x, ty: local.y, f: local.f, s: local.moving ? "run" : "idle" });
  const now = performance.now();
  if (now - local.lastSend > 50) {
    local.lastSend = now;
    api.send({ t: "pos", x: Math.round(local.x), y: Math.round(local.y), f: local.f, s: m.s });
  }
}

function drawBlock(g, x, y, C, kind, t) {
  const P = pal(), D = 10, th = theme();
  const top = kind === "crate" ? P.crate : P.wallTop, side = kind === "crate" ? P.crateDark : P.wallSide;
  // front face, then the top
  rrect(g, x + 1, y + C - D - 2, C - 2, D + 2, th === "retro" ? 0 : 4); inked(g, side);
  rrect(g, x + 1, y - D + 1, C - 2, C - 2, th === "retro" ? 0 : 6); inked(g, top);
  if (kind === "crate") {
    g.strokeStyle = P.crateDark; g.lineWidth = th === "toon" ? 4 : 3;
    if (th === "winter") { // gingerbread with icing
      g.strokeStyle = "#ffffff"; g.lineWidth = 4;
      g.beginPath();
      for (let k = 0; k <= 6; k++) g.lineTo(x + 6 + k * (C - 12) / 6, y - D + 10 + (k % 2 ? 5 : 0));
      g.stroke();
      g.fillStyle = "#ff6b5b"; g.beginPath(); g.arc(x + C / 2, y - D + C / 2 + 4, 5, 0, 7); g.fill();
    } else if (th === "paper") { // a little parcel with tape
      g.fillStyle = P.crateLine; g.fillRect(x + C / 2 - 4, y - D + 2, 8, C - 4);
      g.strokeStyle = "rgba(43,34,51,.35)"; g.lineWidth = 1.5; g.strokeRect(x + 7, y - D + 8, C - 14, C - 16);
    } else if (th === "retro") { // neon hazard crate
      g.strokeStyle = P.crateLine; g.lineWidth = 3;
      g.strokeRect(x + 8, y - D + 8, C - 16, C - 16);
      g.beginPath(); g.moveTo(x + 8, y - D + 8); g.lineTo(x + C - 8, y - D + C - 8); g.stroke();
    } else { // wooden crate: planks and a cross brace
      g.beginPath();
      g.moveTo(x + 6, y - D + 6); g.lineTo(x + C - 6, y - D + C - 8);
      g.moveTo(x + 6, y - D + C / 2); g.lineTo(x + C - 6, y - D + C / 2);
      g.stroke();
      g.strokeStyle = P.crateLine; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x + 8, y - D + 7); g.lineTo(x + C - 10, y - D + 7); g.stroke();
    }
  } else { // pillars / closed blocks: a shine and some bolts
    g.fillStyle = "rgba(255,255,255,.35)";
    g.fillRect(x + 7, y - D + 6, C - 24, 5);
    if (kind === "closed") {
      g.strokeStyle = th === "retro" ? "#ff2d55" : "#ff6b5b"; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x + 10, y - D + 10); g.lineTo(x + C - 10, y - D + C - 12);
      g.moveTo(x + C - 10, y - D + 10); g.lineTo(x + 10, y - D + C - 12); g.stroke();
    } else if (th === "toon") {
      g.fillStyle = "#ffffff";
      for (const [bx, by] of [[10, 10], [C - 12, 10], [10, C - 14], [C - 12, C - 14]]) { g.beginPath(); g.arc(x + bx, y - D + by, 2.5, 0, 7); g.fill(); }
    }
  }
}

function drawFire(g, x, y, C, k, t, pal2) {
  const s = 1 - k * 0.6, w = C * 0.86 * s;
  g.save();
  g.globalAlpha = 1 - k * 0.7;
  for (const [i, col] of pal2.entries()) {
    const ww = w * (1 - i * 0.28) + Math.sin(t / 40 + i + x) * 3;
    rrect(g, x + (C - ww) / 2, y + (C - ww) / 2 - 4, ww, ww, ww / 2.5);
    g.fillStyle = [pal2[2], pal2[1], pal2[0]][i]; g.fill();
  }
  g.restore();
}

function drawBoom(g, t, dt) {
  const P = pal(), B = BOOM(), C = B.cell, S = G.boom, now = performance.now();
  g.fillStyle = P.bg; g.fillRect(0, 0, W, H);
  // the floor: a checkerboard
  for (let c = 0; c < B.cols; c++) {
    for (let r = 0; r < B.rows; r++) {
      if (pillar(c, r) && (c === 0 || r === 0 || c === B.cols - 1 || r === B.rows - 1)) continue;
      g.fillStyle = P.floor[(c + r) % 2];
      g.fillRect(B.x0 + c * C, B.y0 + r * C, C, C);
    }
  }
  if (theme() === "retro") { // neon grid lines
    g.strokeStyle = "rgba(61,242,255,.22)"; g.lineWidth = 2;
    g.beginPath();
    for (let c = 1; c < B.cols; c++) { g.moveTo(B.x0 + c * C, B.y0 + C); g.lineTo(B.x0 + c * C, B.y0 + (B.rows - 1) * C); }
    for (let r = 1; r < B.rows; r++) { g.moveTo(B.x0 + C, B.y0 + r * C); g.lineTo(B.x0 + (B.cols - 1) * C, B.y0 + r * C); }
    g.stroke();
  } else if (theme() === "toon") { // tufts of grass
    g.strokeStyle = P.floorLine; g.lineWidth = 4; g.lineCap = "round";
    for (let c = 1; c < B.cols - 1; c++) for (let r = 1; r < B.rows - 1; r++) {
      if ((c * 7 + r * 3) % 5) continue;
      const x = B.x0 + c * C + 16 + ((c * 13) % 20), y = B.y0 + r * C + 30;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - 3, y - 8); g.moveTo(x + 6, y); g.lineTo(x + 8, y - 9); g.stroke();
    }
  }
  // the power-ups lying around
  if (S) {
    for (const [k, kind] of S.items) {
      const c = Math.floor(k / 100), r = k % 100, x = B.x0 + c * C, y = B.y0 + r * C;
      const bob = Math.sin(t / 200 + c) * 3;
      rrect(g, x + 8, y + 6 + bob, C - 16, C - 16, 9);
      inked(g, { fire: "#ff9a2e", bomb: "#4a7dff", speed: "#3fc45a" }[kind]);
      emoji(g, { fire: "🔥", bomb: "💣", speed: "👟" }[kind], x + C / 2, y + C / 2 - 2 + bob, 24);
    }
  }
  // blocks, bombs and players, back to front
  const things = [];
  for (let c = 0; c < B.cols; c++) for (let r = 0; r < B.rows; r++) {
    const kk = key2(c, r);
    if (pillar(c, r)) things.push([B.y0 + (r + 1) * C, () => drawBlock(g, B.x0 + c * C, B.y0 + r * C, C, "wall", t)]);
    else if (S?.closed.has(kk)) {
      const k = Math.min(1, (now - (S.slam.get(kk) || 0)) / 220);
      things.push([B.y0 + (r + 1) * C, () => drawBlock(g, B.x0 + c * C, B.y0 + r * C - (1 - k) * 260, C, "closed", t)]);
    } else if (S?.crates.has(kk)) things.push([B.y0 + (r + 1) * C, () => drawBlock(g, B.x0 + c * C, B.y0 + r * C, C, "crate", t)]);
  }
  if (S) {
    for (const b of S.bombs.values()) {
      const [x, y] = boomCentre(b.c, b.r), left = (b.at - now) / 1000;
      const k = 1 + Math.max(0, 0.9 - left) * 0.25 * Math.abs(Math.sin(t / 50));
      things.push([y + C * 0.3, () => {
        g.save(); g.translate(x, y + 4); g.scale(k, k);
        api.drawBomb(0, 0, t, left < 0.9);
        g.restore();
      }]);
    }
  }
  const st = api.state, isPlay = playing();
  const people = [...st.players.values()];
  people.forEach((p, i) => {
    let x = p.x, y = p.y;
    if (!isPlay || !S) { // lobby: everyone at their start corner
      const sp = B.spawns[i % (B.spawns.length || 1)] || [W / 2, H / 2];
      [x, y] = sp;
    }
    const isMe = p.id === st.me;
    const moving = isMe ? local.moving : p.s === "run";
    const blink = isPlay && p.hitAt && now - p.hitAt < 2000 && Math.floor(t / 90) % 2;
    things.push([y + C * 0.35 + (isMe ? 0.1 : 0), () => {
      walker(g, p, x, y, t, isMe, { moving, ghost: isPlay && p.out, blink });
      if (!isMe) say(p.name, x, y - 38, 12, theme() === "toon" || theme() === "retro" ? "#ffffff" : P.text);
      else say("▼ you", x, y - 40 + Math.sin(t / 180) * 2, 12, "#ff6b5b");
    }]);
  });
  things.sort((a, b) => a[0] - b[0]);
  for (const [, fn] of things) fn();
  // flames on top
  if (S) {
    for (const [k, f] of S.fire) {
      const age = (now - f.at) / 500;
      if (age >= 1) { S.fire.delete(k); continue; }
      const c = Math.floor(k / 100), r = k % 100;
      drawFire(g, B.x0 + c * C, B.y0 + r * C, C, age, t, P.fire);
    }
  }
  if (S?.hurry && Math.floor(t / 300) % 2) { // a red rim while the maze closes
    g.strokeStyle = "rgba(255,77,94,.6)"; g.lineWidth = 8; g.strokeRect(4, 4, W - 8, H - 8);
  }
}

// -------- Light Trails
const TR = () => api.state.level?.board || { cols: 48, rows: 27, cell: 20, starts: [] };
function trailsFrom(s) {
  const now = performance.now();
  const T = { heat: s.heat, phase: s.phase, phaseEnds: now + (s.phaseIn || 0) * 1000, step: s.step || 0.085,
              riders: {}, trails: {}, heads: {}, boostReady: 0, boosting: {} };
  for (const [id, r] of Object.entries(s.riders)) T.riders[id] = { ...r };
  for (const [id, cells] of Object.entries(s.trails)) {
    T.trails[id] = cells.map(([c, r]) => [c, r]);
    const last = cells[cells.length - 1];
    T.heads[id] = { from: last, to: last, at: now };
  }
  return T;
}

function trailsEvent(m) {
  const now = performance.now();
  let T = G.trails;
  switch (m.k) {
    case "heat":
      G.trails = trailsFrom(m);
      T = G.trails;
      for (const p of api.state.players.values()) p.out = false;
      api.announce(`🏍️ Heat ${m.heat}`, "Get ready…", "#3fc4ff", 1.6);
      api.renderStrip();
      break;
    case "go":
      T.phase = "run";
      T.started = now;
      api.announce("GO!", "", "#8fe03c", 0.8);
      api.sfx("go");
      break;
    case "mv":
      for (const [id, c, r] of m.m) {
        const trail = T.trails[id] || (T.trails[id] = []);
        const prev = trail[trail.length - 1] || [c, r];
        trail.push([c, r]);
        T.heads[id] = { from: prev, to: [c, r], at: now };
        const rd = T.riders[id];
        if (rd) { rd.c = c; rd.r = r; }
      }
      break;
    case "crash": {
      const rd = T.riders[m.id];
      if (rd) rd.alive = false;
      const p = api.state.players.get(m.id);
      if (p) p.out = true;
      const B = TR(), x = (m.c + 0.5) * B.cell, y = (m.r + 0.5) * B.cell;
      api.state.booms.push({ x, y: y + 20, born: now });
      api.burst(x, y, p?.color);
      api.popText(x, y - 30, m.id === api.state.me ? "CRASH!" : `${p?.name || "?"} crashed`, "#ff6b5b");
      if (m.id === api.state.me) { api.state.flash = 1; api.shake(14); api.glitch(250); }
      else api.shake(5);
      api.sfx("boom");
      api.renderStrip();
      break;
    }
    case "heat_over": {
      T.phase = "over";
      const p = api.state.players.get(m.winner);
      if (p) api.announce(m.winner === api.state.me ? "🏆 You won the heat!" : `🏆 ${p.name} wins the heat`, `+${m.bonus}`, "#ffc94a", 2);
      else api.announce("💥 Nobody made it!", "", "#ff9f40", 1.6);
      api.sfx(m.winner === api.state.me ? "king" : "warn");
      break;
    }
    case "boost":
      T.boosting[m.id] = now + m.len * 1000;
      if (m.id === api.state.me) { T.boostReady = now + m.every * 1000; api.sfx("pass"); }
      break;
  }
}

function drawTrails(g, t, dt) {
  const P = pal(), B = TR(), C = B.cell, T = G.trails, now = performance.now(), th = theme();
  g.fillStyle = P.grid; g.fillRect(0, 0, W, H);
  // the grid: a line every 2 cells (finer would vanish at half resolution)
  g.strokeStyle = P.gridLine; g.lineWidth = th === "toon" ? 2 : 1;
  g.globalAlpha = th === "paper" ? 0.8 : 0.5;
  g.beginPath();
  for (let c = 0; c <= B.cols; c += 2) { g.moveTo(c * C, 0); g.lineTo(c * C, B.rows * C); }
  for (let r = 0; r <= B.rows; r += 2) { g.moveTo(0, r * C); g.lineTo(B.cols * C, r * C); }
  g.stroke();
  g.globalAlpha = 1;
  g.strokeStyle = P.glow; g.lineWidth = 6; g.strokeRect(3, 3, B.cols * C - 6, B.rows * C - 6);
  const st = api.state;
  if (!T) { // lobby: everyone on their start line, pointing the way they'll ride
    [...st.players.values()].forEach((p, i) => {
      const [c, r, d] = B.starts[i % B.starts.length] || [24, 13, 1];
      const x = (c + 0.5) * C, y = (r + 0.5) * C, [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][d];
      g.strokeStyle = p.color; g.lineWidth = 10; g.lineCap = "round";
      const len = 60 + Math.sin(t / 300 + i) * 20;
      g.beginPath(); g.moveTo(x - dx * len, y - dy * len); g.lineTo(x, y); g.stroke();
      bike(g, p, x, y, d, t, p.id === st.me, false, false);
    });
    return;
  }
  const centre = ([c, r]) => [(c + 0.5) * C, (r + 0.5) * C];
  const headPos = (id) => {
    const h = T.heads[id];
    if (!h) return null;
    const k = Math.min(1, (now - h.at) / (T.step * 1000));
    const [ax, ay] = centre(h.from), [bx, by] = centre(h.to);
    return [lerp(ax, bx, k), lerp(ay, by, k)];
  };
  // trails: an ink outline, the colour, then a bright core
  for (const [id, cells] of Object.entries(T.trails)) {
    const p = st.players.get(id);
    if (!p || !cells.length) continue;
    const alive = T.riders[id]?.alive;
    const pts = cells.slice(0, -1).map(centre);
    const hp = headPos(id) || centre(cells[cells.length - 1]);
    pts.push(hp);
    g.save();
    g.globalAlpha = alive ? 1 : 0.45;
    g.lineJoin = "round"; g.lineCap = "round";
    const path = () => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); };
    if (th === "toon" || th === "paper" || th === "winter") { path(); g.strokeStyle = P.ink; g.lineWidth = C * 0.7 + (th === "toon" ? 6 : 3); g.stroke(); }
    else { path(); g.strokeStyle = p.color; g.globalAlpha *= 0.3; g.lineWidth = C * 1.1; g.stroke(); g.globalAlpha = alive ? 1 : 0.45; }
    path(); g.strokeStyle = p.color; g.lineWidth = C * 0.7; g.stroke();
    path(); g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = th === "toon" ? 4 : 3; g.stroke();
    g.restore();
  }
  for (const [id, rd] of Object.entries(T.riders)) {
    const p = st.players.get(id);
    if (!p) continue;
    const hp = headPos(id);
    if (!hp) continue;
    const boosting = (T.boosting[id] || 0) > now;
    bike(g, p, hp[0], hp[1], rd.d, t, id === st.me, !rd.alive, boosting);
  }
  if (T.phase === "ready") { // 3-2-1 over the starting grid
    const left = Math.max(0, (T.phaseEnds - now) / 1000);
    say(String(Math.max(1, Math.ceil(left))), W / 2, H / 2 + 30, 96, "#ffd23a");
    say(`Heat ${T.heat}`, W / 2, H / 2 - 60, 30, "#ffffff");
    const mine = T.riders[st.me];
    if (mine) {
      const [x, y] = centre([mine.c, mine.r]);
      say("▼ you", x, y - 30 + Math.sin(t / 150) * 3, 14, "#ffd23a");
    }
  }
}

// A light bike from above: a pointed body in the rider's colour with their face on it.
function bike(g, p, x, y, d, t, isMe, wrecked, boosting) {
  const a = [-Math.PI / 2, 0, Math.PI / 2, Math.PI][d] || 0;
  g.save();
  g.translate(x, y);
  if (boosting) { // flames out of the back
    g.save(); g.rotate(a);
    for (let k = 0; k < 3; k++) {
      g.beginPath(); g.ellipse(-24 - k * 8 - Math.random() * 4, 0, 10 - k * 2, 6 - k, 0, 0, 7);
      g.fillStyle = ["#ffffff", "#ffd23a", "#ff7a2e"][k]; g.fill();
    }
    g.restore();
  }
  g.save(); g.rotate(a);
  g.beginPath(); g.moveTo(24, 0); g.lineTo(6, -12); g.lineTo(-18, -10); g.lineTo(-18, 10); g.lineTo(6, 12); g.closePath();
  inked(g, wrecked ? "#5a5470" : p.color);
  g.restore();
  if (!wrecked) api.head(g, p, 0, 0, 16, t, isMe);
  else emoji(g, "💥", 0, 0, 22);
  g.restore();
  if (isMe && !wrecked) {
    g.strokeStyle = "#ffd23a"; g.lineWidth = 3; g.setLineDash([6, 6]);
    g.beginPath(); g.arc(x, y, 24 + Math.sin(t / 120) * 2, 0, 7); g.stroke(); g.setLineDash([]);
  }
}

// -------- Brain Blitz
const CARD_Y = 326, CARD_H = 84, CARD_W = 216, CARD_X0 = 30, CARD_GAP = 12;
const CARD_COLS = ["#ff4d5e", "#3f7dff", "#ffc12e", "#3fc45a"];
const CARD_SHAPES = ["▲", "◆", "●", "■"];

function quizFrom(s, old) {
  const now = performance.now();
  if (s.n < 0 || !s.prompt) return { n: -1, of: s.of, phase: s.phase };
  const Q = {
    n: s.n, of: s.of, qk: s.qk, intro: s.intro, prompt: s.prompt, opts: s.opts, data: s.data,
    shownAt: now - Math.max(0, s.intro + s.watch - s.opensIn) * 1000,
    opensAt: now + s.opensIn * 1000, endsAt: now + s.endsIn * 1000, len: s.len,
    locked: new Set(s.locked || []), green: !!s.green, phase: s.phase,
    answer: s.answer, picks: s.picks || null, gain: {}, early: new Set(),
    mine: old && old.n === s.n ? old.mine : null,
  };
  if (s.phase === "reveal") Q.revealAt = now - 500;
  return Q;
}

function quizEvent(m) {
  const now = performance.now();
  let Q = G.quiz;
  switch (m.k) {
    case "q":
      G.quiz = quizFrom(m, null);
      api.sfx("call");
      break;
    case "green":
      if (Q) { Q.green = true; Q.greenAt = now; }
      api.sfx("go");
      break;
    case "early":
      if (Q) Q.early.add(m.id);
      if (m.id === api.state.me) { api.sfx("dud"); api.shake(6); }
      break;
    case "locked":
      if (Q) Q.locked.add(m.id);
      api.sfx("tick", false, m.id === api.state.me);
      break;
    case "reveal":
      if (!Q) break;
      Object.assign(Q, { phase: "reveal", answer: m.answer, picks: m.picks, gain: m.gain, times: m.times,
                         revealAt: now });
      for (const e of m.early || []) Q.early.add(e);
      if (Q.qk === "draw" && Q.mine == null && !Q.early.has(api.state.me)) Q.mine = null;
      {
        const mine = m.gain[api.state.me];
        if (mine) { api.sfx("coin", true); api.burst(W / 2, 300, "#ffd23a"); }
        else if (m.picks[api.state.me] != null || Q.early.has(api.state.me)) api.sfx("bonk");
      }
      api.renderStrip();
      break;
  }
}

function answer(i) {
  const Q = G.quiz;
  if (!Q || Q.phase !== "ask" || Q.mine != null || Q.early.has(api.state.me)) return;
  const now = performance.now();
  if (Q.qk !== "draw" && now < Q.opensAt) return;
  if (Q.qk === "draw" && now < Q.opensAt - 200) return;
  if (Q.qk === "draw" && !Q.green) { Q.early.add(api.state.me); api.send({ t: "g", k: "answer", a: 0 }); return; }
  Q.mine = i;
  api.send({ t: "g", k: "answer", a: i });
  api.sfx("bump");
}

function cardAt(x, y) {
  if (y < CARD_Y || y > CARD_Y + CARD_H) return -1;
  for (let i = 0; i < 4; i++) {
    const cx = CARD_X0 + i * (CARD_W + CARD_GAP);
    if (x >= cx && x <= cx + CARD_W) return i;
  }
  return -1;
}

function drawStage(g, t) {
  const P = pal(), th = theme();
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, P.stage[0]); gr.addColorStop(1, P.stage[1]);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  if (th === "retro") { // a scrolling neon floor
    g.strokeStyle = "rgba(255,47,208,.35)"; g.lineWidth = 2;
    g.beginPath();
    for (let k = 0; k < 12; k++) { const y = 420 + ((k * 12 + t / 40) % 120); g.moveTo(0, y); g.lineTo(W, y); }
    for (let k = -8; k <= 8; k++) { g.moveTo(W / 2 + k * 30, 420); g.lineTo(W / 2 + k * 140, H); }
    g.stroke();
  } else {
    // spotlights sweeping the stage
    for (const s of [-1, 1]) {
      const a = Math.sin(t / 1400 + s) * 0.35;
      g.save(); g.translate(W / 2 + s * 380, -20); g.rotate(a - s * 0.35);
      const sg = g.createLinearGradient(0, 0, 0, 560);
      sg.addColorStop(0, "rgba(255,250,210,.35)"); sg.addColorStop(1, "rgba(255,250,210,0)");
      g.fillStyle = sg; g.beginPath(); g.moveTo(-14, 0); g.lineTo(14, 0); g.lineTo(130, 560); g.lineTo(-130, 560); g.closePath(); g.fill();
      g.restore();
    }
    // curtains at the sides
    for (const s of [0, 1]) {
      const x0 = s ? W - 34 : 0;
      g.fillStyle = P.curtain;
      g.beginPath(); g.moveTo(x0, 0); g.lineTo(x0 + 34, 0);
      for (let y = 0; y <= H; y += 30) g.lineTo(x0 + (s ? 0 : 34) + (s ? 1 : -1) * Math.sin(y / 30) * 4 * (s ? -1 : 1), y);
      g.lineTo(x0 + (s ? 34 : 0), H); g.closePath(); g.fill();
      g.strokeStyle = "rgba(0,0,0,.2)"; g.lineWidth = th === "toon" ? 4 : 2;
      for (let k = 8; k < 34; k += 10) { g.beginPath(); g.moveTo(x0 + k, 0); g.lineTo(x0 + k, H); g.stroke(); }
    }
    // marquee bulbs along the top
    for (let k = 0; k < 24; k++) {
      const on = (Math.floor(t / 200) + k) % 3 === 0;
      g.beginPath(); g.arc(60 + k * 36, 6, 4, 0, 7); g.fillStyle = on ? P.light : "rgba(255,255,255,.3)"; g.fill();
    }
  }
}

function panel(g, x, y, w, h, fill, r = 14) {
  const P = pal();
  g.save();
  rrect(g, x + 3, y + 5, w, h, r); g.fillStyle = "rgba(10,4,30,.3)"; g.fill();
  rrect(g, x, y, w, h, theme() === "retro" ? 0 : r); inked(g, fill);
  g.restore();
  return P;
}

function drawDie(g, x, y, s, n, t) {
  panel(g, x - s / 2, y - s / 2, s, s, "#ffffff", 12);
  const P = pal(), d = s * 0.27;
  const spots = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
                  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] }[n];
  g.fillStyle = theme() === "retro" ? "#0b0614" : P.ink;
  for (const [a, b] of spots) { g.beginPath(); g.arc(x + a * d, y + b * d, s * 0.085, 0, 7); g.fill(); }
}

function drawQuiz(g, t, dt) {
  const P = pal(), Q = G.quiz, now = performance.now(), st = api.state, th = theme();
  drawStage(g, t);
  const ink = th === "paper" ? P.text : "#ffffff"; // text straight on the (dark) stage
  const bandInk = th === "toon" ? "#4a7dff" : th === "retro" ? "#ffffff" : P.text; // on the white band // cartoon text has an ink outline: colour it
  // the question band
  panel(g, 50, 16, 860, 54, P.card, 16);
  if (!Q || Q.n < 0) {
    say(playing() ? "🧠 Get ready for Brain Blitz!" : "🧠 Brain Blitz — answer with 1–4 or tap a card", W / 2, 52, 24, bandInk);
  } else {
    say(`${Q.n + 1}/${Q.of}`, 92, 52, 18, "#ff6b5b");
    let prompt = Q.prompt;
    if ((Q.qk === "memory" || Q.qk === "missing") && now >= Q.opensAt) prompt = Q.data.then;
    say(prompt, W / 2 + 20, 52, prompt.length > 34 ? 20 : 24, bandInk);
    // time bar
    if (Q.phase === "ask" && now >= Q.opensAt && Q.qk !== "draw") {
      const k = Math.max(0, Math.min(1, (Q.endsAt - now) / (Q.len * 1000)));
      rrect(g, 80, 76, 800, 10, 5); g.fillStyle = "rgba(0,0,0,.3)"; g.fill();
      rrect(g, 80, 76, 800 * k, 10, 5); g.fillStyle = k < 0.3 ? "#ff4d5e" : "#ffd23a"; g.fill();
    }
  }
  if (Q && Q.n >= 0) drawQuizVisual(g, t, Q, now, ink);
  else if (!playing()) emoji(g, "🧠", W / 2, 200, 110);
  drawCards(g, t, Q, now);
  drawPodiums(g, t, Q, now);
}

function drawQuizVisual(g, t, Q, now, ink) {
  const P = pal(), D = Q.data, since = (now - Q.shownAt) / 1000 - Q.intro; // seconds into the watch part
  const top = 96, bottom = 316, midY = (top + bottom) / 2;
  if (Q.qk === "count") {
    if (now < Q.opensAt) {
      for (const [e, lane, t0, dir] of D.parade) {
        const k = (since - t0) / D.cross;
        if (k < 0 || k > 1) continue;
        const x = dir > 0 ? lerp(-40, W + 40, k) : lerp(W + 40, -40, k);
        const y = top + 26 + lane * 52 + Math.abs(Math.sin(k * 30)) * -8;
        g.save(); // run the way they're going
        emoji(g, e, x, y, 40);
        g.restore();
      }
      if (since < 0) say("👀 Watch closely…", W / 2, midY + 10, 34, ink);
    } else emoji(g, "🤔", W / 2, midY, 90);
  } else if (Q.qk === "math") {
    panel(g, W / 2 - 260, midY - 60, 520, 120, P.card, 20);
    say(D.sum, W / 2, midY + 18, 56, th() === "retro" ? "#3df2ff" : "#4a7dff");
  } else if (Q.qk === "stroop") {
    say(D.word, W / 2, midY + 34, 110, D.ink);
  } else if (Q.qk === "most") {
    panel(g, 70, top, 820, bottom - top, P.card, 18);
    for (const [e, nx, ny] of D.items) emoji(g, e, 94 + nx * 772, top + 22 + ny * (bottom - top - 44), 36);
  } else if (Q.qk === "memory") {
    const i = Math.floor(since / D.each);
    if (now < Q.opensAt && since >= 0 && i < D.seq.length) {
      const k = (since % D.each) / D.each;
      panel(g, W / 2 - 90, midY - 90, 180, 180, P.card, 24);
      emoji(g, D.seq[i], W / 2, midY, 100 * (k < 0.15 ? 0.6 + k / 0.15 * 0.4 : 1), k > 0.85 ? (1 - k) / 0.15 : 1);
      say(`${i + 1}`, W / 2 + 70, midY - 60, 26, "#ff6b5b");
    } else if (now >= Q.opensAt) {
      for (let k = 0; k < D.seq.length; k++) {
        const x = W / 2 + (k - 2) * 110;
        panel(g, x - 44, midY - 44, 88, 88, k === D.ask ? "#ffd23a" : P.card, 16);
        if (Q.phase === "reveal") emoji(g, D.seq[k], x, midY, 50);
        else say(k === D.ask ? "?" : String(k + 1), x, midY + 14, 40, k === D.ask ? "#22123a" : "#9a94b0");
      }
    } else say("👀 Remember the order…", W / 2, midY + 10, 34, ink);
  } else if (Q.qk === "bigger") {
    emoji(g, "🔍", W / 2, midY, 80);
    say("(size isn't everything)", W / 2, midY + 80, 20, ink);
  } else if (Q.qk === "dice") {
    const n = D.dice.length;
    D.dice.forEach((v, i) => {
      const roll = since < 0.6 && now < Q.opensAt;
      const shown = roll ? 1 + Math.floor((t / 60 + i * 2) % 6) : v;
      drawDie(g, W / 2 + (i - (n - 1) / 2) * 130, midY + (roll ? Math.sin(t / 40 + i) * 8 : 0), 96, shown, t);
    });
  } else if (Q.qk === "missing") {
    const look = since >= 0 && since < D.look;
    const list = now >= Q.opensAt ? D.later : look ? D.shown : null;
    if (list) {
      const n = list.length;
      list.forEach((e, i) => {
        const x = W / 2 + (i - (n - 1) / 2) * 112;
        panel(g, x - 46, midY - 46, 92, 92, P.card, 16);
        emoji(g, e, x, midY, 54);
      });
    } else if (since >= D.look) say("🔀 shuffle…", W / 2, midY + 10, 40, ink);
    else say("👀 Look closely…", W / 2, midY + 10, 34, ink);
  } else if (Q.qk === "draw") {
    const go = Q.green;
    const early = Q.early.has(api.state.me);
    panel(g, W / 2 - 300, top, 600, bottom - top, go ? "#3fc45a" : "#ff4d5e", 24);
    if (early) say("TOO SOON! 😬", W / 2, midY + 20, 60, "#ffffff");
    else if (go) say(Q.phase === "reveal" ? "BANG!" : "NOW! HIT IT!", W / 2, midY + 22, 64, "#ffffff");
    else say("WAIT…", W / 2, midY + 22, 64, "#ffffff");
    if (Q.phase === "reveal" && Q.times) {
      const best = Object.entries(Q.times).sort((a, b) => a[1] - b[1])[0];
      if (best) say(`⚡ ${api.nameOf(best[0])}: ${best[1].toFixed(2)} s`, W / 2, bottom - 18, 22, "#ffffff");
    }
  }
}
const th = () => theme();

function drawCards(g, t, Q, now) {
  const P = pal();
  const open = Q && Q.n >= 0 && (Q.qk === "draw" ? now >= Q.opensAt - 200 : now >= Q.opensAt);
  for (let i = 0; i < 4; i++) {
    const x = CARD_X0 + i * (CARD_W + CARD_GAP);
    let y = CARD_Y;
    const reveal = Q?.phase === "reveal";
    const right = reveal && Q.answer === i, mine = Q?.mine === i;
    const dim = !open || (reveal && !right && Q.qk !== "draw") || (Q?.mine != null && !mine && !reveal);
    if (mine && !reveal) y -= 6;
    if (right) y -= 4 + Math.abs(Math.sin(t / 150)) * 4;
    g.save();
    if (dim) g.globalAlpha = 0.45;
    panel(g, x, y, CARD_W, CARD_H, CARD_COLS[i], 16);
    if (mine || right) {
      g.lineWidth = 6; g.strokeStyle = right ? "#ffffff" : "#ffd23a";
      rrect(g, x - 4, y - 4, CARD_W + 8, CARD_H + 8, 18); g.stroke();
    }
    g.restore();
    say(`${CARD_SHAPES[i]} ${i + 1}`, x + 26, y + 24, 14, "#ffffff");
    if (!Q || Q.n < 0) continue;
    if (!open) { say("…", x + CARD_W / 2, y + 56, 34, "#ffffff"); continue; }
    const label = Q.opts[i];
    const isEmoji = /\p{Extended_Pictographic}/u.test(label);
    if (isEmoji) emoji(g, label, x + CARD_W / 2, y + CARD_H / 2 + 4, 44, dim ? 0.5 : 1);
    else {
      const px = Q.qk === "bigger" ? Q.data.sizes[i] : label.length > 6 ? 26 : 36;
      say(label, x + CARD_W / 2, y + CARD_H / 2 + px * 0.36, px, "#ffffff");
    }
    if (right) say("✔", x + CARD_W - 22, y + 26, 24, "#ffffff");
  }
}

function drawPodiums(g, t, Q, now) {
  const P = pal(), st = api.state, people = [...st.players.values()];
  const n = Math.max(1, people.length), w = Math.min(112, 900 / n), x0 = W / 2 - (w * n) / 2;
  const reveal = Q?.phase === "reveal";
  people.forEach((p, i) => {
    const cx = x0 + w * (i + 0.5), isMe = p.id === st.me;
    const locked = Q?.locked?.has(p.id) && !reveal;
    const gain = reveal ? Q.gain?.[p.id] : null;
    const picked = reveal ? Q.picks?.[p.id] : null;
    const early = Q?.early?.has(p.id);
    // podium
    panel(g, cx - w / 2 + 6, 478, w - 12, 58, locked ? "#ffd23a" : p.color, 10);
    say(isMe ? "you" : p.name, cx, 498, 13, "#ffffff");
    say(String(p.score), cx, 524, 20, "#ffffff");
    // the contestant: their face bobbing behind the podium
    const bob = Math.sin(t / 400 + i) * 2 + (gain ? -Math.abs(Math.sin(t / 120)) * 8 : 0);
    api.head(g, p, cx, 448 + bob, 26, t, isMe);
    if (locked) say("🔒", cx + 24, 434, 16, "#ffffff");
    if (early) say("😬", cx + 24, 434, 18, "#ffffff");
    if (reveal) {
      if (gain) say(`+${gain}`, cx, 414 + bob, 22, "#8fe03c");
      else if (picked != null || early) say("✘", cx, 416 + bob, 24, "#ff4d5e");
      if (picked != null && Q.qk !== "draw") { // which card they went for
        g.beginPath(); g.arc(cx - 22, 430 + bob, 7, 0, 7); g.fillStyle = CARD_COLS[picked]; g.fill();
        g.lineWidth = 2; g.strokeStyle = P.ink; g.stroke();
      }
    }
  });
}
