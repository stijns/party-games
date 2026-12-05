// Wiggle World: the 32-bit cartoon art theme (the default).
// The world is drawn at half resolution (480x270) and blown up with hard pixel edges, so
// every shape gets chunky 2px pixels with smooth shading, like a 32-bit console cartoon
// platformer. Text is the exception: it's queued with crisp() and drawn sharp on top.
// main.js calls into this module whenever the active theme has `toon: true`.

export const K = "#22123a"; // outline ink
export const POP = {
  red: "#ff4d5e", orange: "#ff9a2e", yellow: "#ffd23a", lime: "#8fe03c", mint: "#3fe0b0",
  sky: "#3fc4ff", blue: "#4a7dff", grape: "#9a5cff", pink: "#ff6fc0", white: "#ffffff",
};
const FONT = '"Arial Rounded MT Bold", "Baloo 2", "Fredoka", "Nunito", "Segoe UI Black", "Trebuchet MS", system-ui, sans-serif';

// ---------------------------------------------------------------- helpers
function rand(seed) { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function rgb(hex) { const n = parseInt(hex.slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function mix(a, b, k) {
  const A = rgb(a), B = rgb(b);
  return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, "0")).join("");
}
const isHex = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
// k > 0 lightens towards white, k < 0 darkens towards black (only for #rrggbb colours)
export const shade = (c, k) => (!isHex(c) ? c : k < 0 ? mix(c, "#000000", -k) : mix(c, "#ffffff", k));
function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}
function rrect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function ellipse(g, x, y, rx, ry, rot = 0) { g.beginPath(); g.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, Math.PI * 2); }
function circle(g, x, y, r) { g.beginPath(); g.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2); }
// fill + thick ink outline, the cartoon way
function inked(g, fill, lw = 4) {
  g.lineJoin = "round"; g.lineCap = "round";
  g.lineWidth = lw; g.strokeStyle = K; g.stroke();
  g.fillStyle = fill; g.fill();
}
function star4(g, x, y, r) { // a four-point twinkle
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2, rr = k % 2 ? r * 0.28 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}
function starPath(g, r, inner = 0.48, points = 5) {
  g.beginPath();
  for (let k = 0; k < points * 2; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / points, rr = k % 2 ? r * inner : r;
    g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  g.closePath();
}

// ---------------------------------------------------------------- the half-res frame
// beginFrame() hands main.js a 480x270 context (scaled by 0.5, so the game still draws in
// 960x540 coordinates); endFrame() blows it up with nearest-neighbour and then runs the
// queued crisp() callbacks (text) at full resolution with the transform they were queued at.
let low = null, lowG = null, queue = null;
const warned = new Set();
export function beginFrame(W, H) {
  if (!low) { low = canvas(W / 2, H / 2); lowG = low.getContext("2d"); }
  lowG.setTransform(0.5, 0, 0, 0.5, 0, 0);
  lowG.globalAlpha = 1; lowG.globalCompositeOperation = "source-over";
  lowG.clearRect(0, 0, W, H);
  queue = [];
  return lowG;
}
export function endFrame(main, W, H) {
  const q = queue || [];
  queue = null;
  main.save();
  main.setTransform(1, 0, 0, 1, 0, 0);
  main.imageSmoothingEnabled = false;
  main.drawImage(low, 0, 0, W, H);
  main.restore();
  for (const [m, a, fn] of q) {
    main.save();
    main.setTransform(m.a * 2, m.b * 2, m.c * 2, m.d * 2, m.e * 2, m.f * 2);
    main.globalAlpha = a;
    try { fn(main); } catch (e) { // a broken caption must not kill the frame (but say so, once)
      if (!warned.has(String(e))) { warned.add(String(e)); console.error("toon crisp:", e); }
    }
    main.restore();
  }
}
// Draw fn(g) sharp: deferred until after the blow-up while a half-res frame is open.
export function crisp(g, fn) {
  if (queue && g === lowG) queue.push([g.getTransform(), g.globalAlpha, fn]);
  else fn(g);
}

// ---------------------------------------------------------------- text
// Chunky rounded caption: drop shadow, thick ink outline, a glossy two-tone fill.
export function text(g, str, x, y, { px = 18, color = "#ffffff", align = "center", outline = K, shadow = true } = {}) {
  str = String(str);
  g.save();
  g.font = `900 ${px}px ${FONT}`;
  g.textAlign = align; g.textBaseline = "alphabetic"; g.lineJoin = "round";
  const lw = Math.max(3, px * 0.2);
  if (shadow && outline) {
    g.fillStyle = outline; g.strokeStyle = outline; g.lineWidth = lw;
    g.strokeText(str, x + px * 0.06, y + px * 0.1); g.fillText(str, x + px * 0.06, y + px * 0.1);
  }
  if (outline) { g.strokeStyle = outline; g.lineWidth = lw; g.strokeText(str, x, y); }
  if (isHex(color)) {
    const gr = g.createLinearGradient(0, y - px * 0.8, 0, y);
    gr.addColorStop(0, shade(color, 0.45)); gr.addColorStop(0.5, color); gr.addColorStop(1, shade(color, -0.12));
    g.fillStyle = gr;
  } else g.fillStyle = color;
  g.fillText(str, x, y);
  g.restore();
}
// The same caption pre-rendered into its own little canvas, so it can fade out as one
// piece (drawn straight with globalAlpha, the outline would show through the fill).
const stamps = new Map();
export function stamp(str, px, color) {
  const key = `${str}|${px}|${color}`;
  let c = stamps.get(key);
  if (c) return c;
  if (stamps.size > 300) stamps.clear();
  const probe = canvas(1, 1).getContext("2d");
  const w = textWidth(probe, str, px) + px * 0.6, h = px * 1.6;
  c = canvas(w, h);
  text(c.getContext("2d"), str, w / 2, px * 1.12, { px, color });
  c.base = px * 1.12;
  stamps.set(key, c);
  return c;
}
// Draw a stamp centred on x with its baseline at y.
export function drawStamp(g, c, x, y) { g.drawImage(c, x - c.width / 2, y - c.base); }
export function textWidth(g, str, px) {
  g.save(); g.font = `900 ${px}px ${FONT}`; const w = g.measureText(String(str)).width; g.restore();
  return w + px * 0.3;
}

// ---------------------------------------------------------------- moods
// Every arena gets its own palette (picked by its backdrop decoration), instead of the
// hue wash the other themes use: sky, hills, clouds, and what the platforms are made of.
const CANDY = ["#ff6fae", "#4fd0ff", "#ffcf3a", "#a98bff", "#5fe0a0"];
const MOODS = {
  day: { sky: ["#36acff", "#c6f1ff"], far: "#97dc8c", near: "#52c25a", tree: "#ff8fc7",
         capBig: "#6fdc3c", caps: CANDY, body: ["#c9773a", "#e8a35a"], chips: true },
  candy: { sky: ["#ff7ec4", "#ffe8f5"], far: "#c9a8ff", near: "#ff9ad0", tree: "#7fe0ff",
           capBig: "#ff8fc7", caps: ["#ff8fc7", "#7fe0ff", "#fff2a8", "#b9a2ff"], body: ["#b0703c", "#e8a35a"],
           chips: true, drips: true, sprinkles: true },
  snow: { sky: ["#2f9cf0", "#bfe8ff"], far: "#b9dcff", near: "#e4f3ff", tree: "#3fbf8a",
          capBig: "#ffffff", caps: ["#ffffff"], body: ["#5aa2e6", "#8ccfff"], drips: true, ice: true },
  storm: { sky: ["#7c86c2", "#ffcc9a"], far: "#a99ad0", near: "#73b46a", tree: "#ffb35a",
           capBig: "#7fd04a", caps: ["#ff9a5a", "#5fc8ff", "#ffd23a"], body: ["#a86a3e", "#d89a5c"], chips: true },
  stage: { sky: ["#1b0b3c", "#7a2c8e"], far: "#45277a", near: "#311a5e", tree: "#ff6fc0", night: true,
           capBig: "#ff5fa8", caps: ["#ff6fc0", "#3fd8ff", "#ffd23a", "#8fe03c"], body: ["#5a3a9a", "#7a56c4"] },
  factory: { sky: ["#ffa83a", "#fff1b8"], far: "#e4a35a", near: "#c4844a", tree: "#7f93ad",
             capBig: "#ffcf3a", caps: ["#ffcf3a", "#4fd0ff"], body: ["#7b8fab", "#a6b8d0"], bolts: true },
  space: { sky: ["#070b2e", "#2f3a96"], far: "#5d63a8", near: "#8d93d0", tree: "#c9ccff", night: true, craters: true, noOrb: true,
           capBig: "#d4d7ff", caps: ["#d4d7ff", "#ffd23a", "#7fe0ff"], body: ["#6d72b8", "#8d92d4"] },
  disco: { sky: ["#2a0a4a", "#c03a98"], far: "#5a1f7a", near: "#3f135c", tree: "#3fd8ff", night: true,
           capBig: "#3fd8ff", caps: ["#3fd8ff", "#ff6fc0", "#ffd23a"], body: ["#6a2a8a", "#8a3aa8"] },
  sunset: { sky: ["#ff5f5a", "#ffd88a"], far: "#e2788a", near: "#a64868", tree: "#ffd36b",
            capBig: "#ffd36b", caps: ["#ffd36b", "#ff9a5a"], body: ["#c0504a", "#da6e58"] },
  slime: { sky: ["#4fd48a", "#efffc8"], far: "#3cb478", near: "#279660", tree: "#c8ff5a",
           capBig: "#c8ff5a", caps: ["#c8ff5a", "#5fe0a0", "#ffe14a"], body: ["#2f8a8a", "#45aaa0"], drips: true },
  volcano: { sky: ["#ff7038", "#ffd96a"], far: "#c24e3a", near: "#7a2c38", tree: "#8fdc4a",
             capBig: "#8fdc4a", caps: ["#8fdc4a", "#ffb43a"], body: ["#5e3a4e", "#7e4e60"] },
};
const DECO_MOOD = { bunting: "candy", splats: "candy", snow: "snow", clouds: "storm", spotlights: "stage",
                    gears: "factory", planet: "space", disco: "disco", lanterns: "sunset", hex: "slime",
                    shaft: "volcano", stands: "day", portals: "day" };
export function moodFor(level) {
  if (!level) return MOODS.day;
  if (!level._toonMood) level._toonMood = MOODS[DECO_MOOD[level.deco]] || MOODS.day;
  return level._toonMood;
}

// ---------------------------------------------------------------- backdrop
const skyCache = new Map();
function skyFor(m, W, H) {
  let c = skyCache.get(m);
  if (c) return c;
  c = canvas(W, H);
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, H * 0.8);
  gr.addColorStop(0, m.sky[0]); gr.addColorStop(1, m.sky[1]);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // 32-bit style banding: soft horizontal bands of a lighter tint across the sky
  for (let i = 0; i < 6; i++) {
    g.fillStyle = `rgba(255,255,255,${0.035 + i * 0.012})`;
    g.fillRect(0, 60 + i * 52, W, 26);
  }
  if (m.night) {
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(255,250,220,${0.35 + rand(i * 3) * 0.6})`;
      circle(g, rand(i) * W, rand(i + 300) * H * 0.62, 0.8 + rand(i + 600) * 1.8); g.fill();
    }
  }
  skyCache.set(m, c);
  return c;
}

// Tileable hills (960 wide): an outlined rolling ridge with furrows, trees and bushes.
const hillCache = new Map();
function hillsFor(m, layer, W) {
  const key = m.sky[0] + layer;
  let c = hillCache.get(key);
  if (c) return c;
  const Hh = 300;
  c = canvas(W, Hh);
  const g = c.getContext("2d");
  const far = layer === 0, col = far ? m.far : m.near;
  const base = far ? 120 : 150;
  const ridge = (x) => base - (far
    ? 46 * Math.sin((x / W) * Math.PI * 2 * 2 + 0.6) + 22 * Math.sin((x / W) * Math.PI * 2 * 5 + 1.3)
    : 34 * Math.sin((x / W) * Math.PI * 2 * 3 + 2.1) + 14 * Math.sin((x / W) * Math.PI * 2 * 7));
  const path = () => {
    g.beginPath(); g.moveTo(-10, Hh + 10);
    for (let x = -10; x <= W + 10; x += 6) g.lineTo(x, ridge(x));
    g.lineTo(W + 10, Hh + 10); g.closePath();
  };
  // trees behind the ridge line
  const trees = far ? 7 : 5;
  for (let i = 0; i < trees; i++) {
    const x = ((i + 0.5) / trees) * W + (rand(i * 7 + layer) - 0.5) * 60, y = ridge(x) + 6;
    const h = (far ? 46 : 60) + rand(i + 40) * 26, r = (far ? 20 : 26) + rand(i + 9) * 8;
    g.fillStyle = shade(col, -0.45); g.strokeStyle = K; g.lineWidth = 4;
    g.fillRect(x - 4, y - h, 8, h); g.strokeRect(x - 4, y - h, 8, h);
    const tc = i % 2 ? m.tree : shade(col, far ? 0.25 : 0.15);
    if (m.ice) { // snowy pines
      g.beginPath(); g.moveTo(x, y - h - r * 1.6); g.lineTo(x + r, y - h + r * 0.4); g.lineTo(x - r, y - h + r * 0.4); g.closePath();
      inked(g, tc);
      g.beginPath(); g.moveTo(x, y - h - r * 1.6); g.lineTo(x + r * 0.45, y - h - r * 0.6); g.lineTo(x - r * 0.45, y - h - r * 0.6); g.closePath();
      g.fillStyle = "#ffffff"; g.fill();
    } else { // lollipop trees with a swirl
      circle(g, x, y - h - r * 0.4, r); inked(g, tc);
      g.strokeStyle = shade(tc, 0.45); g.lineWidth = 4;
      g.beginPath();
      for (let a = 0; a < 9; a += 0.3) g.lineTo(x + Math.cos(a) * a * r / 11, y - h - r * 0.4 + Math.sin(a) * a * r / 11);
      g.stroke();
      circle(g, x - r * 0.4, y - h - r * 0.8, r * 0.22); g.fillStyle = "rgba(255,255,255,.55)"; g.fill();
    }
  }
  path();
  const gr = g.createLinearGradient(0, base - 70, 0, Hh);
  gr.addColorStop(0, shade(col, 0.12)); gr.addColorStop(1, shade(col, -0.28));
  g.fillStyle = gr; g.fill();
  g.save(); path(); g.clip();
  // furrows: lighter bands following the ridge
  g.strokeStyle = shade(col, 0.22); g.lineWidth = 6; g.globalAlpha = 0.6;
  for (let k = 1; k < 6; k++) {
    g.beginPath();
    for (let x = -10; x <= W + 10; x += 8) g.lineTo(x, ridge(x) + k * (far ? 30 : 34) + Math.sin(x / 40 + k) * 4);
    g.stroke();
  }
  g.globalAlpha = 1;
  // rim light just under the outline
  g.strokeStyle = shade(col, 0.5); g.lineWidth = 6;
  g.beginPath(); for (let x = -10; x <= W + 10; x += 6) g.lineTo(x, ridge(x) + 5); g.stroke();
  g.restore();
  g.strokeStyle = K; g.lineWidth = 5; g.lineJoin = "round";
  g.beginPath(); for (let x = -10; x <= W + 10; x += 6) g.lineTo(x, ridge(x)); g.stroke();
  if (!far) { // bushes and flowers on the near ridge
    for (let i = 0; i < 9; i++) {
      const x = rand(i * 13 + 5) * W, y = ridge(x) + 8;
      if (i % 3 === 0) {
        g.beginPath(); g.arc(x - 12, y, 12, Math.PI, 0); g.arc(x + 2, y - 6, 14, Math.PI, 0); g.arc(x + 16, y, 11, Math.PI, 0); g.closePath();
        inked(g, shade(col, 0.2), 4);
      } else {
        g.strokeStyle = K; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 14); g.stroke();
        const fc = CANDY[i % CANDY.length];
        for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; circle(g, x + Math.cos(a) * 5, y - 16 + Math.sin(a) * 5, 4); inked(g, fc, 2.5); }
        circle(g, x, y - 16, 3.5); inked(g, "#fff3a0", 2.5);
      }
    }
  }
  hillCache.set(key, c);
  return c;
}

// A grinning sun with rays (or a sleepy moon in a nightcap on night stages).
function drawSun(g, t, x, y, m) {
  g.save(); g.translate(x, y + Math.sin(t / 900) * 3);
  if (m.night) {
    g.save(); g.globalAlpha = 0.25; circle(g, 0, 0, 70); g.fillStyle = "#fff6c0"; g.fill(); g.restore();
    circle(g, 0, 0, 40);
    const gr = g.createRadialGradient(-12, -14, 4, 0, 0, 44);
    gr.addColorStop(0, "#fffbe0"); gr.addColorStop(1, "#ffe27a");
    inked(g, gr, 5);
    g.fillStyle = "rgba(200,160,60,.35)";
    for (const [dx, dy, r] of [[14, -14, 7], [18, 12, 5], [-20, 14, 4]]) { circle(g, dx, dy, r); g.fill(); }
    g.strokeStyle = K; g.lineWidth = 3.5; g.lineCap = "round"; // sleepy eyes
    for (const s of [-1, 1]) { g.beginPath(); g.arc(s * 13 - 3, -2, 6, 0.2, Math.PI - 0.2); g.stroke(); }
    g.beginPath(); g.arc(-3, 14, 5, 0.3, Math.PI - 0.3); g.stroke();
    // nightcap
    g.beginPath(); g.moveTo(-34, -22); g.quadraticCurveTo(0, -62, 34, -26); g.quadraticCurveTo(46, -6, 58, 8 + Math.sin(t / 700) * 4);
    g.lineTo(52, 12); g.quadraticCurveTo(30, -10, 4, -24); g.closePath();
    inked(g, "#4a7dff", 4);
    circle(g, 56, 12 + Math.sin(t / 700) * 4, 8); inked(g, "#ffffff", 4);
    text(g, "z", 64, -36 - ((t / 40) % 30), { px: 16, color: "#ffffff", shadow: false });
  } else {
    g.save(); g.rotate(t / 9000); // rays
    for (let k = 0; k < 12; k++) {
      g.rotate(Math.PI / 6);
      g.beginPath(); g.moveTo(-9, -54); g.lineTo(0, -82 - (k % 2) * 12); g.lineTo(9, -54); g.closePath();
      inked(g, k % 2 ? "#ffb52e" : "#ffe14a", 4);
    }
    g.restore();
    circle(g, 0, 0, 50);
    const gr = g.createRadialGradient(-16, -18, 6, 0, 0, 52);
    gr.addColorStop(0, "#fff7b0"); gr.addColorStop(0.6, "#ffd93a"); gr.addColorStop(1, "#ffab1f");
    inked(g, gr, 5);
    const blink = (t % 4200) < 140;
    g.fillStyle = K;
    for (const s of [-1, 1]) {
      if (blink) { g.fillRect(s * 15 - 6, -10, 12, 3.5); continue; }
      ellipse(g, s * 15, -9, 5, 8); g.fill();
      circle(g, s * 15 - 1.5, -12, 2); g.fillStyle = "#ffffff"; g.fill(); g.fillStyle = K;
    }
    g.beginPath(); g.arc(0, 6, 22, 0.15 * Math.PI, 0.85 * Math.PI); g.closePath(); // big grin
    inked(g, "#c8283c", 4);
    g.save(); g.beginPath(); g.arc(0, 6, 22, 0.15 * Math.PI, 0.85 * Math.PI); g.closePath(); g.clip();
    circle(g, 0, 30, 11); g.fillStyle = "#ff7a8a"; g.fill(); g.restore();
    g.globalAlpha = 0.5; g.fillStyle = "#ff6a5a";
    for (const s of [-1, 1]) { ellipse(g, s * 30, 8, 7, 4.5); g.fill(); }
  }
  g.restore();
}

// Puffy outlined clouds; every other one has a face.
function cloud(g, x, y, s, t, i, tint) {
  const puffs = [[-30, 6, 20], [-8, -8, 26], [18, -2, 22], [38, 8, 16], [4, 10, 20]];
  g.save(); g.translate(x, y); g.scale(s, s);
  g.strokeStyle = K; g.lineWidth = 9;
  for (const [dx, dy, r] of puffs) { circle(g, dx, dy, r); g.stroke(); }
  g.fillStyle = shade(tint, -0.14);
  for (const [dx, dy, r] of puffs) { circle(g, dx, dy, r); g.fill(); }
  g.fillStyle = tint;
  for (const [dx, dy, r] of puffs) { circle(g, dx - 2, dy - 4, r - 3); g.fill(); }
  g.fillStyle = "rgba(255,255,255,.8)";
  circle(g, -14, -18, 6); g.fill();
  if (i % 2 === 0) {
    const blink = (t + i * 977) % 3600 < 130;
    g.fillStyle = K;
    for (const sx of [-10, 10]) { if (blink) g.fillRect(sx - 3, 4, 6, 2.5); else { ellipse(g, sx, 3, 2.6, 4); g.fill(); } }
    g.strokeStyle = K; g.lineWidth = 2.5; g.beginPath(); g.arc(0, 8, 5, 0.2, Math.PI - 0.2); g.stroke();
    g.fillStyle = "rgba(255,110,140,.55)";
    for (const sx of [-18, 18]) { ellipse(g, sx, 10, 4.5, 3); g.fill(); }
  }
  g.restore();
}

export function drawBackground(g, t, W, H, level, cam = { x: 0, y: 0 }) {
  const m = moodFor(level);
  g.drawImage(skyFor(m, W, H), 0, 0);
  if (m.night) { // a few stars twinkle
    for (let i = 0; i < 14; i++) {
      const k = Math.sin(t / 380 + i * 2.1);
      if (k < 0.4) continue;
      star4(g, rand(i * 5 + 1) * W, rand(i * 3 + 7) * 300, 3 + k * 4);
      g.fillStyle = "#fff8d0"; g.fill();
    }
  }
  const dy = Math.max(0, -cam.y);
  if (!m.noOrb) drawSun(g, t, m.night ? 110 : 800, 96 + dy * 0.02, m); // (the Moon Base has its own planet)
  const tint = m.night ? "#b7aef0" : "#ffffff";
  for (let i = 0; i < 5; i++) {
    const speed = 7 + i * 2.5, span = W + 260;
    const x = ((((i * 233 + 300 + (t / 1000) * speed - cam.x * 0.2) % span) + span) % span) - 130;
    cloud(g, x, 52 + (i % 3) * 46 + dy * (0.05 + i * 0.01), 0.75 + (i % 3) * 0.18, t, i, tint);
  }
  for (const [layer, par, top] of [[0, 0.12, 230], [1, 0.3, 300]]) {
    const c = hillsFor(m, layer, W);
    const y = top + dy * (layer ? 0.18 : 0.1);
    if (y > H) continue;
    const ox = ((-cam.x * par) % W + W) % W;
    g.drawImage(c, ox - W, y); g.drawImage(c, ox, y);
    // aerial haze, so the play layer pops off the backdrop
    g.save(); g.globalAlpha = layer ? 0.16 : 0.32; g.fillStyle = m.sky[1]; g.fillRect(0, y, W, H - y); g.restore();
  }
}

// ---------------------------------------------------------------- platforms
// Chunky outlined blocks: a dirt (or cookie, ice, steel, moon rock…) body with a bubbly
// grass / frosting cap, drips, flowers and checkers. Cached per level at world size.
let platScene = null;
function platsFor(W, H, platforms, m) {
  if (platScene && platScene.platforms === platforms && platScene.m === m) return platScene;
  let right = W, top = 0;
  for (const [x, y, w] of platforms) { right = Math.max(right, x + w + 40); top = Math.min(top, y - 60); }
  top = Math.floor(top);
  const c = canvas(right, H - top + 40), g = c.getContext("2d");
  g.translate(0, -top);
  platforms.forEach((p, i) => drawPlatform(g, p, i, m));
  platScene = { platforms, m, top, c };
  return platScene;
}

function drawPlatform(g, [x, y, w, h], i, m) {
  const big = h > 30;
  const body = big ? m.body[0] : m.body[1];
  const cap = big ? m.capBig : m.caps[i % m.caps.length];
  const capH = big ? 16 : 11, r = big ? 10 : Math.min(9, h / 2);
  // soft drop shadow
  g.fillStyle = "rgba(20,8,40,.22)"; rrect(g, x + 5, y + 7, w, big ? h : h + 2, r); g.fill();
  // body
  rrect(g, x, y, w, big ? h + 12 : h, r);
  const gr = g.createLinearGradient(0, y, 0, y + (big ? Math.min(h, 120) : h));
  gr.addColorStop(0, shade(body, 0.12)); gr.addColorStop(1, shade(body, -0.22));
  inked(g, gr, 4);
  g.save(); rrect(g, x, y, w, big ? h + 12 : h, r); g.clip();
  if (big && !m.ice) { // checkerboard soil
    g.fillStyle = "rgba(0,0,0,.09)";
    for (let cy = y + capH, row = 0; cy < y + h + 12; cy += 20, row++) {
      for (let cx = x + (row % 2) * 20; cx < x + w; cx += 40) g.fillRect(cx, cy, 20, 20);
    }
  }
  if (m.chips) { // chocolate chips / pebbles
    for (let k = 0; k < w / 26; k++) {
      const px = x + 8 + rand(i * 31 + k) * (w - 16), py = y + capH + 4 + rand(i * 17 + k * 3) * Math.max(2, (big ? 60 : h) - capH - 8);
      ellipse(g, px, py, 3.5, 2.6, rand(k) * 3); g.fillStyle = shade(body, -0.45); g.fill();
      circle(g, px - 1, py - 1, 1.2); g.fillStyle = "rgba(255,255,255,.35)"; g.fill();
    }
  }
  if (m.craters) {
    for (let k = 0; k < w / 40; k++) {
      const px = x + 12 + rand(i * 7 + k) * (w - 24), py = y + capH + 6 + rand(i + k * 5) * Math.max(2, (big ? 40 : h) - capH - 10);
      circle(g, px, py, 4 + rand(k + i) * 3); g.fillStyle = shade(body, -0.25); g.fill();
    }
  }
  if (m.ice) { // ice bricks with glints
    g.strokeStyle = shade(body, 0.35); g.lineWidth = 2.5;
    for (let cy = y + capH + 10, row = 0; cy < y + (big ? h : h); cy += 18, row++) {
      g.beginPath(); g.moveTo(x, cy); g.lineTo(x + w, cy); g.stroke();
      for (let cx = x + (row % 2) * 22 + 22; cx < x + w; cx += 44) { g.beginPath(); g.moveTo(cx, cy - 18); g.lineTo(cx, cy); g.stroke(); }
    }
  }
  if (m.bolts) {
    g.fillStyle = shade(body, -0.4);
    for (let bx = x + 10; bx < x + w - 6; bx += 30) for (const by of [y + h - 8]) { circle(g, bx, by, 2.5); g.fill(); }
  }
  // cel shading: highlight on the left, shade at the bottom
  g.fillStyle = "rgba(255,255,255,.22)"; g.fillRect(x, y, 6, big ? h + 12 : h);
  g.fillStyle = "rgba(0,0,0,.16)"; g.fillRect(x, y + (big ? h - 10 : h - 5), w, 20);
  g.restore();
  // the cap, with bubbly drips over the edge
  g.beginPath();
  g.moveTo(x - 3, y + 6);
  g.arcTo(x - 3, y - 3, x + 8, y - 3, 8);
  g.lineTo(x + w - 8, y - 3);
  g.arcTo(x + w + 3, y - 3, x + w + 3, y + 6, 8);
  g.lineTo(x + w + 3, y + capH);
  const step = m.drips ? 13 : 16;
  for (let dx = x + w; dx > x; dx -= step) {
    const len = m.drips && rand(i * 11 + dx) < 0.45 ? 6 + rand(i * 3 + dx) * 10 : 0;
    const x0 = Math.max(x - 3, dx - step);
    g.quadraticCurveTo((dx + x0) / 2, y + capH + 7 + len, x0, y + capH);
  }
  g.lineTo(x - 3, y + capH); g.closePath();
  const cg = g.createLinearGradient(0, y - 3, 0, y + capH + 8);
  cg.addColorStop(0, shade(cap, 0.3)); cg.addColorStop(1, shade(cap, -0.12));
  inked(g, cg, 4);
  // gloss line along the cap
  g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = 3; g.lineCap = "round";
  g.beginPath(); g.moveTo(x + 8, y + 2); g.lineTo(x + Math.min(w - 8, 8 + w * 0.35), y + 2); g.stroke();
  circle(g, x + Math.min(w - 6, 16 + w * 0.35), y + 2, 1.8); g.fillStyle = "rgba(255,255,255,.75)"; g.fill();
  if (m.sprinkles) {
    for (let k = 0; k < w / 12; k++) {
      const sx = x + 6 + rand(i * 5 + k) * (w - 12), sy = y + 3 + rand(i * 9 + k) * (capH - 4);
      g.save(); g.translate(sx, sy); g.rotate(rand(k * 3 + i) * 3);
      g.fillStyle = CANDY[k % CANDY.length]; g.fillRect(-3, -1, 6, 2.5); g.restore();
    }
  }
  // grass tufts, flowers and toadstools on top of the big ground slabs
  if (big && !m.ice && !m.bolts) {
    for (let k = 0; k < w / 70; k++) {
      const fx = x + 14 + rand(i * 19 + k * 7) * (w - 28), kind = Math.floor(rand(i + k * 13) * 3);
      if (kind === 0) {
        g.strokeStyle = K; g.lineWidth = 3; g.beginPath(); g.moveTo(fx, y - 2); g.lineTo(fx, y - 12); g.stroke();
        const fc = CANDY[(i + k) % CANDY.length];
        for (let q = 0; q < 5; q++) { const a = (q / 5) * Math.PI * 2; circle(g, fx + Math.cos(a) * 4.5, y - 14 + Math.sin(a) * 4.5, 3.6); inked(g, fc, 2.5); }
        circle(g, fx, y - 14, 3); inked(g, "#fff3a0", 2);
      } else if (kind === 1) {
        g.beginPath(); g.moveTo(fx - 7, y - 1); g.lineTo(fx - 4, y - 11); g.lineTo(fx - 1, y - 3); g.lineTo(fx + 2, y - 13); g.lineTo(fx + 5, y - 2); g.lineTo(fx + 8, y - 9); g.lineTo(fx + 9, y - 1); g.closePath();
        inked(g, shade(cap, -0.1), 2.5);
      } else {
        g.fillStyle = "#fff3e0"; g.strokeStyle = K; g.lineWidth = 2.5;
        g.fillRect(fx - 3, y - 9, 6, 8); g.strokeRect(fx - 3, y - 9, 6, 8);
        g.beginPath(); g.arc(fx, y - 9, 9, Math.PI, 0); g.closePath(); inked(g, "#ff4d5e", 2.5);
        g.fillStyle = "#ffffff"; circle(g, fx - 4, y - 13, 1.8); g.fill(); circle(g, fx + 3, y - 15, 1.5); g.fill();
      }
    }
  }
}

export function drawPlatforms(g, t, W, H, level) {
  const m = moodFor(level), ps = platsFor(W, H, level.platforms, m);
  g.drawImage(ps.c, 0, ps.top);
  // twinkles on the caps now and then
  level.platforms.forEach(([x, y, w], i) => {
    const k = ((t / 1700 + rand(i) * 9) % 3);
    if (k > 0.5) return;
    const s = Math.sin((k / 0.5) * Math.PI);
    star4(g, x + 10 + rand(i * 3 + Math.floor(t / 5100)) * (w - 20), y + 2, 2 + s * 6);
    g.fillStyle = "#ffffff"; g.fill();
  });
}

// ---------------------------------------------------------------- pits and lava
// Gooey liquid between x0 and x1 with its surface at y: a wobbly outlined top, a rim
// light, a deep gradient, and outlined bubbles that rise and pop.
export function drawLiquid(g, x0, x1, y, bottom, t, [hot, glint, deep]) {
  const [r, gg, b] = rgb(hot);
  const glow = g.createLinearGradient(0, y - 120, 0, y);
  glow.addColorStop(0, `rgba(${r},${gg},${b},0)`); glow.addColorStop(1, `rgba(${r},${gg},${b},.4)`);
  g.fillStyle = glow; g.fillRect(x0, y - 120, x1 - x0, 120);
  const surf = (x) => y + Math.sin(x / 28 + t / 360) * 5 + Math.sin(x / 11 - t / 200) * 2;
  g.beginPath(); g.moveTo(x0, bottom);
  for (let x = x0; x <= x1; x += 6) g.lineTo(x, surf(x));
  g.lineTo(x1, surf(x1)); g.lineTo(x1, bottom); g.closePath();
  const gr = g.createLinearGradient(0, y - 6, 0, Math.min(bottom, y + 160));
  gr.addColorStop(0, hot); gr.addColorStop(1, deep);
  g.fillStyle = gr; g.fill();
  g.save(); g.beginPath(); g.rect(x0, y - 20, x1 - x0, bottom - y + 20); g.clip();
  g.strokeStyle = shade(glint, 0.3); g.lineWidth = 4; g.globalAlpha = 0.8;
  g.beginPath(); for (let x = x0; x <= x1; x += 6) g.lineTo(x, surf(x) + 6); g.stroke();
  g.globalAlpha = 1;
  g.strokeStyle = K; g.lineWidth = 4; g.lineJoin = "round";
  g.beginPath(); for (let x = x0; x <= x1; x += 6) g.lineTo(x, surf(x)); g.stroke();
  for (let x = x0 + 12; x < x1 - 8; x += 37) { // bubbles
    const k = (t / 1100 + rand(x) * 7) % 1, bx = x + Math.sin(t / 300 + x) * 4, by = surf(bx) + 26 - k * 40;
    if (k > 0.85) { star4(g, bx, surf(bx) - 4, 4 + (k - 0.85) * 40); g.fillStyle = glint; g.fill(); continue; } // pop!
    circle(g, bx, by, 3 + k * 5); g.lineWidth = 2.5; g.strokeStyle = K; g.stroke(); g.fillStyle = glint; g.fill();
    circle(g, bx - 1.5, by - 1.5, 1.2); g.fillStyle = "#ffffff"; g.fill();
  }
  g.restore();
}

// ---------------------------------------------------------------- weather: soap bubbles
const bubbles = Array.from({ length: 16 }, (_, i) => ({ x: rand(i * 5) * 960, y: rand(i * 9) * 540, r: 5 + rand(i * 3) * 9, v: 14 + rand(i * 7) * 22 }));
export function drawBubbles(g, t, dt, W, H) {
  g.save();
  for (const [i, b] of bubbles.entries()) {
    b.y -= b.v * dt;
    if (b.y < -20) { b.y = H + 20; b.x = Math.random() * W; }
    const x = b.x + Math.sin(t / 900 + i) * 14;
    g.globalAlpha = 0.55;
    circle(g, x, b.y, b.r); g.lineWidth = 2.5; g.strokeStyle = `hsl(${(t / 20 + i * 40) % 360}, 90%, 75%)`; g.stroke();
    g.globalAlpha = 0.18; g.fillStyle = "#ffffff"; g.fill();
    g.globalAlpha = 0.9; circle(g, x - b.r * 0.4, b.y - b.r * 0.4, b.r * 0.22); g.fill();
  }
  g.restore();
}

// Little dust puffs: kicked up by running feet and landings (world coordinates).
const puffs = [];
export function puff(x, y, n = 1, spread = 1) {
  for (let i = 0; i < n; i++) {
    puffs.push({ x, y, vx: (Math.random() - 0.5) * 70 * spread, vy: -10 - Math.random() * 30, r: 4 + Math.random() * 4, life: 0.45 + Math.random() * 0.2, age: 0 });
  }
  if (puffs.length > 120) puffs.splice(0, puffs.length - 120);
}
export function drawPuffs(g, dt) {
  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i];
    p.age += dt;
    if (p.age > p.life) { puffs.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92;
    const k = p.age / p.life;
    g.globalAlpha = 1 - k;
    circle(g, p.x, p.y, p.r * (1 + k)); g.lineWidth = 3; g.strokeStyle = K; g.stroke();
    g.fillStyle = "#ffffff"; g.fill();
    g.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- pickups
export function drawCoin(g, x, y, t, gold, pop) {
  const spin = Math.cos(t / 380 + x * 0.05);
  const sx = Math.max(0.18, Math.abs(spin)) * pop, r = gold ? 17 : 13;
  g.save(); g.translate(x, y);
  if (gold) { // rainbow coin: glow, orbiting twinkles
    g.globalAlpha = 0.3 + 0.15 * Math.sin(t / 150);
    circle(g, 0, 0, 30); g.fillStyle = "#fff6b0"; g.fill(); g.globalAlpha = 1;
    for (let k = 0; k < 4; k++) {
      const a = t / 500 + k * Math.PI / 2;
      star4(g, Math.cos(a) * 28, Math.sin(a) * 28, 6 + 2 * Math.sin(t / 120 + k));
      g.fillStyle = CANDY[k]; g.fill();
    }
  }
  g.scale(sx, pop);
  if (Math.abs(spin) < 0.5) { // the coin's edge shows while it turns
    rrect(g, -r - 3 * Math.sign(spin || 1), -r, 2 * r, 2 * r, r); g.fillStyle = "#c27a00"; g.fill();
  }
  circle(g, 0, 0, r);
  const gr = g.createRadialGradient(-r * 0.35, -r * 0.4, 1, 0, 0, r);
  if (gold) { gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.35, "#ffe14a"); gr.addColorStop(1, "#ff8a1f"); }
  else { gr.addColorStop(0, "#fff7c0"); gr.addColorStop(0.5, "#ffd23a"); gr.addColorStop(1, "#f0a000"); }
  inked(g, gr, 4);
  if (gold) { // rainbow ring
    for (let k = 0; k < 6; k++) {
      g.beginPath(); g.arc(0, 0, r - 4, (k / 6) * Math.PI * 2 + t / 600, ((k + 1) / 6) * Math.PI * 2 + t / 600);
      g.strokeStyle = ["#ff4d5e", "#ff9a2e", "#ffd23a", "#8fe03c", "#3fc4ff", "#9a5cff"][k]; g.lineWidth = 3.5; g.stroke();
    }
  } else { circle(g, 0, 0, r - 4); g.strokeStyle = "#e08a00"; g.lineWidth = 2; g.stroke(); }
  if (Math.abs(spin) > 0.4) {
    g.save(); g.scale(0.5, 0.5); starPath(g, gold ? 17 : 13, 0.5); g.restore();
    g.fillStyle = gold ? "#ffffff" : "#fff0a0"; g.fill(); g.strokeStyle = "#d07a00"; g.lineWidth = 1.5; g.stroke();
  }
  g.beginPath(); g.arc(0, 0, r - 2.5, Math.PI * 1.05, Math.PI * 1.45); g.strokeStyle = "rgba(255,255,255,.9)"; g.lineWidth = 3; g.lineCap = "round"; g.stroke();
  g.restore();
}

// ---------------------------------------------------------------- players
const ACCESSORIES = ["propeller", "bunny", "sprout", "cat", "party", "bow"];
function hashOf(s) { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); }

function glove(g, x, y, r = 6.5) {
  circle(g, x, y, r);
  const gr = g.createRadialGradient(x - 2, y - 2, 1, x, y, r);
  gr.addColorStop(0, "#ffffff"); gr.addColorStop(1, "#d8def5");
  inked(g, gr, 3.5);
}
function shoe(g, x, y, f, col) {
  ellipse(g, x + f * 2.5, y - 5, 9.5, 6); inked(g, col, 3.5);
  g.fillStyle = "#ffffff"; g.fillRect(x + f * 2.5 - 8, y - 2.5, 16, 2.5);
  circle(g, x + f * 5, y - 8, 1.8); g.fill();
}

// Webcam face (or a cartoon / robot face) inside a glossy round helmet.
function drawFace(g, p, t, o, hy, hr) {
  const C = p.color;
  circle(g, 0, hy, hr);
  inked(g, C, 4.5);
  const fr = hr - 4;
  g.save();
  circle(g, 0, hy, fr); g.clip();
  const v = o.face, look = (p.f || 1) * 2.2;
  const stun = p.s === "stun";
  if (v && v.readyState >= 2 && v.videoWidth) {
    const s = Math.min(v.videoWidth, v.videoHeight);
    g.save(); g.translate(0, hy); if (o.mirror) g.scale(-1, 1);
    g.filter = "saturate(1.35) contrast(1.08)"; // punchier, more cartoony colours (ignored where unsupported)
    g.drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, -fr, -fr, fr * 2, fr * 2);
    g.restore();
    g.fillStyle = "rgba(255,180,120,.12)"; g.fillRect(-fr, hy - fr, fr * 2, fr * 2); // warm it up a touch
  } else if (o.bot) {
    const gr = g.createLinearGradient(0, hy - fr, 0, hy + fr);
    gr.addColorStop(0, "#eef2fa"); gr.addColorStop(1, "#98a2b8");
    g.fillStyle = gr; g.fillRect(-fr, hy - fr, fr * 2, fr * 2);
    rrect(g, -fr + 3, hy - 9, fr * 2 - 6, 14, 6); inked(g, "#2a2450", 3);
    for (const s of [-1, 1]) {
      const ex = s * 7 + look, ey = hy - 2;
      if (stun) {
        g.strokeStyle = "#ffd23a"; g.lineWidth = 2.5;
        g.beginPath(); g.moveTo(ex - 3, ey - 3); g.lineTo(ex + 3, ey + 3); g.moveTo(ex + 3, ey - 3); g.lineTo(ex - 3, ey + 3); g.stroke();
      } else {
        circle(g, ex, ey, 4); g.fillStyle = Math.sin(t / 300 + p.x) > 0.95 ? "#2a2450" : "#5fffc8"; g.fill();
        circle(g, ex - 1, ey - 1.5, 1.3); g.fillStyle = "#ffffff"; g.fill();
      }
    }
    g.fillStyle = "#2a2450"; for (let k = -6; k <= 6; k += 4) g.fillRect(k - 1, hy + 9, 2.5, 5);
  } else { // cartoon face: googly eyes, open grin, blush
    g.fillStyle = shade(C, 0.72); g.fillRect(-fr, hy - fr, fr * 2, fr * 2);
    const jig = Math.max(-2, Math.min(2, (p.vy || 0) / 300));
    for (const s of [-1, 1]) {
      const ex = s * 7 + look * 0.6, ey = hy - 4;
      ellipse(g, ex, ey, 5.5, 7); inked(g, "#ffffff", 2.5);
      if (stun) {
        g.strokeStyle = K; g.lineWidth = 1.8; g.beginPath();
        for (let a = 0; a < 12; a += 0.5) g.lineTo(ex + Math.cos(a + t / 80) * a * 0.33, ey + Math.sin(a + t / 80) * a * 0.33);
        g.stroke();
      } else if ((t + hashOf(p.id) * 13) % 3800 < 130) {
        g.fillStyle = K; g.fillRect(ex - 4, ey - 1, 8, 2.5);
      } else {
        circle(g, ex + look * 0.7, ey + 1 + jig, 2.8); g.fillStyle = K; g.fill();
        circle(g, ex + look * 0.7 - 1, ey + jig, 1); g.fillStyle = "#ffffff"; g.fill();
      }
    }
    if (stun) { g.strokeStyle = K; g.lineWidth = 2.5; g.beginPath(); for (let k = -6; k <= 6; k += 2) g.lineTo(k + look * 0.5, hy + 10 + (k % 4 ? 1.5 : -1.5)); g.stroke(); }
    else {
      g.beginPath(); g.arc(look * 0.5, hy + 6, 7, 0.1 * Math.PI, 0.9 * Math.PI); g.closePath();
      inked(g, "#9a1f3a", 2.5);
      ellipse(g, look * 0.5, hy + 11, 3.5, 2); g.fillStyle = "#ff7a9a"; g.fill();
    }
    g.fillStyle = "rgba(255,90,120,.45)";
    for (const s of [-1, 1]) { ellipse(g, s * 12, hy + 5, 3.5, 2.2); g.fill(); }
  }
  g.restore();
  // glossy helmet highlight
  g.beginPath(); g.arc(0, hy, hr - 6, Math.PI * 1.1, Math.PI * 1.45);
  g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = 3.5; g.lineCap = "round"; g.stroke();
  circle(g, -hr * 0.28, hy - hr * 0.72, 1.8); g.fillStyle = "rgba(255,255,255,.8)"; g.fill();
}

function drawAccessory(g, p, t, hy, hr, bot) {
  const C = p.color, top = hy - hr;
  if (bot) {
    g.strokeStyle = K; g.lineWidth = 3; g.beginPath(); g.moveTo(0, top); g.lineTo(0, top - 12); g.stroke();
    circle(g, 0, top - 15, 5); inked(g, Math.sin(t / 200 + p.x) > 0 ? "#ff4d5e" : "#ffd23a", 3);
    for (const s of [-1, 1]) { circle(g, s * hr, hy, 4.5); inked(g, "#b8c0d4", 3); }
    return;
  }
  const kind = ACCESSORIES[hashOf(p.id) % ACCESSORIES.length];
  const sway = Math.sin(t / 260 + hashOf(p.id)) * 0.12 - (p.vx || 0) / 4000;
  if (kind === "propeller") {
    g.beginPath(); g.arc(0, top + 8, 15, Math.PI, 0); g.closePath(); inked(g, "#ffd23a", 3.5);
    g.save(); g.beginPath(); g.arc(0, top + 8, 15, Math.PI, 0); g.closePath(); g.clip();
    g.fillStyle = C; g.fillRect(-5, top - 10, 10, 20); g.restore();
    g.strokeStyle = K; g.lineWidth = 3; g.beginPath(); g.moveTo(0, top - 7); g.lineTo(0, top - 14); g.stroke();
    const spin = Math.cos(t / 45);
    ellipse(g, 0, top - 15, 14 * Math.abs(spin) + 1, 3.5); inked(g, "#ff4d5e", 2.5);
    circle(g, 0, top - 15, 2.5); inked(g, "#ffffff", 2);
  } else if (kind === "bunny") {
    for (const s of [-1, 1]) {
      g.save(); g.translate(s * 8, top + 4); g.rotate(s * 0.25 + sway * (s > 0 ? 2 : 1));
      ellipse(g, 0, -16, 6.5, 17); inked(g, C, 3.5);
      ellipse(g, 0, -15, 3, 12); g.fillStyle = "#ffb3cf"; g.fill();
      g.restore();
    }
  } else if (kind === "sprout") {
    g.save(); g.translate(0, top + 2); g.rotate(sway * 1.5);
    g.strokeStyle = K; g.lineWidth = 5; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(-2, -8, 0, -14); g.stroke();
    g.strokeStyle = "#5fd04a"; g.lineWidth = 2.5; g.stroke();
    for (const s of [-1, 1]) { ellipse(g, s * 8, -16, 9, 5, s * -0.5); inked(g, "#7fe04a", 3); }
    g.restore();
  } else if (kind === "cat") {
    for (const s of [-1, 1]) {
      g.beginPath(); g.moveTo(s * 6, top + 6); g.lineTo(s * 16, top - 10); g.lineTo(s * 20, top + 10); g.closePath();
      inked(g, C, 3.5);
      g.beginPath(); g.moveTo(s * 9, top + 5); g.lineTo(s * 15, top - 4); g.lineTo(s * 17, top + 7); g.closePath();
      g.fillStyle = "#ffb3cf"; g.fill();
    }
  } else if (kind === "party") {
    g.save(); g.translate(6, top + 6); g.rotate(0.25 + sway * 0.5);
    g.beginPath(); g.moveTo(-11, 0); g.lineTo(0, -28); g.lineTo(11, 0); g.closePath(); inked(g, "#3fc4ff", 3.5);
    g.save(); g.beginPath(); g.moveTo(-11, 0); g.lineTo(0, -28); g.lineTo(11, 0); g.closePath(); g.clip();
    g.fillStyle = C; for (let k = -20; k < 4; k += 9) g.fillRect(-12, k, 24, 4); g.restore();
    circle(g, 0, -29, 5); inked(g, "#ffd23a", 3);
    g.restore();
  } else { // bow
    g.save(); g.translate(hr * 0.55, top + 6); g.rotate(0.3 + sway);
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(0, 0); g.lineTo(s * 14, -9); g.lineTo(s * 14, 9); g.closePath(); inked(g, "#ff6fc0", 3.5); }
    circle(g, 0, 0, 5); inked(g, "#ff9ad5", 3);
    g.restore();
  }
}

// Just the head (helmet, face and hat) at (x, y) with radius r: the games seen from above
// and the quiz show (arcade.js) use it.
export function drawHead(g, p, t, o, x, y, r) {
  g.save();
  g.translate(x, y);
  const k = r / 24;
  g.scale(k, k);
  drawFace(g, p, t, o, 0, 24);
  drawAccessory(g, p, t, 0, 24, o.bot);
  g.restore();
}

// Draw a cartoon buddy with its feet at (p.x, p.y + 25).
// o: {face: <video>|null, mirror, bot, squash, king, ghost}
export function drawPlayer(g, p, t, o) {
  const C = p.color, run = p.s === "run", air = p.s === "air", stun = p.s === "stun";
  const ph = t / 70;
  const sq = o.squash || 0;
  const stretch = air ? Math.min(0.16, Math.abs(p.vy || 0) / 3200) : 0;
  const sx = 1 + sq * 0.32 - stretch * 0.5, sy = 1 - sq * 0.36 + stretch;
  // dust: landings and running feet
  if (!o.ghost) {
    if (sq > 0.94) puff(p.x, p.y + 23, 5, 1.6);
    else if (run && Math.random() < 0.16) { const b = puffs.length; puff(p.x - (p.f || 1) * 10, p.y + 23); if (puffs[b]) puffs[b].vx = -(p.f || 1) * 30; }
  }
  g.save();
  g.translate(p.x, p.y + 25);
  g.fillStyle = "rgba(20,8,40,.22)"; ellipse(g, 0, 1, 18 * sx, 4.5); g.fill();
  if (run && Math.abs(p.vx || 0) > 240) { // speed lines
    g.strokeStyle = "rgba(255,255,255,.8)"; g.lineWidth = 3; g.lineCap = "round";
    for (const [dy, len] of [[-38, 14], [-26, 20], [-14, 12]]) {
      const x0 = -(p.f || 1) * (24 + (t / 6 + dy) % 10);
      g.beginPath(); g.moveTo(x0, dy); g.lineTo(x0 - (p.f || 1) * len, dy); g.stroke();
    }
  }
  g.scale(sx, sy);
  if (o.ghost) { // out: a little halo
    ellipse(g, 0, -84 + Math.sin(t / 300) * 2, 13, 4); g.strokeStyle = "#ffe14a"; g.lineWidth = 3.5; g.stroke();
  }
  const f = p.f || 1, dark = shade(C, -0.45);
  // feet
  for (const s of [-1, 1]) {
    const a = ph + (s > 0 ? Math.PI : 0);
    let fx = s * 8, fy = 0;
    if (run) { fx += Math.cos(a) * 7 * f; fy = -Math.max(0, Math.sin(a)) * 7; }
    if (air) { fx = s * 7 - f * 3; fy = s > 0 ? -1 : -4; }
    shoe(g, fx, fy, f, dark);
  }
  g.rotate(Math.max(-0.16, Math.min(0.16, (p.vx || 0) / 1700)));
  g.translate(0, run ? -Math.abs(Math.sin(ph)) * 3 : Math.sin(t / 520 + hashOf(p.id)) * 0.8);
  // hands: floating gloves (no arms, cartoon style)
  const hand = (s) => {
    if (air) return [s * 21, -42 + Math.sin(t / 90 + s) * 2];
    if (run) return [s * 18 + Math.cos(ph + (s > 0 ? 0 : Math.PI)) * 7 * f, -22 - Math.abs(Math.sin(ph + s)) * 4];
    if (stun) return [s * 20, -30 + Math.sin(t / 60 + s) * 4];
    return [s * 19, -20 + Math.sin(t / 420 + s) * 1.5];
  };
  const [bx, by] = hand(-f);
  glove(g, bx, by);
  // body: a glossy jelly bean
  ellipse(g, 0, -22, 16, 15.5);
  const gr = g.createRadialGradient(-6, -30, 2, 0, -22, 19);
  gr.addColorStop(0, shade(C, 0.5)); gr.addColorStop(0.55, C); gr.addColorStop(1, shade(C, -0.3));
  inked(g, gr, 4);
  ellipse(g, f * 3, -17, 8.5, 7.5); g.fillStyle = "rgba(255,255,255,.4)"; g.fill();
  circle(g, -8, -30, 2.4); g.fillStyle = "rgba(255,255,255,.85)"; g.fill();
  const [hx, hy2] = hand(f);
  glove(g, hx, hy2);
  // head
  const hy = -55, hr = 24;
  drawFace(g, p, t, o, hy, hr);
  if (o.king) {
    g.save(); g.translate(0, hy - hr - 8 + Math.sin(t / 150) * 2); g.scale(0.85, 0.85); drawCrown(g, t); g.restore();
  } else drawAccessory(g, p, t, hy, hr, o.bot);
  if (stun) { // birdies… well, stars
    for (let k = 0; k < 3; k++) {
      const a = t / 180 + (k * Math.PI * 2) / 3;
      star4(g, Math.cos(a) * 26, hy - hr - 6 + Math.sin(a) * 6, 7);
      inked(g, "#ffe14a", 2.5);
    }
  }
  g.restore();
}

// Name tag: a rounded pill (crisp).
export function drawTag(g, label, x, y, color, me) {
  crisp(g, (m) => {
    m.font = `900 13px ${FONT}`;
    const w = m.measureText(label).width + 20;
    rrect(m, x - w / 2, y - 14, w, 20, 10);
    m.fillStyle = "rgba(20,8,40,.35)"; m.save(); m.translate(1.5, 2.5); m.fill(); m.restore();
    rrect(m, x - w / 2, y - 14, w, 20, 10);
    inked(m, me ? "#ffe14a" : "#ffffff", 2.5);
    circle(m, x - w / 2 + 8, y - 4, 3.5); m.fillStyle = color; m.fill();
    m.fillStyle = K; m.textAlign = "center"; m.fillText(label, x + 4, y + 1);
  });
}

// ---------------------------------------------------------------- props
export function drawCrown(g, t = 0) {
  g.beginPath();
  g.moveTo(-20, 10); g.lineTo(-23, -10); g.lineTo(-10, -1); g.lineTo(0, -17); g.lineTo(10, -1); g.lineTo(23, -10); g.lineTo(20, 10); g.closePath();
  const gr = g.createLinearGradient(0, -17, 0, 10);
  gr.addColorStop(0, "#fff3a0"); gr.addColorStop(0.5, "#ffd23a"); gr.addColorStop(1, "#f09a00");
  inked(g, gr, 4);
  for (const [x, y] of [[-23, -12], [0, -19], [23, -12]]) { circle(g, x, y, 3.5); inked(g, "#ffffff", 2.5); }
  for (const [x, c] of [[-10, "#ff4d5e"], [0, "#3fc4ff"], [10, "#8fe03c"]]) { circle(g, x, 4, 3.2); inked(g, c, 2); }
  g.strokeStyle = "rgba(255,255,255,.8)"; g.lineWidth = 2.5; g.beginPath(); g.moveTo(-15, 6); g.lineTo(-15, -2); g.stroke();
  if (Math.sin(t / 300) > 0.6) { star4(g, 14, -8, 6); g.fillStyle = "#ffffff"; g.fill(); }
}

// Classic cartoon bomb; when it's about to pop it swells, flashes and glares at you.
export function drawBomb(g, x, y, t, hot) {
  g.save(); g.translate(x, y);
  g.rotate(Math.sin(t / (hot ? 25 : 80)) * (hot ? 0.28 : 0.1));
  if (hot) { const k = 1 + 0.16 * Math.abs(Math.sin(t / 60)); g.scale(k, k); }
  const red = hot && Math.floor(t / 90) % 2;
  circle(g, 0, 0, 14);
  const gr = g.createRadialGradient(-5, -6, 1, 0, 0, 15);
  gr.addColorStop(0, red ? "#ff8a8a" : "#6a6a90"); gr.addColorStop(1, red ? "#c01830" : "#1a1830");
  inked(g, gr, 4);
  ellipse(g, -5, -6, 4, 2.6, -0.6); g.fillStyle = "rgba(255,255,255,.85)"; g.fill();
  rrect(g, -5, -19, 10, 7, 2); inked(g, "#9aa0b8", 3);
  g.strokeStyle = K; g.lineWidth = 5; g.lineCap = "round";
  g.beginPath(); g.moveTo(0, -18); g.quadraticCurveTo(8, -26, 3, -32); g.stroke();
  g.strokeStyle = "#e8b070"; g.lineWidth = 2.5; g.stroke();
  const sp = 5 + Math.sin(t / 40) * 2 + (hot ? 3 : 0);
  star4(g, 3, -33, sp + 3); g.fillStyle = "#ff9a2e"; g.fill();
  star4(g, 3, -33, sp); g.fillStyle = "#fff3a0"; g.fill();
  if (hot) { // angry eyes
    for (const s of [-1, 1]) {
      ellipse(g, s * 5, 1, 3.2, 4); g.fillStyle = "#ffffff"; g.fill();
      circle(g, s * 5, 2, 1.6); g.fillStyle = K; g.fill();
      g.strokeStyle = "#ffffff"; g.lineWidth = 2; g.beginPath(); g.moveTo(s * 9, -5); g.lineTo(s * 2, -2); g.stroke();
    }
  }
  g.restore();
}

// KA-BOOM: a jagged starburst with puffy smoke and a comic word.
export function drawBoom(g, b, t) {
  const k = Math.min(1, (t - b.born) / 700);
  g.save(); g.translate(b.x, b.y - 20);
  g.globalAlpha = Math.min(1, (1 - k) * 2);
  for (let i = 0; i < 7; i++) { // smoke
    const a = i * 0.9 + b.x, d = 30 + k * 70;
    circle(g, Math.cos(a) * d, Math.sin(a) * d * 0.7 - k * 20, 14 + k * 16); inked(g, "#e6e0f0", 4);
  }
  const s = k < 0.2 ? 0.4 + (k / 0.2) * 0.8 : 1.2 - (k - 0.2) * 0.25;
  g.rotate(Math.sin(b.x) * 0.2);
  for (const [r, col] of [[80, "#ff4d5e"], [58, "#ff9a2e"], [38, "#ffe14a"]]) {
    g.beginPath();
    for (let i = 0; i <= 18; i++) { const a = (i / 18) * Math.PI * 2, rr = (i % 2 ? r * 0.6 : r) * s; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    g.closePath(); inked(g, col, 4.5);
  }
  crisp(g, (m) => { m.rotate(-0.12); text(m, "KA-BOOM!", 0, 10, { px: Math.round(26 * s), color: "#ffffff" }); });
  g.restore();
}

// Mystery block: a glossy jelly cube with a bobbing "?" (golden "!" when lucky).
export function drawQBlock(g, x, y, t, lucky, pop = 1) {
  const s = 36 * pop;
  g.save(); g.translate(x, y);
  if (lucky) {
    g.globalAlpha = 0.35 + 0.2 * Math.sin(t / 150); circle(g, 0, 0, 34); g.fillStyle = "#fff3b0"; g.fill(); g.globalAlpha = 1;
    for (let k = 0; k < 3; k++) { const a = t / 500 + k * 2.1; star4(g, Math.cos(a) * 30, Math.sin(a) * 30, 6); g.fillStyle = "#ffffff"; g.fill(); }
  }
  g.scale(1 + Math.sin(t / 200 + x) * 0.03, 1 - Math.sin(t / 200 + x) * 0.03);
  rrect(g, -s / 2, -s / 2, s, s, 8 * pop);
  const gr = g.createLinearGradient(0, -s / 2, 0, s / 2);
  if (lucky) { gr.addColorStop(0, "#fff3a0"); gr.addColorStop(1, "#ff9a1f"); }
  else { gr.addColorStop(0, "#c89aff"); gr.addColorStop(1, "#7a3cff"); }
  inked(g, gr, 4);
  if (pop >= 1) {
    rrect(g, -s / 2 + 4, -s / 2 + 3, s - 8, 6, 3); g.fillStyle = "rgba(255,255,255,.5)"; g.fill();
    g.fillStyle = lucky ? "#c06a00" : "#4a1fa8";
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { circle(g, dx * 12, dy * 12, 2); g.fill(); }
    const wob = Math.sin(t / 250 + x) * 2;
    crisp(g, (m) => text(m, lucky ? "!" : "?", 0, 9 + wob * 0.5, { px: 24, color: lucky ? "#ffffff" : "#ffe14a" }));
  }
  g.restore();
}

// A smiling star with rosy cheeks.
export function drawStar(g, x, y, t, r) {
  g.save(); g.translate(x, y); g.rotate(Math.sin(t / 300) * 0.15);
  starPath(g, r, 0.5);
  const gr = g.createRadialGradient(-r * 0.3, -r * 0.35, 1, 0, 0, r);
  gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.35, "#ffe14a"); gr.addColorStop(1, "#ffa41f");
  g.lineJoin = "round"; inked(g, gr, 4);
  g.fillStyle = K;
  for (const s of [-1, 1]) { ellipse(g, s * r * 0.2, -r * 0.08, r * 0.08, r * 0.15); g.fill(); }
  g.strokeStyle = K; g.lineWidth = 2.5; g.beginPath(); g.arc(0, r * 0.12, r * 0.14, 0.15, Math.PI - 0.15); g.stroke();
  g.fillStyle = "rgba(255,90,120,.5)";
  for (const s of [-1, 1]) { ellipse(g, s * r * 0.36, r * 0.12, r * 0.1, r * 0.06); g.fill(); }
  g.restore();
}

// Falling pianos (the toon stand-in for pencils). The bottom edge is at y.
export function drawPiano(g, x, y, t, heavy) {
  g.save(); g.translate(x, y);
  g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = 3; g.lineCap = "round"; // motion lines
  for (const dx of [-12, 0, 12]) { g.beginPath(); g.moveTo(dx, -50 - Math.abs(dx)); g.lineTo(dx, -70 - Math.abs(dx) - (heavy ? 16 : 0)); g.stroke(); }
  g.rotate(Math.sin(t / 120 + x) * 0.06);
  const body = heavy ? "#9a5cff" : "#ff4d5e";
  for (const s of [-1, 1]) { g.fillStyle = K; g.fillRect(s * 13 - 3, -8, 6, 8); }
  rrect(g, -18, -44, 36, 37, 5); inked(g, body, 4);
  rrect(g, -18, -44, 36, 8, 4); g.fillStyle = shade(body, 0.3); g.fill();
  rrect(g, -15, -22, 30, 8, 1); inked(g, "#ffffff", 2.5);
  g.fillStyle = K; for (const kx of [-10, -5, 3, 8]) g.fillRect(kx, -22, 2.5, 4.5);
  g.fillStyle = "rgba(255,255,255,.45)"; g.fillRect(-14, -34, 4, 9);
  if (heavy) { circle(g, 0, -38, 4); inked(g, "#ffe14a", 2); }
  g.restore();
}
export function drawWarning(g, x, t) {
  const k = 1 + 0.15 * Math.sin(t / 60);
  g.save(); g.translate(x, 16); g.scale(k, k);
  circle(g, 0, 0, 11); inked(g, "#ff4d5e", 3.5);
  g.restore();
  crisp(g, (m) => text(m, "!", x, 23, { px: 18, color: "#ffffff", shadow: false }));
}

// Comic-panel banner: a striped card with a drop shadow; the words wave letter by letter.
export function drawBanner(g, b, t) {
  g.save();
  g.font = `900 44px ${FONT}`;
  const tw = Math.max(g.measureText(b.text).width + 40, b.sub ? 300 : 0) + 30;
  const th = b.sub ? 104 : 76;
  g.rotate(-0.03 + Math.sin(t / 300) * 0.012);
  rrect(g, -tw / 2 + 6, -th / 2 + 8, tw, th, 22); g.fillStyle = "rgba(20,8,40,.4)"; g.fill();
  rrect(g, -tw / 2, -th / 2, tw, th, 22);
  const col = isHex(b.color) ? b.color : "#ffd23a";
  const gr = g.createLinearGradient(0, -th / 2, 0, th / 2);
  gr.addColorStop(0, shade(col, 0.35)); gr.addColorStop(1, shade(col, -0.12));
  inked(g, gr, 6);
  g.save(); rrect(g, -tw / 2, -th / 2, tw, th, 22); g.clip();
  g.fillStyle = "rgba(255,255,255,.18)";
  for (let sx = -tw / 2 - th + ((t / 25) % 40); sx < tw / 2; sx += 40) {
    g.beginPath(); g.moveTo(sx, th / 2); g.lineTo(sx + 18, th / 2); g.lineTo(sx + 18 + th, -th / 2); g.lineTo(sx + th, -th / 2); g.fill();
  }
  rrect(g, -tw / 2 + 10, -th / 2 + 7, tw - 20, 8, 4); g.fillStyle = "rgba(255,255,255,.45)"; g.fill();
  g.restore();
  crisp(g, (m) => {
    m.font = `900 44px ${FONT}`;
    const chars = [...b.text], widths = chars.map((c) => m.measureText(c).width);
    let x = -widths.reduce((a, w) => a + w, 0) / 2;
    chars.forEach((c, i) => {
      const y = (b.sub ? -2 : 15) + Math.sin(t / 140 + i * 0.7) * 3;
      text(m, c, x + widths[i] / 2, y, { px: 44, color: "#ffffff" });
      x += widths[i];
    });
    if (b.sub) text(m, b.sub, 0, 36, { px: 21, color: "#ffffff" });
  });
  g.restore();
}

// Blob for shapes main.js draws generically (paper path): ink outline, cel rim light/shade.
export function blob(g, path, fill, outline = 3) {
  g.save(); g.translate(2, 3); path(); g.fillStyle = "rgba(20,8,40,.28)"; g.fill(); g.restore();
  path(); g.lineJoin = "round"; g.lineWidth = Math.max(3.5, outline * 1.6); g.strokeStyle = K; g.stroke();
  g.fillStyle = fill; g.fill();
  if (!isHex(fill)) return;
  g.save(); path(); g.clip();
  g.translate(-2, -2.5); path(); g.lineWidth = 5; g.strokeStyle = shade(fill, -0.25); g.stroke();
  g.translate(4, 5); path(); g.lineWidth = 4; g.strokeStyle = shade(fill, 0.45); g.stroke();
  g.restore();
}

