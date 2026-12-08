<template>
  <canvas v-if="GL_FS[props.kind]" ref="glCanvas" class="animated-backdrop" :class="{ contained }" aria-hidden="true" />
  <canvas ref="canvas" class="animated-backdrop" :class="{ contained }" aria-hidden="true" />
</template>

<script setup lang="ts">
// Moving backdrop for themes with `animated` (themes.ts). A canvas at
// z-index -1 inside its stacking context: above that context's own (opaque)
// background, under every surface — so it shows exactly as much as the
// surfaces' translucent bgs let through (ui.ts applyTheme makes them so).
// Full-window by default; `contained` fills the nearest positioned ancestor
// (Settings is a fixed overlay with its own copy).
// Cheap on purpose: capped frame rate, stopped while the window is hidden,
// one settled frame under prefers-reduced-motion.
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { AnimatedKind } from "@/themes";
import { christmasCountdown } from "@/lib/christmasCountdown";

const props = defineProps<{ kind: AnimatedKind; color: string; floor: string; contained?: boolean }>();

const canvas = ref<HTMLCanvasElement | null>(null);
const glCanvas = ref<HTMLCanvasElement | null>(null);
let ctx: CanvasRenderingContext2D | null = null;
let w = 0;
let h = 0;
let raf = 0;
let last = 0;

// ---- kinds -----------------------------------------------------------------
// Each kind: init(w, h) builds its particles, step() draws one frame.
interface Kind { fps: number; init(): void; step(c: CanvasRenderingContext2D): void }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Falling katakana columns; the trail is a translucent floor-colored fill.
function matrixKind(): Kind {
  const GLYPHS = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789Z:.=*+-<>";
  const SIZE = 14;
  const GAP = 3; // one column every GAP glyph widths — sparse rain, less noise
  let drops: number[] = [];
  return {
    fps: 10,
    init() {
      const rows = h / SIZE;
      drops = Array.from({ length: Math.ceil(w / (SIZE * GAP)) }, (_, i) => drops[i] ?? -Math.random() * rows);
    },
    step(c) {
      c.fillStyle = withAlpha(props.floor, 0.12);
      c.fillRect(0, 0, w, h);
      c.fillStyle = props.color;
      c.font = `${SIZE}px ui-monospace, Menlo, monospace`;
      for (let i = 0; i < drops.length; i++) {
        if (drops[i] >= 0) c.fillText(GLYPHS[(Math.random() * GLYPHS.length) | 0], i * SIZE * GAP, drops[i] * SIZE);
        if (drops[i] > h / SIZE && Math.random() > 0.99) drops[i] = -Math.random() * 20;
        drops[i]++;
      }
    },
  };
}

// Twinkling stars drifting slowly left, three depth layers.
function starsKind(): Kind {
  let stars: { x: number; y: number; z: number; t: number }[] = [];
  // Now and then a tiny ship crosses: a dart hull + fading engine trail.
  let ship: { x: number; y: number; vx: number; vy: number; s: number } | null = null;
  let nextShip = rand(300, 900); // frames (30 fps): first one within 10–30 s
  function launch() {
    const ltr = Math.random() < 0.5;
    const s = rand(0.7, 1.3); // size = depth: smaller is farther and slower
    const v = 1.6 * s;
    ship = { x: ltr ? -40 : w + 40, y: rand(h * 0.1, h * 0.8), vx: ltr ? v : -v, vy: rand(-0.3, 0.3) * s, s };
  }
  function drawShip(c: CanvasRenderingContext2D) {
    if (!ship) {
      if (--nextShip <= 0) { launch(); nextShip = rand(600, 1500); } // then every 20–50 s
      return;
    }
    const { x, y, vx, vy, s } = ship;
    const ang = Math.atan2(vy, vx);
    // trail
    const len = 60 * s;
    const g = c.createLinearGradient(x, y, x - Math.cos(ang) * len, y - Math.sin(ang) * len);
    g.addColorStop(0, withAlpha(props.color.startsWith("#") ? props.color : "#C9B8FF", 0.5));
    g.addColorStop(1, withAlpha(props.color.startsWith("#") ? props.color : "#C9B8FF", 0));
    c.strokeStyle = g;
    c.lineWidth = 1.5 * s;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x - Math.cos(ang) * len, y - Math.sin(ang) * len);
    c.stroke();
    // hull
    c.save();
    c.translate(x, y);
    c.rotate(ang);
    c.scale(s, s);
    c.globalAlpha = 0.75;
    c.fillStyle = "#E8E4F5";
    c.beginPath();
    c.moveTo(9, 0);
    c.lineTo(-6, -4.5);
    c.lineTo(-3.5, 0);
    c.lineTo(-6, 4.5);
    c.closePath();
    c.fill();
    c.restore();
    c.globalAlpha = 1;
    ship.x += vx;
    ship.y += vy;
    if (ship.x < -80 || ship.x > w + 80) ship = null;
  }
  return {
    fps: 30,
    init() {
      stars = Array.from({ length: Math.round((w * h) / 5000) }, () => ({
        x: rand(0, w), y: rand(0, h), z: rand(0.2, 1), t: rand(0, Math.PI * 2),
      }));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      c.fillStyle = props.color;
      for (const s of stars) {
        s.x -= s.z * 0.25;
        if (s.x < 0) { s.x = w; s.y = rand(0, h); }
        s.t += 0.05 * s.z;
        c.globalAlpha = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s.t))) * s.z;
        c.beginPath();
        c.arc(s.x, s.y, s.z * 1.4, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
      drawShip(c);
    },
  };
}

// Bubbles rising with a sideways wobble.
function bubblesKind(): Kind {
  let bubbles: { x: number; y: number; r: number; v: number; p: number }[] = [];
  const spawn = (y = h + 20) => ({ x: rand(0, w), y, r: rand(2, 9), v: rand(0.3, 1.1), p: rand(0, Math.PI * 2) });
  return {
    fps: 30,
    init() {
      bubbles = Array.from({ length: Math.round(w / 18) }, () => spawn(rand(0, h)));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      c.strokeStyle = props.color;
      c.lineWidth = 1;
      bubbles.forEach((b, i) => {
        b.y -= b.v;
        b.p += 0.03;
        if (b.y < -20) bubbles[i] = spawn();
        c.globalAlpha = 0.25 + b.r / 18;
        c.beginPath();
        c.arc(b.x + Math.sin(b.p) * 6, b.y, b.r, 0, Math.PI * 2);
        c.stroke();
      });
      c.globalAlpha = 1;
    },
  };
}

// Stonks: emoji drifting up and to the right. To the moon.
function rocketsKind(): Kind {
  const EMOJI = ["🚀", "💎", "📈", "🐕", "💸", "🌕"];
  let items: { x: number; y: number; v: number; s: number; e: string }[] = [];
  const spawn = (y = h + 30) => ({ x: rand(-40, w), y, v: rand(0.4, 1.4), s: rand(14, 30), e: EMOJI[(Math.random() * EMOJI.length) | 0] });
  return {
    fps: 30,
    init() {
      items = Array.from({ length: Math.round(w / 60) }, () => spawn(rand(0, h)));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      c.globalAlpha = 0.35;
      items.forEach((it, i) => {
        it.y -= it.v;
        it.x += it.v * 0.5;
        if (it.y < -40 || it.x > w + 40) items[i] = spawn();
        c.font = `${it.s}px system-ui`;
        c.fillText(it.e, it.x, it.y);
      });
      c.globalAlpha = 1;
    },
  };
}

// Fire: embers rising from a flickering glow along the bottom edge.
function embersKind(): Kind {
  let embers: { x: number; y: number; r: number; v: number; p: number; life: number }[] = [];
  const spawn = (y = h + 5) => ({ x: rand(0, w), y, r: Math.random() < 0.08 ? rand(5, 10) : rand(0.8, 2.6), v: rand(0.4, 1.2), p: rand(0, Math.PI * 2), life: rand(0.4, 1) });
  return {
    fps: 30,
    init() {
      embers = Array.from({ length: Math.round(w / 24) }, () => spawn(rand(0, h)));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      // the flickering heat at the bottom is the WebGL layer (flameGL)
      c.fillStyle = props.color;
      c.shadowColor = props.color;
      c.shadowBlur = 8;
      embers.forEach((e, i) => {
        e.y -= e.v;
        e.p += 0.04;
        e.x += Math.sin(e.p) * 0.6 + 0.15;
        const k = e.y / h; // 1 at bottom, 0 at top: fade + shrink as it rises
        if (e.y < -10 || k < 1 - e.life) { embers[i] = spawn(); return; }
        const big = e.r > 4; // bokeh: out-of-focus blob
        c.shadowBlur = big ? 24 : 8;
        c.globalAlpha = Math.max(0, (k - (1 - e.life)) / e.life) * (big ? 0.18 : 0.6 + 0.4 * Math.random());
        c.beginPath();
        c.arc(e.x, e.y, e.r * (0.4 + 0.6 * k), 0, Math.PI * 2);
        c.fill();
      });
      c.shadowBlur = 0;
      c.globalAlpha = 1;
    },
  };
}

// Christmas: snow in depth layers drifting on a slow wind, a few soft bokeh
// flakes, a string of twinkling lights sagging along the top edge, a snowdrift
// along the bottom that flakes land in, and a lit Christmas tree planted in it
// in the bottom-right corner, with a waving snowman beside it.
function snowKind(): Kind {
  let flakes: { x: number; y: number; z: number; r: number; p: number }[] = [];
  const spawn = (y = -10) => {
    const z = Math.random(); // depth: 1 = near, big, fast
    return { x: rand(0, w), y, z, r: Math.random() < 0.04 ? rand(4, 8) : 0.6 + z * 2, p: rand(0, Math.PI * 2) };
  };
  const BULBS = ["#FF4D4D", "#3DDC84", "#FFD24D", "#4DA6FF", "#FF7AE0"];
  const SPAN = 170; // one garland swag
  const SAG = 16;
  const BULB_GAP = 34;
  const garlandY = (x: number) => 4 + SAG * Math.sin((Math.PI * (x % SPAN)) / SPAN);
  let tick = 0;
  let countdown = "";
  // Snowdrift top edge, sampled every DRIFT_STEP px: a few slow sines = rolling hills.
  const DRIFT_STEP = 4;
  let drift: number[] = [];
  const driftAt = (x: number) => drift[Math.max(0, Math.min(drift.length - 1, Math.round(x / DRIFT_STEP)))] ?? h;
  function buildDrift() {
    drift = Array.from({ length: Math.ceil(w / DRIFT_STEP) + 2 }, (_, i) => {
      const x = i * DRIFT_STEP;
      return h - h * (0.085 + 0.022 * Math.sin(x / 170 + 1) + 0.014 * Math.sin(x / 67 + 2) + 0.006 * Math.sin(x / 23));
    });
  }
  function drawDrift(c: CanvasRenderingContext2D) {
    const top = Math.min(...drift);
    const g = c.createLinearGradient(0, top, 0, h);
    g.addColorStop(0, props.color);
    g.addColorStop(1, withAlpha(props.color, 0.55));
    c.beginPath();
    c.moveTo(0, h);
    drift.forEach((y, i) => c.lineTo(i * DRIFT_STEP, y));
    c.lineTo(w, h);
    c.closePath();
    c.fillStyle = g;
    c.globalAlpha = 0.8; // dense enough to bury the tree trunk and snowman; surfaces dim it anyway
    c.fill();
    // bright crest
    c.beginPath();
    drift.forEach((y, i) => (i ? c.lineTo(i * DRIFT_STEP, y) : c.moveTo(0, y)));
    c.strokeStyle = "#FFFFFF";
    c.lineWidth = 1.5;
    c.shadowColor = "#FFFFFF";
    c.shadowBlur = 8;
    c.globalAlpha = 0.6;
    c.stroke();
    c.shadowBlur = 0;
    // countdown to Christmas Eve written in the snow, centered in the drift
    if (tick % 300 === 1) countdown = christmasCountdown(new Date()); // every ~10 s
    const cx = w / 2;
    c.font = "700 16px system-ui, -apple-system, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#0F3A24";
    c.globalAlpha = 1;
    c.fillText(countdown, cx, (driftAt(cx) + h) / 2 + 3);
    c.textAlign = "start";
    c.textBaseline = "alphabetic";
  }

  // Tree geometry, rebuilt on resize: tiers (tip, bottom, half width), the
  // light strings draped across them, trunk and star.
  let tree: {
    cx: number; top: number; base: number; H: number; W: number;
    tiers: { tip: number; bot: number; hw: number }[];
    strings: { x: number; y: number }[][];
  } | null = null;
  function buildTree() {
    const H = Math.min(260, h * 0.34);
    const W = H * 0.64;
    const cx = w - W / 2 - 48;
    const base = driftAt(cx) + 10; // trunk foot buried in the drift
    const top = base - H;
    const tiers = [0, 1, 2].map((k) => ({ tip: top + H * (0.05 + k * 0.2), bot: top + H * (0.36 + k * 0.24), hw: (W / 2) * (0.5 + 0.25 * k) }));
    const strings: { x: number; y: number }[][] = [];
    for (const t of tiers) {
      for (const f of [0.5, 0.92]) {
        const y = t.tip + (t.bot - t.tip) * f;
        const hw = t.hw * f * 0.92;
        const n = Math.max(3, Math.round((2 * hw) / 13));
        strings.push(Array.from({ length: n + 1 }, (_, i) => {
          const u = i / n;
          return { x: cx - hw + 2 * hw * u, y: y + Math.sin(Math.PI * u) * 5 }; // droops in the middle
        }));
      }
    }
    tree = { cx, top, base, H, W, tiers, strings };
  }

  // Snowman left of the tree, bottom ball sunk into the drift (drawn before it).
  function drawSnowman(c: CanvasRenderingContext2D) {
    if (!tree) return;
    const S = tree.H * 0.11; // bottom ball radius
    const x = tree.cx - tree.W * 0.5 - S * 2.6;
    const r = [S, S * 0.72, S * 0.5];
    const y0 = driftAt(x) + S * 0.35;
    const ys = [y0 - r[0], y0 - 2 * r[0] - r[1] * 0.85, y0 - 2 * r[0] - r[1] * 1.7 - r[2] * 0.85];
    // stick arms (behind the body); the right one waves
    c.strokeStyle = "#6B4A2E";
    c.lineWidth = 2;
    c.lineCap = "round";
    c.globalAlpha = 0.9;
    // angle up from horizontal, outward
    for (const [dir, ang] of [[-1, 0.3], [1, 0.75 + Math.sin(tick * 0.06) * 0.3]]) {
      const ax = x + dir * r[1] * 0.8, ay = ys[1] - r[1] * 0.2;
      const ex = ax + dir * Math.cos(ang) * S * 1.2, ey = ay - Math.sin(ang) * S * 1.2;
      c.beginPath();
      c.moveTo(ax, ay);
      c.lineTo(ex, ey);
      c.lineTo(ex + dir * S * 0.25, ey - S * 0.25); // twig fingers
      c.moveTo(ex, ey);
      c.lineTo(ex + dir * S * 0.3, ey + S * 0.05);
      c.stroke();
    }
    // three balls, lit from the top left
    for (let i = 0; i < 3; i++) {
      const g = c.createRadialGradient(x - r[i] * 0.4, ys[i] - r[i] * 0.4, r[i] * 0.1, x, ys[i], r[i]);
      g.addColorStop(0, "#FFFFFF");
      g.addColorStop(1, "#B9C8D8");
      c.fillStyle = g;
      c.globalAlpha = 0.92;
      c.beginPath();
      c.arc(x, ys[i], r[i], 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
    // coal buttons + eyes
    c.fillStyle = "#1C1C1C";
    for (const k of [-0.35, 0.1, 0.55]) { c.beginPath(); c.arc(x, ys[1] + k * r[1], S * 0.07, 0, Math.PI * 2); c.fill(); }
    for (const d of [-1, 1]) { c.beginPath(); c.arc(x + d * r[2] * 0.35, ys[2] - r[2] * 0.15, S * 0.065, 0, Math.PI * 2); c.fill(); }
    // carrot nose
    c.fillStyle = "#F28C28";
    c.beginPath();
    c.moveTo(x, ys[2] - S * 0.04);
    c.lineTo(x + S * 0.55, ys[2] + S * 0.06);
    c.lineTo(x, ys[2] + S * 0.12);
    c.closePath();
    c.fill();
    // red scarf at the neck, its tail fluttering
    const ny = ys[2] + r[2] * 0.85;
    c.fillStyle = "#D63A3F";
    c.beginPath();
    c.ellipse(x, ny, r[2] * 1.05, S * 0.13, 0, 0, Math.PI * 2);
    c.fill();
    c.save();
    c.translate(x - r[2] * 0.5, ny);
    c.rotate(0.25 + Math.sin(tick * 0.08) * 0.12);
    c.fillRect(-S * 0.1, 0, S * 0.2, S * 0.6);
    c.restore();
    // top hat
    const hy = ys[2] - r[2] * 0.75;
    c.fillStyle = "#1A1A1F";
    c.fillRect(x - r[2] * 0.95, hy - S * 0.08, r[2] * 1.9, S * 0.12); // brim
    c.fillRect(x - r[2] * 0.6, hy - S * 0.7, r[2] * 1.2, S * 0.64);  // crown
    c.fillStyle = "#D63A3F";
    c.fillRect(x - r[2] * 0.6, hy - S * 0.2, r[2] * 1.2, S * 0.1);   // band
  }

  function star(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.45 : r;
      c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath();
    c.fill();
  }

  function drawTree(c: CanvasRenderingContext2D) {
    if (!tree) return;
    const { cx, top, base, H, W, tiers, strings } = tree;
    // warm glow the lights throw around the tree
    const glow = c.createRadialGradient(cx, base - H * 0.45, 0, cx, base - H * 0.45, H * 0.8);
    glow.addColorStop(0, "rgba(255,200,110,0.16)");
    glow.addColorStop(1, "rgba(255,200,110,0)");
    c.globalAlpha = 0.85 + 0.15 * Math.sin(tick * 0.03);
    c.fillStyle = glow;
    c.fillRect(cx - H, base - H * 1.3, H * 2, H * 1.4);
    // trunk (its foot is hidden by the drift, drawn later)
    c.globalAlpha = 0.9;
    c.fillStyle = "#4A2F1C";
    c.fillRect(cx - W * 0.06, tiers[2].bot - 4, W * 0.12, base - tiers[2].bot + 2);
    // tiers, bottom first so each upper one overlaps the one below
    const g = c.createLinearGradient(cx - W / 2, 0, cx + W / 2, 0);
    g.addColorStop(0, "#2A7A4E");
    g.addColorStop(1, "#123D27");
    c.fillStyle = g;
    c.globalAlpha = 0.95;
    for (let k = tiers.length - 1; k >= 0; k--) {
      const t = tiers[k];
      c.beginPath();
      c.moveTo(cx, t.tip);
      c.lineTo(cx + t.hw, t.bot);
      c.quadraticCurveTo(cx, t.bot + H * 0.05, cx - t.hw, t.bot);
      c.closePath();
      c.fill();
    }
    // light strings: a thin wire, then bulbs twinkling out of phase
    c.strokeStyle = "rgba(255,220,150,0.25)";
    c.lineWidth = 0.8;
    let n = 0;
    for (const s of strings) {
      c.globalAlpha = 1;
      c.beginPath();
      s.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.stroke();
      for (const p of s) {
        const on = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(tick * 0.07 + n * 2.7));
        c.fillStyle = BULBS[n++ % BULBS.length];
        c.globalAlpha = on * 0.3;
        c.beginPath();
        c.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = 0.45 + on * 0.55;
        c.beginPath();
        c.arc(p.x, p.y, 2, 0, Math.PI * 2);
        c.fill();
      }
    }
    // star on top, gently pulsing
    c.fillStyle = "#FFD24D";
    c.shadowColor = "#FFD24D";
    c.shadowBlur = 14 + 8 * Math.sin(tick * 0.05);
    c.globalAlpha = 1;
    star(c, cx, top + H * 0.03, H * 0.06);
    c.shadowBlur = 0;
  }

  return {
    fps: 30,
    init() {
      buildDrift();
      flakes = Array.from({ length: Math.round((w * h) / 7000) }, () => spawn(rand(0, h * 0.9)));
      buildTree();
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      tick++;
      drawTree(c); // behind the snow, so flakes fall in front of it
      drawSnowman(c);
      const wind = Math.sin(tick / 300) * 0.5 + Math.sin(tick / 77) * 0.15;
      c.fillStyle = props.color;
      c.shadowColor = props.color;
      flakes.forEach((f, i) => {
        f.y += 0.25 + f.z * 0.9;
        f.p += 0.02 + f.z * 0.02;
        f.x += wind * (0.4 + f.z) + Math.sin(f.p) * 0.35;
        if (f.x < -10) f.x = w + 10;
        else if (f.x > w + 10) f.x = -10;
        if (f.y > driftAt(f.x) + f.r) { flakes[i] = spawn(); return; } // landed in the drift
        const big = f.r > 3.5; // bokeh: out-of-focus blob, close to the lens
        c.shadowBlur = big ? 14 : 0;
        c.globalAlpha = big ? 0.14 : 0.25 + 0.6 * f.z;
        c.beginPath();
        c.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        c.fill();
      });
      c.shadowBlur = 0;
      drawDrift(c);
      // garland: wire, then bulbs that twinkle out of phase
      c.globalAlpha = 0.35;
      c.strokeStyle = "#2F5A3A";
      c.lineWidth = 1.2;
      c.beginPath();
      for (let x = 0; x <= w; x += 4) x === 0 ? c.moveTo(x, garlandY(x)) : c.lineTo(x, garlandY(x));
      c.stroke();
      for (let i = 0, x = BULB_GAP / 2; x < w; i++, x += BULB_GAP) {
        const on = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(tick * 0.06 + i * 2.3));
        const y = garlandY(x) + 4;
        c.fillStyle = BULBS[i % BULBS.length];
        c.globalAlpha = on * 0.22; // halo
        c.beginPath();
        c.arc(x, y, 7, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = 0.4 + on * 0.6; // bulb
        c.beginPath();
        c.ellipse(x, y, 2.4, 3.4, 0, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
    },
  };
}

const KINDS: Record<AnimatedKind, () => Kind> = {
  matrix: matrixKind,
  stars: starsKind,
  bubbles: bubblesKind,
  rockets: rocketsKind,
  embers: embersKind,
  snow: snowKind,
};
const kind = KINDS[props.kind]();

// ---- WebGL flame glow (embers only) ------------------------------------------
// A fragment shader instead of a canvas gradient: fbm noise for moving flame
// tongues, plus per-pixel dither so the soft falloff shows no 8-bit bands.
const GL_HEAD = `
precision highp float;
uniform vec2 res; uniform float t; uniform vec3 col;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a*noise(p); p *= 2.03; a *= 0.5; } return v; }
`;
const FLAME_FS = GL_HEAD + `
void main(){
  vec2 uv = gl_FragCoord.xy / res;           // y = 0 at the bottom
  vec2 p = vec2(uv.x * res.x / res.y, uv.y) * 2.4;
  // domain warp: noise bends the noise, giving curling, licking shapes
  vec2 w = vec2(fbm(p + vec2(0.0, -t * 0.5)), fbm(p + vec2(5.2, 1.3) - vec2(0.0, t * 0.55)));
  float v = fbm(p + 1.9 * w - vec2(0.0, t * 0.8));
  // thin bright ribbons along the noise's mid-level contour = wispy flame filaments
  float ribbon = pow(1.0 - abs(v - 0.5) * 2.0, 7.0);
  float mask = (1.0 - smoothstep(0.0, 0.7, uv.y)) * mix(0.45, 1.0, uv.x);
  float f = clamp(ribbon * mask * 1.6, 0.0, 1.0);
  vec3 c = mix(col * vec3(0.7, 0.2, 0.08), col, smoothstep(0.0, 0.5, f));
  c = mix(c, vec3(1.0, 0.82, 0.4), smoothstep(0.6, 1.0, f));
  float a = f * 0.3 + (hash(gl_FragCoord.xy + fract(t)) - 0.5) / 255.0; // dither
  a = clamp(a, 0.0, 1.0);
  gl_FragColor = vec4(c * a, a);              // premultiplied
}`;

// Nebula: a slowly turning spiral galaxy behind the stars, in the theme color.
const NEBULA_FS = GL_HEAD + `
void main(){
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = (gl_FragCoord.xy - res * vec2(0.52, 0.3)) / res.y;  // center low, clear of the composer
  p *= mat2(1.0, 0.0, 0.35, 1.0) * 1.0;                         // tilt: elliptical disc
  float r = length(p) + 1e-4;
  float ang = atan(p.y, p.x);
  float rot = t * 0.18;
  // two log-spiral arms
  float arm = 0.5 + 0.5 * cos(2.0 * (ang - rot) - log(r) * 4.5);
  arm = pow(arm, 3.0);
  float gas = fbm(vec2(ang * 2.0 - rot * 2.0, log(r) * 3.0 - t * 0.2) * 1.5 + 4.0); // gas flows outward
  float disc = exp(-r * 3.2);
  float core = exp(-r * 22.0) * (0.85 + 0.15 * sin(t * 0.8)); // slow breathing
  float d = disc * (arm * (0.4 + 0.9 * gas)) + core * 1.2;
  vec3 c = mix(col * vec3(0.6, 0.45, 1.0), vec3(1.0, 0.92, 0.85), clamp(core * 1.5 + d * 0.3, 0.0, 1.0));
  float a = clamp(d, 0.0, 1.0) * 0.32 + (hash(gl_FragCoord.xy + fract(t)) - 0.5) / 255.0; // dither
  a = clamp(a, 0.0, 1.0);
  gl_FragColor = vec4(c * a, a);
}`;

const GL_FS: Partial<Record<AnimatedKind, string>> = { embers: FLAME_FS, stars: NEBULA_FS };
// ponytail: GL layer renders at half resolution — it's soft anyway, 4x fewer fragments
const GL_SCALE = 0.5;

let gl: WebGLRenderingContext | null = null;
let glU: { res: WebGLUniformLocation | null; t: WebGLUniformLocation | null; col: WebGLUniformLocation | null } | null = null;

function initGL() {
  const c = glCanvas.value;
  const fs = GL_FS[props.kind];
  if (!c || !fs) return;
  gl = c.getContext("webgl", { premultipliedAlpha: true, alpha: true });
  if (!gl) return; // ponytail: no WebGL = sparks only, no glow
  const sh = (type: number, src: string) => { const s = gl!.createShader(type)!; gl!.shaderSource(s, src); gl!.compileShader(s); return s; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }"));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn("flame shader:", gl.getProgramInfoLog(prog)); gl = null; return; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  glU = { res: gl.getUniformLocation(prog, "res"), t: gl.getUniformLocation(prog, "t"), col: gl.getUniformLocation(prog, "col") };
  const n = parseInt(props.color.replace("#", ""), 16);
  gl.uniform3f(glU.col, ((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function resizeGL(px: number) {
  const c = glCanvas.value;
  if (!c || !gl || !glU) return;
  if (!props.contained) { c.style.width = `${w}px`; c.style.height = `${h}px`; }
  c.width = Math.floor(w * px * GL_SCALE);
  c.height = Math.floor(h * px * GL_SCALE);
  gl.viewport(0, 0, c.width, c.height);
  gl.uniform2f(glU.res, c.width, c.height);
}

function drawGL(t: number) {
  if (!gl || !glU) return;
  gl.uniform1f(glU.t, t / 1600);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// ---- loop ------------------------------------------------------------------
function resize() {
  const c = canvas.value;
  if (!c) return;
  // #app carries a CSS `zoom` (ui.ts applyAppScale: UI scale × font size), which
  // magnifies a 100vw/100vh box past the window's right and bottom edges — the
  // bottom ~20 % (snowdrift, flames) was cut off. So size in layout px =
  // window / zoom, and render the backing store at dpr × zoom to stay crisp.
  // ponytail: zoom is read on resize only; a font-size change mid-session keeps the old size until the next resize / theme switch.
  const z = props.contained ? 1 : parseFloat(getComputedStyle(document.getElementById("app") ?? document.body).zoom) || 1;
  const box = props.contained ? c.parentElement!.getBoundingClientRect() : { width: window.innerWidth / z, height: window.innerHeight / z };
  w = box.width;
  h = box.height;
  if (!props.contained) { c.style.width = `${w}px`; c.style.height = `${h}px`; }
  const px = (window.devicePixelRatio || 1) * z;
  c.width = Math.floor(w * px);
  c.height = Math.floor(h * px);
  ctx = c.getContext("2d");
  ctx?.setTransform(px, 0, 0, px, 0, 0);
  kind.init();
  resizeGL(px);
}

function loop(t: number) {
  raf = requestAnimationFrame(loop);
  if (t - last < 1000 / kind.fps || !ctx) return;
  last = t;
  kind.step(ctx);
  drawGL(t);
}

function start() {
  if (raf || document.hidden) return;
  raf = requestAnimationFrame(loop);
}

function stop() {
  cancelAnimationFrame(raf);
  raf = 0;
}

function onVisibility() {
  if (document.hidden) stop();
  else start();
}

onMounted(() => {
  initGL();
  resize();
  window.addEventListener("resize", resize);
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    for (let i = 0; i < 80 && ctx; i++) kind.step(ctx); // one settled frame, no motion
    drawGL(0);
    return;
  }
  document.addEventListener("visibilitychange", onVisibility);
  start();
});

onBeforeUnmount(() => {
  stop();
  window.removeEventListener("resize", resize);
  document.removeEventListener("visibilitychange", onVisibility);
});
</script>

<style scoped>
.animated-backdrop {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  z-index: -1;
  pointer-events: none;
}
.animated-backdrop.contained {
  position: absolute;
  width: 100%;
  height: 100%;
}
</style>
