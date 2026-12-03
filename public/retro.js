// Pixel Riot: the 16-bit art theme. A bitmap font, sprites and scene pieces, all drawn
// in code on a 3px grid (one "cell" = P pixels). No image files.
// main.js calls into this module whenever the active theme has `pixel: true`.

export const P = 3;
const K = "#0b0614"; // outline ink
export const NEON = { pink: "#ff2fd0", cyan: "#3df2ff", lime: "#b6ff3d", yellow: "#ffd23f", red: "#ff2d55" };

// ---------------------------------------------------------------- helpers
function rand(seed) { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
const snap = (v) => Math.round(v / P) * P;
function rgb(hex) { const n = parseInt(hex.slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function mix(a, b, k) {
  const A = rgb(a), B = rgb(b);
  return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, "0")).join("");
}
// k > 0 lightens towards white, k < 0 darkens towards black
export const shade = (c, k) => (k < 0 ? mix(c, "#000000", -k) : mix(c, "#ffffff", k));

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}

// Draw a small canvas scaled up with hard pixel edges.
function blit(g, c, x, y, s = P) {
  const was = g.imageSmoothingEnabled;
  g.imageSmoothingEnabled = false;
  g.drawImage(c, Math.round(x), Math.round(y), c.width * s, c.height * s);
  g.imageSmoothingEnabled = was;
}

// Sprites are rows of palette letters ("." is transparent), cached as 1px-per-cell canvases.
const spriteCache = new Map();
function sprite(key, rows, pal) {
  let c = spriteCache.get(key);
  if (c) return c;
  c = canvas(rows[0].length, rows.length);
  const g = c.getContext("2d");
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (pal[ch]) { g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); }
  }));
  spriteCache.set(key, c);
  return c;
}

// ---------------------------------------------------------------- bitmap font
// 5x7 glyphs; each letter of the code is one row as a base-32 digit (bit 4 = leftmost pixel).
const FONT = {"A":"ehhvhhh","B":"uhhuhhu","C":"ehggghe","D":"uhhhhhu","E":"vgguggv","F":"vgguggg",
  "G":"ehgnhhf","H":"hhhvhhh","I":"e44444e","J":"72222ic","K":"hikokih","L":"ggggggv","M":"hrllhhh",
  "N":"hhpljhh","O":"ehhhhhe","P":"uhhuggg","Q":"ehhhlid","R":"uhhukih","S":"fgge11u","T":"v444444",
  "U":"hhhhhhe","V":"hhhhha4","W":"hhhllla","X":"hha4ahh","Y":"hha4444","Z":"v1248gv","0":"ehjlphe",
  "1":"4c4444e","2":"eh1248v","3":"v2421he","4":"26aiv22","5":"vgu11he","6":"68guhhe","7":"v124888",
  "8":"ehhehhe","9":"ehhf12c","!":"4444404","?":"eh12404",".":"00000cc",",":"0000c48",":":"0cc0cc0",
  "'":"4480000","-":"000v000","+":"044v440","×":"0ha4ah0","/":"122488g","(":"2488842",")":"8422248",
  "&":"cik8lid","#":"avaaava","%":"pq248bj","…":"000000l","⬇":"444le40","★":"44veerh","❤":"avvve40",
  "·":"000cc00","\"":"aa00000","<":"248g842",">":"8421248","=":"00v0v00"};
const DIGITS = "0123456789abcdefghijklmnopqrstuv";
const ALIAS = { "—": "-", "–": "-", "−": "-", "⭐": "★", "✦": "★", "❤️": "❤", "’": "'" };
const segmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter() : null;
const graphemes = (s) => (segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s));
const isEmoji = (s) => /\p{Extended_Pictographic}/u.test(s);

function glyphRows(g) {
  let n = ALIAS[g] || g.replace(/️/g, "");
  n = ALIAS[n] || n;
  if (n.length === 1) n = n.toUpperCase();
  const code = FONT[n];
  return code ? [...code].map((c) => DIGITS.indexOf(c)) : null;
}

// Render a string once (outline + fill) and cache it. Glyphs the font lacks (emoji,
// accented letters) fall back to the system font so names and icons still show.
const textCache = new Map();
export function textCanvas(text, s = 2, color = "#ffffff", outline = K) {
  const key = `${s}|${color}|${outline}|${text}`;
  let c = textCache.get(key);
  if (c) return c;
  if (textCache.size > 600) textCache.clear();
  const items = graphemes(String(text)).map((g) => {
    const rows = g === " " ? null : glyphRows(g);
    const w = g === " " ? 3 : rows ? 5 : isEmoji(g) ? 9 : 5;
    return { g, rows, w };
  });
  const units = items.reduce((a, it) => a + it.w + 1, 0) + 1;
  c = canvas(units * s, 9 * s);
  const g = c.getContext("2d");
  for (const pass of outline ? [0, 1] : [1]) {
    let x = 1;
    g.fillStyle = pass ? color : outline;
    for (const it of items) {
      if (it.rows) {
        it.rows.forEach((bits, r) => {
          for (let col = 0; col < 5; col++) {
            if (!(bits & (16 >> col))) continue;
            if (pass) g.fillRect((x + col) * s, (1 + r) * s, s, s);
            else g.fillRect((x + col - 1) * s, r * s, 3 * s, 3 * s);
          }
        });
      } else if (pass && it.g.trim()) {
        g.save();
        g.font = isEmoji(it.g) ? `${7 * s}px sans-serif` : `bold ${8 * s}px monospace`;
        g.textBaseline = "alphabetic"; g.textAlign = "left";
        g.fillText(it.g, x * s, 7.6 * s);
        g.restore();
      }
      x += it.w + 1;
    }
  }
  textCache.set(key, c);
  return c;
}

// Pixel text with its baseline at y. Returns the width drawn.
export function ptext(g, text, x, y, { s = 2, color = "#ffffff", outline = K, align = "center" } = {}) {
  const c = textCanvas(text, s, color, outline);
  const dx = align === "center" ? c.width / 2 : align === "right" ? c.width : 0;
  g.drawImage(c, Math.round(x - dx), Math.round(y - 8 * s));
  return c.width;
}
export const textWidth = (text, s) => textCanvas(text, s).width;

// Chromatic-split text: cyan and magenta ghosts either side, the real text on top.
export function glitchText(g, text, x, y, s, color, split = 2) {
  ptext(g, text, x - split, y, { s, color: NEON.cyan, outline: null });
  ptext(g, text, x + split, y, { s, color: NEON.pink, outline: null });
  ptext(g, text, x, y, { s, color });
}

// ---------------------------------------------------------------- scene (cached per level)
const SKY = ["#06021a", "#0b0326", "#130535", "#1d0744", "#2a0a52", "#3b0d5d", "#511266",
             "#6b186c", "#8a2170", "#ab2d70", "#cc3d6c", "#ec5466", "#ff7a5c"];
export const HORIZON = 441; // a multiple of P
let scene = null;

function sceneFor(W, H, platforms) {
  if (scene && scene.platforms === platforms) return scene;
  const floorGaps = [];
  const floor = platforms.filter(([, y, , h]) => y + h >= H - 1).sort((a, b) => a[0] - b[0]);
  let x0 = 0;
  for (const [x, , w] of floor) { if (x > x0) floorGaps.push([x0, x]); x0 = Math.max(x0, x + w); }
  if (x0 < W) floorGaps.push([x0, W]);
  scene = { platforms, floorGaps, antennas: [], windows: [], stars: [], billboard: null };
  scene.bg = makeBackground(W, H, scene);
  return scene;
}

// Platform art is cached per level too, as big as the level (wider or taller than the
// screen in the scrolling arenas; Lava Tower goes up into negative y).
let platScene = null;
function platsFor(W, H, platforms) {
  if (platScene && platScene.platforms === platforms) return platScene;
  let right = W, top = 0;
  for (const [x, y, w] of platforms) { right = Math.max(right, x + w + 8 * P); top = Math.min(top, y - 8 * P); }
  top = Math.floor(top / P) * P;
  const shifted = platforms.map(([x, y, w, h]) => [x, y - top, w, h]);
  platScene = { platforms, top, c: makePlatforms(right, H - top, shifted) };
  return platScene;
}

function makeBackground(W, H, sc) {
  const c = canvas(W, H), g = c.getContext("2d");
  // banded 16-bit sky with dithered seams between bands
  const band = HORIZON / SKY.length;
  for (let i = 0; i < SKY.length; i++) {
    const y0 = snap(i * band), y1 = snap((i + 1) * band);
    g.fillStyle = SKY[i]; g.fillRect(0, y0, W, y1 - y0);
    if (!i) continue;
    g.fillStyle = SKY[i - 1];
    for (let x = 0; x < W; x += P) {
      if ((x / P) % 2 === 0) g.fillRect(x, y0, P, P);          // 50% checker
      if ((x / P) % 4 === 1) g.fillRect(x, y0 + P, P, P);      // 25%
    }
  }
  // stars, fading out towards the glow of the horizon
  for (let i = 0; i < 110; i++) {
    const x = snap(rand(i * 3.1) * W), y = snap(rand(i * 7.7) * 250);
    const a = 1 - y / 280;
    g.fillStyle = `rgba(255,240,255,${(0.3 + rand(i) * 0.7) * a})`;
    g.fillRect(x, y, P, P);
    if (i % 9 === 0) sc.stars.push([x, y]);
  }
  // the synthwave sun: banded colours, sliced by horizontal gaps lower down
  const cx = 705, cy = 318, r = 102;
  const halo = g.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 1.9);
  halo.addColorStop(0, "rgba(255,60,150,.45)"); halo.addColorStop(1, "rgba(255,60,150,0)");
  g.fillStyle = halo; g.fillRect(cx - r * 2, cy - r * 2, r * 4, r * 4);
  const SUN = ["#fff27a", "#ffd84a", "#ffb13d", "#ff8a3d", "#ff5a55", "#ff2d78"];
  for (let y = snap(cy - r); y < cy + r; y += P) {
    const dy = y + P / 2 - cy;
    if (Math.abs(dy) >= r) continue;
    const k = dy + 6;
    if (k > 0 && (Math.floor(k / P) % 7) < 1 + Math.floor(k / 34)) continue; // the slices
    const hw = Math.sqrt(r * r - dy * dy);
    g.fillStyle = SUN[Math.min(5, Math.floor(((y - (cy - r)) / (2 * r)) * 6))];
    g.fillRect(snap(cx - hw), y, snap(hw * 2), P);
  }
  // jagged neon-rimmed mountains
  for (let x = 0; x < W; x += P) {
    const h = snap(48 + Math.sin(x / 70) * 22 + Math.sin(x / 23 + 2) * 12 + Math.abs(Math.sin(x / 130)) * 40);
    g.fillStyle = "#24083f"; g.fillRect(x, HORIZON - h, P, h);
    g.fillStyle = "#c0279a"; g.fillRect(x, HORIZON - h, P, P);
  }
  // two layers of city skyline with lit windows
  const city = (seed, lo, hi, body, rim, lit, near) => {
    let x = -P * 2, i = 0;
    while (x < W) {
      const bw = snap(30 + rand(seed + i) * 54), bh = snap(lo + rand(seed + i + 50) * (hi - lo));
      const top = HORIZON - bh;
      g.fillStyle = body; g.fillRect(x, top, bw, bh);
      if (rand(seed + i + 9) < 0.35) { // stepped roof
        const iw = snap(bw * 0.5), ix = x + snap((bw - iw) / 2);
        g.fillRect(ix, top - 4 * P, iw, 4 * P);
        g.fillStyle = rim; g.fillRect(ix, top - 4 * P, iw, P);
      }
      g.fillStyle = rim; g.fillRect(x, top, bw, P);
      for (let wy = top + 3 * P; wy < HORIZON - 2 * P; wy += 3 * P) {
        for (let wx = x + 2 * P; wx < x + bw - P; wx += 2 * P) {
          const q = rand(wx * 0.37 + wy * 1.91 + seed);
          if (q < lit) {
            const col = q < lit * 0.2 ? NEON.cyan : q < lit * 0.35 ? NEON.pink : "#ffd36b";
            g.fillStyle = col; g.fillRect(wx, wy, P, P);
            if (near && q < lit * 0.5) sc.windows.push([wx, wy, col]);
          } else if (!near) { g.fillStyle = "rgba(120,60,170,.35)"; g.fillRect(wx, wy, P, P); }
        }
      }
      if (near && rand(seed + i + 77) < 0.4) {
        const ah = snap(15 + rand(seed + i) * 18), ax = x + snap(bw / 2);
        g.fillStyle = body; g.fillRect(ax, top - ah, P, ah);
        sc.antennas.push([ax, top - ah - P]);
      }
      if (near && !sc.billboard && x > 60 && bw >= 54 && bh > 60) sc.billboard = [x + bw / 2, top + 6 * P];
      x += bw + snap(rand(seed + i + 3) * 9);
      i++;
    }
  };
  city(11, 70, 185, "#1a0733", "#3c1466", 0.1, false);
  city(29, 30, 120, "#0d0420", "#2a0d4a", 0.12, true);
  // the ground: dark floor with neon lines running to a vanishing point
  g.fillStyle = "#0a0218"; g.fillRect(0, HORIZON, W, H - HORIZON);
  for (let xb = -W; xb <= 2 * W; xb += 96) {
    for (let y = HORIZON + P; y < H; y += P) {
      const x = W / 2 + (xb - W / 2) * ((y - HORIZON) / (H - HORIZON));
      g.fillStyle = mix("#3a0d5c", "#c42ad8", (y - HORIZON) / (H - HORIZON));
      g.fillRect(snap(x), y, P, P);
    }
  }
  g.fillStyle = "#ff7ae0"; g.fillRect(0, HORIZON, W, P);
  return c;
}

// Steel girders with a neon top edge, hazard stripes on the floor, spikes underneath.
function makePlatforms(W, H, platforms) {
  const c = canvas(W, H), g = c.getContext("2d");
  const tops = [NEON.pink, NEON.cyan, NEON.lime];
  platforms.forEach(([x, y, w, h], i) => {
    const big = h > 30, top = tops[i % 3];
    g.fillStyle = "rgba(0,0,0,.5)"; g.fillRect(x + 2 * P, y + 3 * P, w, h);
    g.fillStyle = K; g.fillRect(x - P, y - P, w + 2 * P, h + 2 * P);
    g.fillStyle = "#2a2142"; g.fillRect(x, y, w, h);
    // bricks
    const start = y + (big ? 6 : 2) * P;
    for (let ry = start, row = 0; ry < y + h; ry += 4 * P, row++) {
      const rh = Math.min(4 * P, y + h - ry);
      for (let bx = x - (row % 2) * 12; bx < x + w; bx += 24) {
        const x0 = Math.max(x, bx), x1 = Math.min(x + w, bx + 24);
        if (x1 - x0 < P) continue;
        g.fillStyle = "#3f3360"; g.fillRect(x0, ry, x1 - x0, P);
        g.fillStyle = "#352a52"; g.fillRect(x0, ry + P, P, rh - P);
        g.fillStyle = "#150f24"; g.fillRect(x1 - P, ry, P, rh); g.fillRect(x0, ry + rh - P, x1 - x0, P);
      }
    }
    // neon edge with a soft glow above
    g.fillStyle = top;
    g.globalAlpha = 0.1; g.fillRect(x, y - 3 * P, w, 2 * P);
    g.globalAlpha = 0.28; g.fillRect(x, y - P, w, P);
    g.globalAlpha = 1;
    g.fillStyle = top; g.fillRect(x, y, w, 2 * P);
    g.fillStyle = shade(top, 0.6); g.fillRect(x, y, w, P);
    if (big) { // hazard stripes
      for (let hy = y + 2 * P; hy < y + 5 * P; hy += P) {
        for (let hx = x; hx < x + w; hx += P) {
          g.fillStyle = (Math.floor((hx + hy) / P / 3) % 2) ? NEON.yellow : "#140c06";
          g.fillRect(hx, hy, P, P);
        }
      }
    } else { // rivets and a row of spikes underneath
      for (let rx = x + 2 * P; rx < x + w - P; rx += 8 * P) {
        g.fillStyle = "#a8a2c4"; g.fillRect(rx, y + 3 * P, P, P);
        g.fillStyle = "#150f24"; g.fillRect(rx + P, y + 4 * P, P, P);
      }
      for (let sx = x + P; sx + 3 * P <= x + w; sx += 4 * P) {
        g.fillStyle = K; g.fillRect(sx - P, y + h + P, 5 * P, P); g.fillRect(sx, y + h + 2 * P, 3 * P, P);
        g.fillRect(sx + P, y + h + 3 * P, P, P);
        g.fillStyle = "#8b86a3"; g.fillRect(sx, y + h + P, 3 * P, P); g.fillRect(sx + P, y + h + 2 * P, P, P);
        g.fillStyle = "#d8d3ef"; g.fillRect(sx, y + h + P, P, P);
      }
    }
  });
  return c;
}

// ---------------------------------------------------------------- per-frame scene
const SKULL = sprite("skull", [
  "..KKKKKK..",
  ".KWWWWWWK.",
  "KWWWWWWWGK",
  "KWEEWWEEGK",
  "KWEEWWEEGK",
  "KWWWKKWWGK",
  ".KGWWWWGK.",
  "..KWKWKWK.",
  "..KWKWKWK.",
  "...KKKKK..",
], { K, W: "#e9e4f7", G: "#a69fc4", E: "#1a0a24" });

export function drawBackground(g, t, W, H, platforms) {
  const sc = sceneFor(W, H, platforms);
  g.drawImage(sc.bg, 0, 0);
  // twinkling stars
  for (const [i, [x, y]] of sc.stars.entries()) {
    if (Math.sin(t / 400 + i * 2.3) < 0.6) continue;
    g.fillStyle = "#ffffff";
    g.fillRect(x - P, y, 3 * P, P); g.fillRect(x, y - P, P, 3 * P);
  }
  // a few windows flicker, antenna lights blink
  sc.windows.forEach(([x, y, col], i) => {
    if (Math.sin(t / (700 + (i % 7) * 130) + i) > 0.85) { g.fillStyle = "#0d0420"; g.fillRect(x, y, P, P); }
  });
  for (const [i, [x, y]] of sc.antennas.entries()) {
    if ((Math.floor(t / 600) + i) % 3) continue;
    g.fillStyle = NEON.red; g.fillRect(x - P, y, 3 * P, P);
  }
  // a buzzing neon billboard
  if (sc.billboard) {
    const [bx, by] = sc.billboard;
    const on = !(Math.sin(t / 97) > 0.93 || (Math.floor(t / 2300) % 5 === 0 && Math.floor(t / 60) % 2));
    g.fillStyle = K; g.fillRect(snap(bx - 30), by - 6 * P, 20 * P, 8 * P);
    ptext(g, "NO MERCY", bx, by, { s: 1, color: on ? NEON.pink : "#4a1a40", outline: null });
    if (on) { g.fillStyle = "rgba(255,47,208,.12)"; g.fillRect(snap(bx - 36), by - 9 * P, 24 * P, 13 * P); }
  }
  // the neon floor grid scrolls towards you
  for (let k = 0; k < 9; k++) {
    const q = ((t / 2600 + k / 9) % 1);
    const y = snap(HORIZON + (H - HORIZON) * q * q);
    g.fillStyle = mix("#4a1270", "#ff4fd8", q);
    g.fillRect(0, y, W, P);
  }
  // fire in the pit(s)
  for (const [a, b] of sc.floorGaps) {
    const glow = g.createLinearGradient(0, H - 140, 0, H);
    glow.addColorStop(0, "rgba(255,60,40,0)"); glow.addColorStop(1, "rgba(255,60,40,.45)");
    g.fillStyle = glow; g.fillRect(a, H - 140, b - a, 140);
    for (let x = snap(a); x < b; x += 2 * P) {
      const h = 36 + 22 * Math.sin(t / 140 + x * 0.21) + 16 * Math.sin(t / 77 + x * 1.3) + rand(x + Math.floor(t / 90)) * 14;
      const fh = snap(h);
      g.fillStyle = "#7a0a2a"; g.fillRect(x, H - fh, 2 * P, fh);
      g.fillStyle = NEON.red; g.fillRect(x, H - snap(fh * 0.75), 2 * P, snap(fh * 0.75));
      g.fillStyle = "#ff8a3d"; g.fillRect(x, H - snap(fh * 0.5), 2 * P, snap(fh * 0.5));
      g.fillStyle = "#ffe27a"; g.fillRect(x, H - snap(fh * 0.22), 2 * P, snap(fh * 0.22));
    }
  }
  // skulls swinging on chains, eyes glowing
  for (let i = 0; i < 4; i++) {
    const cx = 110 + i * 230 + (i % 2) * 30, len = 42 + (i % 3) * 24;
    const sway = Math.sin(t / 1400 + i * 1.7) * 9;
    for (let y = 0, n = 0; y < len; y += P, n++) {
      const x = snap(cx + sway * (y / len));
      g.fillStyle = Math.floor(n / 2) % 2 ? "#4a4560" : "#8b86a3";
      g.fillRect(x, y, P, P);
      if (n % 4 === 1) { g.fillRect(x - P, y, P, P); g.fillRect(x + P, y, P, P); }
    }
    const sx = snap(cx + sway) - 5 * P + P / 2 - 1, sy = len;
    blit(g, SKULL, sx, sy);
    const glow = 0.5 + 0.5 * Math.sin(t / 260 + i * 2);
    g.fillStyle = i % 2 ? NEON.pink : NEON.red;
    g.globalAlpha = 0.4 + 0.6 * glow;
    for (const ex of [2, 6]) g.fillRect(sx + ex * P, sy + 3 * P, 2 * P, 2 * P);
    g.globalAlpha = 0.18 * glow;
    g.fillRect(sx - P, sy + P, 12 * P, 6 * P);
    g.globalAlpha = 1;
  }
}

export function drawPlatforms(g, t, W, H, platforms) {
  const ps = platsFor(W, H, platforms);
  g.drawImage(ps.c, 0, ps.top);
  // a glint runs along each neon edge
  platforms.forEach(([x, y, w], i) => {
    const sx = snap(x + ((t * 0.18 + i * 137) % (w + 240)) - 120);
    if (sx < x || sx > x + w - 4 * P) return;
    g.fillStyle = "#ffffff"; g.fillRect(sx, y, 4 * P, P);
    g.fillStyle = "rgba(255,255,255,.5)"; g.fillRect(sx - 2 * P, y, 2 * P, P);
  });
}

// Embers rise out of the fire pit and drift across the screen.
const embers = Array.from({ length: 46 }, (_, i) => ({ x: rand(i * 5) * 960, y: rand(i * 9) * 540, vy: 0, vx: 0, life: 0 }));
export function drawEmbers(g, t, dt, W, H) {
  const gaps = scene?.floorGaps?.length ? scene.floorGaps : [[0, W]];
  for (const e of embers) {
    e.life -= dt;
    if (e.life <= 0 || e.y < -10) {
      const [a, b] = Math.random() < 0.7 ? gaps[Math.floor(Math.random() * gaps.length)] : [0, W];
      Object.assign(e, { x: a + Math.random() * (b - a), y: H - Math.random() * 30,
                         vy: -(40 + Math.random() * 90), vx: (Math.random() - 0.5) * 30, life: 2 + Math.random() * 4 });
    }
    e.y += e.vy * dt;
    e.x += (e.vx + Math.sin(t / 500 + e.y / 40) * 18) * dt;
    const col = e.life > 3 ? "#ffe27a" : e.life > 1.5 ? "#ff8a3d" : NEON.red;
    if (Math.random() < 0.08) continue; // flicker
    g.fillStyle = col;
    g.fillRect(snap(e.x), snap(e.y), P, P);
  }
}

// ---------------------------------------------------------------- pickups
const coinSprites = [];
function coinSprite(step) {
  if (coinSprites[step]) return coinSprites[step];
  const f = [1, 0.72, 0.42, 0.16][step], R = 5, rw = Math.max(0.7, R * f);
  const inside = (x, y) => x >= 0 && y >= 0 && x < 10 && y < 10 && ((x - 4.5) / rw) ** 2 + ((y - 4.5) / R) ** 2 <= 1;
  const c = canvas(10, 10), g = c.getContext("2d");
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    if (!inside(x, y)) continue;
    const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
    const ring = !inside(x - 2, y) || !inside(x + 2, y) || !inside(x, y - 2) || !inside(x, y + 2);
    let col = edge ? K : ring ? "#c97a00" : "#ffd23f";
    if (!edge && !ring && x < 4.5 && y < 4 && f > 0.5) col = "#fff3a6";
    if (!edge && f > 0.6 && Math.abs(x - 4.5) < 1 && y >= 3 && y <= 6) col = "#c97a00";
    if (!edge && ring && x > 4.5 && y > 4.5) col = "#8a4f00";
    g.fillStyle = col; g.fillRect(x, y, 1, 1);
  }
  return (coinSprites[step] = c);
}
const GEM = sprite("gem", [
  "..KKKKKKK..",
  ".KWWPPPPDK.",
  "KWWPPPPPPDK",
  "KKKKKKKKKKK",
  "KPWPPPPPDDK",
  ".KPWPPPPDK.",
  "..KPWPPDK..",
  "...KPPDK...",
  "....KDK....",
  ".....K.....",
], { K, W: "#ffffff", P: NEON.pink, D: "#8a1070" });

export function drawCoin(g, x, y, t, gold, pop) {
  g.save();
  g.translate(snap(x), snap(y));
  if (pop < 1) g.scale(pop, pop);
  if (gold) {
    const pulse = 0.5 + 0.5 * Math.sin(t / 150);
    g.fillStyle = `rgba(255,47,208,${0.15 + 0.2 * pulse})`;
    g.fillRect(-9 * P, -9 * P, 18 * P, 18 * P);
    g.fillRect(-7 * P, -11 * P, 14 * P, 22 * P);
    blit(g, GEM, -5.5 * P, -5 * P);
    for (let i = 0; i < 4; i++) { // sparkles orbit the gem
      const a = t / 400 + i * (Math.PI / 2), r = 11 * P;
      if ((Math.floor(t / 120) + i) % 3 === 0) continue;
      const sx = snap(Math.cos(a) * r), sy = snap(Math.sin(a) * r);
      g.fillStyle = i % 2 ? "#ffffff" : NEON.cyan;
      g.fillRect(sx - P, sy, 3 * P, P); g.fillRect(sx, sy - P, P, 3 * P);
    }
  } else {
    const spin = Math.abs(Math.cos(t / 260 + x));
    const step = spin > 0.85 ? 0 : spin > 0.6 ? 1 : spin > 0.3 ? 2 : 3;
    blit(g, coinSprite(step), -5 * P, -5 * P);
  }
  g.restore();
}

// ---------------------------------------------------------------- hazards
const DAGGER = sprite("dagger", [
  "...KKK...",
  "..KRRRK..",
  "..KRWRK..",
  "...KKK...",
  "...KPK...",
  "...KQK...",
  "...KPK...",
  "...KQK...",
  "...KPK...",
  "KKKKKKKKK",
  "KYYYRYYYK",
  "KKOOOOOKK",
  "..KWGDK..",
  "..KWGDK..",
  "..KWGDK..",
  "..KWGDK..",
  "..KWGDK..",
  "..KWGDK..",
  "..KWGDK..",
  "..KWGDK..",
  "..KWGDK..",
  "...KGK...",
  "...KWK...",
  "....K....",
], { K, R: NEON.red, W: "#ffffff", P: "#7a3cff", Q: "#45208f", Y: NEON.yellow, O: "#c97a00",
     G: "#c9d3e8", D: "#6b7590" });

// A dagger falling tip-first; (x, y) is the tip.
export function drawDagger(g, x, y, t) {
  const h = DAGGER.height * P;
  g.fillStyle = "rgba(61,242,255,.18)"; // speed streak
  g.fillRect(snap(x) - P, snap(y) - h - 14 * P, 3 * P, 14 * P);
  blit(g, DAGGER, snap(x) - 4 * P - 1, snap(y) - h + P);
  if (Math.floor(t / 100) % 3 === 0) { g.fillStyle = "#ffffff"; g.fillRect(snap(x) - P - 1, snap(y) - 10 * P, P, 2 * P); }
}

export function drawWarning(g, x, t) {
  if (Math.floor(t / 110) % 2) return;
  ptext(g, "!", x, 22, { s: 2, color: NEON.red });
}

const BOMB_ROWS = [
  "....F.....",
  ".....F....",
  "....GG....",
  "..KKKKKK..",
  ".KBBBBBBK.",
  "KBWWBBBBBK",
  "KBWBBBBBBK",
  "KBBBBBBBBK",
  "KBBBBBBBDK",
  ".KBBBBBDK.",
  "..KKKKKK..",
];
export function drawBomb(g, x, y, t, hot) {
  const red = hot && Math.floor(t / 90) % 2;
  const spr = sprite(red ? "bomb-hot" : "bomb", BOMB_ROWS,
    { K, F: "#c9a06b", G: "#8b86a3", W: red ? "#ffb0b0" : "#8b86a3", B: red ? "#c0182f" : "#2a2142", D: red ? "#7a0a1a" : "#150f24" });
  const jx = hot ? (Math.floor(t / 40) % 2 ? P : -P) : 0;
  const bx = snap(x) - 5 * P + jx, by = snap(y) - 7 * P;
  if (hot) { g.fillStyle = "rgba(255,45,85,.35)"; g.fillRect(bx - 2 * P, by + P, 14 * P, 12 * P); }
  blit(g, spr, bx, by);
  for (let i = 0; i < (hot ? 6 : 3); i++) { // spark on the fuse
    const a = t / 37 + i * 2.4, r = (1 + ((i + Math.floor(t / 60)) % 3)) * P;
    g.fillStyle = ["#ffffff", NEON.yellow, "#ff8a3d"][i % 3];
    g.fillRect(snap(bx + 4 * P + Math.cos(a) * r), snap(by - P + Math.sin(a) * r), P, P);
  }
}

// A chunky pixel fireball that grows, cools and turns to smoke. b.born in ms.
export function drawBoom(g, b, t) {
  const k = Math.min(1, (t - b.born) / 700);
  const C = 2 * P, R = 24 + 72 * Math.sqrt(k);
  const ox = snap(b.x), oy = snap(b.y - 20);
  for (let j = -R; j <= R; j += C) {
    for (let i = -R; i <= R; i += C) {
      const d = Math.hypot(i, j) + rand(i * 13 + j * 7) * 14;
      if (d > R) continue;
      const v = d / R + k * 0.95;
      const col = v < 0.35 ? "#ffffff" : v < 0.6 ? "#ffe27a" : v < 0.85 ? "#ff8a3d" : v < 1.1 ? NEON.red : v < 1.45 ? "#4a1530" : null;
      if (!col) continue;
      g.fillStyle = col; g.fillRect(ox + snap(i), oy + snap(j), C, C);
    }
  }
  const s = k < 0.15 ? 3 : 4;
  glitchText(g, "BOOM!", ox + (Math.random() - 0.5) * 6, oy + 12, s, NEON.yellow, 3);
}

// ---------------------------------------------------------------- crown
const CROWN = sprite("crown", [
  ".K...K...K.",
  "KYK.KYK.KYK",
  "KYYKYYYKYYK",
  "KYYYYYYYYYK",
  "KYRYYBYYRYK",
  "KYYYYYYYYYK",
  "KOOOOOOOOOK",
  "KKKKKKKKKKK",
], { K, Y: NEON.yellow, R: NEON.red, B: NEON.cyan, O: "#c97a00" });
// Centred on the current origin, like the paper crown.
export function drawCrown(g, s = P) { blit(g, CROWN, -5.5 * s, -4 * s, s); }

// ---------------------------------------------------------------- block party & star chase
const QBLOCK = [
  "KKKKKKKKKKKK",
  "KLLLLLLLLLOK",
  "KLRYYYYYYROK",
  "KLYYYYYYYYOK",
  "KLYYYYYYYYOK",
  "KLYYYYYYYYOK",
  "KLYYYYYYYYOK",
  "KLYYYYYYYYOK",
  "KLYYYYYYYYOK",
  "KLRYYYYYYROK",
  "KOOOOOOOOOOK",
  "KKKKKKKKKKKK",
];
const BLOCK_PAL = [
  { K, Y: NEON.yellow, L: "#fff3a0", O: "#c97a00", R: "#7a3d00" },
  { K, Y: NEON.pink, L: "#ffd0f4", O: "#9a1a80", R: "#4a0040" },
  { K, Y: NEON.cyan, L: "#d0fcff", O: "#1a8a9a", R: "#003a4a" },
];
// A "?" block centred on (x, y); lucky ones flicker pink/cyan. `k` scales it in when it spawns.
export function drawQBlock(g, x, y, t, lucky, k = 1) {
  const pal = lucky ? 1 + (Math.floor(t / 120) % 2) : 0;
  const c = sprite(`qblock${pal}`, QBLOCK, BLOCK_PAL[pal]);
  const s = Math.max(1, Math.round(P * k));
  blit(g, c, snap(x) - 6 * s, snap(y) - 6 * s, s);
  if (k < 0.9) return;
  const bob = Math.floor(t / 300) % 2 ? 0 : -P;
  ptext(g, lucky ? "!" : "?", snap(x), snap(y) + 12 + bob, { s: 3, color: lucky ? "#ffffff" : "#ffffff" });
  if (lucky) for (let i = 0; i < 3; i++) {
    const a = t / 400 + i * 2.1;
    g.fillStyle = i % 2 ? NEON.cyan : NEON.yellow;
    g.fillRect(snap(x + Math.cos(a) * 30), snap(y + Math.sin(a) * 30), P * 2, P * 2);
  }
}

const STAR = sprite("star", [
  ".....K.....",
  "....KYK....",
  "....KYK....",
  "KKKKYWYKKKK",
  "KYYYYYYYYYK",
  ".KYYKYKYYK.",
  "..KYKYKYK..",
  "..KYYYYYK..",
  ".KYYYKYYYK.",
  ".KYYK.KYYK.",
  "KYKK...KKYK",
  "KKK.....KKK",
], { K, Y: NEON.yellow, W: "#ffffff" });
// The star, centred on (x, y), with orbiting sparkle pixels.
export function drawStar(g, x, y, t, s = P) {
  blit(g, STAR, snap(x) - 5.5 * s, snap(y) - 6 * s, s);
  for (let i = 0; i < 4; i++) {
    const a = t / 250 + i * Math.PI / 2;
    if (Math.floor(t / 80 + i) % 3 === 0) continue;
    g.fillStyle = i % 2 ? NEON.pink : NEON.cyan;
    g.fillRect(snap(x + Math.cos(a) * 9 * s), snap(y + Math.sin(a) * 9 * s), P, P);
  }
}

// ---------------------------------------------------------------- players
const faces = new WeakMap();
const FACE = 18; // webcam faces are sampled at 18x18 and posterized

// The player's webcam squashed to a tiny, posterized 16-bit portrait (~15 fps).
export function pixelFace(p, v, mirror) {
  if (!v || v.readyState < 2 || !v.videoWidth) return null;
  let f = faces.get(p);
  if (!f) {
    const c = canvas(FACE, FACE);
    f = { c, g: c.getContext("2d", { willReadFrequently: true }), at: 0, ok: true };
    faces.set(p, f);
  }
  const now = performance.now();
  if (now - f.at > 66) {
    f.at = now;
    const s = Math.min(v.videoWidth, v.videoHeight), g = f.g;
    g.save();
    g.imageSmoothingEnabled = true;
    if (mirror) { g.translate(FACE, 0); g.scale(-1, 1); }
    g.drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, 0, 0, FACE, FACE);
    g.restore();
    if (f.ok) {
      try {
        const img = g.getImageData(0, 0, FACE, FACE), d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          for (let ch = 0; ch < 3; ch++) {
            const v2 = Math.max(0, Math.min(255, (d[i + ch] - 128) * 1.25 + 128));
            d[i + ch] = Math.round(v2 / 51) * 51; // 6 levels per channel
          }
          if (d[i] + d[i + 1] + d[i + 2] < 160) { d[i] += 18; d[i + 2] += 40; } // purple shadows
        }
        g.putImageData(img, 0, 0);
      } catch { f.ok = false; } // a tainted video can't be read back; keep it un-posterized
    }
  }
  return f.c;
}

// Draw a pixel fighter with its feet at (p.x, p.y + 25). o: {face, bot, squash, king}
export function drawPlayer(g, p, t, o) {
  const C = p.color, L = shade(C, 0.4), D = shade(C, -0.4);
  const run = p.s === "run", air = p.s === "air", stun = p.s === "stun";
  const frame = run ? Math.floor(t / 90) % 2 : 0;
  const R = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x * P, y * P, w * P, h * P); };
  g.save();
  g.translate(snap(p.x), snap(p.y + 25));
  const sq = o.squash || 0;
  if (sq > 0.05) g.scale(1 + sq * 0.3, 1 - sq * 0.35);
  R(-6, 0, 12, 1, "rgba(0,0,0,.4)");

  const lift = [air || (run && frame === 0) ? 1 : 0, air || (run && frame === 1) ? 1 : 0];
  const arm = air ? -2 : run ? (frame ? 1 : -1) : 0;
  const parts = [
    [-5, -4 - lift[0], 3, 4, D], [2, -4 - lift[1], 3, 4, D],   // legs
    [-9, -10 + arm, 2, 4, C], [7, -10 - arm, 2, 4, C],         // arms
    [-6, -11, 12, 7, C],                                       // torso
  ];
  for (const [x, y, w, h] of parts) R(x - 1, y - 1, w + 2, h + 2, K);
  for (const [x, y, w, h, col] of parts) R(x, y, w, h, col);
  R(-5, -1 - lift[0], 3, 1, "#1d1830"); R(2, -1 - lift[1], 3, 1, "#1d1830"); // boots
  R(-9, -7 + arm, 2, 1, L); R(7, -7 - arm, 2, 1, L);                         // fists
  R(-6, -11, 1, 6, L); R(5, -11, 1, 6, D);                                    // shading
  R(-6, -5, 12, 1, "#2a2142"); R(-1, -5, 2, 1, NEON.yellow);                  // belt + buckle
  R(-2, -10, 1, 1, D); R(1, -10, 1, 1, D); R(-1, -9, 2, 1, D); R(-2, -8, 1, 1, D); R(1, -8, 1, 1, D); // X emblem
  // shoulder spikes
  for (const s of [-1, 1]) {
    const x = s < 0 ? -6 : 5;
    R(x, -13, 1, 2, K); R(x + (s < 0 ? 1 : -1), -12, 1, 1, K);
    R(x, -12, 1, 1, "#d8d3ef");
  }

  // head: a chunky frame holding the face
  R(-7, -27, 14, 16, K); R(-8, -26, 16, 14, K);
  R(-6, -26, 12, 14, C); R(-7, -25, 14, 12, C);
  R(-7, -25, 1, 12, L); R(6, -25, 1, 12, D);
  const lx = p.f > 0 ? 1 : -1;
  if (o.face) {
    const was = g.imageSmoothingEnabled;
    g.imageSmoothingEnabled = false;
    g.drawImage(o.face, -6 * P, -25 * P, 12 * P, 12 * P);
    g.imageSmoothingEnabled = was;
  } else if (o.bot) {
    R(-6, -25, 12, 12, "#3a3550");
    R(-6, -25, 12, 1, "#5a5478");
    R(-6, -22, 12, 3, K);
    const ex = Math.round(Math.sin(t / 300) * 4);
    const eye = stun ? (Math.floor(t / 120) % 2 ? NEON.yellow : "#5a4a10") : NEON.red;
    R(ex - 2, -21, 1, 1, stun ? eye : "#7a0a2a"); R(ex - 1, -21, 2, 1, eye);
    R(-3, -17, 6, 2, K);
    for (const gx of [-2, 0, 2]) R(gx, -17, 1, 2, "#8b86a3");
    for (const [rx, ry] of [[-5, -24], [4, -24], [-5, -15], [4, -15]]) R(rx, ry, 1, 1, "#8b86a3");
  } else {
    R(-6, -25, 12, 12, "#f2c79b");
    R(-6, -25, 12, 2, "#e0a878");
    R(5, -25, 1, 12, "#d99a6c");
    if (stun) {
      for (const ex of [-4, 1]) { R(ex, -22, 1, 1, K); R(ex + 2, -22, 1, 1, K); R(ex + 1, -21, 1, 1, K); R(ex, -20, 1, 1, K); R(ex + 2, -20, 1, 1, K); }
      R(-1, -17, 2, 2, K);
    } else {
      const blink = Math.sin(t / 900 + p.x) > 0.97;
      for (const ex of [-4, 1]) R(ex + (lx > 0 ? 1 : 0), blink ? -20 : -21, 2, blink ? 1 : 2, K);
      R(-5, -23, 1, 1, K); R(-4, -22, 2, 1, K);   // angry brows
      R(4, -23, 1, 1, K); R(2, -22, 2, 1, K);
      R(-3, -17, 6, 2, K);                        // grin
      for (const tx of [-2, 0, 2]) R(tx, -17, 1, 1, "#ffffff");
    }
  }
  // mohawk (people) or antenna (bots)
  if (o.bot) {
    R(-1, -31, 1, 4, "#8b86a3");
    R(-2, -33, 3, 2, Math.sin(t / 200 + p.x) > 0 ? NEON.red : NEON.yellow);
  } else {
    for (const [x, h] of [[-4, 3], [-1, 5], [2, 3]]) {
      R(x - 1, -27 - h - 1, 4, h + 1, K);
      R(x, -27 - h, 2, h, C); R(x, -27 - h, 1, h, L);
    }
  }
  if (o.king) {
    g.save(); g.translate(0, (-36 + (Math.floor(t / 200) % 2)) * P); drawCrown(g); g.restore();
  }
  if (stun) { // orbiting pixel stars
    for (let i = 0; i < 3; i++) {
      const a = t / 200 + (i * Math.PI * 2) / 3;
      const sx = Math.round(Math.cos(a) * 9), sy = -29 + Math.round(Math.sin(a) * 2);
      R(sx - 1, sy, 3, 1, NEON.yellow); R(sx, sy - 1, 1, 3, NEON.yellow);
    }
  }
  g.restore();
}

// Name tag: a black plate with a coloured rim.
export function drawTag(g, text, x, y, color) {
  const w = textWidth(text, 2);
  const bx = snap(x - w / 2) - P, by = snap(y) - 15;
  g.fillStyle = color; g.fillRect(bx - P, by - P, w + 4 * P, 9 * 2 + 2 * P);
  g.fillStyle = K; g.fillRect(bx, by, w + 2 * P, 9 * 2);
  ptext(g, text, bx + P, by + 16, { s: 2, color: "#ffffff", outline: null, align: "left" });
}

// ---------------------------------------------------------------- overlays
export function drawBanner(g, b, t, W) {
  let s = 5;
  while (s > 2 && textWidth(b.text, s) > W - 120) s--;
  const tw = textWidth(b.text, s), sw = b.sub ? textWidth(b.sub, 2) : 0;
  const w = snap(Math.max(tw, sw, 240) + 40), h = b.sub ? 30 * P : 20 * P;
  g.fillStyle = "rgba(0,0,0,.5)"; g.fillRect(-w / 2 + 2 * P, -h / 2 + 2 * P, w, h);
  g.fillStyle = b.color; g.fillRect(-w / 2, -h / 2, w, h);
  g.fillStyle = K; g.fillRect(-w / 2 + P, -h / 2 + P, w - 2 * P, h - 2 * P);
  g.fillStyle = b.color; g.fillRect(-w / 2 + 2 * P, -h / 2 + 2 * P, w - 4 * P, P);
  const glitchy = Math.floor(t / 70) % 9 === 0;
  glitchText(g, b.text, glitchy ? (Math.random() - 0.5) * 10 : 0, b.sub ? -2 : 4 * s - 2, s, b.color, glitchy ? 5 : 2);
  if (b.sub) ptext(g, b.sub, 0, 32, { s: 2, color: "#ffffff" });
}

// Scanlines, a vignette and the occasional VHS-style glitch, over the whole frame.
let scan = null, vignette = null, glitchUntil = 0, nextGlitch = 0;
export function glitch(ms = 160) { glitchUntil = Math.max(glitchUntil, performance.now() + ms); }

export function postFX(g, t, W, H) {
  if (!scan) {
    const c = canvas(1, 3), cg = c.getContext("2d");
    cg.fillStyle = "rgba(0,0,0,.22)"; cg.fillRect(0, 2, 1, 1);
    scan = g.createPattern(c, "repeat");
    vignette = g.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.68);
    vignette.addColorStop(0, "rgba(0,0,0,0)"); vignette.addColorStop(1, "rgba(10,0,25,.55)");
  }
  if (!nextGlitch) nextGlitch = t + 4000;
  if (t > nextGlitch) { nextGlitch = t + 6000 + Math.random() * 8000; glitch(110); }
  if (performance.now() < glitchUntil) {
    for (let i = 0; i < 5; i++) {
      const y = snap(Math.random() * H), h = (2 + Math.floor(Math.random() * 9)) * P;
      const dx = Math.round((Math.random() - 0.5) * 44);
      g.drawImage(g.canvas, 0, y, W, h, dx, y, W, h);
      g.save();
      g.globalCompositeOperation = "lighter"; g.globalAlpha = 0.12;
      g.fillStyle = i % 2 ? NEON.pink : NEON.cyan; g.fillRect(0, y, W, h);
      g.restore();
    }
  }
  g.fillStyle = scan; g.fillRect(0, 0, W, H);
  g.fillStyle = vignette; g.fillRect(0, 0, W, H);
}

// The lobby logo, in the same pixel font.
export function drawLogo(c) {
  const g = c.getContext("2d");
  g.clearRect(0, 0, c.width, c.height);
  glitchText(g, "PAPERCUT", c.width / 2, 72, 9, NEON.cyan, 5);
  glitchText(g, "PARTY", c.width / 2, 168, 12, NEON.yellow, 6);
  ptext(g, "-- 16-BIT EDITION --", c.width / 2, 196, { s: 2, color: NEON.pink });
}
